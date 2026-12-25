import { GUARD_STATES } from '../utils/Constants.js';
import { Pathfinding } from '../systems/Pathfinding.js';

export const SEARCH_ROLES = Object.freeze({
  PEAK: 'PEAK',
  CHOKEPOINT: 'CHOKEPOINT',
  SWEEPER: 'SWEEPER'
});

const MIN_TARGET_SEPARATION = 3; // Minimum tile separation between assigned guard targets
const SWEEPER_MIN_SEPARATION = 4; // Preferred minimum tile separation for area sweepers
const REASSIGN_INTERVAL = 1.0; // Seconds between periodic coordination refreshes
const MIN_SWEEPER_PROBABILITY = 0.05;

/**
 * Euclidean distance in grid tile units.
 * @param {number} c1
 * @param {number} r1
 * @param {number} c2
 * @param {number} r2
 * @returns {number}
 */
function tileDist(c1, r1, c2, r2) {
  return Math.hypot(c1 - c2, r1 - r2);
}

/**
 * Evaluates whether a walkable tile is a narrow doorway/corridor choke point.
 * Returns a topology score (higher = stronger tactical intercept point).
 * @param {number} col
 * @param {number} row
 * @param {import('../game/Grid.js').Grid} grid
 * @returns {number}
 */
function evaluateChokepointScore(col, row, grid) {
  if (!grid.isInBounds(col, row) || !grid.isWalkable(col, row)) {
    return 0;
  }

  const wallN = grid.isWall(col, row - 1);
  const wallS = grid.isWall(col, row + 1);
  const wallW = grid.isWall(col - 1, row);
  const wallE = grid.isWall(col + 1, row);

  // Strict horizontal doorway/corridor choke (walls above and below, open left/right)
  if (wallN && wallS && !wallW && !wallE) {
    return 10;
  }
  // Strict vertical doorway/corridor choke (walls left and right, open above/below)
  if (wallW && wallE && !wallN && !wallS) {
    return 10;
  }

  // Corridor threshold / junction adjacent to walls with 2 or 3 open exits
  const openCount = (wallN ? 0 : 1) + (wallS ? 0 : 1) + (wallW ? 0 : 1) + (wallE ? 0 : 1);
  const wallCount = 4 - openCount;
  if (wallCount >= 1 && openCount >= 2 && openCount <= 3) {
    return 3.5;
  }

  return 0;
}

/**
 * Computes shortest A* tile path length between a guard's tile and a candidate tile,
 * falling back to Manhattan distance if unreachable.
 * @param {{ x: number, y: number }} guard
 * @param {number} targetCol
 * @param {number} targetRow
 * @param {import('../game/Grid.js').Grid} grid
 * @returns {number}
 */
function computePathCost(guard, targetCol, targetRow, grid) {
  const start = grid.worldToGrid(guard.x, guard.y);
  const path = Pathfinding.findPath(start.col, start.row, targetCol, targetRow, grid);
  if (path.length === 0) {
    return Infinity;
  }
  return path.length - 1;
}

/**
 * Checks whether (col, row) maintains minimum tile separation from all claimed targets.
 * @param {number} col
 * @param {number} row
 * @param {Array<{ col: number, row: number }>} claimed
 * @param {number} minDist
 * @returns {boolean}
 */
function isSeparated(col, row, claimed, minDist) {
  for (let i = 0; i < claimed.length; i++) {
    if (tileDist(col, row, claimed[i].col, claimed[i].row) < minDist) {
      return false;
    }
  }
  return true;
}

/**
 * Decentralized multi-guard tactical search coordinator.
 * Assigns distinct investigation sectors (Peak, Chokepoint Cutoff, Area Sweepers)
 * strictly using BeliefMap probabilities, grid topology, and guard locations.
 *
 * Strictly enforces the No-Cheating AI Boundary: NEVER reads or references Player.
 */
export class Coordinator {
  constructor() {
    /** @type {Map<string, { guardId: string, col: number, row: number, role: string, claimedAt: number }>} */
    this.assignments = new Map();
    this.reassignTimer = 0;
    this._simTime = 0;
  }

