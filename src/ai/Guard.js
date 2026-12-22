import { Constants } from '../utils/Constants.js';
import { normalizeAngle } from './Perception.js';

const WAYPOINT_REACH_DIST = 4;
const TURN_RATE = 7.5; // Smooth rotational tracking speed

/**
 * Autonomous patrol guard entity.
 * Strictly enforces the No-Cheating AI Boundary: never holds or reads a Player reference.
 * External perception dispatches observations via receiveVisualDetection({ x, y, timestamp }).
 */
export class Guard {
  /**
   * @param {{ id: string, name: string, spawn: { col: number, row: number }, patrolPath: Array<{ col: number, row: number }> }} config
   * @param {number} [tileSize=Constants.TILE_SIZE]
   */
  constructor(config, tileSize = Constants.TILE_SIZE) {
    this.id = config.id;
    this.name = config.name;
    this.radius = Constants.GUARD_RADIUS;
    this.speed = Constants.GUARD_SPEED;
    this.fovAngle = Constants.GUARD_FOV_ANGLE;
    this.viewDistance = Constants.GUARD_VIEW_DISTANCE;

    const toWorld = (tile) => ({
      x: (tile.col + 0.5) * tileSize,
      y: (tile.row + 0.5) * tileSize
    });

    const spawnWorld = toWorld(config.spawn);
    this.x = spawnWorld.x;
    this.y = spawnWorld.y;
    this.vx = 0;
    this.vy = 0;

    /** @type {Array<{ x: number, y: number }>} */
    this.patrolPath = config.patrolPath.map(toWorld);

    // Start heading toward the first waypoint away from spawn
    this.currentWaypointIndex = 0;
    if (this.patrolPath.length > 1) {
      const first = this.patrolPath[0];
      if (Math.hypot(first.x - this.x, first.y - this.y) <= WAYPOINT_REACH_DIST) {
        this.currentWaypointIndex = 1;
      }
    }

    const initialTarget = this.patrolPath[this.currentWaypointIndex] ?? spawnWorld;
    this.rotation = Math.atan2(initialTarget.y - this.y, initialTarget.x - this.x);

    this.waitTime = 0;
    /** @type {Array<{ x: number, y: number }>} */
    this.visionPolygon = [];
    this.isAlerted = false;
    /** @type {{ x: number, y: number, timestamp: number }|null} */
    this.lastKnownPlayerPos = null;
  }

  /**
   * Advances patrol waypoint navigation, waypoint pause timers, and smooth heading rotation.
   * @param {number} dt Delta time in seconds
   */
  update(dt) {
    if (this.patrolPath.length === 0) {
      this.vx = 0;
      this.vy = 0;
      return;
    }

    const target = this.patrolPath[this.currentWaypointIndex];
    const dx = target.x - this.x;
    const dy = target.y - this.y;
    const dist = Math.hypot(dx, dy);

    if (this.waitTime > 0) {
      this.waitTime = Math.max(0, this.waitTime - dt);
      this.vx = 0;
      this.vy = 0;

      if (dist > 1e-3) {
        this._rotateToward(Math.atan2(dy, dx), dt);
      }
      return;
    }

    if (dist <= WAYPOINT_REACH_DIST) {
      this.vx = 0;
      this.vy = 0;
      this.currentWaypointIndex = (this.currentWaypointIndex + 1) % this.patrolPath.length;
      this.waitTime = Constants.GUARD_WAIT_TIME;
      return;
    }

    const nx = dx / dist;
    const ny = dy / dist;
    const targetAngle = Math.atan2(ny, nx);
    this._rotateToward(targetAngle, dt);

    const step = Math.min(this.speed * dt, dist);
    this.vx = nx * this.speed;
    this.vy = ny * this.speed;
    this.x += nx * step;
    this.y += ny * step;

    const remainingDist = Math.hypot(target.x - this.x, target.y - this.y);
    if (remainingDist <= WAYPOINT_REACH_DIST) {
      this.vx = 0;
      this.vy = 0;
      this.currentWaypointIndex = (this.currentWaypointIndex + 1) % this.patrolPath.length;
      this.waitTime = Constants.GUARD_WAIT_TIME;
    }
  }

