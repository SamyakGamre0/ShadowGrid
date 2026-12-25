import { Constants } from '../utils/Constants.js';
import { Grid } from './Grid.js';
import level1Data from '../levels/level1.json';
import level2Data from '../levels/level2.json';
import level3Data from '../levels/level3.json';

const VALID_TILE_VALUES = new Set(Object.values(Constants.TILE_TYPES));

export const LEVELS = Object.freeze({
  1: level1Data,
  2: level2Data,
  3: level3Data
});

const BUILTIN_LEVELS_BY_ID = Object.freeze({
  level1: level1Data,
  level2: level2Data,
  level3: level3Data
});

/**
 * Loads, validates, and hot-swaps between ShadowGrid level configurations.
 */
export class LevelManager {
  constructor() {
    /** @type {Record<number, object>} */
    this.levels = LEVELS;
    /** @type {number} */
    this.currentLevelNumber = 1;
    /** @type {object|null} */
    this.currentLevel = null;
    /** @type {Grid|null} */
    this.currentGrid = null;
    /** @type {{ col: number, row: number }|null} */
    this.playerSpawn = null;
    /** @type {{ col: number, row: number }|null} */
    this.extractionTile = null;
  }

  /**
   * Validates a level JSON object and throws descriptive errors if malformed.
   * @param {object} data
   */
  validateLevel(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('Level data must be a valid object.');
    }
    if (typeof data.id !== 'string' || data.id.trim().length === 0) {
      throw new Error('Level data requires a non-empty string "id".');
    }
    if (typeof data.name !== 'string' || data.name.trim().length === 0) {
      throw new Error(`Level "${data.id}" requires a non-empty string "name".`);
    }
    if (!Number.isInteger(data.cols) || data.cols <= 0) {
      throw new Error(`Level "${data.id}" has invalid "cols": ${data.cols}`);
    }
    if (!Number.isInteger(data.rows) || data.rows <= 0) {
      throw new Error(`Level "${data.id}" has invalid "rows": ${data.rows}`);
    }
    if (data.cols !== Constants.GRID_COLS || data.rows !== Constants.GRID_ROWS) {
      throw new Error(
        `Level "${data.id}" dimensions (${data.cols}x${data.rows}) must match engine grid (${Constants.GRID_COLS}x${Constants.GRID_ROWS}).`
      );
    }

    const expectedLength = data.cols * data.rows;
    if (!Array.isArray(data.tiles) || data.tiles.length !== expectedLength) {
      throw new Error(
        `Level "${data.id}" tiles length must be ${expectedLength}, received ${Array.isArray(data.tiles) ? data.tiles.length : typeof data.tiles}.`
      );
    }

    for (let i = 0; i < data.tiles.length; i++) {
      if (!VALID_TILE_VALUES.has(data.tiles[i])) {
        throw new Error(`Level "${data.id}" contains invalid tile value ${data.tiles[i]} at index ${i}.`);
      }
    }

    const spawn = data.playerSpawn;
    if (
      !spawn ||
      !Number.isInteger(spawn.col) ||
      !Number.isInteger(spawn.row) ||
      spawn.col < 0 ||
      spawn.col >= data.cols ||
      spawn.row < 0 ||
      spawn.row >= data.rows
    ) {
      throw new Error(`Level "${data.id}" has an out-of-bounds or invalid "playerSpawn".`);
    }

    if (data.tiles[spawn.row * data.cols + spawn.col] === Constants.TILE_TYPES.WALL) {
      throw new Error(
        `Level "${data.id}" playerSpawn (${spawn.col}, ${spawn.row}) cannot be inside a wall.`
      );
    }

    if (data.extractionTile !== undefined) {
      const ext = data.extractionTile;
      if (
        !ext ||
        !Number.isInteger(ext.col) ||
        !Number.isInteger(ext.row) ||
        ext.col < 0 ||
        ext.col >= data.cols ||
        ext.row < 0 ||
        ext.row >= data.rows ||
        data.tiles[ext.row * data.cols + ext.col] === Constants.TILE_TYPES.WALL
      ) {
        throw new Error(
          `Level "${data.id}" has an invalid or blocked "extractionTile" (${ext?.col}, ${ext?.row}).`
        );
      }
    }

