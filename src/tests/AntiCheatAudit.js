import { Constants } from '../utils/Constants.js';
import { BeliefMap } from '../ai/BeliefMap.js';
import { Perception } from '../ai/Perception.js';

function nowMs() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Inspects an object's own keys/property names for forbidden player references.
 * Allows explicit snapshot memory field "lastKnownPlayerPos" on Guard instances.
 * @param {object} target
 * @param {object|null} playerRef
 * @param {Set<string>} allowedKeys
 * @returns {string|null} Failure reason, or null if clean
 */
function findPlayerLeak(target, playerRef, allowedKeys = new Set()) {
  if (!target || typeof target !== 'object') {
    return null;
  }

  const names = new Set([
    ...Object.keys(target),
    ...Object.getOwnPropertyNames(target)
  ]);

  for (const key of names) {
    if (allowedKeys.has(key)) {
      continue;
    }

    if (/^player$/i.test(key) || /playerRef|playerObj|livePlayer/i.test(key)) {
      return `Forbidden property name "${key}"`;
    }

    let val;
    try {
      val = target[key];
    } catch {
      continue;
    }

    if (playerRef && val === playerRef) {
      return `Property "${key}" holds direct reference to Player instance`;
    }
    if (val && typeof val === 'object' && val.constructor && val.constructor.name === 'Player') {
      return `Property "${key}" is an instance of Player`;
    }
  }

  return null;
}

/**
 * Executes a single timed assertion test safely.
 * @param {string} id
 * @param {string} name
 * @param {() => string} fn Returns detail string on pass; throws on failure
 */
function runTest(id, name, fn) {
  const start = nowMs();
  try {
    const detail = fn();
    const durationMs = parseFloat(Math.max(0.01, nowMs() - start).toFixed(2));
    return { id, name, passed: true, durationMs, detail };
  } catch (err) {
    const durationMs = parseFloat(Math.max(0.01, nowMs() - start).toFixed(2));
    return {
      id,
      name,
      passed: false,
      durationMs,
      detail: err instanceof Error ? err.message : String(err)
    };
  }
}

/**
 * In-browser Anti-Cheat Architectural Compliance Audit Suite.
 * Verifies live Guard, BeliefMap, and Coordinator instances strictly enforce
 * the No-Cheating AI Boundary, negative information sweeps, and LOS occlusion.
 *
 * @param {{
 *   guards: Array<object>,
 *   beliefMap: BeliefMap,
 *   coordinator: object,
 *   player: object,
 *   grid: import('../game/Grid.js').Grid
 * }} context
 */
