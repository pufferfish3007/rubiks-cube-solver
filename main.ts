// Rubik's Cube solver — Kociemba two-phase, written from scratch for
// make.fun's rubiks-cube-solver-01 bounty.
//
// Idea (public algorithm, Herbert Kociemba's two-phase method): a scrambled
// cube is first driven into the subgroup G1 (all corners and edges oriented,
// the four middle-slice edges back in the middle slice) and then solved
// inside G1, where only U/D quarter turns and R/L/F/B half turns are used.
// Both phases are depth-first iterative-deepening searches (IDA*) guided by
// pruning tables that are built once at start-up by breadth-first search
// over projected coordinates. The search budget is counted in nodes, never
// in wall-clock time, so two runs on the same input write identical bytes.
// To shorten solutions the same cube is also solved from its inverse and
// from two re-oriented views (each axis in turn as the U/D axis); the
// shortest verified solution wins. A found solution is simplified
// algebraically (adjacent same-face turns merged) and re-checked by
// replaying it on the original cube before it is written out.
//
// Run as: node /bot/main.ts   (Node 22, no dependencies, no network)
// Reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR), writes
// /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
//
// MIT License — see LICENSE.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ faces

const FACES = 'URFDLB';
const FACE_IDX = (ch) => FACES.indexOf(ch);

// Corner positions URF UFL ULB UBR DFR DLF DBL DRB; edge positions
// UR UF UL UB DR DF DL DB FR FL BL BR. A cubie is named by the faces of
// the position it belongs to when solved.
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const at = (face, n) => 9 * FACE_IDX(face) + n - 1;
const CORNER_FACELETS = [
  [at('U', 9), at('R', 1), at('F', 3)], [at('U', 7), at('F', 1), at('L', 3)],
  [at('U', 1), at('L', 1), at('B', 3)], [at('U', 3), at('B', 1), at('R', 3)],
  [at('D', 3), at('F', 9), at('R', 7)], [at('D', 1), at('L', 9), at('F', 7)],
  [at('D', 7), at('B', 9), at('L', 7)], [at('D', 9), at('R', 9), at('B', 7)],
];
const EDGE_FACELETS = [
  [at('U', 6), at('R', 2)], [at('U', 8), at('F', 2)], [at('U', 4), at('L', 2)], [at('U', 2), at('B', 2)],
  [at('D', 6), at('R', 8)], [at('D', 2), at('F', 8)], [at('D', 4), at('L', 8)], [at('D', 8), at('B', 8)],
  [at('F', 6), at('R', 4)], [at('F', 4), at('L', 6)], [at('B', 6), at('L', 4)], [at('B', 4), at('R', 6)],
];

// The six quarter-turns, as cubie permutations with orientation deltas.
// cp[i]/ep[i] is the cubie that moves INTO position i; co[i]/eo[i] is the
// orientation added to the cubie landing there. (Standard cubie data.)
const TURNS = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// A move is face*3 + power, power 0 = quarter turn, 1 = half, 2 = prime.
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ cubie cube

