import { Constants } from '../utils/Constants.js';

/**
 * Grid manages the tile-based spatial layout and cached blueprint rendering.
 * Backed by a flat Uint8Array for fast, contiguous lookup and zero GC churn.
 */
export class Grid {
  /**
   * @param {number} cols
   * @param {number} rows
   * @param {number[]|Uint8Array} tiles
   * @param {number} [tileSize=Constants.TILE_SIZE]
   * @param {{ col: number, row: number }|null} [spawnTile=null]
   */
  constructor(cols, rows, tiles, tileSize = Constants.TILE_SIZE, spawnTile = null) {
    this.cols = cols;
    this.rows = rows;
    this.tileSize = tileSize;
    this.width = cols * tileSize;
    this.height = rows * tileSize;
    this.cells = new Uint8Array(cols * rows);
    this.spawnTile = spawnTile ? { col: spawnTile.col, row: spawnTile.row } : null;

    if (tiles) {
      const len = Math.min(tiles.length, this.cells.length);
      for (let i = 0; i < len; i++) {
        this.cells[i] = tiles[i];
      }
    }

    /** @type {HTMLCanvasElement|null} */
    this._cacheCanvas = null;
    this._cacheDirty = true;
  }

  /**
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isInBounds(col, row) {
    return col >= 0 && col < this.cols && row >= 0 && row < this.rows;
  }

  /**
   * Returns tile type at (col, row), or WALL if out of bounds.
   * @param {number} col
   * @param {number} row
   * @returns {number}
   */
  getTile(col, row) {
    if (!this.isInBounds(col, row)) {
      return Constants.TILE_TYPES.WALL;
    }
    return this.cells[row * this.cols + col];
  }

  /**
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isWall(col, row) {
    if (!this.isInBounds(col, row)) {
      return true;
    }
    return this.cells[row * this.cols + col] === Constants.TILE_TYPES.WALL;
  }

  /**
   * @param {number} col
   * @param {number} row
   * @returns {boolean}
   */
  isWalkable(col, row) {
    return !this.isWall(col, row);
  }

  /**
   * Converts canvas pixel coordinates to tile indices.
   * @param {number} pixelX
   * @param {number} pixelY
   * @returns {{ col: number, row: number }}
   */
  worldToGrid(pixelX, pixelY) {
    return {
      col: Math.floor(pixelX / this.tileSize),
      row: Math.floor(pixelY / this.tileSize)
    };
  }

  /**
   * Converts tile indices to world-space pixel center coordinates.
   * @param {number} col
   * @param {number} row
   * @returns {{ x: number, y: number }}
   */
  gridToWorld(col, row) {
    return {
      x: (col + 0.5) * this.tileSize,
      y: (row + 0.5) * this.tileSize
    };
  }

  /**
   * Forces the cached grid surface to rebuild on the next render.
   */
  invalidateCache() {
    this._cacheDirty = true;
  }

  /**
   * Draws the static tactical blueprint grid and wall layer onto an offscreen canvas.
   * @private
   */
  _rebuildCache() {
    if (typeof document === 'undefined') {
      return;
    }

    if (!this._cacheCanvas) {
      this._cacheCanvas = document.createElement('canvas');
    }
    this._cacheCanvas.width = this.width;
    this._cacheCanvas.height = this.height;

    const ctx = this._cacheCanvas.getContext('2d', { alpha: false });
    if (!ctx) {
      return;
    }

    this._drawStatic(ctx);
    this._cacheDirty = false;
  }

  /**
   * Renders the blueprint floor, grid lines, markers, and solid architectural walls.
   * @param {CanvasRenderingContext2D} ctx
   * @private
   */
  _drawStatic(ctx) {
    const ts = this.tileSize;
    const { BG, GRID_LINE, WALL, WALL_BORDER } = Constants.COLORS;
    const { SPAWN, OBJECTIVE } = Constants.TILE_TYPES;

    // 1. Base traversable floor
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, this.width, this.height);

