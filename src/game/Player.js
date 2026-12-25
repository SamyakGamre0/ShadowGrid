import { Constants, SOUND_TYPES } from '../utils/Constants.js';

const MOVEMENT_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight'
]);

const PREVENT_DEFAULT_KEYS = new Set([
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'Space'
]);

const COLLISION_EPS = 1e-6;
const TURN_RATE = 18; // Radians-per-second exponential smoothing factor

/**
 * Normalizes an angle difference to the range [-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Player entity with responsive keyboard input, normalized directional movement,
 * and smooth axis-separated Circle-vs-AABB tile collision resolution.
 */
export class Player {
  /**
   * @param {number} [x=0]
   * @param {number} [y=0]
   */
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.radius = Constants.PLAYER_RADIUS;
    this.speed = Constants.PLAYER_SPEED;
    this.rotation = 0;

    // Acoustic & distraction inventory
    this.rocksLeft = Constants.MAX_ROCKS;
    this.footstepTimer = 0;

    /** @type {Set<string>} */
    this.keys = new Set();
    /** @type {{ x: number, y: number }|null} */
    this.pointerPos = null;
    /** @type {HTMLCanvasElement|null} */
    this._canvas = null;
    /** @type {((aim: { x: number, y: number }|null) => void)|null} */
    this._throwHandler = null;
    /** @type {(() => void)|null} */
    this._footstepListener = null;

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onMouseDown = this._handleMouseDown.bind(this);
    this._onMouseLeave = () => {
      this.pointerPos = null;
    };
    this._onBlur = this._clearInput.bind(this);
    this._onVisibilityChange = () => {
      if (document.hidden) {
        this._clearInput();
      }
    };