class Cube {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  // Multiply by a turn (or any cubie table) on the corners only / edges only.
  mulCorners(t) {
    const cp = new Array(8), co = new Array(8);
    for (let i = 0; i < 8; i++) { const s = t.cp[i]; cp[i] = this.cp[s]; co[i] = (this.co[s] + t.co[i]) % 3; }
    this.cp = cp; this.co = co;
  }
  mulEdges(t) {
    const ep = new Array(12), eo = new Array(12);
    for (let i = 0; i < 12; i++) { const s = t.ep[i]; ep[i] = this.ep[s]; eo[i] = (this.eo[s] + t.eo[i]) % 2; }
    this.ep = ep; this.eo = eo;
  }
  // Apply one move (face quarter-turn repeated power+1 times).
  turn(m) {
    const t = TURNS[(m / 3) | 0];
    const reps = (m % 3) + 1;
    for (let k = 0; k < reps; k++) { this.mulCorners(t); this.mulEdges(t); }
  }
  apply(moves) { for (const m of moves) this.turn(m); }
  solved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  // The inverse state: every cubie back to where it came from, orientations negated.
  inverted() {
    const c = new Cube();
    for (let i = 0; i < 8; i++) { c.cp[this.cp[i]] = i; c.co[this.cp[i]] = (3 - this.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { c.ep[this.ep[i]] = i; c.eo[this.ep[i]] = this.eo[i]; }
    return c;
  }
}

// Parse a 54-letter facelet string into a cubie cube, in the frame the
// relabelling defines. `rel` maps old face indices to new face indices
// (null = identity, the frame the input string is already in).
//
// A relabelled string keeps the same spatial positions but renames the
// colours, so the cube's frame moves with it: the face that was old `f`
// is now new `rel[f]`. Two things must follow the frame, and the old
// parser got both wrong (it parsed every view in the spatial frame):
//   - positions: the cubie at spatial position `i` (old name) sits at the
//     frame position whose name is `rel` applied to the old name;
//   - orientation: the U/D axis of the frame is the pair of faces whose
//     centres carry the new 'U'/'D' colours, i.e. the spatial faces
//     `rel^-1(U)` and `rel^-1(D)` — in the relabelled string their centre
//     letters read 'U' and 'D' again. Twist is the index of that facelet
//     within the frame position's name, and an edge's primary facelet is
//     the one on the frame's U/D face (U/D edges) or F/B face (slice).
// A cubie is identified by the set of colours on its facelets, which a
// relabelling preserves. Returns null on bad input.
function cubeFromFacelets(s, rel) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  const c = new Cube();
  const invRel = [0, 0, 0, 0, 0, 0];
  if (rel) for (let i = 0; i < 6; i++) invRel[rel[i]] = i;
  // Centre letters of the frame's U/D and F/B faces, read off the string.
  const centre = (face) => s[9 * face + 4];
  const ud = new Set([centre(rel ? invRel[0] : 0), centre(rel ? invRel[3] : 3)]);
  const fb = new Set([centre(rel ? invRel[2] : 2), centre(rel ? invRel[5] : 5)]);
  // Frame position of each spatial position: rel applied to its old name.
  const frameName = (name) => {
    const mapped = rel ? name.split('').map((ch) => FACES[rel[FACE_IDX(ch)]]) : name.split('');
    return mapped.sort().join('');
  };
  const bySet = (names, key) => names.findIndex((n) => n.split('').sort().join('') === key);
  const cornerPos = [], edgePos = [];
  for (let i = 0; i < 8; i++) cornerPos[i] = bySet(CORNER_NAMES, frameName(CORNER_NAMES[i]));
  for (let i = 0; i < 12; i++) edgePos[i] = bySet(EDGE_NAMES, frameName(EDGE_NAMES[i]));
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    const q = cornerPos[i];
    let ori = 0;
    while (ori < 3 && !ud.has(s[CORNER_FACELETS[i][ori]])) ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELETS[i][ori]], b = s[CORNER_FACELETS[i][(ori + 1) % 3]], d = s[CORNER_FACELETS[i][(ori + 2) % 3]];
    // A corner is identified by its set of three colours, not by a fixed
    // name: after a relabelling the U/D-axis colour may be 'R' or 'L'.
    const key = [a, b, d].sort().join('');
    const j = bySet(CORNER_NAMES, key);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[q] = j;
    const frameFace = rel ? FACES[rel[FACE_IDX(CORNER_NAMES[i][ori])]] : CORNER_NAMES[i][ori];
    c.co[q] = CORNER_NAMES[q].indexOf(frameFace);
  }
  for (let i = 0; i < 12; i++) {
    const q = edgePos[i];
    const a = s[EDGE_FACELETS[i][0]], b = s[EDGE_FACELETS[i][1]];
    const key = [a, b].sort().join('');
    const j = bySet(EDGE_NAMES, key);
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[q] = j;
    // Orientation in the frame: the edge's primary colour is its U/D-axis
    // colour if it has one, else its F/B-axis colour; it is oriented when
    // that colour sits on the primary facelet of the frame position (the
    // U/D facelet for U/D edges, the F/B facelet for slice edges).
    const primary = ud.has(a) ? a : ud.has(b) ? b : fb.has(a) ? a : b;
    let pf = -1;
    for (let k = 0; k < 2; k++) {
      const frameFace = rel ? FACES[rel[FACE_IDX(EDGE_NAMES[i][k])]] : EDGE_NAMES[i][k];
      const isPrimary = q < 8 ? frameFace === 'U' || frameFace === 'D' : frameFace === 'F' || frameFace === 'B';
      if (isPrimary) { pf = EDGE_FACELETS[i][k]; break; }
    }
    if (pf < 0) return null;
    c.eo[q] = s[pf] === primary ? 0 : 1;
  }
  // Solvability invariants: a real cube must satisfy all three. A string
  // that passes the shape checks above but breaks one of these can never
  // be solved, so reject it here instead of burning the node budget on it.
  let twist = 0, flip = 0;
  for (let i = 0; i < 8; i++) twist += c.co[i];
  for (let i = 0; i < 12; i++) flip += c.eo[i];
  if (twist % 3 !== 0) return null;
  if (flip % 2 !== 0) return null;
  // Corner and edge permutations must have the same parity.
  const parity = (perm) => {
    let inv = 0;
    for (let i = 0; i < perm.length; i++) for (let j = i + 1; j < perm.length; j++) if (perm[i] > perm[j]) inv++;
    return inv % 2;
  };
  if (parity(c.cp) !== parity(c.ep)) return null;
  return c;
}