    // 2. Crisp 1px blueprint grid lines
    ctx.strokeStyle = GRID_LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let col = 0; col <= this.cols; col++) {
      const x = col * ts + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, this.height);
    }
    for (let row = 0; row <= this.rows; row++) {
      const y = row * ts + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(this.width, y);
    }
    ctx.stroke();

    // 3. Subtle major-grid intersection crosshairs every 4 tiles
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.14)';
    ctx.beginPath();
    for (let row = 4; row < this.rows; row += 4) {
      for (let col = 4; col < this.cols; col += 4) {
        if (this.isWall(col, row)) continue;
        const cx = col * ts + 0.5;
        const cy = row * ts + 0.5;
        ctx.moveTo(cx - 3, cy);
        ctx.lineTo(cx + 3, cy);
        ctx.moveTo(cx, cy - 3);
        ctx.lineTo(cx, cy + 3);
      }
    }
    ctx.stroke();

    // 4. Optional spawn/objective tile floor markers
    for (let row = 0; row < this.rows; row++) {
      for (let col = 0; col < this.cols; col++) {
        const tile = this.cells[row * this.cols + col];
        if (tile === SPAWN) {
          this._drawSpawnMarker(ctx, col, row);
        } else if (tile === OBJECTIVE) {
          this._drawObjectiveMarker(ctx, col, row);
        }
      }
    }

    if (
      this.spawnTile &&
      this.isInBounds(this.spawnTile.col, this.spawnTile.row) &&
      this.getTile(this.spawnTile.col, this.spawnTile.row) !== SPAWN
    ) {
      this._drawSpawnMarker(ctx, this.spawnTile.col, this.spawnTile.row);
    }

    // 5. Solid wall bodies + subtle inner blueprint hatch
    ctx.fillStyle = WALL;
    for (let row = 0; row < this.rows; row++) {
      const y = row * ts;
      for (let col = 0; col < this.cols; col++) {
        if (this.cells[row * this.cols + col] === Constants.TILE_TYPES.WALL) {
          ctx.fillRect(col * ts, y, ts, ts);
        }
      }
    }

    // Subtle interior diagonal hatch lines inside wall blocks
    ctx.save();
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let row = 0; row < this.rows; row++) {
      const y = row * ts;
      for (let col = 0; col < this.cols; col++) {
        if (this.cells[row * this.cols + col] !== Constants.TILE_TYPES.WALL) continue;
        const x = col * ts;
        ctx.moveTo(x + 8, y);
        ctx.lineTo(x, y + 8);
        ctx.moveTo(x + 24, y);
        ctx.lineTo(x, y + 24);
        ctx.moveTo(x + ts, y + 8);
        ctx.lineTo(x + 8, y + ts);
        ctx.moveTo(x + ts, y + 24);
        ctx.lineTo(x + 24, y + ts);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Inner subtle seam between adjacent wall tiles
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let row = 0; row < this.rows; row++) {
      const y = row * ts;
      for (let col = 0; col < this.cols; col++) {
        if (this.cells[row * this.cols + col] !== Constants.TILE_TYPES.WALL) continue;
        const x = col * ts;
        if (col + 1 < this.cols && this.cells[row * this.cols + (col + 1)] === Constants.TILE_TYPES.WALL) {
          ctx.moveTo(x + ts + 0.5, y);
          ctx.lineTo(x + ts + 0.5, y + ts);
        }
        if (row + 1 < this.rows && this.cells[(row + 1) * this.cols + col] === Constants.TILE_TYPES.WALL) {
          ctx.moveTo(x, y + ts + 0.5);
          ctx.lineTo(x + ts, y + ts + 0.5);
        }
      }
    }
    ctx.stroke();

    // 6. Sharp cyan borders strictly on wall edges exposed to walkable tiles
    ctx.strokeStyle = WALL_BORDER;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let row = 0; row < this.rows; row++) {
      const y = row * ts;
      for (let col = 0; col < this.cols; col++) {
        if (this.cells[row * this.cols + col] !== Constants.TILE_TYPES.WALL) continue;
        const x = col * ts;

        if (this.isInBounds(col, row - 1) && !this.isWall(col, row - 1)) {
          ctx.moveTo(x, y + 0.75);
          ctx.lineTo(x + ts, y + 0.75);
        }
        if (this.isInBounds(col, row + 1) && !this.isWall(col, row + 1)) {
          ctx.moveTo(x, y + ts - 0.75);
          ctx.lineTo(x + ts, y + ts - 0.75);
        }
        if (this.isInBounds(col - 1, row) && !this.isWall(col - 1, row)) {
          ctx.moveTo(x + 0.75, y);
          ctx.lineTo(x + 0.75, y + ts);
        }
        if (this.isInBounds(col + 1, row) && !this.isWall(col + 1, row)) {
          ctx.moveTo(x + ts - 0.75, y);
          ctx.lineTo(x + ts - 0.75, y + ts);
        }
      }
    }
    ctx.stroke();

    // 7. Subtle outer perimeter frame accent
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, this.width - 1, this.height - 1);
  }

  /**
   * Draws a subtle tactical insertion pad marker on the spawn tile.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} col
   * @param {number} row
   * @private
   */
  _drawSpawnMarker(ctx, col, row) {
    const ts = this.tileSize;
    const x = col * ts;
    const y = row * ts;
    const pad = 5;
    const tick = 5;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.08)';
    ctx.fillRect(x + 2, y + 2, ts - 4, ts - 4);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    // Top-left bracket
    ctx.moveTo(x + pad, y + pad + tick);
    ctx.lineTo(x + pad, y + pad);
    ctx.lineTo(x + pad + tick, y + pad);
    // Top-right bracket
    ctx.moveTo(x + ts - pad - tick, y + pad);
    ctx.lineTo(x + ts - pad, y + pad);
    ctx.lineTo(x + ts - pad, y + pad + tick);
    // Bottom-left bracket
    ctx.moveTo(x + pad, y + ts - pad - tick);
    ctx.lineTo(x + pad, y + ts - pad);
    ctx.lineTo(x + pad + tick, y + ts - pad);
    // Bottom-right bracket
    ctx.moveTo(x + ts - pad - tick, y + ts - pad);
    ctx.lineTo(x + ts - pad, y + ts - pad);
    ctx.lineTo(x + ts - pad, y + ts - pad - tick);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draws a subtle marker if a level defines an objective tile directly.
   * @param {CanvasRenderingContext2D} ctx
   * @param {number} col
   * @param {number} row
   * @private
   */
  _drawObjectiveMarker(ctx, col, row) {
    const ts = this.tileSize;
    const cx = (col + 0.5) * ts;
    const cy = (row + 0.5) * ts;
    const r = 8;

    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.1)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Blits the cached grid layer onto the main canvas context.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    if (typeof document !== 'undefined') {
      if (this._cacheDirty || !this._cacheCanvas) {
        this._rebuildCache();
      }
      if (this._cacheCanvas) {
        ctx.drawImage(this._cacheCanvas, 0, 0);
        return;
      }
    }
    this._drawStatic(ctx);
  }
}

export default Grid;
