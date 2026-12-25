import {
  Constants,
  GUARD_STATES,
  GUARD_STATE_COLORS,
  RADIO_MESSAGE_TYPES,
  AI_MODES
} from '../utils/Constants.js';
import { normalizeAngle } from './Perception.js';
import { StateMachine } from './StateMachine.js';
import { Pathfinding } from '../systems/Pathfinding.js';

const WAYPOINT_REACH_DIST = 4;
const TURN_RATE = 8.5; // Smooth rotational tracking speed (rad/s exponent)
const BADGE_FONT = 'bold 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

/**
 * Converts a 6-digit hex color string to an RGB tuple string "r, g, b".
 * @param {string} hex
 * @returns {string}
 */
function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

/**
 * Autonomous patrol guard driven by a 5-state FSM and A* grid pathfinding.
 * Strictly enforces the No-Cheating AI Boundary: never holds or reads a Player reference.
 * External perception dispatches observations strictly via receiveVisualDetection({ x, y, timestamp }, grid).
 */
export class Guard {
  /**
   * @param {{ id: string, name: string, spawn: { col: number, row: number }, patrolPath: Array<{ col: number, row: number }> }} config
   * @param {number} [tileSize=Constants.TILE_SIZE]
   */
  constructor(config, tileSize = Constants.TILE_SIZE) {
    this.id = config.id;
    this.name = config.name;
    this.tileSize = tileSize;
    this.radius = Constants.GUARD_RADIUS;
    this.fovAngle = Constants.GUARD_FOV_ANGLE;
    this.viewDistance = Constants.GUARD_VIEW_DISTANCE;

    const toWorld = (tile) => ({
      x: (tile.col + 0.5) * tileSize,
      y: (tile.row + 0.5) * tileSize
    });

    const spawnWorld = toWorld(config.spawn);
    this.x = spawnWorld.x;
    this.y = spawnWorld.y;
    this.vx = 0;
    this.vy = 0;

    /** @type {Array<{ col: number, row: number }>} */
    this.patrolTiles = config.patrolPath.map((wp) => ({ col: wp.col, row: wp.row }));
    /** @type {Array<{ x: number, y: number }>} */
    this.patrolPath = config.patrolPath.map(toWorld);

    this.currentWaypointIndex = 0;
    if (this.patrolPath.length > 1) {
      const first = this.patrolPath[0];
      if (Math.hypot(first.x - this.x, first.y - this.y) <= WAYPOINT_REACH_DIST) {
        this.currentWaypointIndex = 1;
      }
    }

    const initialTarget = this.patrolPath[this.currentWaypointIndex] ?? spawnWorld;
    this.rotation = Math.atan2(initialTarget.y - this.y, initialTarget.x - this.x);

    this.waitTime = 0;
    /** @type {Array<{ x: number, y: number }>} */
    this.visionPolygon = [];
    this.isAlerted = false;
    /** @type {{ x: number, y: number, timestamp: number }|null} */
    this.lastKnownPlayerPos = null;
    /** @type {{ col: number, row: number }|null} */
    this.lastObservedTile = null;

    /** @type {Array<{ x: number, y: number }>} */
    this.activePath = [];
    this.suspiciousTimer = 0;
    this.searchTimer = 0;
    this.sweepAngle = this.rotation;
    this.sweepElapsed = 0;
    /** @type {string|null} */
    this._lastHeardEventKey = null;

    // Inter-guard radio state
    this.radioCooldownTimer = 0;
    this.isBroadcasting = false;
    this.broadcastFlashTimer = 0;
    /** @type {string|null} */
    this._lastRadioMsgId = null;
    /** @type {Readonly<{ id: string, senderId: string, senderName: string, type: string, location: Readonly<{ x: number, y: number }>, timestamp: number }>|null} */
    this._pendingBroadcast = null;

    // Coordinated multi-guard search state
    /** @type {{ col: number, row: number }|null} */
    this.searchTarget = null;
    /** @type {string|null} */
    this.searchRole = null;
    this._isEnRouteToSearch = false;
    this._sectorClearedPending = false;

    // Active AI behavioral mode ('SMART' | 'SIMPLE')
    this.aiMode = Constants.DEFAULT_AI_MODE;
    this._simpleGiveUpTimer = 0;

    this.fsm = new StateMachine(GUARD_STATES.PATROL, {
      onEnter: (nextState, prevState, context) => {
        this._handleEnterState(nextState, prevState, context);
      }
    });
  }