export function runAntiCheatAudit({ guards, beliefMap, coordinator, player, grid }) {
  const results = [
    // Test 1: Guard Memory Isolation
    runTest('T1', 'Guard Memory Isolation', () => {
      if (!Array.isArray(guards) || guards.length === 0) {
        throw new Error('No active guard instances to inspect.');
      }

      const allowed = new Set(['lastKnownPlayerPos']);
      for (let i = 0; i < guards.length; i++) {
        const g = guards[i];
        const leak = findPlayerLeak(g, player, allowed);
        if (leak) {
          throw new Error(`Guard ${g.id}: ${leak}`);
        }
        if (g.fsm) {
          const fsmLeak = findPlayerLeak(g.fsm, player);
          if (fsmLeak) {
            throw new Error(`Guard ${g.id}.fsm: ${fsmLeak}`);
          }
        }
      }

      return `Inspected ${guards.length} live guards: 0 live player references`;
    }),

    // Test 2: BeliefMap Data Isolation
    runTest('T2', 'BeliefMap Data Isolation', () => {
      if (!beliefMap) {
        throw new Error('BeliefMap instance is missing.');
      }

      const leak = findPlayerLeak(beliefMap, player);
      if (leak) {
        throw new Error(`BeliefMap: ${leak}`);
      }

      if (!(beliefMap.probabilities instanceof Float32Array)) {
        throw new Error('BeliefMap probabilities must be an isolated Float32Array.');
      }

      return `Verified ${beliefMap.cols}x${beliefMap.rows} Float32Array belief grid: 0 player links`;
    }),

    // Test 3: Coordinator Isolation
    runTest('T3', 'Coordinator Isolation', () => {
      if (!coordinator) {
        throw new Error('Coordinator instance is missing.');
      }

      const leak = findPlayerLeak(coordinator, player);
      if (leak) {
        throw new Error(`Coordinator: ${leak}`);
      }

      const active =
        typeof coordinator.getActiveAssignments === 'function'
          ? coordinator.getActiveAssignments()
          : [];
      for (let i = 0; i < active.length; i++) {
        const a = active[i];
        if (
          typeof a.guardId !== 'string' ||
          !Number.isInteger(a.col) ||
          !Number.isInteger(a.row)
        ) {
          throw new Error('Coordinator assignment contains non-primitive payload.');
        }
      }

      return `Verified Coordinator & ${active.length} assignments: pure belief/topology inputs`;
    }),

    // Test 4: Negative Information Verification (isolated sandbox BeliefMap)
    runTest('T4', 'Negative Information Verification', () => {
      if (!grid) {
        throw new Error('Grid instance is missing.');
      }

      // Locate any walkable tile without mutating the live game's BeliefMap
      let targetCol = -1;
      let targetRow = -1;
      for (let r = 1; r < grid.rows - 1 && targetCol === -1; r++) {
        for (let c = 1; c < grid.cols - 1; c++) {
          if (grid.isWalkable(c, r)) {
            targetCol = c;
            targetRow = r;
            break;
          }
        }
      }

      if (targetCol === -1) {
        throw new Error('No walkable tile available for negative-evidence probe.');
      }

      const tempMap = new BeliefMap(grid);
      tempMap.seedObservation(targetCol, targetRow, 1.0);
      const before = tempMap.getTileProbability(targetCol, targetRow);
      if (before <= 0) {
        throw new Error('Failed to seed probe probability.');
      }

      const ts = grid.tileSize;
      const x0 = targetCol * ts - 4;
      const y0 = targetRow * ts - 4;
      const x1 = (targetCol + 1) * ts + 4;
      const y1 = (targetRow + 1) * ts + 4;
      const mockPolygon = [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 }
      ];

      tempMap.update(Constants.BELIEF_DIFFUSION_INTERVAL, [mockPolygon]);
      const after = tempMap.getTileProbability(targetCol, targetRow);
      if (after !== 0) {
        throw new Error(`Expected visible tile probability 0.0, got ${after}`);
      }

      return `Tile [${targetCol}, ${targetRow}] dropped ${(before * 100).toFixed(0)}% -> 0% on visual sweep`;
    }),

    // Test 5: Line-of-Sight Ray Obstruction
    runTest('T5', 'Line-of-Sight Ray Obstruction', () => {
      if (!grid) {
        throw new Error('Grid instance is missing.');
      }

      // Find an interior wall separating two walkable tiles horizontally or vertically
      let probe = null;
      for (let r = 1; r < grid.rows - 1 && !probe; r++) {
        for (let c = 2; c < grid.cols - 2; c++) {
          if (grid.isWall(c, r) && grid.isWalkable(c - 1, r) && grid.isWalkable(c + 1, r)) {
            probe = { a: { col: c - 1, row: r }, wall: { col: c, row: r }, b: { col: c + 1, row: r } };
            break;
          }
          if (grid.isWall(c, r) && grid.isWalkable(c, r - 1) && grid.isWalkable(c, r + 1)) {
            probe = { a: { col: c, row: r - 1 }, wall: { col: c, row: r }, b: { col: c, row: r + 1 } };
            break;
          }
        }
      }

      if (!probe) {
        throw new Error('Could not locate interior wall probe pair.');
      }

      const start = grid.gridToWorld(probe.a.col, probe.a.row);
      const end = grid.gridToWorld(probe.b.col, probe.b.row);
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      const canSee = Perception.canSeeTarget(
        start.x,
        start.y,
        angle,
        Constants.GUARD_FOV_ANGLE,
        Constants.GUARD_VIEW_DISTANCE,
        end.x,
        end.y,
        grid
      );

      if (canSee) {
        throw new Error(
          `LOS leaked through wall [${probe.wall.col}, ${probe.wall.row}]!`
        );
      }

      return `Ray blocked cleanly by wall [${probe.wall.col}, ${probe.wall.row}] (canSeeTarget=false)`;
    })
  ];

  const allPassed = results.every((r) => r.passed);
  return {
    allPassed,
    results,
    verdict: allPassed
      ? 'VERIFIED: GUARDS OPERATE EXCLUSIVELY ON INCOMPLETE SENSORY OBSERVATIONS'
      : 'AUDIT FAILED: ONE OR MORE ISOLATION CHECKS DETECTED A VIOLATION'
  };
}

export default runAntiCheatAudit;
