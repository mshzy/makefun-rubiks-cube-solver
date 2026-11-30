// Rubik's Cube solver for make.fun rubiks-cube-solver-01.
// Original implementation of Herbert Kociemba's two-phase algorithm.
// Reads /input/<id>/cube.txt (54-letter facelet string, faces U R F D L B),
// writes /output/<id>/solution.txt (moves separated by spaces).
// Deterministic: search is budgeted by node count, never by the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------- cubie model ----------
// Corners: URF UFL ULB UBR DFR DLF DBL DRB (0..7)
// Edges:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11)
// A move m (0..17): face = m/3 (U R F D L B), power = m%3 (0 quarter, 1 half, 2 counter-quarter).
// Quarter-turn permutations: new_cp[to] = old_cp[cp[to]], new_co[to] = (old_co[cp[to]] + co[to]) % 3, edges likewise.
const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// Facelet positions (Kociemba order: U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9, 0-based here).
const F9 = (faceIdx, n) => 9 * faceIdx + n - 1; // faceIdx: U0 R1 F2 D3 L4 B5
const CORNER_FACELET = [
  [F9(0, 9), F9(1, 1), F9(2, 3)], [F9(0, 7), F9(2, 1), F9(4, 3)],
  [F9(0, 1), F9(4, 1), F9(5, 3)], [F9(0, 3), F9(5, 1), F9(1, 3)],
  [F9(3, 3), F9(2, 9), F9(1, 7)], [F9(3, 1), F9(4, 9), F9(2, 7)],
  [F9(3, 7), F9(5, 9), F9(4, 7)], [F9(3, 9), F9(1, 9), F9(5, 7)],
];
const EDGE_FACELET = [
  [F9(0, 6), F9(1, 2)], [F9(0, 8), F9(2, 2)], [F9(0, 4), F9(4, 2)], [F9(0, 2), F9(5, 2)],
  [F9(3, 6), F9(1, 8)], [F9(3, 2), F9(2, 8)], [F9(3, 4), F9(4, 8)], [F9(3, 8), F9(5, 8)],
  [F9(2, 6), F9(1, 4)], [F9(2, 4), F9(4, 6)], [F9(5, 6), F9(4, 4)], [F9(5, 4), F9(1, 6)],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function faceletsToCubie(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    cp[i] = CORNER_COLORS.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLORS.findIndex((ec) => ec[0] === a && ec[1] === b);
    if (j >= 0) { ep[i] = j; eo[i] = 0; }
    else { ep[i] = EDGE_COLORS.findIndex((ec) => ec[0] === b && ec[1] === a); eo[i] = 1; }
  }
  return { cp, co, ep, eo };
}

