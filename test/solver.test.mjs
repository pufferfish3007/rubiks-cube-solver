// Tests for the Rubik's Cube solver (main.ts).
//
// The solver is tested end-to-end through its real entry point
// (`node main.ts`, the same way the grader runs it) against an
// INDEPENDENT cube simulator written from 3D geometry in this file:
// every facelet is a (position, normal) pair in integer coordinates and
// a move is a 90-degree rotation about an axis. Nothing here reuses the
// solver's cubie tables, coordinates or search, so a wrong solver cannot
// pass by agreeing with itself.
//
// Run: npm test        (Node >= 22.18; older 22.x: add
//                        --experimental-strip-types, see README.md)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = join(ROOT, 'main.ts');
const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
const FACES = 'URFDLB';

// ------------------------------------------------------------------
// Independent 3D facelet simulator
// ------------------------------------------------------------------

// Facelet i (Kociemba order U 0-8, R 9-17, F 18-26, D 27-35, L 36-44,
// B 45-53, each face row-major as seen from outside) -> [x, y, z] and
// its outward normal. x: L -1 / R +1, y: D -1 / U +1, z: B -1 / F +1.
const POS = [], NRM = [];
for (let i = 0; i < 54; i++) {
  const f = (i / 9) | 0, j = i % 9, r = (j / 3) | 0, c = j % 3;
  if (f === 0) { POS.push([c - 1, 1, r - 1]); NRM.push([0, 1, 0]); }       // U
  else if (f === 1) { POS.push([1, 1 - r, 1 - c]); NRM.push([1, 0, 0]); }  // R: cols F -> B as seen from the right
  else if (f === 2) { POS.push([c - 1, 1 - r, 1]); NRM.push([0, 0, 1]); }  // F
  else if (f === 3) { POS.push([c - 1, -1, 1 - r]); NRM.push([0, -1, 0]); } // D
  else if (f === 4) { POS.push([-1, 1 - r, c - 1]); NRM.push([-1, 0, 0]); } // L
  else { POS.push([1 - c, 1 - r, -1]); NRM.push([0, 0, -1]); }             // B
}
const key = (p, n) => `${p[0]},${p[1]},${p[2]}|${n[0]},${n[1]},${n[2]}`;
const INDEX = new Map();
for (let i = 0; i < 54; i++) INDEX.set(key(POS[i], NRM[i]), i);

// Integer 90-degree rotations (right-hand rule).
const rotX90 = ([x, y, z]) => [x, -z, y];
const rotXNeg90 = ([x, y, z]) => [x, z, -y];
const rotY90 = ([x, y, z]) => [z, y, -x];
const rotYNeg90 = ([x, y, z]) => [-z, y, x];
const rotZ90 = ([x, y, z]) => [-y, x, z];
const rotZNeg90 = ([x, y, z]) => [y, -x, z];

// face -> [axis (0=x,1=y,2=z), layer coordinate, rotation for one
// clockwise quarter turn as seen from outside that face].
const MOVES = {
  U: [1, 1, rotYNeg90], D: [1, -1, rotY90],
  R: [0, 1, rotXNeg90], L: [0, -1, rotX90],
  F: [2, 1, rotZNeg90], B: [2, -1, rotZ90],
};

function applyMove(state, move) {
  // move: "U", "U'", "U2", ... ; state: 54-char string.
  const face = move[0];
  const power = move.endsWith('2') ? 2 : move.endsWith("'") ? 3 : 1;
  const [axis, layer, rot] = MOVES[face];
  let cur = state.split('');
  for (let p = 0; p < power; p++) {
    const next = cur.slice();
    for (let i = 0; i < 54; i++) {
      if (POS[i][axis] !== layer) continue;
      const np = rot(POS[i]), nn = rot(NRM[i]);
      next[INDEX.get(key(np, nn))] = cur[i];
    }
    cur = next;
  }
  return cur.join('');
}

function applyMoves(state, moves) {
  for (const m of moves) state = applyMove(state, m);
  return state;
}

const MOVE_NAMES = [];
for (const f of FACES) for (const s of ['', "'", '2']) MOVE_NAMES.push(f + s);
const moveName = (m) => MOVE_NAMES[m];

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomScramble(rnd, len) {
  const moves = [];
  let last = -1;
  while (moves.length < len) {
    const f = Math.floor(rnd() * 6);
    if (f === last) continue;
    last = f;
    moves.push(f * 3 + Math.floor(rnd() * 3));
  }
  return moves;
}

