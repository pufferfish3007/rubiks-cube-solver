# Rubik's Cube solver

A Kociemba two-phase 3x3x3 solver, written from scratch for make.fun's
"Build the best Rubik's Cube solver, 29 November 2026" bounty.

`main.ts` (Node 22, no dependencies) reads `/input/<id>/cube.txt` for ten
scrambled cubes and writes `/output/<id>/solution.txt` for each: a
space-separated move string in the half-turn metric that solves the cube.

How it works: the cube is driven into the subgroup G1 (all corners and
edges oriented, middle-slice edges back in the slice) and then solved
inside G1, both phases by iterative-deepening search guided by pruning
tables built at start-up by breadth-first search over projected
coordinates (twist/flip/slice, then corner/edge permutation with parity).
The search budget is counted in nodes, never in wall-clock time, so two
runs on the same input write identical bytes. The same cube is also solved
from its inverse and from re-oriented views, plus depth-1 NISS probes
(solve the inverse of a one-move prefix, then invert the result); the
shortest solution that replays to a solved cube wins.

Local practice-set score: **715,552** (house baseline: 564,967), all ten
cubes solved, in about 19 seconds.

Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in USDC.
