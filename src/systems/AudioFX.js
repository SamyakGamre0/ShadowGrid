/**
 * Zero-dependency Web Audio API synthesizer for ShadowGrid tactical sound effects.
 * Lazily unlocks AudioContext on the first user gesture to satisfy browser autoplay rules.
 */
export class AudioFX {
  constructor() {
    /** @type {AudioContext|null} */
    this._ctx = null;
    /** @type {GainNode|null} */
    this._masterGain = null;
    this.muted = false;
  }

  /**
   * Ensures AudioContext exists and attempts to resume it if suspended.
   * Safe no-op in headless/non-browser environments.
   * @returns {AudioContext|null}
   */
  unlock() {
    if (typeof window === 'undefined') {
      return null;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }

    if (!this._ctx) {
      try {
        this._ctx = new AudioCtx();
        this._masterGain = this._ctx.createGain();
        this._masterGain.gain.value = this.muted ? 0 : 0.35;
        this._masterGain.connect(this._ctx.destination);
      } catch {
        return null;
      }
    }

    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }

    return this._ctx;
  }

  /**
   * Flips mute state and updates master gain immediately.
   * @returns {boolean} New muted state
   */
  toggleMute() {
    this.muted = !this.muted;
    if (this._masterGain && this._ctx) {
      const now = this._ctx.currentTime;
      this._masterGain.gain.setValueAtTime(this.muted ? 0 : 0.35, now);
    }
    return this.muted;
  }

  /**
   * Prepares an AudioContext if not muted and unlocked.
   * @returns {{ ctx: AudioContext, dest: AudioNode, now: number }|null}
   * @private
   */
  _ready() {
    if (this.muted) {
      return null;
    }
    const ctx = this.unlock();
    if (!ctx || !this._masterGain) {
      return null;
    }
    return { ctx, dest: this._masterGain, now: ctx.currentTime };
  }

  /**
   * Short (0.04s) low-pass filtered footstep click/thud (120 Hz -> 40 Hz).
   */
  playFootstep() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(40, now + 0.04);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(320, now);

    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * Ascending air whoosh (200 Hz -> 500 Hz, 0.15s) when throwing a distraction rock.
   */
  playRockThrow() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(200, now);
    osc.frequency.exponentialRampToValueAtTime(500, now + 0.15);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(450, now);
    filter.Q.setValueAtTime(1.4, now);

    gain.gain.setValueAtTime(0.01, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + 0.17);
  }

  /**
   * Crisp metallic dual-tone ping (800 Hz + 1200 Hz decaying over 0.25s).
   */
  playRockImpact() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const freqs = [800, 1200];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * 0.88, now + 0.25);

      gain.gain.setValueAtTime(i === 0 ? 0.34 : 0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);

      osc.connect(gain);
      gain.connect(dest);

      osc.start(now);
      osc.stop(now + 0.26);
    }
  }

  /**
   * Sharp dissonant two-tone sawtooth warning pulse (440 Hz + 466 Hz, 0.3s) on CHASE entry.
   */
  playAlertStinger() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.connect(dest);

    const freqs = [440, 466];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freqs[i], now);

      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.02);
      gain.gain.setValueAtTime(0.24, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);

      osc.connect(gain);
      gain.connect(filter);

      osc.start(now);
      osc.stop(now + 0.31);
    }
  }

  /**
   * Brief tactical radio squelch/beep (1800 Hz, 0.08s).
   */
  playRadioChirp() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(1800, now);
    osc.frequency.setValueAtTime(1480, now + 0.035);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    osc.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + 0.085);
  }

  /**
   * Uplifting major chord arpeggio (C5 -> E5 -> G5 -> C6 over 0.6s).
   */
  playVictory() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const notes = [523.25, 659.25, 783.99, 1046.5];
    const spacing = 0.11;

    for (let i = 0; i < notes.length; i++) {
      const start = now + i * spacing;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], start);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.3, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.28);

      osc.connect(gain);
      gain.connect(dest);

      osc.start(start);
      osc.stop(start + 0.3);
    }
  }

  /**
   * Low jarring square-wave buzzer (90 Hz, 0.4s) when caught.
   */
  playCaughtBuzzer() {
    const r = this._ready();
    if (!r) return;
    const { ctx, dest, now } = r;

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(90, now);
    osc.frequency.linearRampToValueAtTime(72, now + 0.4);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);

    gain.gain.setValueAtTime(0.32, now);
    gain.gain.setValueAtTime(0.32, now + 0.26);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);

    osc.start(now);
    osc.stop(now + 0.41);
  }
}

export default AudioFX;