function applyMoveToCubie(cubie, m) {
  const b = BASIC[(m / 3) | 0];
  const times = (m % 3) + 1;
  let { cp, co, ep, eo } = cubie;
  for (let t = 0; t < times; t++) {
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = b.cp[to]; ncp[to] = cp[from]; nco[to] = (co[from] + b.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = b.ep[to]; nep[to] = ep[from]; neo[to] = (eo[from] + b.eo[to]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  return { cp, co, ep, eo };
}

function invertCubie(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// ---------- coordinates ----------
function twistOf(co) { let x = 0; for (let i = 0; i < 7; i++) x = x * 3 + co[i]; return x; }
function flipOf(eo) { let x = 0; for (let i = 0; i < 11; i++) x = x * 2 + eo[i]; return x; }

const CNK = [];
for (let n = 0; n <= 12; n++) { CNK[n] = []; for (let k = 0; k <= 12; k++) CNK[n][k] = k === 0 ? 1 : (n === 0 ? 0 : CNK[n - 1][k - 1] + CNK[n - 1][k]); }
function sliceOf(ep) {
  // positions of slice edges (8..11); rank of combination, coord = 494 - rank so solved = 0
  let rank = 0, k = 1;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { rank += CNK[i][k]; k++; }
  return 494 - rank;
}
function slicePositions(coord) {
  let rank = 494 - coord;
  const pos = [];
  for (let k = 4; k >= 1; k--) {
    let n = k - 1;
    while (CNK[n + 1][k] <= rank) n++;
    pos.push(n); rank -= CNK[n][k];
  }
  return pos.reverse();
}
function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) { let c = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++; r = r * (p.length - i) + c; }
  return r;
}
function permUnrank(r, n) {
  const elems = Array.from({ length: n }, (_, i) => i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    let f = 1; for (let k = 2; k <= n - 1 - i; k++) f *= k;
    const idx = (r / f) | 0; r -= idx * f;
    p[i] = elems.splice(idx, 1)[0];
  }
  return p;
}
function cornerPermOf(cp) { return permRank(cp); }
function udEdgePermOf(ep) { return permRank(ep.slice(0, 8)); }
function slicePermOf(ep) { return permRank(ep.slice(8).map((x) => x - 8)); }

// ---------- move tables ----------
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2

function cubieFromTwist(twist) {
  const co = new Array(8); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = twist % 3; s += co[i]; twist = (twist / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
}
function cubieFromFlip(flip) {
  const eo = new Array(12); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = flip % 2; s += eo[i]; flip = (flip / 2) | 0; }
  eo[11] = s % 2;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo };
}
function cubieFromSlice(slice) {
  const pos = slicePositions(slice);
  const ep = new Array(12).fill(-1);
  pos.forEach((p, i) => { ep[p] = 8 + i; });
  let nxt = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = nxt++;
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}

const twistMove = new Int32Array(2187 * 18);
const flipMove = new Int32Array(2048 * 18);
const sliceMove = new Int32Array(495 * 18);
const cornerMove = new Int32Array(40320 * 18);
const udEdgeMove = new Int32Array(40320 * 18);
const slicePermMove = new Int32Array(24 * 18);

function buildMoveTables() {
  for (let t = 0; t < 2187; t++) {
    const c = cubieFromTwist(t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(applyMoveToCubie(c, m).co);
  }
  for (let f = 0; f < 2048; f++) {
    const c = cubieFromFlip(f);
    for (let m = 0; m < 18; m++) flipMove[f * 18 + m] = flipOf(applyMoveToCubie(c, m).eo);
  }
  for (let s = 0; s < 495; s++) {
    const c = cubieFromSlice(s);
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(applyMoveToCubie(c, m).ep);
  }
  for (let p = 0; p < 40320; p++) {
    const cp = permUnrank(p, 8);
    const c = { cp, co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
    for (const m of PHASE2_MOVES) cornerMove[p * 18 + m] = cornerPermOf(applyMoveToCubie(c, m).cp);
  }
  for (let p = 0; p < 40320; p++) {
    const ep = permUnrank(p, 8).concat([8, 9, 10, 11]);
    const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
    for (const m of PHASE2_MOVES) udEdgeMove[p * 18 + m] = udEdgePermOf(applyMoveToCubie(c, m).ep);
  }
  for (let p = 0; p < 24; p++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permUnrank(p, 4).map((x) => x + 8));
    const c = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
    for (const m of PHASE2_MOVES) slicePermMove[p * 18 + m] = slicePermOf(applyMoveToCubie(c, m).ep);
  }
}

// ---------- pruning tables (BFS) ----------
function bfsPrune(sizeA, sizeB, moveA, moveB, moves) {
  const table = new Uint8Array(sizeA * sizeB).fill(255);
  table[0] = 0;
  let frontier = [0];
  let depth = 0;
  while (frontier.length) {
    depth++;
    const next = [];
    for (const idx of frontier) {
      const a = (idx / sizeB) | 0, b = idx % sizeB;
      for (const m of moves) {
        const nidx = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
        if (table[nidx] === 255) { table[nidx] = depth; next.push(nidx); }
      }
    }
    frontier = next;
  }
  return table;
}

let pruneTwistSlice, pruneFlipSlice, pruneCornerSlice, pruneEdgeSlice;
function buildPruneTables() {
  const all = Array.from({ length: 18 }, (_, i) => i);
  pruneTwistSlice = bfsPrune(2187, 495, twistMove, sliceMove, all);
  pruneFlipSlice = bfsPrune(2048, 495, flipMove, sliceMove, all);
  pruneCornerSlice = bfsPrune(40320, 24, cornerMove, slicePermMove, PHASE2_MOVES);
  pruneEdgeSlice = bfsPrune(40320, 24, udEdgeMove, slicePermMove, PHASE2_MOVES);
}

// ---------- search ----------
let nodes = 0, nodeBudget = 0, aborted = false;
let bestSolution = null, bestLen = 23;
let initialCubie = null;

const oppFace = (f) => (f < 3 ? f + 3 : f - 3);

function phase2Search(corner, udEdge, sliceP, depth, maxDepth, lastFace, lastFace2, path) {
  if (corner === 0 && udEdge === 0 && sliceP === 0) return true;
  if (depth >= maxDepth || aborted) return false;
  nodes++;
  if (nodes > nodeBudget) { aborted = true; return false; }
  const h = Math.max(pruneCornerSlice[corner * 24 + sliceP], pruneEdgeSlice[udEdge * 24 + sliceP]);
  if (depth + h > maxDepth) return false;
  for (const m of PHASE2_MOVES) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === oppFace(lastFace) && lastFace2 === face) continue;
    path.push(m);
    if (phase2Search(cornerMove[corner * 18 + m], udEdgeMove[udEdge * 18 + m], slicePermMove[sliceP * 18 + m], depth + 1, maxDepth, face, lastFace, path)) return true;
    path.pop();
    if (aborted) return false;
  }
  return false;
}

