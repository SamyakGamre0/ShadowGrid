# ShadowGrid: Probabilistic Multi-Agent Stealth Search Simulation

> **A zero-dependency 2D tactical stealth AI research sandbox demonstrating non-cheating perception, inter-agent radio communication, Bayesian belief diffusion, negative visual evidence elimination, and coordinated multi-guard search.**

---

## Abstract

Most stealth video games simulate "intelligent" guards by giving AI agents privileged access to the player's true world coordinates and applying artificial delays or rubber-banding heuristics. **ShadowGrid** eliminates this shortcut entirely. Every guard operates strictly inside an enforced **No-Cheating Information Boundary**, reasoning solely from:

1. Wall-occluded ray-casted visual observations (`Perception.js`).
2. Anonymized acoustic impulse events containing only spatial coordinates and intensity (`Sound.js`).
3. Sanitized, immutable radio reports relayed between guards (`Radio.js`).
4. A shared discrete Bayesian probability distribution updated via spatial diffusion and negative visual coverage (`BeliefMap.js`).

Built with **vanilla modern ES modules, HTML5 Canvas 2D, native Web Audio API, and Vite 5**, ShadowGrid runs 100% client-side with zero runtime dependencies and includes a built-in **Simple vs. Smart AI comparison mode**, automated **CSV telemetry logger**, and an executable **in-browser Anti-Cheat Compliance Audit suite**.

---

## Problem Statement

Traditional finite-state-machine (FSM) guard AI exhibits two common failure modes:

- **Omniscience (Unfair AI):** When line-of-sight breaks, guards still read `player.x / player.y`, causing them to track players unnaturally behind walls.
- **Amnesia (Naive AI):** Guards strictly constrained to local vision immediately abandon pursuit when the target turns a corner, leaving the player trivially safe.

ShadowGrid solves the gap between these extremes by coupling **strict sensory isolation** with **probabilistic spatial reasoning** and **decentralized sector coordination**.

---

## System Architecture

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        PHYSICAL SIMULATION TRUTH                           │
│   Game.js  ·  Grid.js (28x20 Uint8Array)  ·  Player.js  ·  LevelManager.js │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │
                                ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                     SENSORY PERCEPTION PIPELINE                            │
│  • Perception.js  → Amanatides & Woo Grid DDA Ray Casting (48 rays / cone) │
│  • Sound.js       → Anonymized { x, y, radius, intensity, timestamp }      │
│  • Radio.js       → Immutable { senderId, type, location, timestamp }      │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │
         ═══════════════════════╪═══════════════════════
         ║   STRICT NO-CHEATING INFORMATION BOUNDARY   ║  ◄── Audited via [U]
         ║   (Zero references to Player object/coords) ║
         ═══════════════════════╪═══════════════════════
                                │
                                ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                  AUTONOMOUS MULTI-AGENT INTELLIGENCE                       │
│  • Guard.js       → 5-State FSM (PATROL/SUSPICIOUS/CHASE/SEARCH/RETURN)    │
│  • Pathfinding.js → Binary Min-Heap A* Grid Navigation (Manhattan h)       │
│  • BeliefMap.js   → Float32Array Bayesian Diffusion & Negative Evidence    │
│  • Coordinator.js → Peak / Chokepoint / Sweeper Sector Assignment          │
└───────────────────────────────┬────────────────────────────────────────────┘
                                │
                                ▼
