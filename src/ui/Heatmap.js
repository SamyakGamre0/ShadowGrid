import { Constants, HEATMAP_COLORS } from '../utils/Constants.js';

/**
 * Parses an "rgba(r, g, b, a)" color string into numeric components once at module load.
 * @param {string} rgbaStr
 * @returns {{ r: number, g: number, b: number, a: number }}
 */
function parseRgba(rgbaStr) {
  const match = rgbaStr.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
  if (!match) {
    return { r: 0, g: 0, b: 0, a: 0 };
  }
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: match[4] !== undefined ? Number(match[4]) : 1
  };
}

const PARSED_STOPS = HEATMAP_COLORS.map((stop) => ({
  threshold: stop.threshold,
  ...parseRgba(stop.color)
}));

/**
 * Interpolates a spectral RGBA fill string for normalized value t in [0, 1].
 * @param {number} t
 * @returns {string}
 */
function sampleSpectralColor(t) {
  if (t <= PARSED_STOPS[0].threshold) {
    return 'rgba(11, 15, 25, 0)';
  }

  const last = PARSED_STOPS[PARSED_STOPS.length - 1];
  if (t >= last.threshold) {
    return `rgba(${last.r}, ${last.g}, ${last.b}, ${last.a})`;
  }

  for (let i = 0; i < PARSED_STOPS.length - 1; i++) {
    const low = PARSED_STOPS[i];
    const high = PARSED_STOPS[i + 1];
    if (t >= low.threshold && t <= high.threshold) {
      const span = high.threshold - low.threshold;
      const f = span > 0 ? (t - low.threshold) / span : 0;
      const r = Math.round(low.r + (high.r - low.r) * f);
      const g = Math.round(low.g + (high.g - low.g) * f);
      const b = Math.round(low.b + (high.b - low.b) * f);
      const a = low.a + (high.a - low.a) * f;
      return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
    }
  }

  return 'rgba(11, 15, 25, 0)';
}

/**
 * High-performance Canvas 2D renderer for the Bayesian suspicion heatmap overlay.
 */
export class Heatmap {
  constructor() {
    this.visible = Constants.HEATMAP_ENABLED_DEFAULT;
  }

  /**
   * Toggles overlay visibility on/off.
   * @returns {boolean} New visibility state
   */
  toggle() {
    this.visible = !this.visible;
    return this.visible;
  }

  /**
   * Renders the normalized spectral heat overlay and peak belief reticle.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('../ai/BeliefMap.js').BeliefMap} beliefMap
   * @param {number} [tileSize=Constants.TILE_SIZE]
   */
  render(ctx, beliefMap, tileSize = Constants.TILE_SIZE) {
    if (!this.visible || !beliefMap || !beliefMap.active) {
      return;
    }

    const peak = beliefMap.getPeakCell();
    const pMax = peak.probability;
    if (pMax <= 0 || peak.col < 0) {
      return;
    }

    const cols = beliefMap.cols;
    const rows = beliefMap.rows;
    const probs = beliefMap.probabilities;
    const invMax = 1 / pMax;

    ctx.save();

    for (let row = 0; row < rows; row++) {
      const y = row * tileSize;
      const rowOffset = row * cols;
      for (let col = 0; col < cols; col++) {
        const p = probs[rowOffset + col];
        if (p <= 0) continue;

        const val = p * invMax;
        if (val <= 0.02) continue;

        ctx.fillStyle = sampleSpectralColor(val);
        ctx.fillRect(col * tileSize + 1, y + 1, tileSize - 2, tileSize - 2);
      }
    }

    // Pulsing tactical reticle at the peak belief cell
    const timeSec =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now() / 1000
        : 0;
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 6);
    const px = peak.col * tileSize;
    const py = peak.row * tileSize;
    const cx = px + tileSize * 0.5;
    const cy = py + tileSize * 0.5;

    ctx.strokeStyle = `rgba(250, 204, 21, ${(0.55 + 0.4 * pulse).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 1.5, py + 1.5, tileSize - 3, tileSize - 3);

    // Subtle corner crosshair
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy);
    ctx.lineTo(cx + 5, cy);
    ctx.moveTo(cx, cy - 5);
    ctx.lineTo(cx, cy + 5);
    ctx.stroke();

    // Compact peak probability readout tag: (P: 34%)
    const pct = Math.max(1, Math.round(pMax * 100));
    const tag = `(P: ${pct}%)`;
    ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    const tw = ctx.measureText(tag).width;
    const bw = tw + 8;
    const bh = 13;
    let bx = cx - bw * 0.5;
    let by = py - bh - 3;

    if (ctx.canvas) {
      bx = Math.max(2, Math.min(ctx.canvas.width - bw - 2, bx));
      if (by < 2) {
        by = py + tileSize + 3;
      }
    }

    ctx.fillStyle = 'rgba(8, 11, 16, 0.88)';
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(bx, by, bw, bh, 2);
    } else {
      ctx.rect(bx, by, bw, bh);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#FACC15';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + bw * 0.5, by + bh * 0.5 + 0.5);

    ctx.restore();
  }
}

export default Heatmap;