  /**
   * Resets all search assignments and timers.
   */
  clear() {
    this.assignments.clear();
    this.reassignTimer = 0;
    this._simTime = 0;
  }

  /**
   * Releases a guard's assigned search sector.
   * @param {string} guardId
   */
  releaseAssignment(guardId) {
    this.assignments.delete(guardId);
  }

  /**
   * Returns current active search assignments for rendering and HUD display.
   * @returns {Array<{ guardId: string, col: number, row: number, role: string, claimedAt: number }>}
   */
  getActiveAssignments() {
    return Array.from(this.assignments.values());
  }

  /**
   * Returns true if the periodic reassignment interval has elapsed.
   * @param {number} dt
   * @returns {boolean}
   */
  tick(dt) {
    this._simTime += dt;
    this.reassignTimer += dt;
    if (this.reassignTimer >= REASSIGN_INTERVAL) {
      this.reassignTimer = 0;
      return true;
    }
    return false;
  }

  /**
   * Finds the best tactical choke-point tile intercepting exits from the peak cluster.
   * @param {{ col: number, row: number }} peak
   * @param {import('../ai/BeliefMap.js').BeliefMap} beliefMap
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {{ col: number, row: number, role: string, score: number }|null}
   * @private
   */
  _findChokepointTarget(peak, beliefMap, grid) {
    let best = null;
    let bestScore = -Infinity;

    for (let row = 0; row < grid.rows; row++) {
      for (let col = 0; col < grid.cols; col++) {
        const topoScore = evaluateChokepointScore(col, row, grid);
        if (topoScore <= 0) continue;

        const d = tileDist(col, row, peak.col, peak.row);
        if (d < MIN_TARGET_SEPARATION || d > 9) continue;

        // Incorporate local probability mass around candidate choke point
        let localMass = beliefMap.getTileProbability(col, row);
        localMass += beliefMap.getTileProbability(col - 1, row);
        localMass += beliefMap.getTileProbability(col + 1, row);
        localMass += beliefMap.getTileProbability(col, row - 1);
        localMass += beliefMap.getTileProbability(col, row + 1);

        const score = topoScore + localMass * 22 - Math.abs(d - 4.5) * 0.7;
        if (score > bestScore) {
          bestScore = score;
          best = { col, row, role: SEARCH_ROLES.CHOKEPOINT, score };
        }
      }
    }

    return best;
  }

