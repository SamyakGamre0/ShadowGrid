import { Constants } from '../utils/Constants.js';

const MOVEMENT_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight'
]);

const PREVENT_DEFAULT_KEYS = new Set([
  'ArrowUp',
  'ArrowLeft',
  'ArrowDown',
  'ArrowRight',
  'Space'
]);

const COLLISION_EPS = 1e-6;
const TURN_RATE = 18; // Radians-per-second exponential smoothing factor

/**
 * Normalizes an angle difference to the range [-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
function wrapAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Player entity with responsive keyboard input, normalized directional movement,
 * and smooth axis-separated Circle-vs-AABB tile collision resolution.
 */
export class Player {
  /**
   * @param {number} [x=0]
   * @param {number} [y=0]
   */
  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.radius = Constants.PLAYER_RADIUS;
    this.speed = Constants.PLAYER_SPEED;
    this.rotation = 0;

    /** @type {Set<string>} */
    this.keys = new Set();

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = this._clearInput.bind(this);
    this._onVisibilityChange = () => {
      if (document.hidden) {
        this._clearInput();
      }
    };

    this._eventsBound = false;
  }

  /**
   * Places the player at a world-space coordinate and resets velocity.
   * @param {number} x
   * @param {number} y
   * @param {number} [rotation=0]
   */
  setPosition(x, y, rotation = 0) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.rotation = rotation;
  }

  /**
   * Attaches keyboard and focus listeners to the window.
   */
  bindEvents() {
    if (this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this._eventsBound = true;
  }

  /**
   * Removes keyboard and focus listeners and clears held inputs.
   */
  destroy() {
    if (!this._eventsBound || typeof window === 'undefined') {
      return;
    }
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
    this._clearInput();
    this._eventsBound = false;
  }

  /**
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeyDown(event) {
    if (PREVENT_DEFAULT_KEYS.has(event.code)) {
      event.preventDefault();
    }
    if (MOVEMENT_KEYS.has(event.code)) {
      this.keys.add(event.code);
    }
  }

  /**
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeyUp(event) {
    if (MOVEMENT_KEYS.has(event.code)) {
      this.keys.delete(event.code);
    }
  }

  /**
   * Clears all held keys so movement never sticks after tab-switch.
   * @private
   */
  _clearInput() {
    this.keys.clear();
  }

  /**
   * Reads active movement input and updates velocity vector.
   * Diagonal input is normalized to maintain constant speed in all directions.
   */
  processInput() {
    let dirX = 0;
    let dirY = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) dirY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) dirY += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) dirX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) dirX += 1;

    if (dirX !== 0 || dirY !== 0) {
      const length = Math.hypot(dirX, dirY);
      this.vx = (dirX / length) * this.speed;
      this.vy = (dirY / length) * this.speed;
    } else {
      this.vx = 0;
      this.vy = 0;
    }
  }

  /**
   * Advances facing angle and resolves movement with collision against the grid.
   * @param {number} dt Delta time in seconds (capped by caller)
   * @param {import('./Grid.js').Grid} grid
   */
  update(dt, grid) {
    if (this.vx !== 0 || this.vy !== 0) {
      const targetRotation = Math.atan2(this.vy, this.vx);
      const diff = wrapAngle(targetRotation - this.rotation);
      const alpha = 1 - Math.exp(-TURN_RATE * dt);
      this.rotation = wrapAngle(this.rotation + diff * alpha);

      this.moveAndCollide(this.vx * dt, this.vy * dt, grid);
    }
  }

  /**
   * Moves by (dx, dy) using substepped, axis-separated Circle-vs-AABB resolution
   * so the player slides cleanly along walls and corners without tunneling or jitter.
   * @param {number} dx
   * @param {number} dy
   * @param {import('./Grid.js').Grid} grid
   */
  moveAndCollide(dx, dy, grid) {
    const maxStep = this.radius * 0.5;
    const distance = Math.max(Math.abs(dx), Math.abs(dy));
    const steps = Math.max(1, Math.ceil(distance / maxStep));
    const stepX = dx / steps;
    const stepY = dy / steps;

    for (let i = 0; i < steps; i++) {
      if (stepX !== 0) {
        const prevX = this.x;
        this.x += stepX;
        this._resolveAxis(grid, 'x', stepX, prevX);
      }

      if (stepY !== 0) {
        const prevY = this.y;
        this.y += stepY;
        this._resolveAxis(grid, 'y', stepY, prevY);
      }
    }

    // Safety clamp within grid bounds
    const r = this.radius;
    this.x = Math.max(r, Math.min(grid.width - r, this.x));
    this.y = Math.max(r, Math.min(grid.height - r, this.y));
  }

  /**
   * Resolves circle overlaps against nearby wall tiles along a single axis.
   * @param {import('./Grid.js').Grid} grid
   * @param {'x'|'y'} axis
   * @param {number} delta
   * @param {number} prevPos
   * @private
   */
  _resolveAxis(grid, axis, delta, prevPos) {
    const r = this.radius;
    const rSq = r * r;
    const ts = grid.tileSize;

    const minCol = Math.floor((this.x - r) / ts);
    const maxCol = Math.floor((this.x + r) / ts);
    const minRow = Math.floor((this.y - r) / ts);
    const maxRow = Math.floor((this.y + r) / ts);

    for (let row = minRow; row <= maxRow; row++) {
      const top = row * ts;
      const bottom = top + ts;

      for (let col = minCol; col <= maxCol; col++) {
        if (!grid.isWall(col, row)) continue;

        const left = col * ts;
        const right = left + ts;

        const closestX = Math.max(left, Math.min(this.x, right));
        const closestY = Math.max(top, Math.min(this.y, bottom));

        const diffX = this.x - closestX;
        const diffY = this.y - closestY;
        const distSq = diffX * diffX + diffY * diffY;

        if (distSq >= rSq - COLLISION_EPS) continue;

        if (axis === 'x') {
          const minDx = Math.sqrt(Math.max(0, rSq - diffY * diffY));
          const tileCenterX = left + ts * 0.5;
          if (delta > 0 && prevPos < tileCenterX) {
            this.x = Math.min(this.x, left - minDx);
          } else if (delta < 0 && prevPos > tileCenterX) {
            this.x = Math.max(this.x, right + minDx);
          }
        } else {
          const minDy = Math.sqrt(Math.max(0, rSq - diffX * diffX));
          const tileCenterY = top + ts * 0.5;
          if (delta > 0 && prevPos < tileCenterY) {
            this.y = Math.min(this.y, top - minDy);
          } else if (delta < 0 && prevPos > tileCenterY) {
            this.y = Math.max(this.y, bottom + minDy);
          }
        }
      }
    }
  }

  /**
   * Renders the player as a tactical operator marker with inner core and facing pointer.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    const r = this.radius;
    const { PLAYER, PLAYER_OUTLINE } = Constants.COLORS;

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    // Subtle tactical outer halo
    ctx.beginPath();
    ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.fill();

    // Directional forward indicator pointer
    ctx.beginPath();
    ctx.moveTo(r + 6, 0);
    ctx.lineTo(r - 2, -5);
    ctx.lineTo(r - 2, 5);
    ctx.closePath();
    ctx.fillStyle = PLAYER_OUTLINE;
    ctx.fill();

    // Main player body circle
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = PLAYER;
    ctx.fill();
    ctx.lineWidth = 1.75;
    ctx.strokeStyle = PLAYER_OUTLINE;
    ctx.stroke();

    // Inner tactical core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = '#082F49';
    ctx.fill();

    ctx.restore();
  }
}

export default Player;
