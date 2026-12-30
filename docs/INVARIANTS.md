# Simulation Invariants

Every pull request and commit must pass headless verification against these invariants across at least 10 distinct seeds:

1. **Determinism Law**
   Running `SimulationEngine` twice with identical `WorldConfig` and `seed` for 10 simulated years must produce byte-identical final snapshots and event logs.

2. **Numerical Integrity Law**
   No agent attribute (`hunger`, `health`, `energy`, `age`, `trust`, `reputation`, `inventory`) or tile resource value may ever become `NaN`, `Infinity`, or fall outside its defined bounds.

3. **Resource Conservation Law**
   For every resource type, total world stock + total agent inventories at Tick `T` must equal:
   `Initial Stock + Natural Regeneration - Consumption - Natural Decay`.
   Zero silent creation or duplication during trade, theft, or sharing.

4. **Non-Trivial Survival Envelope (Milestone 1+)**
   Across 20 random seeds with 12 founders and winter scarcity:
   - Survival to Year 10 must occur in **50%–85%** of seeds (proving neither guaranteed extinction nor trivial immortality).

5. **Knowledge Mortality Law (Milestone 2+)**
   If all agents possessing a learned skill or discovery die before transmitting it, that knowledge must disappear from the population until independently rediscovered.

6. **Event Traceability Law**
   Every chronicle event must include `tick`, `year`, `season`, `location`, `actorIds`, and `cause` referencing actual simulation state—never flavor text detached from mechanics.