  /**
   * Collects secondary high-probability sweeper candidates separated from peak & chokepoint.
   * @param {import('../ai/BeliefMap.js').BeliefMap} beliefMap
   * @param {import('../game/Grid.js').Grid} grid
   * @param {Array<{ col: number, row: number }>} existing
   * @param {number} maxCount
   * @param {Array<{ col: number, row: number }>} [excludeTiles=[]]
   * @returns {Array<{ col: number, row: number, role: string, probability: number }>}
   * @private
   */
  _findSweeperTargets(beliefMap, grid, existing, maxCount, excludeTiles = []) {
    const primaryPool = [];
    const fallbackPool = [];
    const probs = beliefMap.probabilities;
    const cols = beliefMap.cols;
    const rows = beliefMap.rows;

    for (let row = 0; row < rows; row++) {
      const offset = row * cols;
      for (let col = 0; col < cols; col++) {
        if (!grid.isWalkable(col, row)) continue;
        const p = probs[offset + col];
        if (p >= MIN_SWEEPER_PROBABILITY) {
          primaryPool.push({ col, row, probability: p });
        } else if (p > 0.002) {
          fallbackPool.push({ col, row, probability: p });
        }
      }
    }

    primaryPool.sort((a, b) => b.probability - a.probability);
    fallbackPool.sort((a, b) => b.probability - a.probability);

    const picked = [];
    const claimed = [...existing];
    const tryPick = (pool, minSep) => {
      for (let i = 0; i < pool.length && picked.length < maxCount; i++) {
        const cand = pool[i];
        if (excludeTiles.some((e) => e.col === cand.col && e.row === cand.row)) {
          continue;
        }
        if (!isSeparated(cand.col, cand.row, claimed, minSep)) continue;
        picked.push({ col: cand.col, row: cand.row, role: SEARCH_ROLES.SWEEPER, probability: cand.probability });
        claimed.push({ col: cand.col, row: cand.row });
      }
    };

    // Prefer pockets with P >= 0.05 at least 4 tiles from existing targets
    tryPick(primaryPool, SWEEPER_MIN_SEPARATION);
    if (picked.length < maxCount) {
      tryPick(fallbackPool, SWEEPER_MIN_SEPARATION);
    }
    if (picked.length < maxCount) {
      tryPick([...primaryPool, ...fallbackPool], MIN_TARGET_SEPARATION);
    }

    // If probability mass is still tightly concentrated, pick nearby corridor flanks
    if (picked.length < maxCount && existing.length > 0) {
      const anchor = existing[0];
      const flankPool = [];
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          if (!grid.isWalkable(col, row)) continue;
          const d = tileDist(col, row, anchor.col, anchor.row);
          if (d >= SWEEPER_MIN_SEPARATION && d <= 11) {
            const topo = evaluateChokepointScore(col, row, grid);
            const score = topo - Math.abs(d - 6.5) * 0.5;
            flankPool.push({ col, row, probability: 0, score });
          }
        }
      }
      flankPool.sort((a, b) => b.score - a.score);
      for (let i = 0; i < flankPool.length && picked.length < maxCount; i++) {
        const cand = flankPool[i];
        if (excludeTiles.some((e) => e.col === cand.col && e.row === cand.row)) continue;
        if (!isSeparated(cand.col, cand.row, claimed, MIN_TARGET_SEPARATION)) continue;
        picked.push({ col: cand.col, row: cand.row, role: SEARCH_ROLES.SWEEPER, probability: 0 });
        claimed.push({ col: cand.col, row: cand.row });
      }
    }

    return picked;
  }

  /**
   * Assigns distinct tactical search sectors to guards currently in SEARCH or SUSPICIOUS.
   * Guards in CHASE are exempt and never redirected.
   * @param {import('./Guard.js').Guard[]} guards
   * @param {import('./BeliefMap.js').BeliefMap} beliefMap
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {Array<{ guardId: string, col: number, row: number, role: string, claimedAt: number }>}
   */
  assignSearchRoles(guards, beliefMap, grid) {
    if (!beliefMap || !beliefMap.active || !grid || !Array.isArray(guards)) {
      this.assignments.clear();
      return [];
    }

    const peak = beliefMap.getPeakCell();
    if (peak.col < 0 || peak.probability <= 0) {
      this.assignments.clear();
      return [];
    }

    // Release guards no longer searching/investigating
    const eligible = [];
    for (let i = 0; i < guards.length; i++) {
      const g = guards[i];
      if (g.state === GUARD_STATES.SEARCH || g.state === GUARD_STATES.SUSPICIOUS) {
        eligible.push(g);
      } else {
        this.assignments.delete(g.id);
      }
    }

    if (eligible.length === 0) {
      return this.getActiveAssignments();
    }

    // Build distinct candidate targets: Peak -> Chokepoint -> Area Sweepers
    const candidates = [{ col: peak.col, row: peak.row, role: SEARCH_ROLES.PEAK }];
    const claimedTiles = [{ col: peak.col, row: peak.row }];

    const choke = this._findChokepointTarget(peak, beliefMap, grid);
    if (choke) {
      candidates.push({ col: choke.col, row: choke.row, role: SEARCH_ROLES.CHOKEPOINT });
      claimedTiles.push({ col: choke.col, row: choke.row });
    }

    const neededSweepers = Math.max(0, eligible.length - candidates.length);
    if (neededSweepers > 0) {
      const sweepers = this._findSweeperTargets(beliefMap, grid, claimedTiles, neededSweepers);
      for (let i = 0; i < sweepers.length; i++) {
        candidates.push({
          col: sweepers[i].col,
          row: sweepers[i].row,
          role: SEARCH_ROLES.SWEEPER
        });
      }
    }

    // Assign guards greedily to distinct candidates minimizing path distance
    const unassignedGuards = new Set(eligible);
    const assignedTargets = [];
    const newAssignments = new Map();

    for (let cIdx = 0; cIdx < candidates.length && unassignedGuards.size > 0; cIdx++) {
      const cand = candidates[cIdx];
      if (!isSeparated(cand.col, cand.row, assignedTargets, MIN_TARGET_SEPARATION)) {
        continue;
      }

      let bestGuard = null;
      let bestCost = Infinity;

      for (const guard of unassignedGuards) {
        const cost = computePathCost(guard, cand.col, cand.row, grid);
        if (cost < bestCost) {
          bestCost = cost;
          bestGuard = guard;
        }
      }

      if (!bestGuard || !Number.isFinite(bestCost)) {
        continue;
      }

      unassignedGuards.delete(bestGuard);
      assignedTargets.push({ col: cand.col, row: cand.row });

      const entry = {
        guardId: bestGuard.id,
        col: cand.col,
        row: cand.row,
        role: cand.role,
        claimedAt: this._simTime
      };
      newAssignments.set(bestGuard.id, entry);

      // Avoid resetting a guard's active sweep if already working the same tile & role
      const prev = this.assignments.get(bestGuard.id);
      const unchanged =
        prev &&
        prev.col === cand.col &&
        prev.row === cand.row &&
        prev.role === cand.role &&
        bestGuard.searchTarget &&
        bestGuard.searchTarget.col === cand.col &&
        bestGuard.searchTarget.row === cand.row;

      if (!unchanged && typeof bestGuard.assignSearchTarget === 'function') {
        bestGuard.assignSearchTarget(cand.col, cand.row, cand.role, grid);
      }
    }

    this.assignments = newAssignments;
    return this.getActiveAssignments();
  }

  /**
   * Assigns a fresh unsearched high-probability sector to a guard that just cleared its previous one.
   * Returns true if a new sector was assigned, false if the guard should return to patrol.
   * @param {import('./Guard.js').Guard} guard
   * @param {import('./Guard.js').Guard[]} allGuards
   * @param {import('./BeliefMap.js').BeliefMap} beliefMap
   * @param {import('../game/Grid.js').Grid} grid
   * @returns {boolean}
   */
  requestNextSector(guard, allGuards, beliefMap, grid) {
    if (!guard || guard.state === GUARD_STATES.CHASE || !beliefMap || !beliefMap.active) {
      if (guard) this.releaseAssignment(guard.id);
      return false;
    }

    const prevTarget = this.assignments.get(guard.id) ?? guard.searchTarget;
    this.assignments.delete(guard.id);

    const otherTargets = [];
    for (const [id, entry] of this.assignments.entries()) {
      if (id !== guard.id) {
        otherTargets.push({ col: entry.col, row: entry.row });
      }
    }

    const exclude = prevTarget ? [{ col: prevTarget.col, row: prevTarget.row }] : [];
    const nextCandidates = this._findSweeperTargets(beliefMap, grid, otherTargets, 2, exclude);

    for (let i = 0; i < nextCandidates.length; i++) {
      const cand = nextCandidates[i];
      if (cand.probability < MIN_SWEEPER_PROBABILITY * 0.5) continue;
      if (!isSeparated(cand.col, cand.row, otherTargets, MIN_TARGET_SEPARATION)) continue;

      const cost = computePathCost(guard, cand.col, cand.row, grid);
      if (!Number.isFinite(cost)) continue;

      this.assignments.set(guard.id, {
        guardId: guard.id,
        col: cand.col,
        row: cand.row,
        role: SEARCH_ROLES.SWEEPER,
        claimedAt: this._simTime
      });
      guard.assignSearchTarget(cand.col, cand.row, SEARCH_ROLES.SWEEPER, grid);
      return true;
    }

    return false;
  }
}

export default Coordinator;
