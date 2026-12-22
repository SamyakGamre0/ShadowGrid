import { Constants } from '../utils/Constants.js';

const CARDINAL_DIRS = [
  [0, -1], // up
  [1, 0],  // right
  [0, 1],  // down
  [-1, 0]  // left
];

/**
 * Minimal binary min-heap keyed by priority score for fast A* open-set pops.
 */
class MinHeap {
  constructor() {
    /** @type {number[]} */
    this.nodes = [];
    /** @type {number[]} */
    this.scores = [];
  }

  get size() {
    return this.nodes.length;
  }

  push(node, score) {
    let i = this.nodes.length;
    this.nodes.push(node);
    this.scores.push(score);

    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.scores[parent] <= this.scores[i]) break;
      this._swap(i, parent);
      i = parent;
    }
  }

  pop() {
    const top = this.nodes[0];
    const lastNode = this.nodes.pop();
    const lastScore = this.scores.pop();

    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.scores[0] = lastScore;
      this._siftDown(0);
    }

    return top;
  }

  _siftDown(index) {
    const n = this.nodes.length;
    let i = index;

    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;

      if (left < n && this.scores[left] < this.scores[smallest]) {
        smallest = left;
      }
      if (right < n && this.scores[right] < this.scores[smallest]) {
        smallest = right;
      }
      if (smallest === i) break;

      this._swap(i, smallest);
      i = smallest;
    }
  }

  _swap(a, b) {
    const tmpNode = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = tmpNode;

    const tmpScore = this.scores[a];
    this.scores[a] = this.scores[b];
    this.scores[b] = tmpScore;
  }
}

/**
 * Clamps a tile coordinate to valid grid bounds.
 * @param {number} value
 * @param {number} maxExclusive
 * @returns {number}
 */
function clampIndex(value, maxExclusive) {
  return Math.max(0, Math.min(maxExclusive - 1, Math.floor(value)));
}

/**
 * Finds the nearest walkable tile to (col, row) via BFS.
 * @param {number} startCol
 * @param {number} startRow
 * @param {import('../game/Grid.js').Grid} grid
 * @returns {{ col: number, row: number }|null}
 */
function findNearestWalkable(startCol, startRow, grid) {
  if (!grid.isWall(startCol, startRow)) {
    return { col: startCol, row: startRow };
  }

  const total = grid.cols * grid.rows;
  const visited = new Uint8Array(total);
  const queue = [startRow * grid.cols + startCol];
  visited[queue[0]] = 1;

  for (let head = 0; head < queue.length; head++) {
    const idx = queue[head];
    const col = idx % grid.cols;
    const row = Math.floor(idx / grid.cols);

    for (let d = 0; d < CARDINAL_DIRS.length; d++) {
      const nc = col + CARDINAL_DIRS[d][0];
      const nr = row + CARDINAL_DIRS[d][1];
      if (!grid.isInBounds(nc, nr)) continue;

      const nIdx = nr * grid.cols + nc;
      if (visited[nIdx]) continue;
      visited[nIdx] = 1;

      if (!grid.isWall(nc, nr)) {
        return { col: nc, row: nr };
      }
      queue.push(nIdx);
    }
  }

  return null;
}

/**
 * Computes a shortest 4-directional grid path using A* with Manhattan heuristic.
 * @param {number} startCol
 * @param {number} startRow
 * @param {number} targetCol
 * @param {number} targetRow
 * @param {import('../game/Grid.js').Grid} grid
 * @returns {Array<{ col: number, row: number }>}
 */
export function findPath(startCol, startRow, targetCol, targetRow, grid) {
  if (!grid || grid.cols <= 0 || grid.rows <= 0) {
    return [];
  }

  const clampedStartCol = clampIndex(startCol, grid.cols);
  const clampedStartRow = clampIndex(startRow, grid.rows);
  const clampedTargetCol = clampIndex(targetCol, grid.cols);
  const clampedTargetRow = clampIndex(targetRow, grid.rows);

  const start = findNearestWalkable(clampedStartCol, clampedStartRow, grid);
  const goal = findNearestWalkable(clampedTargetCol, clampedTargetRow, grid);
  if (!start || !goal) {
    return [];
  }

  const cols = grid.cols;
  const total = cols * grid.rows;
  const startIdx = start.row * cols + start.col;
  const goalIdx = goal.row * cols + goal.col;

  if (startIdx === goalIdx) {
    return [{ col: start.col, row: start.row }];
  }

  const gScore = new Float64Array(total);
  gScore.fill(Infinity);
  gScore[startIdx] = 0;

  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);

  const closed = new Uint8Array(total);
  const open = new MinHeap();
  const hStart = Math.abs(start.col - goal.col) + Math.abs(start.row - goal.row);
  open.push(startIdx, hStart);

  while (open.size > 0) {
    const currentIdx = open.pop();
    if (closed[currentIdx]) continue;

    if (currentIdx === goalIdx) {
      const path = [];
      let trace = goalIdx;
      while (trace !== -1) {
        path.push({ col: trace % cols, row: Math.floor(trace / cols) });
        trace = cameFrom[trace];
      }
      path.reverse();
      return path;
    }

    closed[currentIdx] = 1;
    const currentCol = currentIdx % cols;
    const currentRow = Math.floor(currentIdx / cols);
    const nextG = gScore[currentIdx] + 1;

    for (let d = 0; d < CARDINAL_DIRS.length; d++) {
      const nc = currentCol + CARDINAL_DIRS[d][0];
      const nr = currentRow + CARDINAL_DIRS[d][1];
      if (!grid.isInBounds(nc, nr) || grid.isWall(nc, nr)) continue;

      const neighborIdx = nr * cols + nc;
      if (closed[neighborIdx]) continue;

      if (nextG < gScore[neighborIdx]) {
        cameFrom[neighborIdx] = currentIdx;
        gScore[neighborIdx] = nextG;
        const h = Math.abs(nc - goal.col) + Math.abs(nr - goal.row);
        open.push(neighborIdx, nextG + h);
      }
    }
  }

  return [];
}

/**
 * Converts an array of grid tile coordinates to centered pixel coordinates.
 * @param {Array<{ col: number, row: number }>} path
 * @param {number} [tileSize=Constants.TILE_SIZE]
 * @returns {Array<{ x: number, y: number }>}
 */
export function pathToWorldPoints(path, tileSize = Constants.TILE_SIZE) {
  if (!Array.isArray(path) || path.length === 0) {
    return [];
  }
  const half = tileSize * 0.5;
  return path.map(({ col, row }) => ({
    x: col * tileSize + half,
    y: row * tileSize + half
  }));
}

export const Pathfinding = Object.freeze({
  findPath,
  pathToWorldPoints
});

export default Pathfinding;