  /** @returns {string} */
  get state() {
    return this.fsm.state;
  }

  /**
   * Switches this guard between SMART (Bayesian/Radio/Acoustic/Coordinated) and SIMPLE (naive baseline) AI.
   * @param {string} mode One of AI_MODES
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   */
  setAIMode(mode, grid = null) {
    if (mode !== AI_MODES.SMART && mode !== AI_MODES.SIMPLE) {
      return;
    }

    this.aiMode = mode;
    this._simpleGiveUpTimer = 0;

    if (mode === AI_MODES.SIMPLE) {
      this._clearSearchAssignment();
      this._pendingBroadcast = null;
      this.isBroadcasting = false;
      this.broadcastFlashTimer = 0;

      if (this.state === GUARD_STATES.SUSPICIOUS || this.state === GUARD_STATES.SEARCH) {
        this.fsm.forceTransition(GUARD_STATES.RETURN, { grid });
      }
    }
  }

  /**
   * Lifecycle hook executed on every legal FSM state transition.
   * @param {string} nextState
   * @param {string} _prevState
   * @param {{ grid?: import('../game/Grid.js').Grid }|null} context
   * @private
   */
  _handleEnterState(nextState, _prevState, context) {
    const grid = context?.grid ?? null;

    switch (nextState) {
      case GUARD_STATES.PATROL:
        this.activePath = [];
        this.lastObservedTile = null;
        this.suspiciousTimer = 0;
        this.searchTimer = 0;
        this.waitTime = 0.25;
        this._clearSearchAssignment();
        break;

      case GUARD_STATES.CHASE:
        this.waitTime = 0;
        this.suspiciousTimer = 0;
        this.searchTimer = 0;
        this._lastHeardEventKey = null;
        this._clearSearchAssignment();
        break;

      case GUARD_STATES.SUSPICIOUS:
        this.suspiciousTimer = 0;
        if (this.activePath.length === 0 && this.lastKnownPlayerPos && grid) {
          const lastTile = grid.worldToGrid(this.lastKnownPlayerPos.x, this.lastKnownPlayerPos.y);
          this._buildPathToTile(lastTile.col, lastTile.row, grid);
        }
        break;

      case GUARD_STATES.SEARCH:
        this.vx = 0;
        this.vy = 0;
        this.searchTimer = Constants.SEARCH_DURATION;
        this.sweepAngle = this.rotation;
        this.sweepElapsed = 0;
        this._sectorClearedPending = false;
        if (!context?.coordinated) {
          this.activePath = [];
          this._isEnRouteToSearch = false;
        }
        break;

      case GUARD_STATES.RETURN:
        this.lastObservedTile = null;
        this.searchTimer = 0;
        this._clearSearchAssignment();
        this.currentWaypointIndex = this._findClosestPatrolWaypointIndex();
        if (grid && this.patrolTiles.length > 0) {
          const targetTile = this.patrolTiles[this.currentWaypointIndex];
          this._buildPathToTile(targetTile.col, targetTile.row, grid);
        }
        break;
    }
  }

  /**
   * Clears assigned coordinated search role and sector target.
   * @private
   */
  _clearSearchAssignment() {
    this.searchTarget = null;
    this.searchRole = null;
    this._isEnRouteToSearch = false;
    this._sectorClearedPending = false;
  }

  /**
   * Computes an A* path from the guard's current tile to (targetCol, targetRow)
   * and stores world-space pixel centers in this.activePath.
   * @param {number} targetCol
   * @param {number} targetRow
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {boolean} True if a valid path was generated
   * @private
   */
  _buildPathToTile(targetCol, targetRow, grid) {
    const start = grid.worldToGrid(this.x, this.y);
    const tilePath = Pathfinding.findPath(start.col, start.row, targetCol, targetRow, grid);
    if (tilePath.length === 0) {
      this.activePath = [];
      return false;
    }

    // Drop the tile the guard is already standing in so motion doesn't snap backward
    const waypoints = tilePath.length > 1 ? tilePath.slice(1) : tilePath;
    this.activePath = Pathfinding.pathToWorldPoints(waypoints, grid.tileSize);
    return true;
  }