    if (data.guards !== undefined) {
      if (!Array.isArray(data.guards)) {
        throw new Error(`Level "${data.id}" field "guards" must be an array.`);
      }

      const seenIds = new Set();
      for (const guard of data.guards) {
        if (!guard || typeof guard.id !== 'string' || guard.id.trim().length === 0) {
          throw new Error(`Level "${data.id}" contains a guard missing a valid "id".`);
        }
        if (seenIds.has(guard.id)) {
          throw new Error(`Level "${data.id}" contains duplicate guard id "${guard.id}".`);
        }
        seenIds.add(guard.id);

        const gSpawn = guard.spawn;
        if (
          !gSpawn ||
          !Number.isInteger(gSpawn.col) ||
          !Number.isInteger(gSpawn.row) ||
          gSpawn.col < 0 ||
          gSpawn.col >= data.cols ||
          gSpawn.row < 0 ||
          gSpawn.row >= data.rows ||
          data.tiles[gSpawn.row * data.cols + gSpawn.col] === Constants.TILE_TYPES.WALL
        ) {
          throw new Error(
            `Level "${data.id}" guard "${guard.id}" has an invalid or blocked spawn.`
          );
        }

        if (!Array.isArray(guard.patrolPath) || guard.patrolPath.length === 0) {
          throw new Error(
            `Level "${data.id}" guard "${guard.id}" requires a non-empty "patrolPath".`
          );
        }

        for (const wp of guard.patrolPath) {
          if (
            !wp ||
            !Number.isInteger(wp.col) ||
            !Number.isInteger(wp.row) ||
            wp.col < 0 ||
            wp.col >= data.cols ||
            wp.row < 0 ||
            wp.row >= data.rows ||
            data.tiles[wp.row * data.cols + wp.col] === Constants.TILE_TYPES.WALL
          ) {
            throw new Error(
              `Level "${data.id}" guard "${guard.id}" has an invalid or blocked waypoint (${wp?.col}, ${wp?.row}).`
            );
          }
        }
      }
    }
  }

  /**
   * Returns all available level numbers.
   * @returns {number[]}
   */
  getLevelNumbers() {
    return Object.keys(this.levels).map(Number);
  }

  /**
   * Loads a built-in level by string ID (e.g. 'level1', 'level2', 'level3').
   * @param {string} id
   * @param {import('./Player.js').Player|null} [player=null]
   */
  loadLevelById(id, player = null) {
    const data = BUILTIN_LEVELS_BY_ID[id];
    if (!data) {
      throw new Error(`Unknown level ID: "${id}".`);
    }
    return this.loadLevel(data, player);
  }

  /**
   * Loads a level by numeric index (1, 2, or 3), string ID, or raw config object.
   * @param {number|string|object} levelInput
   * @param {import('./Player.js').Player|null} [player=null]
   * @returns {{
   *   levelNumber: number,
   *   id: string,
   *   name: string,
   *   playerSpawn: { col: number, row: number },
   *   extractionTile: { col: number, row: number },
   *   guards: Array<object>,
   *   level: object,
   *   grid: Grid,
   *   spawnWorld: { x: number, y: number }
   * }}
   */
  loadLevel(levelInput, player = null) {
    let data = null;
    let levelNumber = this.currentLevelNumber;

    if (typeof levelInput === 'number') {
      if (!Number.isInteger(levelInput) || !this.levels[levelInput]) {
        throw new Error(`Invalid level number: ${levelInput}. Expected 1, 2, or 3.`);
      }
      data = this.levels[levelInput];
      levelNumber = levelInput;
    } else if (typeof levelInput === 'string') {
      data = BUILTIN_LEVELS_BY_ID[levelInput];
      if (!data) {
        throw new Error(`Unknown level ID: "${levelInput}".`);
      }
      const match = levelInput.match(/level(\d+)/);
      levelNumber = match ? Number(match[1]) : 1;
    } else {
      data = levelInput;
      const match = data?.id?.match?.(/level(\d+)/);
      levelNumber = match ? Number(match[1]) : 1;
    }

    this.validateLevel(data);

    const spawn = { col: data.playerSpawn.col, row: data.playerSpawn.row };
    const extractionTile = data.extractionTile
      ? { col: data.extractionTile.col, row: data.extractionTile.row }
      : { col: Constants.EXTRACTION_TILE.col, row: Constants.EXTRACTION_TILE.row };
    const guards = Array.isArray(data.guards) ? data.guards : [];

    const grid = new Grid(data.cols, data.rows, data.tiles, Constants.TILE_SIZE, spawn);
    const spawnWorld = grid.gridToWorld(spawn.col, spawn.row);

    this.currentLevelNumber = levelNumber;
    this.currentLevel = data;
    this.currentGrid = grid;
    this.playerSpawn = spawn;
    this.extractionTile = extractionTile;

    if (player) {
      player.setPosition(spawnWorld.x, spawnWorld.y, 0);
    }

    return {
      levelNumber,
      id: data.id,
      name: data.name,
      playerSpawn: spawn,
      extractionTile,
      guards,
      level: data,
      grid,
      spawnWorld
    };
  }
}

export default LevelManager;
