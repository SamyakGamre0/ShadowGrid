import {
  Constants,
  GUARD_STATES,
  GUARD_STATE_COLORS,
  SOUND_TYPES,
  RADIO_MESSAGE_TYPES,
  AI_MODES
} from '../utils/Constants.js';
import { LevelManager } from './LevelManager.js';
import { Player } from './Player.js';
import { Guard } from '../ai/Guard.js';
import { Perception } from '../ai/Perception.js';
import { SoundSystem } from '../systems/Sound.js';
import { RadioSystem } from '../systems/Radio.js';
import { BeliefMap } from '../ai/BeliefMap.js';
import { Coordinator } from '../ai/Coordinator.js';
import { ExperimentLogger } from '../systems/ExperimentLogger.js';
import { AudioFX } from '../systems/AudioFX.js';
import { Heatmap } from '../ui/Heatmap.js';
import { runAntiCheatAudit } from '../tests/AntiCheatAudit.js';

const FPS_SAMPLE_INTERVAL = 0.25; // Seconds between HUD FPS updates
const AUDIO_ALERT_DURATION = 2.2; // Seconds to flash "ALERT: G# heard noise!"
const TOAST_DURATION = 1.8; // Seconds to flash heatmap toggle notification
const COMMS_IDLE_TEXT = 'COMMS: CHANNEL CLEAR [142.85 MHz]';
const COORD_IDLE_TEXT = 'COORDINATION: PATROL DISPERSAL (STANDBY)';