  /**
   * Returns the patrol waypoint index closest to the guard's current position.
   * @returns {number}
   * @private
   */
  _findClosestPatrolWaypointIndex() {
    if (this.patrolPath.length === 0) {
      return 0;
    }

    let bestIndex = 0;
    let bestDistSq = Infinity;

    for (let i = 0; i < this.patrolPath.length; i++) {
      const wp = this.patrolPath[i];
      const dx = wp.x - this.x;
      const dy = wp.y - this.y;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIndex = i;
      }
    }

    return bestIndex;
  }

  /**
   * Advances the guard along this.activePath at the given speed.
   * Shifts nodes off as they are reached (within 4px).
   * @param {number} dt Delta time in seconds
   * @param {number} speed Pixels per second
   * @returns {boolean} True when the entire path has been traversed
   */
  followPath(dt, speed) {
    if (this.activePath.length === 0) {
      this.vx = 0;
      this.vy = 0;
      return true;
    }

    let remainingMove = speed * dt;

    while (this.activePath.length > 0 && remainingMove > 0) {
      const node = this.activePath[0];
      const dx = node.x - this.x;
      const dy = node.y - this.y;
      const dist = Math.hypot(dx, dy);

      if (dist <= WAYPOINT_REACH_DIST) {
        this.activePath.shift();
        continue;
      }

      const nx = dx / dist;
      const ny = dy / dist;
      this._rotateToward(Math.atan2(ny, nx), dt);

      const step = Math.min(remainingMove, dist);
      this.vx = nx * speed;
      this.vy = ny * speed;
      this.x += nx * step;
      this.y += ny * step;
      remainingMove -= step;

      if (Math.hypot(node.x - this.x, node.y - this.y) <= WAYPOINT_REACH_DIST) {
        this.activePath.shift();
      }
    }

    if (this.activePath.length === 0) {
      this.vx = 0;
      this.vy = 0;
      return true;
    }

    return false;
  }

  /**
   * Advances FSM behavior, path following, waypoint patrolling, and rotation sweeps.
   * @param {number} dt Delta time in seconds
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   */
  update(dt, grid = null) {
    if (this.radioCooldownTimer > 0) {
      this.radioCooldownTimer = Math.max(0, this.radioCooldownTimer - dt);
    }
    if (this.broadcastFlashTimer > 0) {
      this.broadcastFlashTimer = Math.max(0, this.broadcastFlashTimer - dt);
      this.isBroadcasting = this.broadcastFlashTimer > 0;
    } else {
      this.isBroadcasting = false;
    }

    this.fsm.tick(dt);

    // In SIMPLE mode, pause briefly after losing LOS then give up directly to RETURN
    if (this.aiMode === AI_MODES.SIMPLE && this._simpleGiveUpTimer > 0) {
      this.vx = 0;
      this.vy = 0;
      this._simpleGiveUpTimer = Math.max(0, this._simpleGiveUpTimer - dt);
      if (this._simpleGiveUpTimer === 0 && this.state === GUARD_STATES.CHASE) {
        this.fsm.forceTransition(GUARD_STATES.RETURN, { grid });
      }
      return;
    }

    switch (this.state) {
      case GUARD_STATES.PATROL:
        this._updatePatrol(dt);
        break;
      case GUARD_STATES.CHASE:
        this._updateChase(dt);
        break;
      case GUARD_STATES.SUSPICIOUS:
        this._updateSuspicious(dt, grid);
        break;
      case GUARD_STATES.SEARCH:
        this._updateSearch(dt, grid);
        break;
      case GUARD_STATES.RETURN:
        this._updateReturn(dt, grid);
        break;
    }
  }

  /**
   * Sequential waypoint patrol loop.
   * @param {number} dt
   * @private
   */
  _updatePatrol(dt) {
    if (this.patrolPath.length === 0) {
      this.vx = 0;
      this.vy = 0;
      return;
    }

    const target = this.patrolPath[this.currentWaypointIndex];
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const dist = Math.hypot(dx, dy);

    if (this.waitTime > 0) {
      this.waitTime = Math.max(0, this.waitTime - dt);
      this.vx = 0;
      this.vy = 0;
      if (dist > 1e-3) {
        this._rotateToward(Math.atan2(dy, dx), dt);
      }
      return;
    }

    if (dist <= WAYPOINT_REACH_DIST) {
      this.vx = 0;
      this.vy = 0;
      this.currentWaypointIndex = (this.currentWaypointIndex + 1) % this.patrolPath.length;
      this.waitTime = Constants.GUARD_WAIT_TIME;
      return;
    }

    const speed = Constants.GUARD_SPEED_PATROL;
    const nx = dx / dist;
    const ny = dy / dist;
    this._rotateToward(Math.atan2(ny, nx), dt);

    const step = Math.min(speed * dt, dist);
    this.vx = nx * speed;
    this.vy = ny * speed;
    this.x += nx * step;
    this.y += ny * step;

    if (Math.hypot(target.x - this.x, target.y - this.y) <= WAYPOINT_REACH_DIST) {
      this.vx = 0;
      this.vy = 0;
      this.currentWaypointIndex = (this.currentWaypointIndex + 1) % this.patrolPath.length;
      this.waitTime = Constants.GUARD_WAIT_TIME;
    }
  }

  /**
   * Actively pursues along A* path toward the latest verified visual observation.
   * @param {number} dt
   * @private
   */
  _updateChase(dt) {
    const done = this.followPath(dt, Constants.GUARD_SPEED_CHASE);
    if (done && this.lastKnownPlayerPos) {
      const dx = this.lastKnownPlayerPos.x - this.x;
      const dy = this.lastKnownPlayerPos.y - this.y;
      if (Math.hypot(dx, dy) > 1e-2) {
        this._rotateToward(Math.atan2(dy, dx), dt);
      }
    }
  }

  /**
   * Moves cautiously along the existing A* path to where LOS was last broken.
   * Never updates target position while blind.
   * @param {number} dt
   * @param {import('../game/Grid.js').Grid|null} grid
   * @private
   */
  _updateSuspicious(dt, grid) {
    const arrived = this.followPath(dt, Constants.GUARD_SPEED_CAUTIOUS);
    if (arrived) {
      this.suspiciousTimer += dt;
      // Transition to SEARCH once the last known location is reached
      if (this.lastKnownPlayerPos || this.suspiciousTimer >= Constants.SUSPICIOUS_INVESTIGATE_TIMEOUT) {
        this.fsm.transition(GUARD_STATES.SEARCH, { grid });
      }
    }
  }

  /**
   * Navigates to an assigned search sector if en route, then sweeps +/- 60 degrees
   * every 1.5s for SEARCH_DURATION seconds to clear the room.
   * @param {number} dt
   * @param {import('../game/Grid.js').Grid|null} grid
   * @private
   */
  _updateSearch(dt, grid) {
    if (this._isEnRouteToSearch && this.searchTarget) {
      const targetX = (this.searchTarget.col + 0.5) * this.tileSize;
      const targetY = (this.searchTarget.row + 0.5) * this.tileSize;
      const dist = Math.hypot(targetX - this.x, targetY - this.y);

      if (dist <= this.tileSize) {
        // Within 1 tile of assigned sector: stop and begin room sweep
        this._isEnRouteToSearch = false;
        this.activePath = [];
        this.vx = 0;
        this.vy = 0;
        this.sweepAngle = this.rotation;
        this.sweepElapsed = 0;
        this.searchTimer = Constants.SEARCH_DURATION;
        return;
      }

      const arrived = this.followPath(dt, Constants.GUARD_SPEED_CAUTIOUS);
      if (arrived) {
        this._isEnRouteToSearch = false;
        this.vx = 0;
        this.vy = 0;
        this.sweepAngle = this.rotation;
        this.sweepElapsed = 0;
        this.searchTimer = Constants.SEARCH_DURATION;
      }
      return;
    }

    this.vx = 0;
    this.vy = 0;
    this.sweepElapsed += dt;
    this.searchTimer -= dt;

    const phase = (this.sweepElapsed / Constants.SEARCH_SWEEP_HALF_PERIOD) * Math.PI;
    const targetAngle = this.sweepAngle + Math.sin(phase) * Constants.SEARCH_SWEEP_ANGLE;
    this._rotateToward(targetAngle, dt);

    if (this.searchTimer <= 0) {
      if (this.searchTarget) {
        // Let coordinator try to assign a new unsearched high-probability sector
        this._sectorClearedPending = true;
      } else {
        this.fsm.transition(GUARD_STATES.RETURN, { grid });
      }
    }
  }

  /**
   * Assigns a coordinated tactical search target and role from the Coordinator.
   * Ignored while actively in CHASE (direct visual pursuit takes precedence).
   * @param {number} col
   * @param {number} row
   * @param {string} role
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   * @returns {boolean} True if assignment was accepted
   */
  assignSearchTarget(col, row, role, grid = null) {
    if (this.aiMode === AI_MODES.SIMPLE || this.state === GUARD_STATES.CHASE) {
      return false;
    }

    this.searchTarget = { col, row };
    this.searchRole = role;
    this._sectorClearedPending = false;
    this.searchTimer = Constants.SEARCH_DURATION;
    this.sweepElapsed = 0;

    if (grid) {
      this._buildPathToTile(col, row, grid);
      const targetX = (col + 0.5) * grid.tileSize;
      const targetY = (row + 0.5) * grid.tileSize;
      this._isEnRouteToSearch = Math.hypot(targetX - this.x, targetY - this.y) > grid.tileSize;
      if (!this._isEnRouteToSearch) {
        this.activePath = [];
        this.sweepAngle = this.rotation;
      }
    } else {
      this._isEnRouteToSearch = false;
    }

    if (this.state !== GUARD_STATES.SEARCH) {
      if (!this.fsm.transition(GUARD_STATES.SEARCH, { grid, coordinated: true })) {
        this.fsm.transition(GUARD_STATES.SUSPICIOUS, { grid });
        this.fsm.transition(GUARD_STATES.SEARCH, { grid, coordinated: true });
      }
    }
    return true;
  }

  /**
   * Consumes the flag indicating this guard finished sweeping its assigned sector.
   * @returns {boolean}
   */
  consumeSectorCleared() {
    if (!this._sectorClearedPending) {
      return false;
    }
    this._sectorClearedPending = false;
    return true;
  }

  /**
   * Transitions a searching guard back to RETURN when no unsearched sectors remain.
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   */
  finishSearch(grid = null) {
    this._clearSearchAssignment();
    this.fsm.transition(GUARD_STATES.RETURN, { grid });
  }

  /**
   * Follows A* path cautiously back to the closest patrol waypoint, then resumes PATROL.
   * @param {number} dt
   * @param {import('../game/Grid.js').Grid|null} grid
   * @private
   */
  _updateReturn(dt, grid) {
    if (this.activePath.length === 0 && grid && this.patrolTiles.length > 0) {
      const target = this.patrolPath[this.currentWaypointIndex];
      if (Math.hypot(target.x - this.x, target.y - this.y) > WAYPOINT_REACH_DIST) {
        const targetTile = this.patrolTiles[this.currentWaypointIndex];
        this._buildPathToTile(targetTile.col, targetTile.row, grid);
      }
    }

    const arrived = this.followPath(dt, Constants.GUARD_SPEED_CAUTIOUS);
    if (arrived) {
      this.fsm.transition(GUARD_STATES.PATROL, { grid });
    }
  }

  /**
   * Smoothly interpolates facing rotation toward targetAngle via shortest arc.
   * @param {number} targetAngle
   * @param {number} dt
   * @private
   */
  _rotateToward(targetAngle, dt) {
    const diff = normalizeAngle(targetAngle - this.rotation);
    const alpha = 1 - Math.exp(-TURN_RATE * dt);
    this.rotation = normalizeAngle(this.rotation + diff * alpha);
  }

  /**
   * Attempts to transmit a sanitized radio alert if off cooldown.
   * @param {string} type
   * @param {{ x: number, y: number }} location
   * @param {import('../systems/Radio.js').RadioSystem|null} radioSystem
   * @returns {object|null}
   * @private
   */
  _tryRadioBroadcast(type, location, radioSystem) {
    if (!radioSystem || this.radioCooldownTimer > 0) {
      return null;
    }

    const message = radioSystem.broadcast(this, type, location);
    if (!message) {
      return null;
    }

    this.radioCooldownTimer = Constants.RADIO_BROADCAST_COOLDOWN;
    this.isBroadcasting = true;
    this.broadcastFlashTimer = 0.8;
    this._pendingBroadcast = message;
    return message;
  }

  /**
   * Retrieves and clears the latest outgoing radio transmission queued by this guard.
   * @returns {Readonly<{ id: string, senderId: string, senderName: string, type: string, location: Readonly<{ x: number, y: number }>, timestamp: number }>|null}
   */
  consumePendingBroadcast() {
    const msg = this._pendingBroadcast;
    this._pendingBroadcast = null;
    return msg;
  }

  /**
   * Sensory input invoked strictly by the Perception system when LOS is verified.
   * Updates lastKnownPlayerPos, recomputes A* path when needed, transitions to CHASE,
   * and broadcasts a sanitized VISUAL_CONFIRMED radio alert if off cooldown.
   * @param {{ x: number, y: number, timestamp: number }} observation
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   * @param {import('../systems/Radio.js').RadioSystem|null} [radioSystem=null]
   */
  receiveVisualDetection(observation, grid = null, radioSystem = null) {
    const wasChasing = this.state === GUARD_STATES.CHASE;

    this.isAlerted = true;
    this.lastKnownPlayerPos = {
      x: observation.x,
      y: observation.y,
      timestamp: observation.timestamp
    };

    if (grid) {
      const obsTile = grid.worldToGrid(observation.x, observation.y);
      const tileChanged =
        !this.lastObservedTile ||
        this.lastObservedTile.col !== obsTile.col ||
        this.lastObservedTile.row !== obsTile.row;

      if (!wasChasing || tileChanged || this.activePath.length === 0) {
        this._buildPathToTile(obsTile.col, obsTile.row, grid);
        this.lastObservedTile = obsTile;
      }
    }

    this._simpleGiveUpTimer = 0;
    this.fsm.transition(GUARD_STATES.CHASE, { grid });

    // SIMPLE AI does not broadcast radio alerts
    if (this.aiMode === AI_MODES.SMART) {
      this._tryRadioBroadcast(
        RADIO_MESSAGE_TYPES.VISUAL,
        { x: observation.x, y: observation.y },
        radioSystem
      );
    }
  }

  /**
   * Called when line-of-sight is broken while pursuing.
   * - SMART mode: transitions to SUSPICIOUS and investigates lastKnownPlayerPos.
   * - SIMPLE mode: gives up after a 1.0s pause and returns directly to patrol.
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   */
  loseVisualContact(grid = null) {
    this.isAlerted = false;
    this._lastHeardEventKey = null;

    if (this.state === GUARD_STATES.CHASE) {
      if (this.aiMode === AI_MODES.SIMPLE) {
        this.activePath = [];
        this.vx = 0;
        this.vy = 0;
        if (this._simpleGiveUpTimer <= 0) {
          this._simpleGiveUpTimer = Constants.SIMPLE_GIVEUP_DELAY;
        }
        return;
      }

      this.fsm.transition(GUARD_STATES.SUSPICIOUS, { grid });
    }
  }

  /**
   * Sensory input invoked when an anonymous acoustic event reaches the guard's hearing radius.
   * Ignored in SIMPLE AI mode and while actively in CHASE (visual pursuit takes precedence).
   * Receives strictly { x, y, radius, intensity, timestamp } with zero emitter identity.
   * @param {{ x: number, y: number, radius: number, intensity: number, timestamp: number }} soundEvent
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   * @param {import('../systems/Radio.js').RadioSystem|null} [radioSystem=null]
   * @returns {boolean} True if this guard reacted to a new sound event
   */
  receiveAcousticDetection(soundEvent, grid = null, radioSystem = null) {
    if (this.aiMode === AI_MODES.SIMPLE || !soundEvent || this.state === GUARD_STATES.CHASE) {
      return false;
    }

    const eventKey = `${soundEvent.timestamp}:${Math.round(soundEvent.x)}:${Math.round(soundEvent.y)}`;
    if (eventKey === this._lastHeardEventKey) {
      return false;
    }
    this._lastHeardEventKey = eventKey;

    this.lastKnownPlayerPos = {
      x: soundEvent.x,
      y: soundEvent.y,
      timestamp: soundEvent.timestamp
    };

    if (grid) {
      const soundTile = grid.worldToGrid(soundEvent.x, soundEvent.y);
      this._buildPathToTile(soundTile.col, soundTile.row, grid);
      this.lastObservedTile = soundTile;
    }

    this.suspiciousTimer = 0;
    if (this.state !== GUARD_STATES.SUSPICIOUS) {
      this.fsm.transition(GUARD_STATES.SUSPICIOUS, { grid });
    }

    // Broadcast radio alert for loud suspicious impacts (identified purely via intensity/radius)
    const isLoudImpact =
      soundEvent.intensity >= 0.8 || soundEvent.radius >= Constants.ROCK_IMPACT_RADIUS * 0.75;
    if (isLoudImpact) {
      this._tryRadioBroadcast(
        RADIO_MESSAGE_TYPES.SOUND,
        { x: soundEvent.x, y: soundEvent.y },
        radioSystem
      );
    }

    return true;
  }

  /**
   * Handles incoming sanitized radio alerts from other guards as indirect memory evidence.
   * Never re-broadcasts, preventing infinite radio loops.
   * @param {Readonly<{ id: string, senderId: string, type: string, location: { x: number, y: number }, timestamp: number }>} message
   * @param {import('../game/Grid.js').Grid|null} [grid=null]
   * @returns {boolean} True if this guard responded as backup
   */
  receiveRadioAlert(message, grid = null) {
    if (this.aiMode === AI_MODES.SIMPLE || !message || !message.location || message.senderId === this.id) {
      return false;
    }

    if (message.id && message.id === this._lastRadioMsgId) {
      return false;
    }

    // Local visual pursuit always overrides indirect radio intel
    if (this.state === GUARD_STATES.CHASE) {
      return false;
    }

    if (
      this.state !== GUARD_STATES.PATROL &&
      this.state !== GUARD_STATES.RETURN &&
      this.state !== GUARD_STATES.SEARCH
    ) {
      return false;
    }

    this._lastRadioMsgId = message.id ?? null;
    this.lastKnownPlayerPos = {
      x: message.location.x,
      y: message.location.y,
      timestamp: message.timestamp
    };

    if (grid) {
      const targetTile = grid.worldToGrid(message.location.x, message.location.y);
      this._buildPathToTile(targetTile.col, targetTile.row, grid);
      this.lastObservedTile = targetTile;
    }

    this.suspiciousTimer = 0;
    this.fsm.transition(GUARD_STATES.SUSPICIOUS, { grid });
    return true;
  }

  /**
   * Clears the active-sight flag when no target is visible this frame.
   */
  clearVisualDetection() {
    this.isAlerted = false;
  }

  /**
   * Renders subtle tactical A* path line and last-known marker during non-patrol states.
   * @param {CanvasRenderingContext2D} ctx
   */
  renderPath(ctx) {
    const color = GUARD_STATE_COLORS[this.state] ?? Constants.COLORS.GUARD_PATROL;
    const rgb = hexToRgb(color);

    if (
      this.activePath.length > 0 &&
      (this.state === GUARD_STATES.CHASE ||
        this.state === GUARD_STATES.SUSPICIOUS ||
        this.state === GUARD_STATES.RETURN ||
        (this.state === GUARD_STATES.SEARCH && this._isEnRouteToSearch))
    ) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = `rgba(${rgb}, 0.45)`;
      ctx.beginPath();
      ctx.moveTo(this.x, this.y);
      for (let i = 0; i < this.activePath.length; i++) {
        ctx.lineTo(this.activePath[i].x, this.activePath[i].y);
      }
      ctx.stroke();

      const dest = this.activePath[this.activePath.length - 1];
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(dest.x, dest.y, 3, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${rgb}, 0.65)`;
      ctx.fill();
      ctx.restore();
    }

    if (
      this.lastKnownPlayerPos &&
      (this.state === GUARD_STATES.SUSPICIOUS || this.state === GUARD_STATES.SEARCH)
    ) {
      const { x, y } = this.lastKnownPlayerPos;
      ctx.save();
      ctx.strokeStyle = `rgba(${rgb}, 0.75)`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(x - 5, y - 5);
      ctx.lineTo(x + 5, y + 5);
      ctx.moveTo(x + 5, y - 5);
      ctx.lineTo(x - 5, y + 5);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Renders the dynamic ray-casted vision cone tinted by the current FSM state color.
   * @param {CanvasRenderingContext2D} ctx
   */
  renderVisionCone(ctx) {
    if (this.visionPolygon.length < 2) {
      return;
    }

    const color = GUARD_STATE_COLORS[this.state] ?? Constants.COLORS.GUARD_PATROL;
    const rgb = hexToRgb(color);
    const isChase = this.state === GUARD_STATES.CHASE;
    const innerAlpha = isChase ? 0.42 : 0.24;
    const midAlpha = isChase ? 0.28 : 0.14;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(this.x, this.y);
    for (let i = 0; i < this.visionPolygon.length; i++) {
      const pt = this.visionPolygon[i];
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(
      this.x,
      this.y,
      this.radius * 0.5,
      this.x,
      this.y,
      this.viewDistance
    );
    grad.addColorStop(0, `rgba(${rgb}, ${innerAlpha})`);
    grad.addColorStop(0.65, `rgba(${rgb}, ${midAlpha})`);
    grad.addColorStop(1, `rgba(${rgb}, 0.02)`);

    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${rgb}, ${isChase ? 0.6 : 0.34})`;
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Renders the guard body, facing pointer, and color-coded state badge pill.
   * @param {CanvasRenderingContext2D} ctx
   */
  renderBody(ctx) {
    const r = this.radius;
    const color = GUARD_STATE_COLORS[this.state] ?? Constants.COLORS.GUARD_PATROL;
    const rgb = hexToRgb(color);

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    // Subtle outer halo
    ctx.beginPath();
    ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(${rgb}, ${this.state === GUARD_STATES.CHASE ? 0.28 : 0.18})`;
    ctx.fill();

    // Sharp directional triangle pointer
    ctx.beginPath();
    ctx.moveTo(r + 6, 0);
    ctx.lineTo(r - 2, -5);
    ctx.lineTo(r - 2, 5);
    ctx.closePath();
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();

    // Main guard body circle filled with state color
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#0B0F19';
    ctx.stroke();

    // Dark inner core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = '#0F172A';
    ctx.fill();

    ctx.restore();

    // Tactical pill badge above guard: [G1: PATROL] or [G1: SEARCH - PEAK]
    let roleSuffix = '';
    if (
      this.searchRole &&
      (this.state === GUARD_STATES.SEARCH || this.state === GUARD_STATES.SUSPICIOUS)
    ) {
      const shortRole =
        this.searchRole === 'CHOKEPOINT'
          ? 'CHOKE'
          : this.searchRole === 'SWEEPER'
            ? 'SWEEP'
            : this.searchRole;
      roleSuffix = ` - ${shortRole}`;
    }
    const label = `[${this.id}: ${this.state}${roleSuffix}]`;
    ctx.save();
    ctx.font = BADGE_FONT;
    const textWidth = ctx.measureText(label).width;
    const padX = 5;
    const badgeW = textWidth + padX * 2;
    const badgeH = 14;

    let badgeX = this.x - badgeW * 0.5;
    let badgeY = this.y - r - 20;

    // Keep badge inside canvas viewport
    if (ctx.canvas) {
      badgeX = Math.max(2, Math.min(ctx.canvas.width - badgeW - 2, badgeX));
      if (badgeY < 2) {
        badgeY = this.y + r + 7;
      }
    }

    ctx.fillStyle = 'rgba(8, 11, 16, 0.88)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 3);
    } else {
      ctx.rect(badgeX, badgeY, badgeW, badgeH);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, badgeX + badgeW * 0.5, badgeY + badgeH * 0.5 + 0.5);

    // Blinking green radio indicator ((o)) above badge while broadcasting
    if (this.isBroadcasting) {
      const blinkOn = Math.floor(this.broadcastFlashTimer * 10) % 2 === 0;
      if (blinkOn) {
        const iconY = badgeY < 16 ? badgeY + badgeH + 8 : badgeY - 7;
        const iconX = badgeX + badgeW * 0.5;
        ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(8, 11, 16, 0.9)';
        ctx.strokeText('((o))', iconX, iconY);
        ctx.fillStyle = Constants.COLORS.RADIO_TEXT;
        ctx.fillText('((o))', iconX, iconY);
      }
    }

    ctx.restore();
  }

  /**
   * Renders path overlay, vision cone, and guard body.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    this.renderPath(ctx);
    this.renderVisionCone(ctx);
    this.renderBody(ctx);
  }
}

export default Guard;
