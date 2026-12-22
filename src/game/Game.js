import { Constants, GUARD_STATES, GUARD_STATE_COLORS } from '../utils/Constants.js';
import { LevelManager } from './LevelManager.js';
import { Player } from './Player.js';
import { Guard } from '../ai/Guard.js';
import { Perception } from '../ai/Perception.js';

const FPS_SAMPLE_INTERVAL = 0.25; // Seconds between HUD FPS updates

/**
 * Core ShadowGrid engine loop coordinating input, simulation, perception, rendering, and HUD updates.
 */
export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ levelEl?: HTMLElement|null, coordsEl?: HTMLElement|null, fpsEl?: HTMLElement|null, statusEl?: HTMLElement|null, guardsEl?: HTMLElement|null }} [hudElements={}]
   */
  constructor(canvas, hudElements = {}) {
    if (!canvas) {
      throw new Error('Game requires a valid <canvas> element.');
    }

    this.canvas = canvas;
    this.canvas.width = Constants.CANVAS_WIDTH;
    this.canvas.height = Constants.CANVAS_HEIGHT;

    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas rendering context.');
    }
    this.ctx = ctx;

    this.hud = {
      levelEl: hudElements.levelEl ?? null,
      coordsEl: hudElements.coordsEl ?? null,
      fpsEl: hudElements.fpsEl ?? null,
      statusEl: hudElements.statusEl ?? null,
      guardsEl: hudElements.guardsEl ?? null
    };

    this.levelManager = new LevelManager();
    this.player = new Player();
    /** @type {Guard[]} */
    this.guards = [];
    this.grid = null;
    this.level = null;

    this._running = false;
    this._rafId = null;
    this._lastTimestamp = 0;

    // Smooth FPS sampling state
    this._fpsAccumTime = 0;
    this._fpsFrameCount = 0;
    this._currentFps = 0;

    // Cached HUD strings to prevent redundant DOM writes
    this._lastCoordsText = '';
    this._lastFpsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';

    this._tick = this._tick.bind(this);
  }

  /**
   * Loads a level by built-in ID, instantiates its guards, and updates HUD metadata.
   * @param {string} levelId
   */
  loadLevel(levelId) {
    const { level, grid } = this.levelManager.loadLevelById(levelId, this.player);
    this.level = level;
    this.grid = grid;

    const guardDefs = Array.isArray(level.guards) ? level.guards : [];
    this.guards = guardDefs.map((def) => new Guard(def, grid.tileSize));

    if (this.hud.levelEl) {
      this.hud.levelEl.textContent = level.name;
    }

    this._updatePerception(performance.now());
    this._lastCoordsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();
  }

  /**
   * Starts input binding and the requestAnimationFrame loop.
   * @param {string} [initialLevelId='level1']
   */
  start(initialLevelId = 'level1') {
    if (this._running) {
      return;
    }

    if (!this.grid) {
      this.loadLevel(initialLevelId);
    }

    this.player.bindEvents();
    this._running = true;
    this._lastTimestamp = 0;
    this._fpsAccumTime = 0;
    this._fpsFrameCount = 0;

    // Render initial frame immediately
    this._render();
    this._rafId = window.requestAnimationFrame(this._tick);
  }

  /**
   * Stops the animation loop.
   */
  stop() {
    this._running = false;
    if (this._rafId !== null) {
      window.cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  /**
   * Stops the loop and removes all event listeners.
   */
  destroy() {
    this.stop();
    this.player.destroy();
  }

  /**
   * Main frame tick: Input -> Update -> Collision -> Render -> HUD.
   * @param {number} timestamp
   * @private
   */
  _tick(timestamp) {
    if (!this._running) {
      return;
    }

    if (this._lastTimestamp === 0) {
      this._lastTimestamp = timestamp;
    }

    const rawDt = Math.max(0, (timestamp - this._lastTimestamp) / 1000);
    this._lastTimestamp = timestamp;
    const dt = Math.min(rawDt, Constants.MAX_DT);

    // 1. Input
    this.player.processInput();

    // 2. Update, Collision Resolution & Guard FSM / Pathfinding
    if (this.grid) {
      this.player.update(dt, this.grid);
      for (let i = 0; i < this.guards.length; i++) {
        this.guards[i].update(dt, this.grid);
      }

      // 3. Perception (No-Cheating AI Boundary: guards only receive verified observations)
      this._updatePerception(timestamp);
    }

    // 4. Render
    this._render();

    // 5. HUD update
    this._updateFps(rawDt);
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();

    this._rafId = window.requestAnimationFrame(this._tick);
  }

  /**
   * Computes ray-casted vision cones and dispatches visual detections when LOS is unobstructed.
   * Guards never inspect the Player object directly.
   * @param {number} timestamp
   * @private
   */
  _updatePerception(timestamp) {
    if (!this.grid) {
      return;
    }

    const { GUARD_FOV_ANGLE, GUARD_VIEW_DISTANCE, GUARD_RAY_COUNT } = Constants;
    const targetX = this.player.x;
    const targetY = this.player.y;

    for (let i = 0; i < this.guards.length; i++) {
      const guard = this.guards[i];

      guard.visionPolygon = Perception.computeVisionPolygon(
        guard.x,
        guard.y,
        guard.rotation,
        GUARD_FOV_ANGLE,
        GUARD_VIEW_DISTANCE,
        this.grid,
        GUARD_RAY_COUNT
      );

      const visible = Perception.canSeeTarget(
        guard.x,
        guard.y,
        guard.rotation,
        GUARD_FOV_ANGLE,
        GUARD_VIEW_DISTANCE,
        targetX,
        targetY,
        this.grid
      );

      if (visible) {
        guard.receiveVisualDetection(
          {
            x: targetX,
            y: targetY,
            timestamp
          },
          this.grid
        );
      } else if (guard.state === GUARD_STATES.CHASE) {
        guard.loseVisualContact(this.grid);
      } else {
        guard.clearVisualDetection();
      }
    }
  }

  /**
   * Renders the current frame: grid -> vision cones -> path overlays -> guards & player.
   * @private
   */
  _render() {
    if (!this.grid) {
      return;
    }

    // 1. Cached static grid & wall layer
    this.grid.render(this.ctx);

    // 2. Subtle active-tile highlight under the player
    const { col, row } = this.grid.worldToGrid(this.player.x, this.player.y);
    if (this.grid.isInBounds(col, row) && this.grid.isWalkable(col, row)) {
      const ts = this.grid.tileSize;
      this.ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      this.ctx.fillRect(col * ts + 1, row * ts + 1, ts - 2, ts - 2);
      this.ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(col * ts + 0.5, row * ts + 0.5, ts - 1, ts - 1);
    }

    // 3. All guard vision cones underneath entity bodies
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderVisionCone(this.ctx);
    }

    // 4. Subtle A* path previews & last-known markers
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderPath(this.ctx);
    }

    // 5. Player entity
    this.player.render(this.ctx);

    // 6. Guard bodies & state badges (kept crisp on top)
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderBody(this.ctx);
    }
  }

  /**
   * Accumulates frame timings and updates the FPS HUD readout smoothly.
   * @param {number} rawDt
   * @private
   */
  _updateFps(rawDt) {
    if (rawDt <= 0) {
      return;
    }
    this._fpsAccumTime += rawDt;
    this._fpsFrameCount += 1;

    if (this._fpsAccumTime >= FPS_SAMPLE_INTERVAL) {
      this._currentFps = Math.round(this._fpsFrameCount / this._fpsAccumTime);
      this._fpsAccumTime = 0;
      this._fpsFrameCount = 0;

      if (this.hud.fpsEl) {
        const fpsText = String(this._currentFps);
        if (fpsText !== this._lastFpsText) {
          this.hud.fpsEl.textContent = fpsText;
          this._lastFpsText = fpsText;
        }
      }
    }
  }

  /**
   * Updates the player grid coordinate readout in the HUD.
   * @private
   */
  _updateHudCoords() {
    if (!this.grid || !this.hud.coordsEl) {
      return;
    }
    const { col, row } = this.grid.worldToGrid(this.player.x, this.player.y);
    const text = `[${col}, ${row}]`;
    if (text !== this._lastCoordsText) {
      this.hud.coordsEl.textContent = text;
      this._lastCoordsText = text;
    }
  }

  /**
   * Updates the stealth detection indicator in the HUD.
   * @private
   */
  _updateHudStatus() {
    if (!this.hud.statusEl) {
      return;
    }

    const spotters = [];
    for (let i = 0; i < this.guards.length; i++) {
      if (this.guards[i].isAlerted) {
        spotters.push(this.guards[i].id);
      }
    }

    const isDetected = spotters.length > 0;
    const text = isDetected
      ? `STATUS: DETECTED [by ${spotters.join('/')}]`
      : 'STATUS: HIDDEN';

    if (text !== this._lastStatusKey) {
      this.hud.statusEl.textContent = text;
      this.hud.statusEl.classList.toggle('is-detected', isDetected);
      this.hud.statusEl.classList.toggle('is-hidden', !isDetected);
      this._lastStatusKey = text;
    }
  }

  /**
   * Updates the per-guard FSM state monitor panel in the HUD.
   * @private
   */
  _updateHudGuards() {
    if (!this.hud.guardsEl) {
      return;
    }

    const key = this.guards.map((g) => `${g.id}:${g.state}`).join('|');
    if (key === this._lastGuardsKey) {
      return;
    }
    this._lastGuardsKey = key;

    const fragment = document.createDocumentFragment();
    for (let i = 0; i < this.guards.length; i++) {
      const guard = this.guards[i];
      if (i > 0) {
        const sep = document.createElement('span');
        sep.className = 'guard-sep';
        sep.textContent = '|';
        fragment.appendChild(sep);
      }
      const chip = document.createElement('span');
      chip.className = 'guard-chip';
      chip.style.color = GUARD_STATE_COLORS[guard.state] ?? Constants.COLORS.TEXT;
      chip.textContent = `${guard.id}: ${guard.state}`;
      fragment.appendChild(chip);
    }

    this.hud.guardsEl.replaceChildren(fragment);
  }
}

export default Game;
