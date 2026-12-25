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
   * Renders the normalized spectral heat overlay, peak belief reticle,
   * and optional multi-guard tactical coordination lines when visible.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('../ai/BeliefMap.js').BeliefMap} beliefMap
   * @param {number} [tileSize=Constants.TILE_SIZE]
   * @param {import('../ai/Coordinator.js').Coordinator|null} [coordinator=null]
   * @param {import('../ai/Guard.js').Guard[]|null} [guards=null]
   */
  render(ctx, beliefMap, tileSize = Constants.TILE_SIZE, coordinator = null, guards = null) {
    if (!this.visible) {
      return;
    }

    if (beliefMap && beliefMap.active) {
      this._renderBeliefField(ctx, beliefMap, tileSize);
    }

    if (coordinator && Array.isArray(guards)) {
      this._renderCoordinationLines(ctx, coordinator, guards, tileSize);
    }
  }

  /**
   * Draws normalized spectral probability tiles and the peak reticle.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('../ai/BeliefMap.js').BeliefMap} beliefMap
   * @param {number} tileSize
   * @private
   */
  _renderBeliefField(ctx, beliefMap, tileSize) {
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

  /**
   * Draws dashed tactical assignment lines and target reticles for coordinated guards.
   * Role colors: Orange = PEAK, Cyan = CHOKEPOINT, Purple = SWEEPER.
   * @param {CanvasRenderingContext2D} ctx
   * @param {import('../ai/Coordinator.js').Coordinator} coordinator
   * @param {import('../ai/Guard.js').Guard[]} guards
   * @param {number} tileSize
   * @private
   */
  _renderCoordinationLines(ctx, coordinator, guards, tileSize) {
    const assignments = coordinator.getActiveAssignments();
    if (assignments.length === 0) {
      return;
    }

    const timeSec =
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now() / 1000
        : 0;
    const pulse = 0.6 + 0.4 * Math.sin(timeSec * 5);
    const guardMap = new Map();
    for (let i = 0; i < guards.length; i++) {
      guardMap.set(guards[i].id, guards[i]);
    }

    const roleRgb = {
      PEAK: '251, 146, 60',       // Orange
      CHOKEPOINT: '34, 211, 238', // Cyan
      SWEEPER: '192, 132, 252'    // Purple
    };

    const roleShort = {
      PEAK: 'TARGET',
      CHOKEPOINT: 'CHOKE',
      SWEEPER: 'SWEEP'
    };

    ctx.save();
    for (let i = 0; i < assignments.length; i++) {
      const a = assignments[i];
      const guard = guardMap.get(a.guardId);
      if (!guard) continue;

      const rgb = roleRgb[a.role] ?? '192, 132, 252';
      const tx = (a.col + 0.5) * tileSize;
      const ty = (a.row + 0.5) * tileSize;

      // Subtle dashed tactical assignment line from guard to assigned sector
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = `rgba(${rgb}, 0.58)`;
      ctx.beginPath();
      ctx.moveTo(guard.x, guard.y);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      // Pulsing diamond reticle at assigned target tile
      ctx.setLineDash([]);
      const r = 7 + pulse * 2.5;
      ctx.strokeStyle = `rgba(${rgb}, ${(0.55 + 0.4 * pulse).toFixed(3)})`;
      ctx.fillStyle = `rgba(${rgb}, 0.14)`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tx, ty - r);
      ctx.lineTo(tx + r, ty);
      ctx.lineTo(tx, ty + r);
      ctx.lineTo(tx - r, ty);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Compact role target tag
      const label = `${a.guardId} ${roleShort[a.role] ?? 'TARGET'}`;
      ctx.font = 'bold 8px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      const tw = ctx.measureText(label).width;
      const bx = tx - (tw + 6) * 0.5;
      const by = ty + r + 3;

      ctx.fillStyle = 'rgba(8, 11, 16, 0.85)';
      ctx.fillRect(bx, by, tw + 6, 11);
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, tx, by + 5.5);
    }
    ctx.restore();
  }
}

export default Heatmap;