function phase2Solve(corner, udEdge, sliceP, maxDepthLimit, lastFace, lastFace2) {
  const lb = Math.max(pruneCornerSlice[corner * 24 + sliceP], pruneEdgeSlice[udEdge * 24 + sliceP]);
  for (let d = lb; d <= maxDepthLimit && !aborted; d++) {
    const p = [];
    if (phase2Search(corner, udEdge, sliceP, 0, d, lastFace, lastFace2, p)) return p;
  }
  return null;
}

function phase1Search(twist, flip, slice, depth, maxDepth1, lastFace, lastFace2, path) {
  if (aborted) return;
  if (twist === 0 && flip === 0 && slice === 0) {
    // in the phase-2 subgroup: replay the path to get phase-2 coordinates
    let c = initialCubie;
    for (const m of path) c = applyMoveToCubie(c, m);
    const maxDepth2 = bestLen - 1 - depth;
    if (maxDepth2 >= 0) {
      const p2 = phase2Solve(cornerPermOf(c.cp), udEdgePermOf(c.ep), slicePermOf(c.ep), maxDepth2, lastFace, lastFace2);
      if (p2) {
        bestSolution = path.concat(p2);
        bestLen = bestSolution.length;
      }
    }
    return;
  }
  if (depth >= maxDepth1) return;
  nodes++;
  if (nodes > nodeBudget) { aborted = true; return; }
  const h = Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
  if (depth + h > maxDepth1) return;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && face === oppFace(lastFace) && lastFace2 === face) continue;
    path.push(m);
    phase1Search(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, maxDepth1, face, lastFace, path);
    path.pop();
    if (aborted) return;
  }
}

function solveCubie(cubie, budget) {
  nodes = 0; nodeBudget = budget; aborted = false;
  bestSolution = null; bestLen = 23;
  initialCubie = cubie;
  const twist = twistOf(cubie.co), flip = flipOf(cubie.eo), slice = sliceOf(cubie.ep);
  const lb = Math.max(pruneTwistSlice[twist * 495 + slice], pruneFlipSlice[flip * 495 + slice]);
  for (let maxDepth1 = lb; maxDepth1 <= 13 && !aborted; maxDepth1++) {
    if (bestSolution && maxDepth1 >= bestLen) break;
    if (bestLen <= 16) break;
    phase1Search(twist, flip, slice, 0, maxDepth1, -1, -1, []);
  }
  return bestSolution;
}

function mergeMoves(moves) {
  let arr = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (let i = 0; i < arr.length; i++) {
      if (i + 1 < arr.length && ((arr[i] / 3) | 0) === ((arr[i + 1] / 3) | 0)) {
        const q = ((arr[i] % 3) + 1 + (arr[i + 1] % 3) + 1) % 4;
        if (q !== 0) out.push(((arr[i] / 3) | 0) * 3 + (q - 1));
        i++; changed = true;
      } else out.push(arr[i]);
    }
    arr = out;
  }
  return arr;
}

function invertSolution(moves) {
  return moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3)));
}

const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAMES.push('URFDLB'[f] + ['', '2', "'"][p]);

function solveOne(facelets, budgetEach) {
  const cubie = faceletsToCubie(facelets);
  let best = solveCubie(cubie, budgetEach);
  const invBest = best && best.length <= 18 ? null : solveCubie(invertCubie(cubie), budgetEach);
  if (invBest) {
    const invSol = invertSolution(invBest);
    if (!best || invSol.length < best.length) best = invSol;
  }
  if (!best) return [];
  return mergeMoves(best);
}

// ---------- main ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET_PER_CUBE = Number(process.env.SOLVER_NODE_BUDGET ?? 24000000);

buildMoveTables();
buildPruneTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const moves = solveOne(facelets, BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
