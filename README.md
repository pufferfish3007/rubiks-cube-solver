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

| | Practice set (10 cubes) |
|---|---|
| **Score** | **715,552** (house baseline: 564,967) |
| **Solution lengths** | 16, 19, 18, 20, 17, 19, 20, 19, 20, 17 |
| **Time** | ~19 s of the 60 s budget |
| **Determinism** | two runs byte-identical |

The final set is a new draw, so these numbers describe the practice set
only — but the solver also beats its previous version on three independent
random sets (seeds 42, 7, 123), so the gain is not practice overfitting.

## How it works

Kociemba's two-phase algorithm, pushed as far as the bounty limits allow:

1. **Phase 1** drives the cube into the subgroup G1 (all corners and edges
   oriented, middle-slice edges back in the slice); **phase 2** solves it
   inside G1. Both phases are iterative-deepening searches guided by pruning
   tables built at start-up by breadth-first search over projected
   coordinates (twist/flip/slice, then corner/edge permutation with parity).
2. The same cube is solved from **six views** (three axes, each normal and
   inverted) plus **depth-1 NISS probes** (solve the inverse of a one-move
   prefix, then invert the result). The shortest solution that replays to a
   solved cube wins.
3. The search budget is counted in **nodes, never wall-clock time**, so two
   runs on the same input write identical bytes. Tables are generated at
   runtime — nothing precomputed is shipped, and the whole entry is ~136 KB
   against the 1 MiB cap.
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