┌────────────────────────────────────────────────────────────────────────────┐
│              TELEMETRY, VISUALIZATION & VERIFICATION LAYER                 │
│  • Heatmap.js          → 6-Stop Spectral Belief Overlay + Role Lines [H]   │
│  • ExperimentLogger.js → Simple vs. Smart AI Stats & CSV Export [T]        │
│  • AudioFX.js          → Native Web Audio API Synthesized SFX [O]          │
│  • AntiCheatAudit.js   → Live 5-Assertion Compliance Modal [U]             │
└────────────────────────────────────────────────────────────────────────────┘
```

### Core Innovation: Strict No-Cheating Information Boundary

- `Guard`, `BeliefMap`, `Coordinator`, `StateMachine`, `Perception`, `Pathfinding`, `SoundSystem`, and `RadioSystem` **never import, receive, or store a reference to `Player`**.
- The moment a target breaks line-of-sight, a guard retains only the frozen primitive coordinate of `lastKnownPlayerPos` and cannot observe live movement behind cover.
- Sound events emitted by footsteps or thrown distraction rocks are stripped of emitter identity before perception delivery.
- Radio alerts are frozen immutable records containing only `{ id, senderId, senderName, type, location: { x, y }, timestamp }` and are subject to spatial/temporal deduplication and a 4-second per-guard cooldown to prevent broadcast loops.

---

## Mathematical Foundations

### 1. Discrete Spatial Probability Distribution (`BeliefMap.js`)

Over the $28 \times 20$ grid ($N = 560$ tiles), the belief state assigns a probability $P_{c,r}(t) \ge 0$ to each walkable cell $(c, r)$ such that:

$$\sum_{c=0}^{C-1} \sum_{r=0}^{R-1} P_{c,r}(t) = 1.0, \qquad P_{c,r}(t) = 0 \quad \forall (c, r) \in \text{WALL}$$

When a guard loses visual contact at $(c_0, r_0)$, a localized prior is seeded:

$$P_{c_0, r_0} = 0.5, \qquad P_{n} = \frac{0.5}{|N_{\text{walk}}(c_0, r_0)|} \quad \forall n \in N_{\text{walk}}(c_0, r_0)$$

Acoustic alerts inject competing probability mass into the distribution via `seedAcousticObservation()` without erasing prior beliefs, then renormalize.

### 2. Wall-Constrained Spatial Diffusion Kernel

At $5\text{ Hz}$ (`BELIEF_DIFFUSION_INTERVAL = 0.2s`), probability spreads through corridors using a double-buffered cardinal convolution kernel ($\alpha = 0.6$ retention, $1 - \alpha = 0.4$ spread):

$$P'_{c,r} = \alpha P_{c,r} + \sum_{u \in N_{\text{walk}}(c,r)} \frac{1 - \alpha}{|N_{\text{walk}}(u)|} P_{u}$$

Because walls are excluded from $N_{\text{walk}}$, probability mass physically flows through doorways and hallways like tactical smoke rather than bleeding through solid barriers.

### 3. Negative Information Elimination

For every guard's closed wall-clipped vision cone polygon $V_k$, any tile center $(x_c, y_r)$ falling inside $V_k$ (verified via bounding-box pre-filter and even-odd ray-casting) provides **negative visual evidence**:

$$P_{c,r} \leftarrow 0.0 \quad \forall (c,r) \text{ such that } (x_c, y_r) \in \bigcup_k V_k$$

The remaining distribution is immediately renormalized:

$$P_{c,r} \leftarrow \frac{P_{c,r}}{S}, \qquad S = \sum P_{i,j}$$

If $S \le 10^{-4}$, the map deactivates cleanly because the entire suspect region has been cleared.

### 4. Normalized Shannon Entropy (Dispersion Index)

Live uncertainty displayed in the HUD telemetry bar is computed as:

$$H_{\text{norm}} = \frac{-\sum_{P_i > 0} P_i \ln P_i}{\ln N_{\text{walkable}}} \in [0, 1]$$

Low entropy indicates a tightly localized suspect; rising entropy reflects uncertainty diffusing across multiple corridors.

---

## Multi-Guard Coordinated Search (`Coordinator.js`)

When `BeliefMap` is active, searching and suspicious guards avoid crowding the same tile by receiving distinct tactical roles computed purely from probability mass, grid topology, and A\* path distance:

| Role | Target Selection Criterion | Overlay Color |
| :--- | :--- | :--- |
| **`PEAK`** | Highest probability cell $\arg\max P_{c,r}$, assigned to closest guard via A\* | Orange |
| **`CHOKEPOINT`** | Nearest narrow doorway / corridor pinch intercepting exits from the peak cluster | Cyan |
| **`SWEEPER`** | Secondary probability pockets ($P \ge 0.05$) separated by $\ge 4$ tiles | Purple |

- Enforces a **minimum 3-tile separation** between all active guard destinations.
- Guards actively pursuing a live visual target (`CHASE`) are exempt from reassignment.
- When a guard finishes sweeping its assigned sector without finding a target, it requests a new unsearched high-probability pocket from `Coordinator.requestNextSector()` or returns to patrol (`RETURN`).

---

## Simple AI vs. Smart AI Comparison Methodology

Press `M` (or click the mode button in the top bar) to toggle between two controlled experimental conditions on identical maps:

| Capability | Simple AI (`SIMPLE` — Naive Baseline) | Smart AI (`SMART` — Bayesian System) |
| :--- | :---: | :---: |
| Vision Cone & LOS Pursuit | Yes | Yes |
| Acoustic Hearing (Footsteps / Rocks) | **No (Deaf)** | Yes |
| Inter-Guard Radio Broadcasts | **No** | Yes (4s cooldown, deduped) |
| Lost-LOS Investigation & Search | **No** (1.0s pause → `RETURN`) | Yes (`SUSPICIOUS → SEARCH`) |
| Bayesian Belief Heatmap | Inactive | Active (diffusion + negative info) |
| Coordinated Sector Assignment | **No** | Yes (Peak / Chokepoint / Sweeper) |

Every completed round (`CAUGHT` or `ESCAPED`) is automatically recorded by `ExperimentLogger.js`. Press `T` to inspect live comparative metrics (rounds played, catch rate %, average time to catch, average round duration) and click **`[ EXPORT EXPERIMENT CSV ]`** to download `shadowgrid_experiment_data.csv`:

```csv
Round,AI_Mode,Outcome,Duration_Seconds,Rocks_Used,Timestamp
1,SIMPLE,ESCAPED,18.42,1,2026-12-25T13:00:00.000Z
2,SMART,CAUGHT,9.75,2,2026-12-25T13:00:15.000Z
```

---

## Levels Overview

All 3 maps are $28 \times 20$ tile grids (`896 × 640 px` at `32 px/tile`) with verified walkable spawns, reachable extraction pads, hiding alcoves, and collision-free patrol loops:

| Key | Level | Spawn | Extraction | Guards | Tactical Focus |
| :-: | :--- | :---: | :---: | :-: | :--- |
| `1` | **Site Alpha: Operations Depot** | `[2, 2]` | `[26, 18]` | 4 | Balanced office corridors, doorways, choke points |
| `2` | **Site Bravo: Research Complex** | `[2, 2]` | `[25, 17]` | 4 | Central containment lab, twin airlocks, server-rack alcoves |
| `3` | **Site Charlie: Subterranean Vault** | `[2, 17]` | `[14, 10]` | 4 | High wall density, concentric vault core, twin blast doors |

---

## Controls Reference

| Key / Input | Action |
| :--- | :--- |
| `W A S D` / `Arrow Keys` | Move operator (continuous normalized sub-tile movement) |
| `Left Click` / `Space` | Throw distraction rock (aim with mouse or facing angle; 3 per round) |
| `H` | Toggle Bayesian Suspicion Heatmap & Coordination target lines |
| `M` | Toggle AI Mode (`SMART` Advanced vs. `SIMPLE` Naive) |
| `1` / `2` / `3` | Hot-swap between Site Alpha, Site Bravo, and Site Charlie |
| `N` | Advance to next facility on victory (`1 → 2 → 3 → 1`) |
| `Space` (Round Over) | Replay current level |
| `T` | Toggle Experiment Telemetry Modal & CSV Export |
| `U` | Run & display Live Anti-Cheat AI Compliance Audit Modal |
| `P` | Capture PNG screenshot of current canvas (`shadowgrid_screenshot_*.png`) |
| `O` | Mute / unmute synthesized Web Audio API SFX |
| `?` / `/` | Toggle Field Manual & Controls Legend Modal |
| `Esc` | Close active modal overlay |

---

## Setup, Build & Deployment

### Local Development

```bash
npm install
npm run dev
```

Open the Vite dev URL shown in the terminal (default: `http://localhost:5173`).