// ------------------------------------------------------------------
// Simulator self-checks (the simulator must prove itself before it
// judges the solver)
// ------------------------------------------------------------------

test('simulator: U moves the front top row to the left top row', () => {
  const after = applyMove(SOLVED, 'U');
  assert.equal(after.slice(36, 39), 'FFF'); // L top row now holds F
  assert.equal(after.slice(18, 21), 'RRR'); // F top row now holds R
});

test('simulator: U4, U U\' and sexy x6 return to solved', () => {
  assert.equal(applyMoves(SOLVED, ['U', 'U', 'U', 'U']), SOLVED);
  assert.equal(applyMoves(SOLVED, ['U', "U'"]), SOLVED);
  const sexy = ['R', 'U', "R'", "U'"];
  let s = SOLVED;
  for (let i = 0; i < 6; i++) s = applyMoves(s, sexy);
  assert.equal(s, SOLVED);
});

test('simulator: a scramble followed by its inverse returns to solved', () => {
  const rnd = mulberry32(99);
  const moves = randomScramble(rnd, 17).map(moveName);
  const inv = moves.slice().reverse().map((m) =>
    m.endsWith('2') ? m : m.endsWith("'") ? m[0] : m + "'");
  assert.equal(applyMoves(applyMoves(SOLVED, moves), inv), SOLVED);
});

// ------------------------------------------------------------------
// Solver end-to-end tests
// ------------------------------------------------------------------

