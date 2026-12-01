# Rubik's Cube Solver

A fast, deterministic 3×3×3 Rubik's Cube solver in a single file, written
from scratch for make.fun's
["Build the best Rubik's Cube solver, 29 November 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
($175 in USDC).

`main.ts` (Node 22, no dependencies) reads ten scrambled cubes and writes a
solving move sequence for each — short, in the half-turn metric, and verified
by replay before it is accepted.

## Results

Measured locally with the bounty kit (`grade-local`, two runs):

| | Practice set (10 cubes) | v3 (for comparison) |
|---|---|---|
| **Score** | **771,318** (house baseline: 564,967) | 715,552 |
| **Solution lengths** | 16, 17, 16, 15, 17, 19, 20, 19, 20, 17 | 16, 19, 18, 20, 17, 19, 20, 19, 20, 17 |
| **Time** | ~37 s of the 60 s budget | ~19 s |
| **Determinism** | two runs byte-identical | two runs byte-identical |

The same version also scores 801,507 / 773,423 / 804,726 on three
independent random sets (seeds 42, 7, 123; v3: 756,642 / 773,423 / 773,459)
and 828,093 on a blind set (seed 2026; v3: 823,858), so the gain is not
practice overfitting. Honest limit: the practice leaderboard top is
843,270 (near-optimal, ~16.3 moves/cube); this solver averages 17.8
moves/cube on the practice set. Closing that gap would need a near-optimal
search, which does not fit the bounty's 1 MiB / 60 s / 1 CPU limits.

## How it works

Kociemba's two-phase algorithm, pushed as far as the bounty limits allow:

1. **Phase 1** drives the cube into the subgroup G1 (all corners and edges
   oriented, middle-slice edges back in the slice); **phase 2** solves it
   inside G1. Both phases are iterative-deepening searches guided by pruning
   tables built at start-up by breadth-first search over projected
   coordinates (twist/flip/slice, then corner/edge permutation with parity).
2. The same cube is solved from **six views** (three axes, each normal and
   inverted) plus **NISS probes** (Normal Inverse Scramble Search): depth-1
   prefixes in both forms — NISS-B (solve the inverse of a one-move prefix)
   and NISS-A (solve a one-move prefix of the inverse scramble) — and
   **depth-2 NISS-B prefixes** for the hardest cubes. The shortest solution
   that replays to a solved cube wins. (One historical note: the NISS-A
   candidate order was wrong in v3 — `[P⁻¹, inv(M')]` does not solve the
   cube; the correct order is `[inv(M'), P⁻¹]`. Fixing it was worth
   +12,422 on the practice set.)
3. The search budget is counted in **nodes, never wall-clock time**, so two
   runs on the same input write identical bytes. Every view and probe is
   only searched for solutions strictly better than the best already known,
   so the doubled node budget actually converts into shorter solutions.
   Tables are generated at runtime — nothing precomputed is shipped, and
   the whole entry is ~51 KB against the 1 MiB cap.
4. Input is validated before searching: a cube that breaks a solvability
   invariant (corner twist, edge flip, permutation parity) is rejected
   immediately with a warning on stderr instead of burning the node budget.

## Run it

Requires **Node 22.18+** (type stripping is on by default there; on older
22.x run with `--experimental-strip-types`).

```sh
node main.ts
```

By default it reads `/input/<id>/cube.txt` and writes
`/output/<id>/solution.txt` for each case, as the bounty harness expects.
Point it elsewhere with environment variables:

```sh
MAKEFUN_INPUT_DIR=./my-input MAKEFUN_OUTPUT_DIR=./my-output node main.ts
```

Input is a 54-letter facelet string in Kociemba order (U, R, F, D, L, B).
Output is a space-separated move string (`U`, `U'`, `U2`, …) in the
half-turn metric, or empty (with a warning on stderr) for an invalid or
unsolvable cube.

## Tests

```sh
npm test
```

The suite runs the solver end-to-end through its real entry point and
checks every solution against an independent cube simulator written from
3D geometry in the test file (no shared code with the solver), plus edge
cases — solved cube, invalid strings, impossible cubes — and a
two-runs-byte-identical determinism check. CI runs the same suite on every
push.

## Layout

| File | What it is |
|---|---|
| `main.ts` | the whole solver (entry point) |
| `test/solver.test.mjs` | tests + independent simulator |
| `package.json` | `npm test` (no dependencies) |
| `.github/workflows/ci.yml` | CI: tests + entry-size check |
| `LICENSE` | MIT |

Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.
