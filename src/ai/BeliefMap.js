import { Constants } from '../utils/Constants.js';

const CARDINAL_DIRS = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0]
];

const MIN_SUM_THRESHOLD = 0.0001;

/**
 * Ray-casting even-odd point-in-polygon check for arbitrary (including concave) polygons.
 * @param {number} px
 * @param {number} py
 * @param {Array<{ x: number, y: number }>} vertices
 * @returns {boolean}
 */
function pointInPolygon(px, py, vertices) {
  let inside = false;
  const len = vertices.length;

  for (let i = 0, j = len - 1; i < len; j = i++) {
    const xi = vertices[i].x;
    const yi = vertices[i].y;
    const xj = vertices[j].x;
    const yj = vertices[j].y;

    const intersects =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;

    if (intersects) {
      inside = !inside;
    }
  }

  return inside;
}

/**
 * Normalizes a guard vision polygon entry into a closed vertex list.
 * Supports either { x, y, polygon: [...] } or a raw vertex array [{ x, y }, ...].
 * @param {{ x?: number, y?: number, polygon?: Array<{ x: number, y: number }> }|Array<{ x: number, y: number }>} entry
 * @returns {Array<{ x: number, y: number }>|null}
 */
function extractClosedVertices(entry) {
  if (!entry) {
    return null;
  }
  if (Array.isArray(entry)) {
    return entry.length >= 3 ? entry : null;
  }
  if (Array.isArray(entry.polygon) && entry.polygon.length >= 2) {
    const origin = { x: entry.x ?? 0, y: entry.y ?? 0 };
    return [origin, ...entry.polygon];
  }
  return null;
}

/**
 * Discrete Bayesian spatial belief map over walkable grid tiles.
 * Maintains a normalized probability distribution updated via wall-constrained
 * diffusion, acoustic evidence injection, and negative visual coverage sweeps.
 *
 * Strictly enforces the No-Cheating AI Boundary: NEVER reads or references Player.
 */
