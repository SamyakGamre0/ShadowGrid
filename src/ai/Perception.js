import { Constants } from '../utils/Constants.js';

const EPS = 1e-12;
const LOS_EPS = 1e-3;

/**
 * Normalizes an angle to the range [-PI, PI].
 * @param {number} angle
 * @returns {number}
 */
export function normalizeAngle(angle) {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Pure geometric perception utilities for ray casting, vision cones, and LOS checks.
 * Never holds references to entities.
 */
export class Perception {
  /**
   * Casts a ray using exact grid DDA (Amanatides & Woo) up to maxDist.
   * Stops cleanly at the first wall tile intersection.
   * @param {number} startX
   * @param {number} startY
   * @param {number} angle Radians
   * @param {number} maxDist Pixels
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {{ hit: boolean, x: number, y: number, distance: number }}
   */
  static castRay(startX, startY, angle, maxDist, grid) {
    const ts = grid.tileSize;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    let col = Math.floor(startX / ts);
    let row = Math.floor(startY / ts);

    if (grid.isWall(col, row)) {
      return { hit: true, x: startX, y: startY, distance: 0 };
    }

    const stepX = dirX >= 0 ? 1 : -1;
    const stepY = dirY >= 0 ? 1 : -1;

    const absDirX = Math.abs(dirX);
    const absDirY = Math.abs(dirY);

    const tDeltaX = absDirX < EPS ? Infinity : ts / absDirX;
    const tDeltaY = absDirY < EPS ? Infinity : ts / absDirY;

    let tMaxX = Infinity;
    if (absDirX >= EPS) {
      const nextBoundaryX = dirX > 0 ? (col + 1) * ts : col * ts;
      tMaxX = (nextBoundaryX - startX) / dirX;
    }

    let tMaxY = Infinity;
    if (absDirY >= EPS) {
      const nextBoundaryY = dirY > 0 ? (row + 1) * ts : row * ts;
      tMaxY = (nextBoundaryY - startY) / dirY;
    }

    let distance = 0;

    while (distance <= maxDist) {
      if (tMaxX < tMaxY) {
        distance = tMaxX;
        tMaxX += tDeltaX;
        col += stepX;
      } else {
        distance = tMaxY;
        tMaxY += tDeltaY;
        row += stepY;
      }

      if (distance > maxDist) {
        break;
      }

      if (grid.isWall(col, row)) {
        return {
          hit: true,
          x: startX + dirX * distance,
          y: startY + dirY * distance,
          distance
        };
      }
    }

    return {
      hit: false,
      x: startX + dirX * maxDist,
      y: startY + dirY * maxDist,
      distance: maxDist
    };
  }

  /**
   * Casts rays evenly across [facingAngle - fovAngle/2, facingAngle + fovAngle/2]
   * and returns the outer boundary points clipped by walls.
   * @param {number} guardX
   * @param {number} guardY
   * @param {number} facingAngle
   * @param {number} fovAngle
   * @param {number} maxDist
   * @param {import('../game/Grid.js').Grid} grid
   * @param {number} [rayCount=Constants.GUARD_RAY_COUNT]
   * @returns {Array<{ x: number, y: number }>}
   */
  static computeVisionPolygon(
    guardX,
    guardY,
    facingAngle,
    fovAngle,
    maxDist,
    grid,
    rayCount = Constants.GUARD_RAY_COUNT
  ) {
    const count = Math.max(2, Math.floor(rayCount));
    const startAngle = facingAngle - fovAngle * 0.5;
    const stepAngle = fovAngle / (count - 1);
    const points = new Array(count);

    for (let i = 0; i < count; i++) {
      const angle = startAngle + i * stepAngle;
      const hit = Perception.castRay(guardX, guardY, angle, maxDist, grid);
      points[i] = { x: hit.x, y: hit.y };
    }

    return points;
  }

  /**
   * Tests whether a target coordinate lies within range, inside the FOV cone,
   * and has an unobstructed line of sight from the observer origin.
   * @param {number} guardX
   * @param {number} guardY
   * @param {number} facingAngle
   * @param {number} fovAngle
   * @param {number} maxDist
   * @param {number} targetX
   * @param {number} targetY
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {boolean}
   */
  static canSeeTarget(guardX, guardY, facingAngle, fovAngle, maxDist, targetX, targetY, grid) {
    const dx = targetX - guardX;
    const dy = targetY - guardY;
    const distSq = dx * dx + dy * dy;

    if (distSq > maxDist * maxDist) {
      return false;
    }

    const dist = Math.sqrt(distSq);
    if (dist < 1e-6) {
      return true;
    }

    const angleToTarget = Math.atan2(dy, dx);
    const angleDiff = normalizeAngle(angleToTarget - facingAngle);

    if (Math.abs(angleDiff) > fovAngle * 0.5) {
      return false;
    }

    const ray = Perception.castRay(guardX, guardY, angleToTarget, dist, grid);
    return !(ray.hit && ray.distance < dist - LOS_EPS);
  }
}

export default Perception;