function runSolver(inputDir) {
  const outDir = mkdtempSync(join(tmpdir(), 'cube-out-'));
  const res = spawnSync('node', [MAIN], {
    env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: outDir },
    encoding: 'utf8',
    timeout: 120000,
  });
  return { outDir, code: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

// runSolverSafe is the same run, but a non-zero exit is returned as data
// instead of throwing, so a failing solver still yields its output for
// the assertions.
function runSolverSafe(inputDir) {
  return runSolver(inputDir);
}

function writeCases(cases) {
  const dir = mkdtempSync(join(tmpdir(), 'cube-in-'));
  for (const [id, facelets] of Object.entries(cases)) {
    mkdirSync(join(dir, id), { recursive: true });
    writeFileSync(join(dir, id, 'cube.txt'), facelets + '\n');
  }
  return dir;
}

function readSolution(outDir, id) {
  return readFileSync(join(outDir, id, 'solution.txt'), 'utf8').trim();
}

test('solver: random scrambles replay to solved', () => {
  const rnd = mulberry32(42);
  const cases = {};
  const scrambles = [];
  for (let n = 0; n < 6; n++) {
    const moves = randomScramble(rnd, 16 + Math.floor(rnd() * 3));
    scrambles.push(moves);
    cases[`i00${n + 1}`] = applyMoves(SOLVED, moves.map(moveName));
  }
  const inputDir = writeCases(cases);
  const { outDir, code, stderr } = runSolverSafe(inputDir);
  assert.equal(code, 0, `solver exited ${code}: ${stderr}`);
  assert.equal(stderr, '', `unexpected stderr: ${stderr}`);
  for (let n = 0; n < 6; n++) {
    const id = `i00${n + 1}`;
    const sol = readSolution(outDir, id);
    const moves = sol === '' ? [] : sol.split(/\s+/);
    assert.ok(moves.length >= 1 && moves.length <= 22, `${id}: length ${moves.length}`);
    for (const m of moves) assert.ok(MOVE_NAMES.includes(m), `${id}: bad move ${m}`);
    assert.equal(applyMoves(cases[id], moves), SOLVED, `${id}: solution does not solve`);
  }
});

test('solver: solved cube needs zero moves and no warning', () => {
  const inputDir = writeCases({ i001: SOLVED });
  const { outDir, code, stderr } = runSolverSafe(inputDir);
  assert.equal(code, 0);
  assert.equal(readSolution(outDir, 'i001'), '');
  assert.equal(stderr, '');
});

test('solver: invalid strings warn on stderr and keep the empty output', () => {
  const inputDir = writeCases({
    i001: 'X'.repeat(54),          // bad letters
    i002: SOLVED.slice(0, 53),     // too short
    i003: '',                      // empty
  });
  const { outDir, code, stderr } = runSolverSafe(inputDir);
  assert.equal(code, 0, 'exit code must stay 0 so one bad case cannot fail the set');
  for (const id of ['i001', 'i002', 'i003']) {
    assert.equal(readSolution(outDir, id), '', `${id}: output must stay empty`);
    assert.match(stderr, new RegExp(`warning: ${id}: invalid`), `${id}: no warning on stderr`);
  }
});

test('solver: impossible cubes (twist / flip / parity) are rejected fast', () => {
  // One twisted corner: swap the U and R facelets of the URF corner
  // (indices 8 and 9). Colour counts stay 9 each; only the twist sum
  // breaks (1 mod 3).
  const twist = SOLVED.split('');
  [twist[8], twist[9]] = [twist[9], twist[8]];
  // One flipped edge: swap the U and R facelets of the UR edge
  // (indices 5 and 10). Only the flip sum breaks (1 mod 2).
  const flip = SOLVED.split('');
  [flip[5], flip[10]] = [flip[10], flip[5]];
  // Two swapped corners: swap the whole facelet triples of URF
  // ([8, 9, 20]) and UFL ([6, 18, 38]). The two corners trade places
  // (odd permutation) with orientations kept, so only the parity
  // invariant breaks. (Swapping just the two U facelets would be a
  // no-op: both hold 'U'.)
  const parity = SOLVED.split('');
  for (const [a, b] of [[8, 6], [9, 18], [20, 38]]) [parity[a], parity[b]] = [parity[b], parity[a]];
  const inputDir = writeCases({
    i001: twist.join(''),
    i002: flip.join(''),
    i003: parity.join(''),
  });
  const start = Date.now();
  const { outDir, code, stderr } = runSolverSafe(inputDir);
  const elapsed = Date.now() - start;
  assert.equal(code, 0);
  for (const id of ['i001', 'i002', 'i003']) {
    assert.equal(readSolution(outDir, id), '', `${id}: output must stay empty`);
    assert.match(stderr, new RegExp(`warning: ${id}: invalid`), `${id}: no warning on stderr`);
  }
  // Without the early validation these three cubes would burn the whole
  // node budget (seconds each); with it they return immediately.
  assert.ok(elapsed < 15000, `impossible cubes took ${elapsed}ms, validation may be missing`);
});

test('solver: two runs on the same input are byte-identical', () => {
  const rnd = mulberry32(7);
  const cases = {};
  for (let n = 0; n < 4; n++) {
    cases[`i00${n + 1}`] = applyMoves(SOLVED, randomScramble(rnd, 17).map(moveName));
  }
  const inputDir = writeCases(cases);
  const a = runSolver(inputDir);
  const b = runSolver(inputDir);
  assert.equal(a.stderr, '');
  assert.equal(b.stderr, '');
  for (const id of Object.keys(cases)) {
    const sa = readFileSync(join(a.outDir, id, 'solution.txt'));
    const sb = readFileSync(join(b.outDir, id, 'solution.txt'));
    assert.ok(sa.equals(sb), `${id}: runs differ`);
  }
});

test('solver: hard practice cube i004 is solved in at most 16 moves (NISS depth-2 regression)', () => {
  // v3 solved this cube (par 14) in 20 moves; the v4 NISS depth-2 probes
  // find 15. If this regresses past 16, the depth-2 NISS path is broken.
  const inputDir = writeCases({
    i001: 'BDBLUDLUFLBUBRBFULFRURFRRLRDBUDDFBRUDUDFLFDLFRFRUBLBDL',
  });
  const { outDir, code, stderr } = runSolverSafe(inputDir);
  assert.equal(code, 0, `solver exited ${code}: ${stderr}`);
  assert.equal(stderr, '');
  const sol = readSolution(outDir, 'i001');
  const moves = sol === '' ? [] : sol.split(/\s+/);
  assert.ok(moves.length >= 1 && moves.length <= 16, `i004: length ${moves.length}`);
  assert.equal(applyMoves('BDBLUDLUFLBUBRBFULFRURFRRLRDBUDDFBRUDUDFLFDLFRFRUBLBDL', moves), SOLVED);
});
