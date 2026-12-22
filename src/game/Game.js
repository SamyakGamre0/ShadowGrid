import { Constants, GUARD_STATES, GUARD_STATE_COLORS, SOUND_TYPES, RADIO_MESSAGE_TYPES } from '../utils/Constants.js';
import { LevelManager } from './LevelManager.js';
import { Player } from './Player.js';
import { Guard } from '../ai/Guard.js';
import { Perception } from '../ai/Perception.js';
import { SoundSystem } from '../systems/Sound.js';
import { RadioSystem } from '../systems/Radio.js';

const FPS_SAMPLE_INTERVAL = 0.25; // Seconds between HUD FPS updates
const AUDIO_ALERT_DURATION = 2.2; // Seconds to flash "ALERT: G# heard noise!"
const COMMS_IDLE_TEXT = 'COMMS: CHANNEL CLEAR [142.85 MHz]';

/**
 * Core ShadowGrid engine loop coordinating input, simulation, perception, acoustics, radio, rendering, and HUD updates.
 */
export class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{
   *   levelEl?: HTMLElement|null,
   *   coordsEl?: HTMLElement|null,
   *   fpsEl?: HTMLElement|null,
   *   statusEl?: HTMLElement|null,
   *   guardsEl?: HTMLElement|null,
   *   rocksEl?: HTMLElement|null,
   *   alertEl?: HTMLElement|null,
   *   commsEl?: HTMLElement|null
   * }} [hudElements={}]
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
      guardsEl: hudElements.guardsEl ?? null,
      rocksEl: hudElements.rocksEl ?? null,
      alertEl: hudElements.alertEl ?? null,
      commsEl: hudElements.commsEl ?? null
    };

    this.levelManager = new LevelManager();
    this.player = new Player();
    this.soundSystem = new SoundSystem();
    this.radioSystem = new RadioSystem();
    /** @type {Guard[]} */
    this.guards = [];
    /** @type {Array<{ startX: number, startY: number, targetX: number, targetY: number, x: number, y: number, height: number, elapsed: number, duration: number, bounced: boolean, bounceTimer: number }>} */
    this.projectiles = [];
    this.grid = null;
    this.level = null;

    this._running = false;
    this._rafId = null;
    this._lastTimestamp = 0;

    // Smooth FPS sampling state
    this._fpsAccumTime = 0;
    this._fpsFrameCount = 0;
    this._currentFps = 0;

    // Acoustic HUD alert flash state
    this._audioAlertText = '';
    this._audioAlertTimer = 0;

    // Tactical radio comms banner state
    this._radioBannerText = '';
    this._radioBannerTimer = 0;

    // Cached HUD strings to prevent redundant DOM writes
    this._lastCoordsText = '';
    this._lastFpsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';
    this._lastRocksLeft = -1;
    this._lastAlertKey = '';
    this._lastCommsKey = '';

    this._tick = this._tick.bind(this);
    this.player.setThrowHandler((aim) => this._handleRockThrow(aim));
  }

  /**
   * Loads a level by built-in ID, instantiates its guards, resets acoustics & radio, and updates HUD metadata.
   * @param {string} levelId
   */
  loadLevel(levelId) {
    const { level, grid } = this.levelManager.loadLevelById(levelId, this.player);
    this.level = level;
    this.grid = grid;

    this.soundSystem.clear();
    this.radioSystem.clear();
    this.projectiles = [];
    this.player.resetInventory();
    this._audioAlertText = '';
    this._audioAlertTimer = 0;
    this._radioBannerText = '';
    this._radioBannerTimer = 0;

    const guardDefs = Array.isArray(level.guards) ? level.guards : [];
    this.guards = guardDefs.map((def) => new Guard(def, grid.tileSize));

    if (this.hud.levelEl) {
      this.hud.levelEl.textContent = level.name;
    }

    this._updatePerception(performance.now());
    this._lastCoordsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';
    this._lastRocksLeft = -1;
    this._lastAlertKey = '';
    this._lastCommsKey = '';
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();
    this._updateHudRocks();
    this._updateHudAlert();
    this._updateHudComms();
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

    this.player.bindEvents(this.canvas);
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

    // 2. Update, Collision Resolution, Projectiles, Acoustics, Radio & Guard FSM
    if (this.grid) {
      this.player.update(dt, this.grid, this.soundSystem);
      this._updateProjectiles(dt);
      this.soundSystem.update(dt);
      this.radioSystem.update(dt);

      for (let i = 0; i < this.guards.length; i++) {
        this.guards[i].update(dt, this.grid);
      }

      // 3. Perception (visual priority, then anonymous acoustic, then radio distribution)
      this._updatePerception(timestamp);
    }

    if (this._audioAlertTimer > 0) {
      this._audioAlertTimer = Math.max(0, this._audioAlertTimer - rawDt);
      if (this._audioAlertTimer === 0) {
        this._audioAlertText = '';
      }
    }

    if (this._radioBannerTimer > 0) {
      this._radioBannerTimer = Math.max(0, this._radioBannerTimer - rawDt);
      if (this._radioBannerTimer === 0) {
        this._radioBannerText = '';
      }
    }

    // 4. Render
    this._render();

    // 5. HUD update
    this._updateFps(rawDt);
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();
    this._updateHudRocks();
    this._updateHudAlert();
    this._updateHudComms();

    this._rafId = window.requestAnimationFrame(this._tick);
  }

  /**
   * Launches a distraction rock projectile from the player toward the aimed coordinate.
   * @param {{ x: number, y: number }|null} aim
   * @private
   */
  _handleRockThrow(aim) {
    if (!this.grid) {
      return;
    }

    const trajectory = this.player.throwRock(this.grid, aim?.x ?? null, aim?.y ?? null);
    if (!trajectory) {
      return;
    }

    const dist = Math.hypot(
      trajectory.targetX - trajectory.startX,
      trajectory.targetY - trajectory.startY
    );
    const duration = Math.max(0.08, Math.min(0.45, dist / Constants.ROCK_FLIGHT_SPEED));

    this.projectiles.push({
      startX: trajectory.startX,
      startY: trajectory.startY,
      targetX: trajectory.targetX,
      targetY: trajectory.targetY,
      x: trajectory.startX,
      y: trajectory.startY,
      height: 0,
      elapsed: 0,
      duration,
      bounced: false,
      bounceTimer: 0
    });

    this._updateHudRocks();
  }

  /**
   * Advances flying rock arcs and emits acoustic impact ripples on touchdown + bounce.
   * @param {number} dt
   * @private
   */
  _updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];

      if (!p.bounced) {
        p.elapsed += dt;
        const t = Math.min(1, p.elapsed / p.duration);
        p.x = p.startX + (p.targetX - p.startX) * t;
        p.y = p.startY + (p.targetY - p.startY) * t;
        p.height = Math.sin(t * Math.PI) * 26;

        if (t >= 1) {
          p.x = p.targetX;
          p.y = p.targetY;
          p.height = 0;
          p.bounced = true;
          p.bounceTimer = 0.22;
          this.soundSystem.emit(
            p.targetX,
            p.targetY,
            Constants.ROCK_IMPACT_RADIUS,
            SOUND_TYPES.ROCK
          );
        }
      } else {
        p.bounceTimer -= dt;
        const bt = 1 - Math.max(0, p.bounceTimer / 0.22);
        p.height = Math.sin(bt * Math.PI) * 7;
        if (p.bounceTimer <= 0) {
          this.projectiles.splice(i, 1);
        }
      }
    }
  }

  /**
   * Computes ray-casted vision cones, dispatches visual detections (priority),
   * and falls back to anonymous acoustic perception for guards not in CHASE.
   * Guards never inspect the Player object directly.
   * @param {number} timestamp
   * @private
   */
  _updatePerception(timestamp) {
    if (!this.grid) {
      return;
    }

    const { GUARD_FOV_ANGLE, GUARD_VIEW_DISTANCE, GUARD_RAY_COUNT, RADIO_MAX_RANGE } = Constants;
    const targetX = this.player.x;
    const targetY = this.player.y;
    const outgoingMessages = [];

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
          this.grid,
          this.radioSystem
        );
      } else {
        if (guard.state === GUARD_STATES.CHASE) {
          guard.loseVisualContact(this.grid);
        } else {
          guard.clearVisualDetection();
        }

        // Acoustic fallback (visual pursuit always takes precedence)
        if (guard.state !== GUARD_STATES.CHASE) {
          const soundEvent = this.soundSystem.checkPerception(guard.x, guard.y);
          if (
            soundEvent &&
            guard.receiveAcousticDetection(soundEvent, this.grid, this.radioSystem)
          ) {
            this._audioAlertText = `ALERT: ${guard.id} heard noise!`;
            this._audioAlertTimer = AUDIO_ALERT_DURATION;
          }
        }
      }

      const pendingMsg = guard.consumePendingBroadcast();
      if (pendingMsg) {
        outgoingMessages.push({ sender: guard, message: pendingMsg });
      }
    }

    // Distribute sanitized radio alerts to neighboring guards within RADIO_MAX_RANGE
    for (let i = 0; i < outgoingMessages.length; i++) {
      const { sender, message } = outgoingMessages[i];
      const tile = this.grid.worldToGrid(message.location.x, message.location.y);

      if (message.type === RADIO_MESSAGE_TYPES.VISUAL) {
        this._radioBannerText = `COMMS: [${message.senderId}] "ALERT! Visual contact confirmed at (${tile.col}, ${tile.row})! Converging!"`;
      } else {
        this._radioBannerText = `COMMS: [${message.senderId}] "NOISE DETECTED: Suspicious audio near (${tile.col}, ${tile.row}). Investigating."`;
      }
      this._radioBannerTimer = Constants.RADIO_ALERT_DISPLAY_TIME;

      for (let j = 0; j < this.guards.length; j++) {
        const listener = this.guards[j];
        if (listener.id === sender.id) continue;

        const dist = Math.hypot(listener.x - sender.x, listener.y - sender.y);
        if (dist <= RADIO_MAX_RANGE) {
          listener.receiveRadioAlert(message, this.grid);
        }
      }
    }
  }

  /**
   * Renders the current frame: grid -> ripples -> radio waves -> aim guide -> cones -> paths -> projectiles -> player -> guards.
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

    // 3. Acoustic ripple rings underneath entities
    this.soundSystem.render(this.ctx);

    // 4. Inter-guard tactical radio waves
    this.radioSystem.render(this.ctx);

    // 5. Subtle rock throw aiming guide when hovering canvas with rocks available
    this._renderAimGuide();

    // 6. All guard vision cones underneath entity bodies
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderVisionCone(this.ctx);
    }

    // 7. Subtle A* path previews & last-known / noise markers
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderPath(this.ctx);
    }

    // 8. Flying / bouncing distraction rocks
    this._renderProjectiles();

    // 9. Player entity
    this.player.render(this.ctx);

    // 10. Guard bodies, state badges, and blinking radio indicators
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderBody(this.ctx);
    }
  }

  /**
   * Renders a subtle tactical aim reticle and arc line when aiming a rock throw.
   * @private
   */
  _renderAimGuide() {
    if (!this.grid || !this.player.pointerPos || this.player.rocksLeft <= 0) {
      return;
    }

    const target = this.player.computeThrowTarget(
      this.grid,
      this.player.pointerPos.x,
      this.player.pointerPos.y
    );

    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(this.player.x, this.player.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.5)';
    ctx.beginPath();
    ctx.arc(target.x, target.y, 6, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(234, 179, 8, 0.55)';
    ctx.beginPath();
    ctx.arc(target.x, target.y, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Renders active flying distraction rocks with ground shadow and arc elevation.
   * @private
   */
  _renderProjectiles() {
    if (this.projectiles.length === 0) {
      return;
    }

    const ctx = this.ctx;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      ctx.save();
      // Ground shadow
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, 4, 2.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
      ctx.fill();

      // Rock body elevated by arc height
      ctx.beginPath();
      ctx.arc(p.x, p.y - p.height, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = '#FACC15';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#0B0F19';
      ctx.stroke();
      ctx.restore();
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

  /**
   * Updates the distraction rock counter: ROCKS: [o][o][o].
   * @private
   */
  _updateHudRocks() {
    if (!this.hud.rocksEl) {
      return;
    }

    const left = this.player.rocksLeft;
    if (left === this._lastRocksLeft) {
      return;
    }
    this._lastRocksLeft = left;

    let pips = '';
    for (let i = 0; i < Constants.MAX_ROCKS; i++) {
      pips += i < left ? '[o]' : '[·]';
    }
    this.hud.rocksEl.textContent = pips;
    this.hud.rocksEl.classList.toggle('is-empty', left === 0);
  }

  /**
   * Updates the acoustic alert indicator in the HUD.
   * @private
   */
  _updateHudAlert() {
    if (!this.hud.alertEl) {
      return;
    }

    const active = this._audioAlertTimer > 0 && this._audioAlertText.length > 0;
    const text = active ? this._audioAlertText : 'AUDIO: QUIET';

    if (text !== this._lastAlertKey) {
      this.hud.alertEl.textContent = text;
      this.hud.alertEl.classList.toggle('is-alert', active);
      this._lastAlertKey = text;
    }
  }

  /**
   * Updates the Tactical Radio Comms Banner in the HUD.
   * @private
   */
  _updateHudComms() {
    if (!this.hud.commsEl) {
      return;
    }

    const active = this._radioBannerTimer > 0 && this._radioBannerText.length > 0;
    const text = active ? this._radioBannerText : COMMS_IDLE_TEXT;

    if (text !== this._lastCommsKey) {
      this.hud.commsEl.textContent = text;
      this.hud.commsEl.classList.toggle('is-active', active);
      this._lastCommsKey = text;
    }
  }
}

export default Game;
