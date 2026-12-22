import { Constants } from '../utils/Constants.js';

const MAX_HISTORY_ITEMS = 4;

/**
 * Event-driven inter-guard radio communication broker.
 * Sanitizes payloads to strictly primitive coordinates and prevents alert storms
 * via a spatial/temporal deduplication cache.
 */
export class RadioSystem {
  constructor() {
    /** @type {Array<{ x: number, y: number, currentRadius: number, maxRadius: number, opacity: number, alive: boolean }>} */
    this.activeWaves = [];
    /** @type {Array<Readonly<{ id: string, senderId: string, senderName: string, type: string, location: Readonly<{ x: number, y: number }>, timestamp: number }>>} */
    this.messageHistory = [];
    /** @type {Array<{ type: string, tileCol: number, tileRow: number, simTime: number }>} */
    this.recentAlerts = [];

    this._simTime = 0;
    this._nextMsgSeq = 1;
  }

  /**
   * Clears all active waves, history, and throttling state.
   */
  clear() {
    this.activeWaves.length = 0;
    this.messageHistory.length = 0;
    this.recentAlerts.length = 0;
    this._simTime = 0;
  }

  /**
   * Broadcasts a sanitized observation alert from a guard.
   * Discards near-duplicate alerts (same type within 1 tile inside 3 seconds).
   * @param {{ id: string, name: string, x: number, y: number }} senderGuard
   * @param {string} type One of RADIO_MESSAGE_TYPES
   * @param {{ x: number, y: number }} location
   * @returns {Readonly<{ id: string, senderId: string, senderName: string, type: string, location: Readonly<{ x: number, y: number }>, timestamp: number }>|null}
   */
  broadcast(senderGuard, type, location) {
    if (!senderGuard || !type || !location) {
      return null;
    }

    const ts = Constants.TILE_SIZE;
    const tileCol = Math.floor(location.x / ts);
    const tileRow = Math.floor(location.y / ts);

    // Deduplicate identical alert type near the same tile within the dedup window
    for (let i = 0; i < this.recentAlerts.length; i++) {
      const alert = this.recentAlerts[i];
      if (alert.type !== type) continue;
      if (this._simTime - alert.simTime > Constants.RADIO_DEDUP_WINDOW) continue;
      const tileDist = Math.abs(alert.tileCol - tileCol) + Math.abs(alert.tileRow - tileRow);
      if (tileDist <= 1) {
        return null;
      }
    }

    const now =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    // Visual broadcast wave expanding outward from caller
    this.activeWaves.push({
      x: senderGuard.x,
      y: senderGuard.y,
      currentRadius: 4,
      maxRadius: Constants.RADIO_MAX_RANGE,
      opacity: 1.0,
      alive: true
    });

    // Strictly sanitized, immutable message payload (primitive coords only)
    const message = Object.freeze({
      id: `MSG_${Date.now()}_${this._nextMsgSeq++}`,
      senderId: senderGuard.id,
      senderName: senderGuard.name,
      type,
      location: Object.freeze({ x: location.x, y: location.y }),
      timestamp: now
    });

    this.messageHistory.push(message);
    if (this.messageHistory.length > MAX_HISTORY_ITEMS) {
      this.messageHistory.shift();
    }

    this.recentAlerts.push({
      type,
      tileCol,
      tileRow,
      simTime: this._simTime
    });

    return message;
  }

  /**
   * Expands active broadcast waves and purges expired alerts from the throttling cache.
   * @param {number} dt Delta time in seconds
   */
  update(dt) {
    this._simTime += dt;

    for (let i = this.activeWaves.length - 1; i >= 0; i--) {
      const wave = this.activeWaves[i];
      wave.currentRadius += Constants.RADIO_WAVE_SPEED * dt;

      if (wave.currentRadius >= wave.maxRadius) {
        wave.alive = false;
        this.activeWaves.splice(i, 1);
        continue;
      }

      const progress = wave.currentRadius / wave.maxRadius;
      wave.opacity = Math.max(0, 1 - progress);
    }

    const cutoff = this._simTime - Constants.RADIO_DEDUP_WINDOW;
    for (let i = this.recentAlerts.length - 1; i >= 0; i--) {
      if (this.recentAlerts[i].simTime < cutoff) {
        this.recentAlerts.splice(i, 1);
      }
    }
  }

  /**
   * Renders expanding tactical green radio broadcast waves with origin pulse dot.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    if (this.activeWaves.length === 0) {
      return;
    }

    for (let i = 0; i < this.activeWaves.length; i++) {
      const wave = this.activeWaves[i];
      const alpha = 0.55 * wave.opacity;
      if (alpha <= 0.01) continue;

      ctx.save();

      // Primary tactical green radio ring
      ctx.beginPath();
      ctx.arc(wave.x, wave.y, wave.currentRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(34, 197, 94, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.stroke();

      // Inner harmonic ring
      const innerR = wave.currentRadius * 0.82;
      if (innerR > 12) {
        ctx.beginPath();
        ctx.arc(wave.x, wave.y, innerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(74, 222, 128, ${(alpha * 0.45).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
        ctx.stroke();
      }

      // Faint radio transmitter pulse at origin
      if (wave.opacity > 0.35) {
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(wave.x, wave.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(74, 222, 128, ${((wave.opacity - 0.35) * 1.1).toFixed(3)})`;
        ctx.fill();
      }

      ctx.restore();
    }
  }
}

export { RadioSystem as Radio };
export default RadioSystem;