// ------------------------------------------------------------------ combinatorics

function cnk(n, k) {
  if (n < k || k < 0) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s = (s * i) / j; }
  return s;
}
function fact(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
function rotLeft(a, l, r) { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; }
function rotRight(a, l, r) { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; }

// Ranking of a partial permutation: the cubies `start..end` of `perm`
// (length 8 for corners, 12 for edges). The index is
// combinationRank * (count)! + lehmerRank, i.e. which positions the cubies
// sit in and in which order. `fromEnd` counts positions from the far end,
// which is how the slice-edge coordinate is defined.
function permGet(perm, start, end, fromEnd) {
  const n = end - start; // our cubies are start..end, count n+1
  const maxAll = perm.length - 1;
  const our = new Array(n + 1).fill(-1);
  let a = 0, b = 0, x = 0;
  if (fromEnd) {
    for (let j = maxAll; j >= 0; j--) {
      if (start <= perm[j] && perm[j] <= end) { a += cnk(maxAll - j, x + 1); our[n - x] = perm[j]; x++; }
    }
  } else {
    for (let j = 0; j <= maxAll; j++) {
      if (start <= perm[j] && perm[j] <= end) { a += cnk(j, x + 1); our[x] = perm[j]; x++; }
    }
  }
  for (let j = n; j >= 0; j--) {
    let k = 0;
    while (our[j] !== start + j) { rotLeft(our, 0, j); k++; }
    b = (j + 1) * b + k;
  }
  return a * fact(n + 1) + b;
}
function permSet(perm, index, start, end, fromEnd) {
  const n = end - start;
  const maxAll = perm.length - 1;
  const maxB = fact(n + 1);
  const our = [];
  for (let i = 0; i <= n; i++) our[i] = i + start;
  let b = index % maxB;
  let a = (index / maxB) | 0;
  for (let i = 0; i <= maxAll; i++) perm[i] = -1;
  for (let j = 1; j <= n; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) { rotRight(our, 0, j); k--; }
  }
  let x = n;
  if (fromEnd) {
    for (let j = 0; j <= maxAll; j++) {
      const c = cnk(maxAll - j, x + 1);
      if (a - c >= 0) { perm[j] = our[n - x]; a -= c; x--; }
    }
  } else {
    for (let j = maxAll; j >= 0; j--) {
      const c = cnk(j, x + 1);
      if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
    }
  }
}

