/**
 * ShadowGrid immutable engine constants.
 */
const TILE_TYPES = Object.freeze({
  EMPTY: 0,
  WALL: 1,
  SPAWN: 2,
  OBJECTIVE: 3
});

const COLORS = Object.freeze({
  BG: '#0B0F19',
  GRID_LINE: '#161F30',
  WALL: '#1E293B',
  WALL_BORDER: '#0EA5E9',
  PLAYER: '#38BDF8',
  PLAYER_OUTLINE: '#FFFFFF',
  GUARD_PATROL: '#F59E0B',
  GUARD_ALERT: '#EF4444',
  VISION_CONE: 'rgba(245, 158, 11, 0.15)',
  VISION_CONE_ALERT: 'rgba(239, 68, 68, 0.35)',
  STATUS_HIDDEN: '#22C55E',
  STATUS_DETECTED: '#EF4444',
  TEXT: '#94A3B8'
});

const TILE_SIZE = 32;
const GRID_COLS = 28;
const GRID_ROWS = 20;

export const Constants = Object.freeze({
  TILE_SIZE,
  GRID_COLS,
  GRID_ROWS,
  CANVAS_WIDTH: GRID_COLS * TILE_SIZE,
  CANVAS_HEIGHT: GRID_ROWS * TILE_SIZE,
  TILE_TYPES,
  COLORS,
  PLAYER_SPEED: 160,
  PLAYER_RADIUS: 10,
  GUARD_SPEED: 70,
  GUARD_RADIUS: 10,
  GUARD_FOV_ANGLE: Math.PI / 2.5,
  GUARD_VIEW_DISTANCE: 220,
  GUARD_RAY_COUNT: 48,
  GUARD_WAIT_TIME: 1.2,
  MAX_DT: 0.1
});

export default Constants;
