import { Constants } from '../utils/Constants.js';
import { LevelManager } from './LevelManager.js';
import { Player } from './Player.js';

const FPS_SAMPLE_INTERVAL = 0.25; // Seconds between HUD FPS updates

/**
 * Core ShadowGrid engine loop coordinating input, simulation, rendering, and HUD updates.
 */
export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ levelEl?: HTMLElement|null, coordsEl?: HTMLElement|null, fpsEl?: HTMLElement|null }} [hudElements={}]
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
      fpsEl: hudElements.fpsEl ?? null
    };

    this.levelManager = new LevelManager();
    this.player = new Player();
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

    this._tick = this._tick.bind(this);
  }

  /**
   * Loads a level by built-in ID and updates HUD metadata.
   * @param {string} levelId
   */
  loadLevel(levelId) {
    const { level, grid } = this.levelManager.loadLevelById(levelId, this.player);
    this.level = level;
    this.grid = grid;

    if (this.hud.levelEl) {
      this.hud.levelEl.textContent = level.name;
    }

    this._lastCoordsText = '';
    this._updateHudCoords();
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

    // 2. Update & Collision Resolution
    if (this.grid) {
      this.player.update(dt, this.grid);
    }

    // 3. Render
    this._render();

    // 4. HUD update
    this._updateFps(rawDt);
    this._updateHudCoords();

    this._rafId = window.requestAnimationFrame(this._tick);
  }

  /**
   * Renders the current frame.
   * @private
   */
  _render() {
    if (!this.grid) {
      return;
    }

    // Cached static grid & wall layer
    this.grid.render(this.ctx);

    // Subtle highlight on the tile currently occupied by the player
    const { col, row } = this.grid.worldToGrid(this.player.x, this.player.y);
    if (this.grid.isInBounds(col, row) && this.grid.isWalkable(col, row)) {
      const ts = this.grid.tileSize;
      this.ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      this.ctx.fillRect(col * ts + 1, row * ts + 1, ts - 2, ts - 2);
      this.ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(col * ts + 0.5, row * ts + 0.5, ts - 1, ts - 1);
    }

    // Player entity
    this.player.render(this.ctx);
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
}

export default Game;
