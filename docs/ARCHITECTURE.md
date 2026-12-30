# Emergent Civilization Simulator — Architecture Spec (`civ-sim-core`)

## 1. Core Mandate
Let code create history. Never script historical outcomes.
Civilization-level phenomena (agriculture, currency, property norms, settlements, governance, trade networks) must emerge strictly from individual agent needs, perception, memory, utility scoring, and physical world affordances.

## 2. Hard Prohibitions (Automatic Rejection)
- **NO top-down unlocks:** Never write threshold triggers such as `if (population > 30) unlockAgriculture()` or `if (trades > 20) createCurrency()`.
- **NO `Math.random()`:** Every stochastic decision must use the deterministic seeded PRNG (`src/sim/prng.ts`).
- **NO DOM, Canvas, PixiJS, React, or `window` imports inside `src/sim/`:** The simulation core must remain 100% headless and runnable in Node/Vitest.
- **NO global omniscience:** Agents may only read tiles, resources, and other agents within their local perception radius or their own bounded memory.
- **NO full-tick history snapshots:** Rewind is implemented strictly via periodic keyframes (every 1 simulated year) plus deterministic replay.

## 3. Repository Structure
- `src/sim/prng.ts` — Deterministic seeded PRNG (`mulberry32`).
- `src/sim/contract.ts` — Public read-only types and engine interface exposed to UI clients.
- `src/sim/world/` — Layer 1: Continents, islands, biomes, seasons, ecological carrying capacity, resource regeneration.
- `src/sim/agents/` — Layer 2: Biology, personality, skills, bounded decaying memory, Utility AI.
- `src/sim/interactions/` — Layer 3: Sharing, bilateral barter, theft, teaching, conflict.
- `src/sim/emergence/` — Layer 4 (Derived readouts & local protocols): Settlements, norms, tech diffusion, trade networks.
- `src/sim/history/` — Layer 5: Traceable event ledger, annual keyframes, demographic/economic telemetry.
- `src/sim/engine.ts` — Fixed-timestep simulation loop and public `SimulationEngine` class.
- `src/tests/` — Headless Vitest suites validating determinism, conservation laws, and multi-seed survival.

## 4. Two-Repo Boundary
This repository publishes two static artifacts to GitHub Pages on every passing push to `main`:
1. `engine.js` — Single-file ESM browser bundle of `src/sim/index.ts`.
2. `contract.ts` — Exact TypeScript interface consumed by the separate UI repository (`civ-sim-ui`).