// Corner orientation (base-3 number of the first seven corners; the
// eighth follows from the orientation sum) and edge orientation (base-2
// of the first eleven edges; the twelfth follows from the parity sum).
function twistGet(c) { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; }
function twistSet(c, v) {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; v = (v / 3) | 0; parity += c.co[i]; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function flipGet(c) { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; }
function flipSet(c, v) {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; v = (v / 2) | 0; parity += c.eo[i]; }
  c.eo[11] = (2 - (parity % 2)) % 2;
}
function cornerParity(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ tables
//
// Coordinates:
//   twist  0..2186  corner orientation
//   flip   0..2047  edge orientation
//   slice  0..494   which positions hold the four middle-slice edges
//                   (slice = FRtoBR / 24, where FRtoBR 0..11879 ranks the
//                   slice edges' positions and order; inside G1 the
//                   positions are fixed, so FRtoBR there is just their
//                   order, 0..23)
//   urftodlf 0..20159  permutation of corners URF..DLF
//   urtodf   0..20159  permutation of edges UR..DF
//   urtoul   0..1319   permutation of edges UR,UF,UL (in G1: 0..335)
//   ubtodf   0..1319   permutation of edges UB,DR,DF (in G1: 0..335)
// Phase 1 is guided by (slice,twist) and (slice,flip); phase 2 by
// (slice,urftodlf,parity) and (slice,urtodf,parity). Each pruning table
// holds the exact distance of the projected state from solved, found by
// breadth-first search, so it never overestimates: the search stays exact.

const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880;
const N_SLICE = 495, N_SLICE2 = 24;
const N_URFTODLF = 20160, N_URTODF = 20160;
const N_URTOUL = 1320, N_UBTODF = 1320, N_MERGE = 336;

// Phase-2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face `last` (6 = none yet): never the same
// face twice running, and opposite faces only in the order U D, R L, F B,
// so commuting opposite turns are not tried twice.
function nextMoves(last, phase2) {
  const out = [];
  const pool = phase2 ? MOVES2 : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  for (const m of pool) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextMoves(last, false));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, true));

const T = { ready: false };

// Move table for one coordinate: table[coord * 18 + move] = coord after
// the move. Built by setting a scratch cube to the coordinate, turning
// each face 1, 2, 3 times in turn, and reading the coordinate back.
function buildMoveTable(kind, size) {
  const table = new Int32Array(size * 18);
  const c = new Cube();
  const set = (v) => {
    c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    if (kind === 'twist') twistSet(c, v);
    else if (kind === 'flip') flipSet(c, v);
    else if (kind === 'frtobr') permSet(c.ep, v, 8, 11, true);
    else if (kind === 'urftodlf') permSet(c.cp, v, 0, 5, false);
    else if (kind === 'urtodf') permSet(c.ep, v, 0, 5, false);
    else if (kind === 'urtoul') permSet(c.ep, v, 0, 2, false);
    else if (kind === 'ubtodf') permSet(c.ep, v, 3, 5, false);
  };
  const get = () => {
    if (kind === 'twist') return twistGet(c);
    if (kind === 'flip') return flipGet(c);
    if (kind === 'frtobr') return permGet(c.ep, 8, 11, true);
    if (kind === 'urftodlf') return permGet(c.cp, 0, 5, false);
    if (kind === 'urtodf') return permGet(c.ep, 0, 5, false);
    if (kind === 'urtoul') return permGet(c.ep, 0, 2, false);
    return permGet(c.ep, 3, 5, false);
  };
  for (let i = 0; i < size; i++) {
    set(i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        if (kind === 'twist' || kind === 'urftodlf') c.mulCorners(TURNS[j]); else c.mulEdges(TURNS[j]);
        table[i * 18 + j * 3 + k] = get();
      }
      if (kind === 'twist' || kind === 'urftodlf') c.mulCorners(TURNS[j]); else c.mulEdges(TURNS[j]);
    }
  }
  return table;
}

