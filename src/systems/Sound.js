import { SOUND_TYPES } from '../utils/Constants.js';

const DEFAULT_LIFETIME = 0.6;

/**
 * Manages active acoustic events, ripple expansion, fading visualization,
 * and anonymous sound perception checks.
 *
 * Architectural boundary: checkPerception() returns ONLY
 * { x, y, radius, intensity, timestamp } so listeners never learn who made the sound.
 */
export class SoundSystem {
  constructor() {
    /** @type {Array<{ id: number, x: number, y: number, maxRadius: number, currentRadius: number, type: string, intensity: number, opacity: number, lifetime: number, age: number, timestamp: number }>} */
    this.events = [];
    this._nextId = 1;
  }

  /**
   * Emits a new expanding acoustic pulse event.
   * @param {number} x World X origin
   * @param {number} y World Y origin
   * @param {number} radius Maximum hearing/ripple radius in pixels
   * @param {string} [type=SOUND_TYPES.FOOTSTEP]
   * @returns {object}
   */
  emit(x, y, radius, type = SOUND_TYPES.FOOTSTEP) {
    const timestamp =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    const intensity = type === SOUND_TYPES.ROCK ? 1.0 : 0.45;
    const lifetime = type === SOUND_TYPES.ROCK ? 0.75 : DEFAULT_LIFETIME;

    const event = {
      id: this._nextId++,
      x,
      y,
      maxRadius: Math.max(0, radius),
      currentRadius: 0,
      type,
      intensity,
      opacity: 1.0,
      lifetime,
      age: 0,
      timestamp
    };

    this.events.push(event);
    return event;
  }

  /**
   * Clears all active acoustic events.
   */
  clear() {
    this.events.length = 0;
  }

  /**
   * Expands ripple radii, fades opacity, and prunes expired events.
   * @param {number} dt Delta time in seconds
   */
  update(dt) {
    if (this.events.length === 0) {
      return;
    }

    for (let i = this.events.length - 1; i >= 0; i--) {
      const event = this.events[i];
      event.age += dt;

      if (event.age >= event.lifetime) {
        this.events.splice(i, 1);
        continue;
      }

      const progress = Math.min(1, event.age / event.lifetime);
      // Smooth ease-out expansion for crisp shockwave readability
      const eased = 1 - Math.pow(1 - progress, 2);
      event.currentRadius = event.maxRadius * eased;
      event.opacity = Math.max(0, 1 - progress);
    }
  }

  /**
   * Checks whether any active sound event is audible at (guardX, guardY).
   * Returns the loudest (and most recent on tie) anonymous sound payload, or null.
   * @param {number} guardX
   * @param {number} guardY
   * @returns {{ x: number, y: number, radius: number, intensity: number, timestamp: number }|null}
   */
  checkPerception(guardX, guardY) {
    let best = null;

    for (let i = 0; i < this.events.length; i++) {
      const event = this.events[i];
      const dx = guardX - event.x;
      const dy = guardY - event.y;
      if (dx * dx + dy * dy > event.maxRadius * event.maxRadius) {
        continue;
      }

      if (
        !best ||
        event.intensity > best.intensity ||
        (event.intensity === best.intensity &&
          (event.timestamp > best.timestamp ||
            (event.timestamp === best.timestamp && event.id > best.id)))
      ) {
        best = event;
      }
    }

    if (!best) {
      return null;
    }

    // Strictly anonymized sensory contract (no type, id, or emitter identity)
    return {
      x: best.x,
      y: best.y,
      radius: best.maxRadius,
      intensity: best.intensity,
      timestamp: best.timestamp
    };
  }

  /**
   * Renders expanding concentric acoustic ripple rings with fading opacity.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    if (this.events.length === 0) {
      return;
    }

    for (let i = 0; i < this.events.length; i++) {
      const event = this.events[i];
      const isRock = event.type === SOUND_TYPES.ROCK;
      const rgb = isRock ? '234, 179, 8' : '56, 189, 248';
      const baseAlpha = isRock ? 0.65 : 0.42;
      const alpha = baseAlpha * event.opacity;

      if (alpha <= 0.01) {
        continue;
      }

      ctx.save();

      // Primary expanding acoustic wave ring
      ctx.beginPath();
      ctx.arc(event.x, event.y, Math.max(1, event.currentRadius), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
      ctx.lineWidth = isRock ? 2.25 : 1.5;
      ctx.stroke();

      // Secondary trailing harmonic ring
      const innerRadius = event.currentRadius * 0.68;
      if (innerRadius > 4) {
        ctx.beginPath();
        ctx.arc(event.x, event.y, innerRadius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.55).toFixed(3)})`;
        ctx.lineWidth = isRock ? 1.5 : 1.0;
        ctx.stroke();
      }

      // Faint inner acoustic wash for high-energy rock impacts
      if (isRock) {
        ctx.beginPath();
        ctx.arc(event.x, event.y, Math.max(1, event.currentRadius), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${rgb}, ${(0.09 * event.opacity).toFixed(3)})`;
        ctx.fill();

        // Crisp impact origin dot
        ctx.beginPath();
        ctx.arc(event.x, event.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(253, 224, 71, ${Math.min(1, event.opacity * 1.2).toFixed(3)})`;
        ctx.fill();
      }

      ctx.restore();
    }
  }
}

export default SoundSystem;