### Production Build (Static Hosting / GitHub Pages)

`vite.config.js` is configured with `base: './'` so all bundle references use relative paths and deploy cleanly to any subpath (such as GitHub Pages, Netlify, Vercel, or local static servers):

```bash
npm run build
npm run preview
```

The production bundle is emitted to `dist/` with zero external assets or runtime dependencies.

---

## Verification & Academic Defense Guide

During live evaluation or viva demonstration, press **`U`** (or click **`[U] AI AUDIT`**) to execute `src/tests/AntiCheatAudit.js` against the running engine instances. The suite runs 5 real-time assertions and displays timed `[PASS]` / `[FAIL]` badges:

1. **`T1` — Guard Memory Isolation:** Uses `Object.keys()` and `Object.getOwnPropertyNames()` across every live `Guard` and its `StateMachine` to confirm no property holds a `Player` reference.
2. **`T2` — BeliefMap Data Isolation:** Confirms `BeliefMap` stores strictly an isolated `Float32Array` with zero `Player` references.
3. **`T3` — Coordinator Isolation:** Confirms `Coordinator` has zero `Player` access and emits only primitive `{ guardId, col, row, role, claimedAt }` assignments.
4. **`T4` — Negative Information Verification:** Runs an isolated sandbox `BeliefMap` test confirming a tile inside a mock vision polygon drops strictly to probability `0.0`.
5. **`T5` — Line-of-Sight Ray Obstruction:** Casts a live `Perception.canSeeTarget()` ray across an interior wall tile of the active level and asserts occlusion returns `false`.

Use **`P`** (`[P] SNAP`) with **`H`** toggled ON or OFF to capture high-resolution canvas evidence figures directly for your project report.

---

## Project Structure

```text
ShadowGrid/
├── index.html
├── package.json
├── vite.config.js
├── public/
│   └── favicon.svg
└── src/
    ├── main.js
    ├── style.css
    ├── utils/
    │   └── Constants.js
    ├── game/
    │   ├── Game.js
    │   ├── Grid.js
    │   ├── Player.js
    │   └── LevelManager.js
    ├── ai/
    │   ├── Perception.js
    │   ├── StateMachine.js
    │   ├── Guard.js
    │   ├── BeliefMap.js
    │   └── Coordinator.js
    ├── systems/
    │   ├── Pathfinding.js
    │   ├── Sound.js
    │   ├── Radio.js
    │   ├── AudioFX.js
    │   └── ExperimentLogger.js
    ├── ui/
    │   └── Heatmap.js
    ├── tests/
    │   └── AntiCheatAudit.js
    └── levels/
        ├── level1.json
        ├── level2.json
        └── level3.json
```

---

## License

See [LICENSE](./LICENSE) for details.
