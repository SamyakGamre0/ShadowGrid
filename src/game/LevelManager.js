import { Constants } from '../utils/Constants.js';
import { Grid } from './Grid.js';
import level1Data from '../levels/level1.json';

const VALID_TILE_VALUES = new Set(Object.values(Constants.TILE_TYPES));

const BUILTIN_LEVELS = {
  level1: level1Data
};

/**
 * Loads, validates, and prepares level configurations into active Grid instances.
 */
export class LevelManager {
  constructor() {
    /** @type {object|null} */
    this.currentLevel = null;
    /** @type {Grid|null} */
    this.currentGrid = null;
    /** @type {{ col: number, row: number }|null} */
    this.playerSpawn = null;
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

    const spawnTile = data.tiles[spawn.row * data.cols + spawn.col];
    if (spawnTile === Constants.TILE_TYPES.WALL) {
      throw new Error(
        `Level "${data.id}" playerSpawn (${spawn.col}, ${spawn.row}) cannot be inside a wall.`
      );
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
   * Loads a built-in level by ID.
   * @param {string} id
   * @param {import('./Player.js').Player|null} [player=null]
   * @returns {{ level: object, grid: Grid, spawnWorld: { x: number, y: number } }}
   */
  loadLevelById(id, player = null) {
    const data = BUILTIN_LEVELS[id];
    if (!data) {
      throw new Error(`Unknown level ID: "${id}".`);
    }
    return this.loadLevel(data, player);
  }

  /**
   * Loads a parsed level configuration object, constructs its Grid, and optionally spawns the player.
   * @param {object} data
   * @param {import('./Player.js').Player|null} [player=null]
   * @returns {{ level: object, grid: Grid, spawnWorld: { x: number, y: number } }}
   */
  loadLevel(data, player = null) {
    this.validateLevel(data);

    const spawn = { col: data.playerSpawn.col, row: data.playerSpawn.row };
    const grid = new Grid(data.cols, data.rows, data.tiles, Constants.TILE_SIZE, spawn);
    const spawnWorld = grid.gridToWorld(spawn.col, spawn.row);

    this.currentLevel = data;
    this.currentGrid = grid;
    this.playerSpawn = spawn;

    if (player) {
      player.setPosition(spawnWorld.x, spawnWorld.y, 0);
    }

    return {
      level: data,
      grid,
      spawnWorld
    };
  }
}

export default LevelManager;