  /**
   * Smoothly interpolates facing rotation toward targetAngle via shortest arc.
   * @param {number} targetAngle
   * @param {number} dt
   * @private
   */
  _rotateToward(targetAngle, dt) {
    const diff = normalizeAngle(targetAngle - this.rotation);
    const alpha = 1 - Math.exp(-TURN_RATE * dt);
    this.rotation = normalizeAngle(this.rotation + diff * alpha);
  }

  /**
   * Sensory input invoked strictly by the Perception system when LOS is verified.
   * @param {{ x: number, y: number, timestamp: number }} observation
   */
  receiveVisualDetection(observation) {
    this.isAlerted = true;
    this.lastKnownPlayerPos = {
      x: observation.x,
      y: observation.y,
      timestamp: observation.timestamp
    };
  }

  /**
   * Clears the active-sight flag when the target leaves LOS or vision cone.
   */
  clearVisualDetection() {
    this.isAlerted = false;
  }

  /**
   * Renders the dynamic ray-casted vision cone with radial falloff.
   * @param {CanvasRenderingContext2D} ctx
   */
  renderVisionCone(ctx) {
    if (this.visionPolygon.length < 2) {
      return;
    }

    const { VISION_CONE, VISION_CONE_ALERT } = Constants.COLORS;
    const baseColor = this.isAlerted ? VISION_CONE_ALERT : VISION_CONE;
    const innerAlpha = this.isAlerted ? 0.42 : 0.24;
    const rgb = this.isAlerted ? '239, 68, 68' : '245, 158, 11';

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(this.x, this.y);
    for (let i = 0; i < this.visionPolygon.length; i++) {
      const pt = this.visionPolygon[i];
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(
      this.x,
      this.y,
      this.radius * 0.5,
      this.x,
      this.y,
      this.viewDistance
    );
    grad.addColorStop(0, `rgba(${rgb}, ${innerAlpha})`);
    grad.addColorStop(0.65, baseColor);
    grad.addColorStop(1, `rgba(${rgb}, 0.02)`);

    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = 1;
    ctx.strokeStyle = this.isAlerted
      ? 'rgba(239, 68, 68, 0.55)'
      : 'rgba(245, 158, 11, 0.30)';
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Renders the guard body, facing indicator pointer, and ID badge.
   * @param {CanvasRenderingContext2D} ctx
   */
  renderBody(ctx) {
    const r = this.radius;
    const color = this.isAlerted
      ? Constants.COLORS.GUARD_ALERT
      : Constants.COLORS.GUARD_PATROL;
    const halo = this.isAlerted
      ? 'rgba(239, 68, 68, 0.24)'
      : 'rgba(245, 158, 11, 0.16)';

    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.rotation);

    // Subtle outer halo
    ctx.beginPath();
    ctx.arc(0, 0, r + 3.5, 0, Math.PI * 2);
    ctx.fillStyle = halo;
    ctx.fill();

    // Sharp directional triangle pointer
    ctx.beginPath();
    ctx.moveTo(r + 6, 0);
    ctx.lineTo(r - 2, -5);
    ctx.lineTo(r - 2, 5);
    ctx.closePath();
    ctx.fillStyle = this.isAlerted ? '#FCA5A5' : '#FDE68A';
    ctx.fill();

    // Main guard body circle
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#0B0F19';
    ctx.stroke();

    // Dark inner core
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = '#0F172A';
    ctx.fill();

    ctx.restore();

    // Guard ID label centered above body
    ctx.save();
    ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const labelY = this.y - r - 6;
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(8, 11, 16, 0.85)';
    ctx.strokeText(this.id, this.x, labelY);
    ctx.fillStyle = this.isAlerted ? '#FCA5A5' : '#FCD34D';
    ctx.fillText(this.id, this.x, labelY);
    ctx.restore();
  }

  /**
   * Renders both vision cone and guard body.
   * @param {CanvasRenderingContext2D} ctx
   */
  render(ctx) {
    this.renderVisionCone(ctx);
    this.renderBody(ctx);
  }
}

export default Guard;