export class BeliefMap {
  /**
   * @param {import('../game/Grid.js').Grid} grid
   */
  constructor(grid) {
    this.gridRef = grid;
    this.cols = grid.cols;
    this.rows = grid.rows;
    this.tileSize = grid.tileSize;

    const size = this.cols * this.rows;
    this.probabilities = new Float32Array(size);
    this._nextProbabilities = new Float32Array(size);
    this.diffusionTimer = 0;
    this.active = false;

    this._walkableCount = 0;
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        if (grid.isWalkable(col, row)) {
          this._walkableCount += 1;
        }
      }
    }
  }

  /**
   * Zeroes all tile probabilities and deactivates the belief map.
   */
  reset() {
    this.probabilities.fill(0);
    this._nextProbabilities.fill(0);
    this.diffusionTimer = 0;
    this.active = false;
  }

  /**
   * Checks whether (col, row) is in bounds and walkable.
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   * @private
   */
  _isWalkable(col, row) {
    return this.gridRef.isInBounds(col, row) && this.gridRef.isWalkable(col, row);
  }

  /**
   * Collects walkable cardinal neighbor indices for tile (col, row).
   * @param {number} col
   * @param {number} row
   * @returns {number[]}
   * @private
   */
  _getWalkableNeighborIndices(col, row) {
    const indices = [];
    for (let d = 0; d < CARDINAL_DIRS.length; d++) {
      const nc = col + CARDINAL_DIRS[d][0];
      const nr = row + CARDINAL_DIRS[d][1];
      if (this._isWalkable(nc, nr)) {
        indices.push(nr * this.cols + nc);
      }
    }
    return indices;
  }

  /**
   * Resolves (col, row) to a walkable tile coordinate, falling back to nearest walkable neighbor.
   * @param {number} col
   * @param {number} row
   * @returns {{ col: number, row: number }|null}
   * @private
   */
  _resolveWalkableTile(col, row) {
    const c = Math.max(0, Math.min(this.cols - 1, Math.floor(col)));
    const r = Math.max(0, Math.min(this.rows - 1, Math.floor(row)));
    if (this._isWalkable(c, r)) {
      return { col: c, row: r };
    }

    // Small local BFS fallback if an observation landed on a wall border
    const visited = new Uint8Array(this.cols * this.rows);
    const queue = [r * this.cols + c];
    visited[queue[0]] = 1;

    for (let head = 0; head < queue.length; head++) {
      const idx = queue[head];
      const cc = idx % this.cols;
      const rr = Math.floor(idx / this.cols);

      for (let d = 0; d < CARDINAL_DIRS.length; d++) {
        const nc = cc + CARDINAL_DIRS[d][0];
        const nr = rr + CARDINAL_DIRS[d][1];
        if (!this.gridRef.isInBounds(nc, nr)) continue;

        const nIdx = nr * this.cols + nc;
        if (visited[nIdx]) continue;
        visited[nIdx] = 1;

        if (this._isWalkable(nc, nr)) {
          return { col: nc, row: nr };
        }
        queue.push(nIdx);
      }
    }

    return null;
  }

  /**
   * Replaces existing belief with a concentrated prior centered at (col, row).
   * Center holds 50% of confidence; walkable cardinal neighbors share the remaining 50%.
   * @param {number} col
   * @param {number} row
   * @param {number} [confidence=1.0]
   */
  seedObservation(col, row, confidence = 1.0) {
    const tile = this._resolveWalkableTile(col, row);
    if (!tile || confidence <= 0) {
      return;
    }

    this.probabilities.fill(0);
    this.diffusionTimer = 0;
    this.active = true;

    const centerIdx = tile.row * this.cols + tile.col;
    const neighbors = this._getWalkableNeighborIndices(tile.col, tile.row);

    if (neighbors.length === 0) {
      this.probabilities[centerIdx] = confidence;
    } else {
      this.probabilities[centerIdx] = confidence * 0.5;
      const share = (confidence * 0.5) / neighbors.length;
      for (let i = 0; i < neighbors.length; i++) {
        this.probabilities[neighbors[i]] = share;
      }
    }

    this.normalize();
  }

  /**
   * Injects localized acoustic probability mass around (col, row) without wiping existing beliefs.
   * @param {number} col
   * @param {number} row
   * @param {number} [boost=0.65]
   */
  seedAcousticObservation(col, row, boost = 0.65) {
    const tile = this._resolveWalkableTile(col, row);
    if (!tile || boost <= 0) {
      return;
    }

    this.active = true;
    const centerIdx = tile.row * this.cols + tile.col;
    const neighbors = this._getWalkableNeighborIndices(tile.col, tile.row);

    if (neighbors.length === 0) {
      this.probabilities[centerIdx] += boost;
    } else {
      this.probabilities[centerIdx] += boost * 0.5;
      const share = (boost * 0.5) / neighbors.length;
      for (let i = 0; i < neighbors.length; i++) {
        this.probabilities[neighbors[i]] += share;
      }
    }

    this.normalize();
  }

  /**
   * Steps wall-constrained diffusion, negative visual evidence clearing, and normalization
   * on the fixed BELIEF_DIFFUSION_INTERVAL cadence (~5 Hz).
   * @param {number} dt Delta time in seconds
   * @param {Array<{ x: number, y: number, polygon: Array<{ x: number, y: number }> }|Array<{ x: number, y: number }>>} [guardVisionPolygons=[]]
   */
  update(dt, guardVisionPolygons = []) {
    if (!this.active) {
      return;
    }

    this.diffusionTimer += dt;
    if (this.diffusionTimer < Constants.BELIEF_DIFFUSION_INTERVAL) {
      return;
    }
    this.diffusionTimer = 0;

    // Step A: Wall-constrained spatial diffusion (60% retain, 40% to walkable cardinal neighbors)
    this._diffuseStep();

    // Step B: Negative information sweep (zero tiles currently visible inside any guard cone)
    if (Array.isArray(guardVisionPolygons) && guardVisionPolygons.length > 0) {
      this._applyNegativeEvidence(guardVisionPolygons);
    }

    // Step C: Normalize distribution (or deactivate if probability mass was eliminated)
    this.normalize();
  }

  /**
   * Performs one double-buffered diffusion step across walkable cardinal neighbors.
   * @private
   */
  _diffuseStep() {
    const cols = this.cols;
    const rows = this.rows;
    const curr = this.probabilities;
    const next = this._nextProbabilities;
    const retain = Constants.BELIEF_RETAIN_RATIO;
    const spreadTotal = 1 - retain;

    next.fill(0);

    for (let row = 0; row < rows; row++) {
      const rowOffset = row * cols;
      for (let col = 0; col < cols; col++) {
        const idx = rowOffset + col;
        const p = curr[idx];
        if (p <= 0) continue;
        if (!this.gridRef.isWalkable(col, row)) continue;

        let neighborCount = 0;
        if (this._isWalkable(col, row - 1)) neighborCount++;
        if (this._isWalkable(col + 1, row)) neighborCount++;
        if (this._isWalkable(col, row + 1)) neighborCount++;
        if (this._isWalkable(col - 1, row)) neighborCount++;

        if (neighborCount === 0) {
          next[idx] += p;
          continue;
        }

        next[idx] += p * retain;
        const share = (p * spreadTotal) / neighborCount;
        if (this._isWalkable(col, row - 1)) next[(row - 1) * cols + col] += share;
        if (this._isWalkable(col + 1, row)) next[rowOffset + (col + 1)] += share;
        if (this._isWalkable(col, row + 1)) next[(row + 1) * cols + col] += share;
        if (this._isWalkable(col - 1, row)) next[rowOffset + (col - 1)] += share;
      }
    }

    // Optional soft floor pruning for gradual entropy cleanup
    const minFloor = 1e-6 * Constants.BELIEF_DECAY_RATE;
    for (let i = 0; i < next.length; i++) {
      if (next[i] < minFloor) {
        next[i] = 0;
      }
    }

    // Swap typed array buffers with zero allocation
    this.probabilities = next;
    this._nextProbabilities = curr;
  }

  /**
   * Sets probability of every tile center visible inside any guard's vision polygon to 0.0.
   * @param {Array<any>} guardVisionPolygons
   * @private
   */
  _applyNegativeEvidence(guardVisionPolygons) {
    const ts = this.tileSize;
    const half = ts * 0.5;
    const cols = this.cols;
    const rows = this.rows;

    for (let p = 0; p < guardVisionPolygons.length; p++) {
      const vertices = extractClosedVertices(guardVisionPolygons[p]);
      if (!vertices) continue;

      // Bounding box pre-filter to minimize point-in-polygon tests
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < vertices.length; i++) {
        const vx = vertices[i].x;
        const vy = vertices[i].y;
        if (vx < minX) minX = vx;
        if (vx > maxX) maxX = vx;
        if (vy < minY) minY = vy;
        if (vy > maxY) maxY = vy;
      }

      const minCol = Math.max(0, Math.floor(minX / ts));
      const maxCol = Math.min(cols - 1, Math.floor(maxX / ts));
      const minRow = Math.max(0, Math.floor(minY / ts));
      const maxRow = Math.min(rows - 1, Math.floor(maxY / ts));

      for (let row = minRow; row <= maxRow; row++) {
        const cy = row * ts + half;
        const rowOffset = row * cols;
        for (let col = minCol; col <= maxCol; col++) {
          const idx = rowOffset + col;
          if (this.probabilities[idx] <= 0) continue;

          const cx = col * ts + half;
          if (pointInPolygon(cx, cy, vertices)) {
            this.probabilities[idx] = 0;
          }
        }
      }
    }
  }

  /**
   * Normalizes probability mass to sum to 1.0, or deactivates map if empty.
   * @returns {boolean} True if map remains active with valid probability mass
   */
  normalize() {
    const probs = this.probabilities;
    let sum = 0;
    for (let i = 0; i < probs.length; i++) {
      sum += probs[i];
    }

    if (sum <= MIN_SUM_THRESHOLD) {
      this.reset();
      return false;
    }

    const invSum = 1 / sum;
    for (let i = 0; i < probs.length; i++) {
      probs[i] *= invSum;
    }

    return true;
  }

  /**
   * Returns the tile with the highest probability mass.
   * @returns {{ col: number, row: number, probability: number }}
   */
  getPeakCell() {
    if (!this.active) {
      return { col: -1, row: -1, probability: 0 };
    }

    const probs = this.probabilities;
    let bestIdx = -1;
    let bestVal = 0;

    for (let i = 0; i < probs.length; i++) {
      if (probs[i] > bestVal) {
        bestVal = probs[i];
        bestIdx = i;
      }
    }

    if (bestIdx === -1 || bestVal <= 0) {
      return { col: -1, row: -1, probability: 0 };
    }

    return {
      col: bestIdx % this.cols,
      row: Math.floor(bestIdx / this.cols),
      probability: bestVal
    };
  }

  /**
   * Computes normalized Shannon entropy (dispersion index) in [0, 1].
   * Near 0 = tightly concentrated; near 1 = diffused widely across walkable map.
   * @returns {number}
   */
  getEntropy() {
    if (!this.active || this._walkableCount <= 1) {
      return 0;
    }

    const probs = this.probabilities;
    let entropy = 0;
    for (let i = 0; i < probs.length; i++) {
      const p = probs[i];
      if (p > 1e-12) {
        entropy -= p * Math.log(p);
      }
    }

    const maxEntropy = Math.log(this._walkableCount);
    return Math.max(0, Math.min(1, entropy / maxEntropy));
  }

  /**
   * Returns the probability value stored at (col, row).
   * @param {number} col
   * @param {number} row
   * @returns {number}
   */
  getTileProbability(col, row) {
    if (!this.gridRef.isInBounds(col, row)) {
      return 0;
    }
    return this.probabilities[row * this.cols + col];
  }
}

export default BeliefMap;