// Breadth-first distances from index 0 over `moves`, where `next(i, m)`
// gives the neighbour of i under move m. Unreachable states stay 255.
function buildPruning(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d + 1; queue[tail++] = j; }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = buildMoveTable('twist', N_TWIST);
  T.flip = buildMoveTable('flip', N_FLIP);
  T.frtobr = buildMoveTable('frtobr', N_FRTOBR);
  T.urftodlf = buildMoveTable('urftodlf', N_URFTODLF);
  T.urtodf = buildMoveTable('urtodf', N_URTODF);
  T.urtoul = buildMoveTable('urtoul', N_URTOUL);
  T.ubtodf = buildMoveTable('ubtodf', N_UBTODF);
  // Merge the two half edge-permutation coordinates into URtoDF: put the
  // UR/UF/UL cubies of one into the UB/DR/DF cube of the other.
  T.merge = new Int32Array(N_MERGE * N_MERGE);
  const a = new Cube(), b = new Cube();
  for (let x = 0; x < N_MERGE; x++) {
    for (let y = 0; y < N_MERGE; y++) {
      a.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; a.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      b.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; b.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      permSet(a.ep, x, 0, 2, false);
      permSet(b.ep, y, 3, 5, false);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * N_MERGE + y] = bad ? -1 : permGet(b.ep, 0, 5, false);
    }
  }
  const all18 = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = buildPruning(N_SLICE * N_TWIST, all18, (i, m) => {
    const slice = i % N_SLICE, twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = buildPruning(N_SLICE * N_FLIP, all18, (i, m) => {
    const slice = i % N_SLICE, flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + ((T.frtobr[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceUrfParity = buildPruning(N_SLICE2 * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    const quarter = (m % 3) !== 1;
    return (T.urftodlf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + (quarter ? 1 - parity : parity);
  });
  T.sliceUrParity = buildPruning(N_SLICE2 * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2, slice = ((i / 2) | 0) % N_SLICE2, c = (i / 2 / N_SLICE2) | 0;
    const quarter = (m % 3) !== 1;
    return (T.urtodf[c * 18 + m] * N_SLICE2 + T.frtobr[slice * 18 + m]) * 2 + (quarter ? 1 - parity : parity);
  });
  T.ready = true;
}

// ------------------------------------------------------------------ search

// One two-phase search over a single cube state. Node budget is an exact
// count of search steps; the same cube and budget always give the same
// answer. Returns the best move list found (or null).
function solveState(cube, nodeLimit, maxLen) {
  const flip0 = flipGet(cube), twist0 = twistGet(cube);
  const frtobr0 = permGet(cube.ep, 8, 11, true);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = permGet(cube.cp, 0, 5, false);
  const urtoul0 = permGet(cube.ep, 0, 2, false);
  const ubtodf0 = permGet(cube.ep, 3, 5, false);

  const path = new Int8Array(64);
  let best = null, bestLen = maxLen + 1, spent = 0, stop = false;

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice]);
  const dist2 = (urtodf, urftodlf, frtobr, parity) =>
    Math.max(
      T.sliceUrParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceUrfParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodeLimit) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    for (const m of NEXT2[last]) {
      path[depth] = m;
      const quarter = (m % 3) !== 1;
      if (phase2(depth + 1, togo - 1, T.urtodf[urtodf * 18 + m], T.urftodlf[urftodlf * 18 + m],
        T.frtobr[frtobr * 18 + m], quarter ? 1 - parity : parity, (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0, frtobr = frtobr0, parity = parity0;
    let urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.urftodlf[urftodlf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = (m % 3) !== 1 ? 1 - parity : parity;
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * N_MERGE + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    for (let d2 = dist2(urtodf, urftodlf, frtobr, parity); d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodeLimit) { stop = true; return; }
    if (togo === 0) {
      // A phase-1 solution whose last move already belongs to phase 2 is
      // the same solution with a shorter phase 1; skip the duplicate.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    for (const m of NEXT1[last]) {
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m],
        (T.frtobr[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  // Phase 1 never needs more than 12 moves (Kociemba: every cube reaches G1
  // within 12). Deeper d1 trees are enormous and almost never yield a shorter
  // total; the nodes are better spent on phase 2 / other views.
  for (let d1 = 0; d1 < bestLen && d1 <= 12 && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return best;
}

// ------------------------------------------------------------------ views & driver

// Merge adjacent turns of the same face (powers add mod 4; a full turn
// drops out). Applied to a finished solution, and repeated to a fixpoint.
function simplify(moves) {
  let arr = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of arr) {
      if (out.length && ((out[out.length - 1] / 3) | 0) === ((m / 3) | 0)) {
        const prev = out.pop();
        const quarters = ((prev % 3) + 1) + ((m % 3) + 1);
        if (quarters % 4 !== 0) out.push(((prev / 3) | 0) * 3 + (quarters % 4 - 1));
        changed = true;
      } else out.push(m);
    }
    arr = out;
  }
  return arr;
}

// Invert a move list: reverse order, quarter turns swap direction.
function invertMoves(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i], p = m % 3;
    out.push(((m / 3) | 0) * 3 + (p === 1 ? 1 : p === 0 ? 2 : 0));
  }
  return out;
}

// Face relabellings (old face -> new face) that put another axis on U/D:
// identity (U/D axis), a quarter turn about F (R/L axis on U/D), and a
// quarter turn about R (F/B axis on U/D). Solving the relabelled cube is
// solving the same cube with a different phase split; moves map back
// through the inverse relabelling.
const RELABELS = [
  [0, 1, 2, 3, 4, 5],
  [1, 3, 2, 4, 0, 5],
  [2, 1, 3, 5, 4, 0],
];
function relabelled(facelets, rel) {
  let out = '';
  for (const ch of facelets) out += FACES[rel[FACE_IDX(ch)]];
  return out;
}
function mapBackMoves(moves, rel) {
  if (!rel) return moves;
  const inv = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 6; i++) inv[rel[i]] = i;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

// Node budgets per view, in order. The first view gets the most; later
// views are cheaper attempts at a shorter solution. A solution of 16
// moves or fewer is already near the par bar (14-16), so stop early then.
const VIEW_BUDGETS = [18000000, 12000000, 9000000, 9000000, 6000000, 6000000];
const TARGET_LEN = 16;

// One NISS probe solve costs this many nodes; up to 36 probes run only
// when the best solution so far is longer than 17 moves.
const PROBE_BUDGET = 500000;

// A depth-2 NISS probe costs this many nodes; ~240 probes run only when
// the best is longer than 18 moves (the hardest cubes).
const PROBE2_BUDGET = 100000;

// Invert a single move (same face, quarter turns swap direction).
function invertSingle(m) {
  const p = m % 3;
  return ((m / 3) | 0) * 3 + (p === 1 ? 1 : p === 0 ? 2 : 0);
}

function solveCube(facelets) {
  const original = cubeFromFacelets(facelets);
  if (!original) return [];
  let best = null;
  const views = [];
  for (let a = 0; a < 3; a++) {
    views.push({ rel: RELABELS[a], inv: false });
    views.push({ rel: RELABELS[a], inv: true });
  }
  for (let v = 0; v < views.length; v++) {
    const { rel, inv } = views[v];
    const labelled = relabelled(facelets, rel);
    const base = cubeFromFacelets(labelled, rel);
    if (!base) continue;
    const state = inv ? base.inverted() : base;
    // Only search for strictly better solutions than the best already known:
    // P0 showed every view exhausting its full budget re-discovering long
    // solutions before tightening. A view solution has no two adjacent
    // same-face moves (NEXT1/NEXT2), and mapBack/invert preserve that, so a
    // raw solution of length best.length-1 maps to at most best.length-1.
    const found = solveState(state, VIEW_BUDGETS[v], best ? best.length - 1 : 22);
    if (!found) continue;
    let moves = inv ? invertMoves(found) : found;
    moves = mapBackMoves(moves, rel);
    moves = simplify(moves);
    // Never trust a mapped solution: replay it on the original cube.
    const check = cubeFromFacelets(facelets);
    check.apply(moves);
    if (!check.solved()) continue;
    if (!best || moves.length < best.length) best = moves;
    if (best.length <= TARGET_LEN) break;
  }
  // NISS probes (depth-1 prefixes, two forms — both verified by algebra
  // and by the replay check below; a wrong combination would simply fail
  // the replay, never produce a wrong solution).
  //   NISS-B: Y = P(S); solve Y^-1 with M'; candidate [P, ...inv(M')].
  //   NISS-A: Z = P(S^-1); solve Z with M'; candidate [...inv(M'), P^-1]
  //     (note the order: inv(M') FIRST, then P^-1).
  // Only when the best so far leaves room (longer than 17 moves).
  if (!best || best.length > 17) {
    const consider = (moves) => {
      const simple = simplify(moves);
      const check = cubeFromFacelets(facelets);
      check.apply(simple);
      if (!check.solved()) return;
      if (!best || simple.length < best.length) best = simple;
    };
    for (let p = 0; p < 18; p++) {
      const y = cubeFromFacelets(facelets);
      y.turn(p);
      // Probe only for solutions that would actually improve best: a NISS-B
      // candidate is [p, ...inv(M')], so M' must be at most best.length-2.
      // (Same principled tightening as P1a; P0 showed probes otherwise
      // returned M' of length 20-22, i.e. candidates 21-23 that never win.)
      const fB = solveState(y.inverted(), PROBE_BUDGET, best ? best.length - 2 : 22);
      if (fB) consider([p, ...invertMoves(fB)]);
      // NISS-A (CORRECTED order — the old comment had it backwards, which is
      // why the v3 test scored 0 wins: [P^-1, inv(M')] does not solve S.
      // Derivation: Z = P(S^-1), M' solves Z, so candidate [inv(M'), P^-1]:
      // apply inv(M') then P^-1 to S gives identity. Verified by hand on
      // S=U, P=R (M'=[R',U], candidate [U',R,R']=[U'] solves U) and by the
      // replay check in consider() below, which rejects any wrong candidate.
      const z = cubeFromFacelets(facelets).inverted();
      z.turn(p);
      const fA = solveState(z, PROBE_BUDGET, best ? best.length - 2 : 22);
      if (fA) consider([...invertMoves(fA), invertSingle(p)]);
      if (best && best.length <= TARGET_LEN) break;
    }
    // NISS-B depth-2: two-move prefixes [p1, p2]. Candidate
    // [p1, p2, ...inv(M')] where M' solves (P(S))^-1, so M' must be at most
    // best.length-3. Dedup: skip p2 on the same face as p1 (simplifies to a
    // single move, covered by depth-1) and skip one ordering of each
    // opposite-face pair (those moves commute, so [p1,p2] and [p2,p1] reach
    // the same cube). Only for the hardest cubes (best > 18).
    if (best && best.length > 18) {
      for (let p1 = 0; p1 < 18 && !(best && best.length <= TARGET_LEN); p1++) {
        for (let p2 = 0; p2 < 18; p2++) {
          const f1 = (p1 / 3) | 0, f2 = (p2 / 3) | 0;
          if (f1 === f2) continue;
          if ((f2 === f1 + 3 || f1 === f2 + 3) && f1 > f2) continue;
          const y = cubeFromFacelets(facelets);
          y.turn(p1); y.turn(p2);
          const fB = solveState(y.inverted(), PROBE2_BUDGET, best.length - 3);
          if (fB) consider([p1, p2, ...invertMoves(fB)]);
          if (best && best.length <= TARGET_LEN) break;
        }
      }
    }
  }
  return best || [];
}

// ------------------------------------------------------------------ main

function main() {
  initTables();
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(inputDir).sort()) {
    let facelets = '';
    try { facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim(); } catch { facelets = ''; }
    // Invalid input is reported on stderr but still produces the empty
    // solution.txt the format requires; the process exit code stays 0 so
    // one bad case cannot fail the whole set.
    const parsed = cubeFromFacelets(facelets);
    if (!parsed) console.error(`warning: ${id}: invalid or unsolvable cube string, writing empty solution.txt`);
    const moves = solveCube(facelets);
    // A solved cube legitimately needs zero moves; only warn when a
    // non-trivial cube comes back with nothing.
    if (parsed && !parsed.solved() && moves.length === 0) console.error(`warning: ${id}: no solution found within the node budget, writing empty solution.txt`);
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