    this._eventsBound = false;
  }

  /**
   * Resets rock count and footstep timer (e.g. on level load).
   */
  resetInventory() {
    this.rocksLeft = Constants.MAX_ROCKS;
    this.footstepTimer = 0;
  }

  /**
   * Registers the callback invoked when the player triggers a distraction rock throw.
   * @param {((aim: { x: number, y: number }|null) => void)|null} handler
   */
  setThrowHandler(handler) {
    this._throwHandler = typeof handler === 'function' ? handler : null;
  }

  /**
   * Registers a callback invoked on every walking footstep (for synthesized SFX).
   * @param {(() => void)|null} listener
   */
  setFootstepListener(listener) {
    this._footstepListener = typeof listener === 'function' ? listener : null;
  }

  /**
   * Places the player at a world-space coordinate and resets velocity.
   * @param {number} x
   * @param {number} y
   * @param {number} [rotation=0]
   */
  setPosition(x, y, rotation = 0) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.rotation = rotation;
    this.footstepTimer = 0;
  }

  /**
   * Attaches keyboard, focus, and optional canvas mouse listeners.
   * @param {HTMLCanvasElement|null} [canvas=null]
   */
  bindEvents(canvas = null) {
    if (this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibilityChange);

    if (canvas) {
      this._canvas = canvas;
      canvas.addEventListener('mousemove', this._onMouseMove);
      canvas.addEventListener('mousedown', this._onMouseDown);
      canvas.addEventListener('mouseleave', this._onMouseLeave);
    }

    this._eventsBound = true;
  }

  /**
   * Removes all event listeners and clears held inputs.
   */
  destroy() {
    if (!this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);

    if (this._canvas) {
      this._canvas.removeEventListener('mousemove', this._onMouseMove);
      this._canvas.removeEventListener('mousedown', this._onMouseDown);
      this._canvas.removeEventListener('mouseleave', this._onMouseLeave);
      this._canvas = null;
    }

    this._clearInput();
    this._eventsBound = false;
  }

  /**
   * Converts a MouseEvent into logical canvas pixel coordinates.
   * @param {MouseEvent} event
   * @returns {{ x: number, y: number }|null}
   * @private
   */
  _toCanvasCoords(event) {
    if (!this._canvas) {
      return null;
    }
    const rect = this._canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) {
      return null;
    }
    return {
      x: ((event.clientX - rect.left) / rect.width) * this._canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * this._canvas.height
    };
  }

  /**
   * @param {MouseEvent} event
   * @private
   */
  _handleMouseMove(event) {
    this.pointerPos = this._toCanvasCoords(event);
  }

  /**
   * @param {MouseEvent} event
   * @private
   */
  _handleMouseDown(event) {
    if (event.button !== 0) {
      return;
    }
    const coords = this._toCanvasCoords(event);
    if (coords) {
      this.pointerPos = coords;
    }
    if (this._throwHandler) {
      this._throwHandler(coords ?? this.pointerPos);
    }
  }

  /**
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeyDown(event) {
    if (PREVENT_DEFAULT_KEYS.has(event.code)) {
      event.preventDefault();
    }
    if (MOVEMENT_KEYS.has(event.code)) {
      this.keys.add(event.code);
    }
    if (event.code === 'Space' && !event.repeat && this._throwHandler) {
      this._throwHandler(this.pointerPos);
    }
  }

  /**
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeyUp(event) {
    if (MOVEMENT_KEYS.has(event.code)) {
      this.keys.delete(event.code);
    }
  }

  /**
   * Clears all held keys so movement never sticks after tab-switch.
   * @private
   */
  _clearInput() {
    this.keys.clear();
  }

  /**
   * Reads active movement input and updates velocity vector.
   * Diagonal input is normalized to maintain constant speed in all directions.
   */
  processInput() {
    let dirX = 0;
    let dirY = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dirY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dirY += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dirX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dirX += 1;

    if (dirX !== 0 || dirY !== 0) {
      const length = Math.hypot(dirX, dirY);
      this.vx = (dirX / length) * this.speed;
      this.vy = (dirY / length) * this.speed;
    } else {
      this.vx = 0;
      this.vy = 0;
    }
  }

  /**
   * Advances facing angle, resolves movement with collision against the grid,
   * and emits walking footstep acoustic pulses at FOOTSTEP_INTERVAL.
   * @param {number} dt Delta time in seconds (capped by caller)
   * @param {import('./Grid.js').Grid} grid
   * @param {import('../systems/Sound.js').SoundSystem|null} [soundSystem=null]
   */
  update(dt, grid, soundSystem = null) {
    if (this.vx !== 0 || this.vy !== 0) {
      const targetRotation = Math.atan2(this.vy, this.vx);
      const diff = wrapAngle(targetRotation - this.rotation);
      const alpha = 1 - Math.exp(-TURN_RATE * dt);
      this.rotation = wrapAngle(this.rotation + diff * alpha);

      const prevX = this.x;
      const prevY = this.y;
      this.moveAndCollide(this.vx * dt, this.vy * dt, grid);

      const moved = Math.hypot(this.x - prevX, this.y - prevY);
      if (moved > 0.05) {
        this.footstepTimer += dt;
        if (this.footstepTimer >= Constants.FOOTSTEP_INTERVAL) {
          if (soundSystem) {
            soundSystem.emit(this.x, this.y, Constants.FOOTSTEP_RADIUS, SOUND_TYPES.FOOTSTEP);
          }
          if (this._footstepListener) {
            this._footstepListener();
          }
          this.footstepTimer -= Constants.FOOTSTEP_INTERVAL;
        }
      } else {
        this.footstepTimer = 0;
      }
    } else {
      this.footstepTimer = 0;
    }
  }

  /**
   * Computes a clamped, wall-safe landing coordinate for a distraction rock throw.
   * Stops short of walls along the throw line so rocks bounce realistically instead of
   * penetrating solid tiles.
   * @param {import('./Grid.js').Grid} grid
   * @param {number|null} [aimX=null]
   * @param {number|null} [aimY=null]
   * @returns {{ x: number, y: number }}
   */
  computeThrowTarget(grid, aimX = null, aimY = null) {
    const maxRange = Constants.ROCK_THROW_RANGE;
    let dx;
    let dy;
    let targetDist;

    if (aimX !== null && aimY !== null) {
      dx = aimX - this.x;
      dy = aimY - this.y;
      const rawDist = Math.hypot(dx, dy);
      if (rawDist < 1) {
        dx = Math.cos(this.rotation);
        dy = Math.sin(this.rotation);
        targetDist = maxRange * 0.75;
      } else {
        dx /= rawDist;
        dy /= rawDist;
        targetDist = Math.min(rawDist, maxRange);
      }
    } else {
      dx = Math.cos(this.rotation);
      dy = Math.sin(this.rotation);
      targetDist = maxRange * 0.85;
    }

    // March in small steps along the throw vector to bounce off walls cleanly
    const stepSize = 2;
    let lastValidX = this.x;
    let lastValidY = this.y;

    for (let dist = stepSize; dist <= targetDist; dist += stepSize) {
      const sampleX = this.x + dx * dist;
      const sampleY = this.y + dy * dist;
      const { col, row } = grid.worldToGrid(sampleX, sampleY);
      if (grid.isWall(col, row)) {
        // Pull back slightly off the wall face
        const bounceDist = Math.max(0, dist - 6);
        lastValidX = this.x + dx * bounceDist;
        lastValidY = this.y + dy * bounceDist;
        break;
      }
      lastValidX = sampleX;
      lastValidY = sampleY;
    }

    // Safety fallback if somehow landing inside a wall
    const finalTile = grid.worldToGrid(lastValidX, lastValidY);
    if (grid.isWall(finalTile.col, finalTile.row)) {
      return { x: this.x, y: this.y };
    }

    return { x: lastValidX, y: lastValidY };
  }

  /**
   * Consumes one distraction rock and returns the throw trajectory, or null if empty.
   * @param {import('./Grid.js').Grid} grid
   * @param {number|null} [aimX=null]
   * @param {number|null} [aimY=null]
   * @returns {{ startX: number, startY: number, targetX: number, targetY: number }|null}
   */
  throwRock(grid, aimX = null, aimY = null) {
    if (this.rocksLeft <= 0 || !grid) {
      return null;
    }

    const target = this.computeThrowTarget(grid, aimX, aimY);
    this.rocksLeft -= 1;

    // Face toward the throw direction for crisp tactile feedback
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    if (Math.hypot(dx, dy) > 1) {
      this.rotation = Math.atan2(dy, dx);
    }

    return {
      startX: this.x,
      startY: this.y,
      targetX: target.x,
      targetY: target.y
    };
  }

  /**
   * Moves by (dx, dy) using substepped, axis-separated Circle-vs-AABB resolution
   * so the player slides cleanly along walls and corners without tunneling or jitter.
   * @param {number} dx
   * @param {number} dy
   * @param {import('./Grid.js').Grid} grid
   */
  moveAndCollide(dx, dy, grid) {
    const maxStep = this.radius * 0.5;
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.max(1, Math.ceil(distance / maxStep));
    const stepX = dx / steps;
    const stepY = dy / steps;

    for (let i = 0; i < steps; i++) {
      if (stepX !== 0) {
        const prevX = this.x;
        this.x += stepX;
        this._resolveAxis(grid, 'x', stepX, prevX);
      }

      if (stepY !== 0) {
        const prevY = this.y;
        this.y += stepY;
        this._resolveAxis(grid, 'y', stepY, prevY);
      }
    }

    // Safety clamp within grid bounds
    const r = this.radius;
    this.x = Math.max(r, Math.min(grid.width - r, this.x));
    this.y = Math.max(r, Math.min(grid.height - r, this.y));
  }

  /**
   * Resolves circle overlaps against nearby wall tiles along a single axis.
   * @param {import('./Grid.js').Grid} grid
   * @param {'x'|'y'} axis
   * @param {number} delta
   * @param {number} prevPos
   * @private
   */
  _resolveAxis(grid, axis, delta, prevPos) {
    const r = this.radius;
    const rSq = r * r;
    const ts = grid.tileSize;

    const minCol = Math.floor((this.x - r) / ts);
    const maxCol = Math.floor((this.x + r) / ts);
    const minRow = Math.floor((this.y - r) / ts);
    const maxRow = Math.floor((this.y + r) / ts);

    for (let row = minRow; row <= maxRow; row++) {
      const top = row * ts;
      const bottom = top + ts;

      for (let col = minCol; col <= maxCol; col++) {
        if (!grid.isWall(col, row)) continue;

        const left = col * ts;
        const right = left + ts;

        const closestX = Math.max(left, Math.min(this.x, right));
        const closestY = Math.max(top, Math.min(this.y, bottom));

        const diffX = this.x - closestX;
        const diffY = this.y - closestY;
        const distSq = diffX * diffX + diffY * diffY;

        if (distSq >= rSq - COLLISION_EPS) continue;

        if (axis === 'x') {
          const minDx = Math.sqrt(Math.max(0, rSq - diffY * diffY));
          const tileCenterX = left + ts * 0.5;
          if (delta > 0 && prevPos < tileCenterX) {
            this.x = Math.min(this.x, left - minDx);
          } else if (delta < 0 && prevPos > tileCenterX) {
            this.x = Math.max(this.x, right + minDx);
          }
        } else {
          const minDy = Math.sqrt(Math.max(0, rSq - diffX * diffX));
          const tileCenterY = top + ts * 0.5;
          if (delta > 0 && prevPos < tileCenterY) {
            this.y = Math.min(this.y, top - minDy);
          } else if (delta < 0 && prevPos > tileCenterY) {
            this.y = Math.max(this.y, bottom + minDy);
          }
        }
      }
    }
  }

  /**
   * Renders the player as a tactical operator marker with inner core and facing pointer.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    const r = this.radius;
    const { PLAYER, PLAYER_OUTLINE } = Constants.COLORS;

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    // Subtle tactical outer halo
    ctx.beginPath();
    ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fill();

    // Directional forward indicator pointer
    ctx.beginPath();
    ctx.moveTo(r + 6, 0);
    ctx.lineTo(r - 2, -5);
    ctx.lineTo(r - 2, 5);
    ctx.closePath();
    ctx.fillStyle = PLAYER_OUTLINE;
    ctx.fill();

    // Main player body circle
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = PLAYER;
    ctx.fill();
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = PLAYER_OUTLINE;
    ctx.stroke();

    // Inner tactical core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = '#082F49';
    ctx.fill();

    ctx.restore();
  }
}

export default Player;