/**
 * Core ShadowGrid engine loop coordinating input, simulation, perception, acoustics,
 * radio communication, Bayesian belief tracking, multi-guard coordination, rendering, and HUD updates.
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
   *   commsEl?: HTMLElement|null,
   *   heatmapEl?: HTMLElement|null,
   *   peakEl?: HTMLElement|null,
   *   entropyEl?: HTMLElement|null,
   *   toastEl?: HTMLElement|null,
   *   coordEl?: HTMLElement|null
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
      commsEl: hudElements.commsEl ?? null,
      heatmapEl: hudElements.heatmapEl ?? null,
      peakEl: hudElements.peakEl ?? null,
      entropyEl: hudElements.entropyEl ?? null,
      toastEl: hudElements.toastEl ?? null,
      coordEl: hudElements.coordEl ?? null,
      modeBtn: hudElements.modeBtn ?? null,
      roundEl: hudElements.roundEl ?? null,
      statsBtn: hudElements.statsBtn ?? null,
      roundModal: hudElements.roundModal ?? null,
      roundTitle: hudElements.roundTitle ?? null,
      roundMeta: hudElements.roundMeta ?? null,
      nextRoundBtn: hudElements.nextRoundBtn ?? null,
      statsModal: hudElements.statsModal ?? null,
      statsTotal: hudElements.statsTotal ?? null,
      statsBody: hudElements.statsBody ?? null,
      exportCsvBtn: hudElements.exportCsvBtn ?? null,
      closeStatsBtn: hudElements.closeStatsBtn ?? null,
      levelTabs: Array.isArray(hudElements.levelTabs) ? hudElements.levelTabs : [],
      auditBtn: hudElements.auditBtn ?? null,
      audioBtn: hudElements.audioBtn ?? null,
      helpBtn: hudElements.helpBtn ?? null,
      nextLevelBtn: hudElements.nextLevelBtn ?? null,
      roundSubhint: hudElements.roundSubhint ?? null,
      auditModal: hudElements.auditModal ?? null,
      auditBody: hudElements.auditBody ?? null,
      auditVerdict: hudElements.auditVerdict ?? null,
      closeAuditBtn: hudElements.closeAuditBtn ?? null,
      rerunAuditBtn: hudElements.rerunAuditBtn ?? null,
      helpModal: hudElements.helpModal ?? null,
      closeHelpBtn: hudElements.closeHelpBtn ?? null,
      snapBtn: hudElements.snapBtn ?? null
    };

    this.levelManager = new LevelManager();
    this.player = new Player();
    this.soundSystem = new SoundSystem();
    this.radioSystem = new RadioSystem();
    this.coordinator = new Coordinator();
    this.experimentLogger = new ExperimentLogger();
    this.audioFX = new AudioFX();
    /** @type {BeliefMap|null} */
    this.beliefMap = null;
    this.heatmap = new Heatmap();
    /** @type {Guard[]} */
    this.guards = [];
    /** @type {Array<{ startX: number, startY: number, targetX: number, targetY: number, x: number, y: number, height: number, elapsed: number, duration: number, bounced: boolean, bounceTimer: number }>} */
    this.projectiles = [];
    this.grid = null;
    this.level = null;
    this.currentLevelIndex = 1;
    this.extractionTile = { col: Constants.EXTRACTION_TILE.col, row: Constants.EXTRACTION_TILE.row };

    // Comparison mode & round state
    this.currentAIMode = Constants.DEFAULT_AI_MODE;
    this.roundNumber = 1;
    this.roundOver = false;
    /** @type {'CAUGHT'|'ESCAPED'|null} */
    this.roundOutcome = null;
    /** @type {string|null} */
    this.caughtByGuardId = null;
    this.statsModalOpen = false;
    this.auditModalOpen = false;
    this.helpModalOpen = false;
    this._lastAuditResult = null;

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

    // Notification toast state (e.g. heatmap / mode toggle)
    this._toastText = '';
    this._toastTimer = 0;

    // Cached HUD strings to prevent redundant DOM writes
    this._lastCoordsText = '';
    this._lastFpsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';
    this._lastRocksLeft = -1;
    this._lastAlertKey = '';
    this._lastCommsKey = '';
    this._lastHeatmapKey = '';
    this._lastPeakKey = '';
    this._lastEntropyKey = '';
    this._lastToastKey = '';
    this._lastCoordKey = '';
    this._lastModeKey = '';
    this._lastRoundKey = '';
    this._lastAudioKey = '';

    this._tick = this._tick.bind(this);
    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onFirstGesture = () => this.audioFX.unlock();
    this._onModeClick = () => this.toggleAIMode();
    this._onStatsClick = () => this.toggleStatsModal();
    this._onCloseStatsClick = () => this.toggleStatsModal(false);
    this._onAuditClick = () => this.toggleAuditModal();
    this._onCloseAuditClick = () => this.toggleAuditModal(false);
    this._onRerunAuditClick = () => this._runAndRenderAudit();
    this._onHelpClick = () => this.toggleHelpModal();
    this._onCloseHelpClick = () => this.toggleHelpModal(false);
    this._onAudioClick = () => this.toggleMute();
    this._onSnapClick = () => this.captureScreenshot();
    this._onExportCsvClick = () => {
      this.experimentLogger.exportCSV();
      this._showToast('EXPORTED: shadowgrid_experiment_data.csv');
    };
    this._onNextRoundClick = () => this.nextRound();
    this._onNextLevelClick = () => this.advanceToNextLevel();
    this._onLevelTabClicks = this.hud.levelTabs.map((tab) => {
      const idx = Number(tab.dataset.level);
      return { tab, handler: () => this.switchLevel(idx) };
    });
    this._keysBound = false;
    this._uiBound = false;
    this.player.setThrowHandler((aim) => this._handleRockThrow(aim));
    this.player.setFootstepListener(() => this.audioFX.playFootstep());
  }

  /**
   * Advances to the next facility level (1 -> 2 -> 3 -> 1).
   */
  advanceToNextLevel() {
    this.currentLevelIndex = (this.currentLevelIndex % 3) + 1;
    this.roundNumber += 1;
    this.switchLevel(this.currentLevelIndex);
  }

  /**
   * Captures the current canvas frame (including active overlays/heatmaps) as a PNG download.
   * @returns {string} The generated PNG filename
   */
  captureScreenshot() {
    const levelTag = this.level?.id ?? `level${this.currentLevelIndex}`;
    const modeTag = this.currentAIMode.toLowerCase();
    const filename = `shadowgrid_screenshot_${levelTag}_${modeTag}_${Date.now()}.png`;

    if (typeof document !== 'undefined' && typeof this.canvas.toDataURL === 'function') {
      const dataUrl = this.canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = filename;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }

    this._showToast('SCREENSHOT SAVED TO DOWNLOADS');
    return filename;
  }

  /**
   * Toggles global Web Audio SFX mute state.
   * @returns {boolean} New muted state
   */
  toggleMute() {
    const muted = this.audioFX.toggleMute();
    this._updateHudAudio();
    this._showToast(muted ? 'AUDIO: MUTED' : 'AUDIO: ENABLED');
    return muted;
  }

  /**
   * Executes the 5-test Anti-Cheat Audit suite against live game instances.
   * @private
   */
  _runAndRenderAudit() {
    this._lastAuditResult = runAntiCheatAudit({
      guards: this.guards,
      beliefMap: this.beliefMap,
      coordinator: this.coordinator,
      player: this.player,
      grid: this.grid
    });
    this._updateAuditModal();
  }

  /**
   * Toggles the in-browser Anti-Cheat Audit modal, running tests fresh on open.
   * @param {boolean} [forceState]
   * @returns {boolean}
   */
  toggleAuditModal(forceState) {
    this.auditModalOpen = typeof forceState === 'boolean' ? forceState : !this.auditModalOpen;
    if (this.auditModalOpen) {
      this.statsModalOpen = false;
      this.helpModalOpen = false;
      this.player.keys.clear();
      this._runAndRenderAudit();
      this._updateStatsModal();
      this._updateHelpModal();
    } else {
      this._updateAuditModal();
    }
    return this.auditModalOpen;
  }

  /**
   * Toggles the interactive Controls & Field Manual modal.
   * @param {boolean} [forceState]
   * @returns {boolean}
   */
  toggleHelpModal(forceState) {
    this.helpModalOpen = typeof forceState === 'boolean' ? forceState : !this.helpModalOpen;
    if (this.helpModalOpen) {
      this.statsModalOpen = false;
      this.auditModalOpen = false;
      this.player.keys.clear();
      this._updateStatsModal();
      this._updateAuditModal();
    }
    this._updateHelpModal();
    return this.helpModalOpen;
  }

  /**
   * Hot-swaps cleanly to level 1, 2, or 3, purging all prior state and caches.
   * @param {number} levelIndex
   */
  switchLevel(levelIndex) {
    if (!Number.isInteger(levelIndex) || levelIndex < 1 || levelIndex > 3) {
      return;
    }

    this.statsModalOpen = false;
    this.auditModalOpen = false;
    this.helpModalOpen = false;
    this.loadLevel(levelIndex);
    this._showToast(`LOADED: ${this.level?.name ?? `LEVEL ${levelIndex}`}`);
  }

  /**
   * Loads a level by numeric index (1-3) or string ID, instantiates guards & BeliefMap,
   * resets all dynamic systems cleanly, and refreshes the HUD.
   * @param {number|string} levelId
   */
  loadLevel(levelId) {
    const result = this.levelManager.loadLevel(levelId, this.player);
    this._activeLevelId = result.levelNumber;
    this.currentLevelIndex = result.levelNumber;
    this.level = result.level;
    this.grid = result.grid;
    this.extractionTile = { col: result.extractionTile.col, row: result.extractionTile.row };

    // Clean full state reset across all subsystems (no leaks or stale refs)
    this.soundSystem.clear();
    this.radioSystem.clear();
    this.coordinator.clear();
    if (this.beliefMap) {
      this.beliefMap.reset();
    }
    this.beliefMap = new BeliefMap(result.grid);
    this.projectiles.length = 0;
    this.player.resetInventory();
    this.player.keys.clear();
    this.player.vx = 0;
    this.player.vy = 0;
    this.roundOver = false;
    this.roundOutcome = null;
    this.caughtByGuardId = null;
    this._lastRoundEntry = null;
    this._audioAlertText = '';
    this._audioAlertTimer = 0;
    this._radioBannerText = '';
    this._radioBannerTimer = 0;

    this.guards = result.guards.map((def) => {
      const g = new Guard(def, result.grid.tileSize);
      g.setAIMode(this.currentAIMode, result.grid);
      return g;
    });

    if (this.hud.levelEl) {
      this.hud.levelEl.textContent = result.name;
    }

    this.experimentLogger.startRound();
    this._updatePerception(performance.now());
    this._resetHudCache();
    this._syncAllHud();
  }

  /**
   * Clears cached HUD keys so all readouts refresh cleanly.
   * @private
   */
  _resetHudCache() {
    this._lastCoordsText = '';
    this._lastStatusKey = '';
    this._lastGuardsKey = '';
    this._lastRocksLeft = -1;
    this._lastAlertKey = '';
    this._lastCommsKey = '';
    this._lastHeatmapKey = '';
    this._lastPeakKey = '';
    this._lastEntropyKey = '';
    this._lastToastKey = '';
    this._lastCoordKey = '';
    this._lastModeKey = '';
    this._lastRoundKey = '';
    this._lastAudioKey = '';
  }

  /**
   * Refreshes all HUD panels in one call.
   * @private
   */
  _syncAllHud() {
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();
    this._updateHudRocks();
    this._updateHudAlert();
    this._updateHudComms();
    this._updateHudBelief();
    this._updateHudCoord();
    this._updateHudMode();
    this._updateHudRound();
    this._updateHudLevelTabs();
    this._updateHudAudio();
    this._updateRoundModal();
    this._updateStatsModal();
    this._updateAuditModal();
    this._updateHelpModal();
  }

  /**
   * Highlights the active level selection tab in cyan accent.
   * @private
   */
  _updateHudLevelTabs() {
    for (let i = 0; i < this.hud.levelTabs.length; i++) {
      const tab = this.hud.levelTabs[i];
      const idx = Number(tab.dataset.level);
      tab.classList.toggle('is-active', idx === this.currentLevelIndex);
    }
  }

  /**
   * Shows a brief floating tactical toast message.
   * @param {string} message
   * @private
   */
  _showToast(message) {
    this._toastText = message;
    this._toastTimer = TOAST_DURATION;
    this._updateHudToast();
  }

  /**
   * Switches active AI mode between SMART and SIMPLE and updates all guards immediately.
   * @param {string} mode
   */
  setAIMode(mode) {
    if (mode !== AI_MODES.SMART && mode !== AI_MODES.SIMPLE) {
      return;
    }

    this.currentAIMode = mode;
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].setAIMode(mode, this.grid);
    }

    if (mode === AI_MODES.SIMPLE) {
      this.coordinator.clear();
      this.beliefMap?.reset();
      this.soundSystem.clear();
      this.radioSystem.clear();
      this._audioAlertText = '';
      this._audioAlertTimer = 0;
      this._radioBannerText = '';
      this._radioBannerTimer = 0;
    }

    this._showToast(
      mode === AI_MODES.SMART ? 'AI MODE: SMART (ADVANCED)' : 'AI MODE: SIMPLE (NAIVE)'
    );
    this._syncAllHud();
  }

  /**
   * Toggles between SMART and SIMPLE AI modes.
   * @returns {string} New active mode
   */
  toggleAIMode() {
    const next = this.currentAIMode === AI_MODES.SMART ? AI_MODES.SIMPLE : AI_MODES.SMART;
    this.setAIMode(next);
    return next;
  }

  /**
   * Toggles the Experiment Telemetry Stats modal overlay.
   * @param {boolean} [forceState]
   * @returns {boolean} New modal open state
   */
  toggleStatsModal(forceState) {
    this.statsModalOpen = typeof forceState === 'boolean' ? forceState : !this.statsModalOpen;
    if (this.statsModalOpen) {
      this.auditModalOpen = false;
      this.helpModalOpen = false;
      this.player.keys.clear();
      this._updateAuditModal();
      this._updateHelpModal();
    }
    this._updateStatsModal();
    return this.statsModalOpen;
  }

  /**
   * Ends the current round, logs telemetry, plays SFX, and displays the Round Over dialog.
   * @param {'CAUGHT'|'ESCAPED'} outcome
   * @param {string|null} guardId
   * @private
   */
  _triggerRoundOver(outcome, guardId = null) {
    if (this.roundOver) {
      return;
    }

    this.roundOver = true;
    this.roundOutcome = outcome;
    this.caughtByGuardId = guardId;
    this.player.keys.clear();
    this.player.vx = 0;
    this.player.vy = 0;

    if (outcome === 'ESCAPED') {
      this.audioFX.playVictory();
    } else {
      this.audioFX.playCaughtBuzzer();
    }

    this._lastRoundEntry = this.experimentLogger.endRound(outcome, this.currentAIMode);
    this._updateRoundModal();
    if (this.statsModalOpen) {
      this._updateStatsModal();
    }
  }

  /**
   * Advances to the next round, resetting player, guards, belief, acoustics, and radio.
   */
  nextRound() {
    if (!this._activeLevelId) {
      return;
    }
    this.roundNumber += 1;
    this._lastRoundEntry = null;
    this.loadLevel(this._activeLevelId);
  }

  /**
   * Handles global tactical overlay & comparison mode shortcuts.
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeyDown(event) {
    this.audioFX.unlock();

    if (event.repeat) {
      return;
    }

    if (event.code === 'KeyH') {
      const enabled = this.heatmap.toggle();
      this._showToast(`HEATMAP OVERLAY: [${enabled ? 'ON' : 'OFF'}]`);
      this._updateHudBelief();
      return;
    }

    if (event.code === 'KeyM') {
      this.toggleAIMode();
      return;
    }

    if (event.code === 'KeyO') {
      this.toggleMute();
      return;
    }

    if (event.code === 'KeyU') {
      this.toggleAuditModal();
      return;
    }

    if (event.code === 'KeyP') {
      this.captureScreenshot();
      return;
    }

    if (event.code === 'Slash' || event.key === '?') {
      event.preventDefault();
      this.toggleHelpModal();
      return;
    }

    if (event.code === 'KeyT') {
      this.toggleStatsModal();
      return;
    }

    if (event.code === 'Escape') {
      if (this.statsModalOpen) this.toggleStatsModal(false);
      if (this.auditModalOpen) this.toggleAuditModal(false);
      if (this.helpModalOpen) this.toggleHelpModal(false);
      return;
    }

    if (event.code === 'Digit1') {
      this.switchLevel(1);
      return;
    }

    if (event.code === 'Digit2') {
      this.switchLevel(2);
      return;
    }

    if (event.code === 'Digit3') {
      this.switchLevel(3);
      return;
    }

    const overlayOpen = this.statsModalOpen || this.auditModalOpen || this.helpModalOpen;

    if (event.code === 'KeyN' && this.roundOver && this.roundOutcome === 'ESCAPED' && !overlayOpen) {
      event.preventDefault();
      this.advanceToNextLevel();
      return;
    }

    if (event.code === 'Space' && this.roundOver && !overlayOpen) {
      event.preventDefault();
      this.nextRound();
    }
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
    if (!this._keysBound && typeof window !== 'undefined') {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('mousedown', this._onFirstGesture, { once: true });
      this._keysBound = true;
    }

    if (!this._uiBound) {
      this.hud.modeBtn?.addEventListener('click', this._onModeClick);
      this.hud.statsBtn?.addEventListener('click', this._onStatsClick);
      this.hud.closeStatsBtn?.addEventListener('click', this._onCloseStatsClick);
      this.hud.auditBtn?.addEventListener('click', this._onAuditClick);
      this.hud.closeAuditBtn?.addEventListener('click', this._onCloseAuditClick);
      this.hud.rerunAuditBtn?.addEventListener('click', this._onRerunAuditClick);
      this.hud.helpBtn?.addEventListener('click', this._onHelpClick);
      this.hud.closeHelpBtn?.addEventListener('click', this._onCloseHelpClick);
      this.hud.audioBtn?.addEventListener('click', this._onAudioClick);
      this.hud.snapBtn?.addEventListener('click', this._onSnapClick);
      this.hud.exportCsvBtn?.addEventListener('click', this._onExportCsvClick);
      this.hud.nextRoundBtn?.addEventListener('click', this._onNextRoundClick);
      this.hud.nextLevelBtn?.addEventListener('click', this._onNextLevelClick);
      for (let i = 0; i < this._onLevelTabClicks.length; i++) {
        this._onLevelTabClicks[i].tab.addEventListener('click', this._onLevelTabClicks[i].handler);
      }
      this._uiBound = true;
    }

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
    if (this._keysBound && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('mousedown', this._onFirstGesture);
      this._keysBound = false;
    }
    if (this._uiBound) {
      this.hud.modeBtn?.removeEventListener('click', this._onModeClick);
      this.hud.statsBtn?.removeEventListener('click', this._onStatsClick);
      this.hud.closeStatsBtn?.removeEventListener('click', this._onCloseStatsClick);
      this.hud.auditBtn?.removeEventListener('click', this._onAuditClick);
      this.hud.closeAuditBtn?.removeEventListener('click', this._onCloseAuditClick);
      this.hud.rerunAuditBtn?.removeEventListener('click', this._onRerunAuditClick);
      this.hud.helpBtn?.removeEventListener('click', this._onHelpClick);
      this.hud.closeHelpBtn?.removeEventListener('click', this._onCloseHelpClick);
      this.hud.audioBtn?.removeEventListener('click', this._onAudioClick);
      this.hud.snapBtn?.removeEventListener('click', this._onSnapClick);
      this.hud.exportCsvBtn?.removeEventListener('click', this._onExportCsvClick);
      this.hud.nextRoundBtn?.removeEventListener('click', this._onNextRoundClick);
      this.hud.nextLevelBtn?.removeEventListener('click', this._onNextLevelClick);
      for (let i = 0; i < this._onLevelTabClicks.length; i++) {
        this._onLevelTabClicks[i].tab.removeEventListener('click', this._onLevelTabClicks[i].handler);
      }
      this._uiBound = false;
    }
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
    const isPaused =
      this.roundOver || this.statsModalOpen || this.auditModalOpen || this.helpModalOpen;
    const isSmart = this.currentAIMode === AI_MODES.SMART;

    if (!isPaused) {
      // 1. Input
      this.player.processInput();

      // 2. Update, Collision Resolution, Projectiles, Acoustics, Radio & Guard FSM
      if (this.grid) {
        this.player.update(dt, this.grid, isSmart ? this.soundSystem : null);
        this._updateProjectiles(dt);
        this.soundSystem.update(dt);
        this.radioSystem.update(dt);

        for (let i = 0; i < this.guards.length; i++) {
          const guard = this.guards[i];
          guard.update(dt, this.grid);

          if (isSmart && guard.consumeSectorCleared()) {
            const reassigned =
              this.beliefMap &&
              this.coordinator.requestNextSector(guard, this.guards, this.beliefMap, this.grid);
            if (!reassigned) {
              this.coordinator.releaseAssignment(guard.id);
              guard.finishSearch(this.grid);
            }
          }
        }

        // 3. Perception (visual priority, then anonymous acoustic/radio in SMART mode)
        this._updatePerception(timestamp);

        // 4. Bayesian Belief Map & Coordination (SMART mode only)
        if (isSmart && this.beliefMap) {
          const visionPolygons = this.guards.map((guard) => ({
            x: guard.x,
            y: guard.y,
            polygon: guard.visionPolygon
          }));
          this.beliefMap.update(dt, visionPolygons);

          if (this.coordinator.tick(dt)) {
            this.coordinator.assignSearchRoles(this.guards, this.beliefMap, this.grid);
          }
        }

        // 5. Win / Loss round conditions
        this._checkRoundConditions();
      }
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

    if (this._toastTimer > 0) {
      this._toastTimer = Math.max(0, this._toastTimer - rawDt);
      if (this._toastTimer === 0) {
        this._toastText = '';
      }
    }

    // 6. Render
    this._render();

    // 7. HUD update
    this._updateFps(rawDt);
    this._updateHudCoords();
    this._updateHudStatus();
    this._updateHudGuards();
    this._updateHudRocks();
    this._updateHudAlert();
    this._updateHudComms();
    this._updateHudBelief();
    this._updateHudCoord();
    this._updateHudToast();

    this._rafId = window.requestAnimationFrame(this._tick);
  }

  /**
   * Checks CAUGHT (guard collision) and ESCAPED (extraction tile) conditions.
   * @private
   */
  _checkRoundConditions() {
    if (this.roundOver || !this.grid) {
      return;
    }

    const catchDist = this.player.radius + Constants.GUARD_RADIUS;
    for (let i = 0; i < this.guards.length; i++) {
      const guard = this.guards[i];
      if (Math.hypot(this.player.x - guard.x, this.player.y - guard.y) < catchDist) {
        this._triggerRoundOver('CAUGHT', guard.id);
        return;
      }
    }

    const playerTile = this.grid.worldToGrid(this.player.x, this.player.y);
    const goal = this.extractionTile;
    if (playerTile.col === goal.col && playerTile.row === goal.row) {
      this._triggerRoundOver('ESCAPED', null);
    }
  }

  /**
   * Launches a distraction rock projectile from the player toward the aimed coordinate.
   * @param {{ x: number, y: number }|null} aim
   * @private
   */
  _handleRockThrow(aim) {
    if (!this.grid || this.roundOver || this.statsModalOpen || this.auditModalOpen || this.helpModalOpen) {
      return;
    }

    const trajectory = this.player.throwRock(this.grid, aim?.x ?? null, aim?.y ?? null);
    if (!trajectory) {
      return;
    }

    this.audioFX.playRockThrow();
    this.experimentLogger.recordRockUsed();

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
          this.audioFX.playRockImpact();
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
    const isSmart = this.currentAIMode === AI_MODES.SMART;
    const targetX = this.player.x;
    const targetY = this.player.y;
    const outgoingMessages = [];
    let shouldCoordinate = false;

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
        const wasChasing = guard.state === GUARD_STATES.CHASE;
        if (isSmart) {
          this.coordinator.releaseAssignment(guard.id);
        }
        guard.receiveVisualDetection(
          {
            x: targetX,
            y: targetY,
            timestamp
          },
          this.grid,
          isSmart ? this.radioSystem : null
        );
        if (!wasChasing && guard.state === GUARD_STATES.CHASE) {
          this.audioFX.playAlertStinger();
        }
      } else {
        if (guard.state === GUARD_STATES.CHASE) {
          guard.loseVisualContact(this.grid);
          // Seed Bayesian belief prior strictly in SMART mode
          if (isSmart && this.beliefMap && guard.lastKnownPlayerPos) {
            const lostTile = this.grid.worldToGrid(
              guard.lastKnownPlayerPos.x,
              guard.lastKnownPlayerPos.y
            );
            this.beliefMap.seedObservation(lostTile.col, lostTile.row, 1.0);
            shouldCoordinate = true;
          }
        } else {
          guard.clearVisualDetection();
        }

        // Acoustic fallback (SMART mode only; visual pursuit always takes precedence)
        if (isSmart && guard.state !== GUARD_STATES.CHASE) {
          const soundEvent = this.soundSystem.checkPerception(guard.x, guard.y);
          if (
            soundEvent &&
            guard.receiveAcousticDetection(soundEvent, this.grid, this.radioSystem)
          ) {
            this._audioAlertText = `ALERT: ${guard.id} heard noise!`;
            this._audioAlertTimer = AUDIO_ALERT_DURATION;

            if (this.beliefMap) {
              const soundTile = this.grid.worldToGrid(soundEvent.x, soundEvent.y);
              const boost = soundEvent.intensity >= 0.8 ? 0.85 : 0.45;
              this.beliefMap.seedAcousticObservation(soundTile.col, soundTile.row, boost);
              shouldCoordinate = true;
            }
          }
        }
      }

      if (isSmart) {
        const pendingMsg = guard.consumePendingBroadcast();
        if (pendingMsg) {
          outgoingMessages.push({ sender: guard, message: pendingMsg });
        }
      } else {
        guard.consumePendingBroadcast();
      }
    }

    if (!isSmart) {
      return;
    }

    // Distribute sanitized radio alerts to neighboring guards within RADIO_MAX_RANGE
    if (outgoingMessages.length > 0) {
      this.audioFX.playRadioChirp();
    }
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
        if (dist <= RADIO_MAX_RANGE && listener.receiveRadioAlert(message, this.grid)) {
          shouldCoordinate = true;
        }
      }
    }

    // Immediately coordinate search roles when visual contact breaks or alerts fire
    if (shouldCoordinate && this.beliefMap && this.beliefMap.active) {
      this.coordinator.assignSearchRoles(this.guards, this.beliefMap, this.grid);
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

    // 2. Bayesian suspicion heatmap & tactical coordination overlay (toggled with H)
    if (this.currentAIMode === AI_MODES.SMART && this.beliefMap) {
      this.heatmap.render(
        this.ctx,
        this.beliefMap,
        this.grid.tileSize,
        this.coordinator,
        this.guards
      );
    }

    // 2b. Glowing tactical extraction point pad
    this._renderExtractionObjective();

    // 3. Subtle active-tile highlight under the player
    const { col, row } = this.grid.worldToGrid(this.player.x, this.player.y);
    if (this.grid.isInBounds(col, row) && this.grid.isWalkable(col, row)) {
      const ts = this.grid.tileSize;
      this.ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      this.ctx.fillRect(col * ts + 1, row * ts + 1, ts - 2, ts - 2);
      this.ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
      this.ctx.lineWidth = 1;
      this.ctx.strokeRect(col * ts + 0.5, row * ts + 0.5, ts - 1, ts - 1);
    }

    // 4. Acoustic ripple rings underneath entities
    this.soundSystem.render(this.ctx);

    // 5. Inter-guard tactical radio waves
    this.radioSystem.render(this.ctx);

    // 6. Subtle rock throw aiming guide when hovering canvas with rocks available
    this._renderAimGuide();

    // 7. All guard vision cones underneath entity bodies
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderVisionCone(this.ctx);
    }

    // 8. Subtle A* path previews & last-known / noise markers
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderPath(this.ctx);
    }

    // 9. Flying / bouncing distraction rocks
    this._renderProjectiles();

    // 10. Player entity
    this.player.render(this.ctx);

    // 11. Guard bodies, state badges, and blinking radio indicators
    for (let i = 0; i < this.guards.length; i++) {
      this.guards[i].renderBody(this.ctx);
    }
  }

  /**
   * Renders the glowing neon emerald extraction objective pad and label.
   * @private
   */
  _renderExtractionObjective() {
    if (!this.grid) {
      return;
    }

    const { col, row } = this.extractionTile;
    const ts = this.grid.tileSize;
    const x = col * ts;
    const y = row * ts;
    const cx = x + ts * 0.5;
    const cy = y + ts * 0.5;
    const timeSec =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now() / 1000
        : 0;
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.5);

    const ctx = this.ctx;
    ctx.save();

    // Soft pulsing emerald glow wash
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, ts * 1.15);
    grad.addColorStop(0, `rgba(34, 197, 94, ${(0.28 + 0.2 * pulse).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(34, 197, 94, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - ts * 0.7, y - ts * 0.7, ts * 2.4, ts * 2.4);

    // Extraction pad base
    ctx.fillStyle = 'rgba(34, 197, 94, 0.22)';
    ctx.fillRect(x + 2, y + 2, ts - 4, ts - 4);

    // Corner brackets
    const p = 3;
    const t = 7;
    ctx.strokeStyle = Constants.COLORS.OBJECTIVE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x + p, y + p + t); ctx.lineTo(x + p, y + p); ctx.lineTo(x + p + t, y + p);
    ctx.moveTo(x + ts - p - t, y + p); ctx.lineTo(x + ts - p, y + p); ctx.lineTo(x + ts - p, y + p + t);
    ctx.moveTo(x + p, y + ts - p - t); ctx.lineTo(x + p, y + ts - p); ctx.lineTo(x + p + t, y + ts - p);
    ctx.moveTo(x + ts - p - t, y + ts - p); ctx.lineTo(x + ts - p, y + ts - p); ctx.lineTo(x + ts - p, y + ts - p - t);
    ctx.stroke();

    // Inner animated diamond
    const r = 6 + pulse * 2.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fillStyle = `rgba(74, 222, 128, ${(0.45 + 0.35 * pulse).toFixed(3)})`;
    ctx.fill();
    ctx.strokeStyle = '#DCFCE7';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Crisp EXTRACTION POINT label clamped cleanly inside canvas
    const label = 'EXTRACTION POINT';
    ctx.font = 'bold 8px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    const tw = ctx.measureText(label).width;
    const bw = tw + 8;
    const bh = 12;
    const bx = Math.max(2, Math.min(this.canvas.width - bw - 2, cx - bw * 0.5));
    const by = y - bh - 4;

    ctx.fillStyle = 'rgba(8, 11, 16, 0.9)';
    ctx.strokeStyle = Constants.COLORS.OBJECTIVE;
    ctx.lineWidth = 1;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = '#4ADE80';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw * 0.5, by + bh * 0.5 + 0.5);

    ctx.restore();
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

  /**
   * Updates Heatmap status, Peak Belief tile, and normalized Entropy telemetry in the HUD.
   * @private
   */
  _updateHudBelief() {
    if (this.hud.heatmapEl) {
      const on = this.heatmap.visible;
      const hmText = `[H] HEATMAP: ${on ? 'ON' : 'OFF'}`;
      if (hmText !== this._lastHeatmapKey) {
        this.hud.heatmapEl.textContent = hmText;
        this.hud.heatmapEl.classList.toggle('is-on', on);
        this._lastHeatmapKey = hmText;
      }
    }

    if (this.hud.peakEl) {
      const peak = this.beliefMap ? this.beliefMap.getPeakCell() : { col: -1, row: -1, probability: 0 };
      const peakText =
        this.beliefMap && this.beliefMap.active && peak.col >= 0
          ? `PEAK BELIEF: (${peak.col}, ${peak.row}) [P: ${Math.max(1, Math.round(peak.probability * 100))}%]`
          : 'PEAK BELIEF: N/A';

      if (peakText !== this._lastPeakKey) {
        this.hud.peakEl.textContent = peakText;
        this.hud.peakEl.classList.toggle('is-active', this.beliefMap?.active ?? false);
        this._lastPeakKey = peakText;
      }
    }

    if (this.hud.entropyEl) {
      const entropyText =
        this.beliefMap && this.beliefMap.active
          ? `ENTROPY: ${this.beliefMap.getEntropy().toFixed(2)}`
          : 'ENTROPY: —';

      if (entropyText !== this._lastEntropyKey) {
        this.hud.entropyEl.textContent = entropyText;
        this._lastEntropyKey = entropyText;
      }
    }
  }

  /**
   * Updates the Tactical Coordination Monitor readout in the HUD.
   * @private
   */
  _updateHudCoord() {
    if (!this.hud.coordEl) {
      return;
    }

    const active = this.coordinator.getActiveAssignments();
    let text = COORD_IDLE_TEXT;

    if (active.length > 0) {
      const roleName = (role) => {
        if (role === 'PEAK') return 'Peak';
        if (role === 'CHOKEPOINT') return 'Chokepoint';
        if (role === 'SWEEPER') return 'Sweeper';
        return role;
      };
      const parts = active.map((a) => `${a.guardId}->${roleName(a.role)} [${a.col},${a.row}]`);
      text = `COORDINATION: ${parts.join(' | ')}`;
    }

    if (text !== this._lastCoordKey) {
      this.hud.coordEl.textContent = text;
      this.hud.coordEl.classList.toggle('is-active', active.length > 0);
      this._lastCoordKey = text;
    }
  }

  /**
   * Updates the AI Mode toggle badge in the HUD.
   * @private
   */
  _updateHudMode() {
    if (!this.hud.modeBtn) {
      return;
    }

    const isSmart = this.currentAIMode === AI_MODES.SMART;
    const text = isSmart
      ? '[M] AI MODE: SMART (ADVANCED)'
      : '[M] AI MODE: SIMPLE (NAIVE)';

    if (text !== this._lastModeKey) {
      this.hud.modeBtn.textContent = text;
      this.hud.modeBtn.classList.toggle('is-smart', isSmart);
      this.hud.modeBtn.classList.toggle('is-simple', !isSmart);
      this._lastModeKey = text;
    }
  }

  /**
   * Updates the Round counter badge.
   * @private
   */
  _updateHudRound() {
    if (!this.hud.roundEl) {
      return;
    }

    const text = `ROUND: #${this.roundNumber}`;
    if (text !== this._lastRoundKey) {
      this.hud.roundEl.textContent = text;
      this._lastRoundKey = text;
    }
  }

  /**
   * Synchronizes the Round Over / Mission Success dialog overlay.
   * @private
   */
  _updateRoundModal() {
    const modal = this.hud.roundModal;
    if (!modal) {
      return;
    }

    modal.classList.toggle('is-visible', this.roundOver);
    modal.classList.toggle('is-caught', this.roundOutcome === 'CAUGHT');
    modal.classList.toggle('is-escaped', this.roundOutcome === 'ESCAPED');

    if (!this.roundOver) {
      return;
    }

    if (this.hud.roundTitle) {
      if (this.roundOutcome === 'CAUGHT') {
        this.hud.roundTitle.textContent = `ELIMINATED / CAUGHT by [${this.caughtByGuardId ?? 'GUARD'}]`;
      } else if (this.currentLevelIndex >= 3) {
        this.hud.roundTitle.textContent = 'MISSION SUCCESSFUL / ALL SITES INFILTRATED!';
      } else {
        this.hud.roundTitle.textContent = 'MISSION SUCCESSFUL / EXTRACTION CONFIRMED';
      }
    }

    if (this.hud.roundMeta) {
      const entry = this._lastRoundEntry;
      if (entry) {
        this.hud.roundMeta.textContent =
          `Round #${entry.round} · Mode: ${entry.mode} AI · Time: ${entry.durationSeconds}s · Rocks Used: ${entry.rocksUsed}`;
      } else {
        this.hud.roundMeta.textContent = `Round #${this.roundNumber} · Mode: ${this.currentAIMode} AI`;
      }
    }

    if (this.hud.nextLevelBtn) {
      const escaped = this.roundOutcome === 'ESCAPED';
      this.hud.nextLevelBtn.style.display = escaped ? 'inline-block' : 'none';
      this.hud.nextLevelBtn.textContent =
        this.currentLevelIndex >= 3
          ? '[N] LOOP TO SITE ALPHA'
          : '[N] ADVANCE TO NEXT LEVEL';
    }

    if (this.hud.nextRoundBtn) {
      this.hud.nextRoundBtn.textContent =
        this.roundOutcome === 'ESCAPED' ? '[SPACE] REPLAY LEVEL' : '[ NEXT ROUND ]';
    }

    if (this.hud.roundSubhint) {
      if (this.roundOutcome === 'CAUGHT') {
        this.hud.roundSubhint.textContent = 'Press SPACE or Click to Replay Current Level';
      } else if (this.currentLevelIndex >= 3) {
        this.hud.roundSubhint.textContent =
          'ALL SITES INFILTRATED! PRESS [N] TO LOOP TO SITE ALPHA · [SPACE] TO REPLAY';
      } else {
        this.hud.roundSubhint.textContent =
          'PRESS [N] OR CLICK TO ADVANCE TO NEXT LEVEL · PRESS [SPACE] TO REPLAY';
      }
    }
  }

  /**
   * Updates the global audio mute button label.
   * @private
   */
  _updateHudAudio() {
    if (!this.hud.audioBtn) {
      return;
    }

    const muted = this.audioFX.muted;
    const text = muted ? '[O] AUDIO: MUTED' : '[O] AUDIO: ON';
    if (text !== this._lastAudioKey) {
      this.hud.audioBtn.textContent = text;
      this.hud.audioBtn.classList.toggle('is-muted', muted);
      this._lastAudioKey = text;
    }
  }

  /**
   * Synchronizes the Anti-Cheat Architectural Compliance Audit modal.
   * @private
   */
  _updateAuditModal() {
    const modal = this.hud.auditModal;
    if (!modal) {
      return;
    }

    modal.classList.toggle('is-visible', this.auditModalOpen);
    if (!this.auditModalOpen || !this._lastAuditResult) {
      return;
    }

    const { allPassed, results, verdict } = this._lastAuditResult;
    if (this.hud.auditBody) {
      this.hud.auditBody.innerHTML = results
        .map(
          (r) => `
          <tr>
            <td class="audit-id">${r.id}</td>
            <td>
              <div class="audit-name">${r.name}</div>
              <div class="audit-detail">${r.detail}</div>
            </td>
            <td class="audit-ms">${r.durationMs.toFixed(2)} ms</td>
            <td><span class="audit-badge ${r.passed ? 'is-pass' : 'is-fail'}">[${r.passed ? 'PASS' : 'FAIL'}]</span></td>
          </tr>`
        )
        .join('');
    }

    if (this.hud.auditVerdict) {
      this.hud.auditVerdict.textContent = verdict;
      this.hud.auditVerdict.classList.toggle('is-pass', allPassed);
      this.hud.auditVerdict.classList.toggle('is-fail', !allPassed);
    }
  }

  /**
   * Synchronizes the interactive Help / Field Manual modal.
   * @private
   */
  _updateHelpModal() {
    if (this.hud.helpModal) {
      this.hud.helpModal.classList.toggle('is-visible', this.helpModalOpen);
    }
  }

  /**
   * Synchronizes the Experiment Telemetry Stats modal table.
   * @private
   */
  _updateStatsModal() {
    const modal = this.hud.statsModal;
    if (!modal) {
      return;
    }

    modal.classList.toggle('is-visible', this.statsModalOpen);
    if (!this.statsModalOpen) {
      return;
    }

    const stats = this.experimentLogger.getStatistics();
    if (this.hud.statsTotal) {
      this.hud.statsTotal.textContent = `TOTAL ROUNDS PLAYED: ${stats.totalRounds}`;
    }

    if (this.hud.statsBody) {
      const fmtSec = (v) => (v === null ? '—' : `${v.toFixed(1)}s`);
      this.hud.statsBody.innerHTML = `
        <tr>
          <td>Rounds Played</td>
          <td>${stats.simpleRounds}</td>
          <td>${stats.smartRounds}</td>
        </tr>
        <tr>
          <td>Catch Rate %</td>
          <td>${stats.simpleCatchRate}%</td>
          <td>${stats.smartCatchRate}%</td>
        </tr>
        <tr>
          <td>Avg. Time to Catch</td>
          <td>${fmtSec(stats.simpleAvgTimeToCatch)}</td>
          <td>${fmtSec(stats.smartAvgTimeToCatch)}</td>
        </tr>
        <tr>
          <td>Avg. Round Duration</td>
          <td>${stats.simpleRounds > 0 ? `${stats.simpleAvgTime.toFixed(1)}s` : '—'}</td>
          <td>${stats.smartRounds > 0 ? `${stats.smartAvgTime.toFixed(1)}s` : '—'}</td>
        </tr>
      `;
    }
  }

  /**
   * Displays brief floating overlay toast notifications (e.g. heatmap toggle).
   * @private
   */
  _updateHudToast() {
    if (!this.hud.toastEl) {
      return;
    }

    const active = this._toastTimer > 0 && this._toastText.length > 0;
    const key = active ? this._toastText : '';
    if (key !== this._lastToastKey) {
      this.hud.toastEl.textContent = key;
      this.hud.toastEl.classList.toggle('is-visible', active);
      this._lastToastKey = key;
    }
  }
}

export default Game;
