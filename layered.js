// Layered 3D card: one printable piece per depth layer, stacked back to front into a shadow-box card.
// Colouring comes from flatCard (its colour grid); this file only decides what each piece keeps or cuts.
// Piece k is SOLID where layer >= k (so it also backs everything in front) and CUT AWAY where layer < k
// (the nearer pieces open a window onto the further ones). Cells of a farther layer than k are hidden behind
// nearer pieces, so they get the backing colour (fewer colour changes); only cells of layer k carry picture colours.
// Registration: every piece keeps the full 63 x 88 outline and a RIM_MM raised rim on top of its edge (all pieces
// but the front one); stacking the pieces rim on rim aligns the outlines and the rim height is the gap.
// Every piece lies flat, underside z = 0, centred at 0,0, picture side UP. No overhangs: stacked levels only shrink upward.
// All numbers are GUESSES until a print: T 0.8 and PIC 0.4 are flat.js's own guesses (read back from it), GAP 2.0, RIM_MM 1.2.
import { flatCard, islands } from './flat.js';

const GAP = 2.0, RIM_MM = 1.2;

// Opening of a 0/1 mask by an m x m square (erode, then dilate): what survives is everything that is >= m wide.
function open(mask, nx, ny, m) {
  const sum = (a) => { const s = new Int32Array((nx + 1) * (ny + 1)); for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) s[(y + 1) * (nx + 1) + x + 1] = a[y * nx + x] + s[y * (nx + 1) + x + 1] + s[(y + 1) * (nx + 1) + x] - s[y * (nx + 1) + x]; return s; };
  const box = (s, x0, y0, x1, y1) => s[y1 * (nx + 1) + x1] - s[y0 * (nx + 1) + x1] - s[y1 * (nx + 1) + x0] + s[y0 * (nx + 1) + x0];
  const S = sum(mask), er = new Uint8Array(nx * ny);
  for (let y = 0; y + m <= ny; y++) for (let x = 0; x + m <= nx; x++) er[y * nx + x] = box(S, x, y, x + m, y + m) === m * m ? 1 : 0;
  const E = sum(er), out = new Uint8Array(nx * ny);
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) out[y * nx + x] = box(E, Math.max(0, x - m + 1), Math.max(0, y - m + 1), x + 1, y + 1) > 0 ? 1 : 0;
  return out;
}
// Narrowest part of a 0/1 mask in cells: the largest m for which opening by m changes nothing (Infinity if empty).
export function minWidth(mask, nx, ny) {
  if (!mask.some((v) => v)) return Infinity;
  let m = 1;
  for (; m < 200; m++) { const o = open(mask, nx, ny, m + 1); if (o.some((v, i) => v !== mask[i])) break; }
  return m;
}

// Narrowest strip (mm: twice the distance from a cell centre to the nearest hole centre, less one cell; capped at cap) that any wide part (>= cap) hangs on to reach the rim ring.
// The square opening above misses diagonal staircases (0.57 mm on the 0.4 nozzle, measured in a sliced file), so this measures by distance.
function neckMM(solid, ring, nx, ny, cw, ch, cap) {
  const c = Math.min(cw, ch), K = Math.ceil(cap / c) + 1, d = new Float32Array(nx * ny), par = new Int32Array(nx * ny).fill(-1), body = new Int32Array(nx * ny);
  for (let p = 0; p < nx * ny; p++) if (solid[p]) { const x = p % nx, y = (p / nx) | 0; let r = (cap + c) / 2;
    for (let dy = -K; dy <= K; dy++) for (let dx = -K; dx <= K; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < nx && Y < ny && !solid[Y * nx + X]) r = Math.min(r, Math.hypot(dx * cw, dy * ch)); }
    d[p] = ring[p] ? Infinity : r; body[p] = r >= (cap + c) / 2 - 1e-9 && !ring[p] ? 1 : 0; }
  const f = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }, R = -2;   // body[root] = wide cells not yet joined to the ring; R marks the ring's root
  let neck = cap;
  for (const p of [...d.keys()].filter((p) => solid[p]).sort((a, b) => d[b] - d[a])) { par[p] = p; if (ring[p]) body[p] = R;
    for (const q of [p % nx ? p - 1 : -1, (p + 1) % nx ? p + 1 : -1, p - nx, p + nx]) { if (q < 0 || q >= nx * ny || par[q] < 0) continue; const a = f(p), b = f(q); if (a === b) continue;
      if ((body[a] === R) !== (body[b] === R) && Math.max(body[a], body[b]) > 0) neck = Math.min(neck, 2 * d[p] - c);
      par[b] = a; body[a] = body[a] === R || body[b] === R ? R : body[a] + body[b]; } }
  return neck;
}

// Remove diagonal-only contacts (an edge would be shared by 4 faces and the solid would not be closed).
// Two keys: solid-vs-hole at the base level, and colour at the picture level. Ring cells are never changed.
function fixCorners(L, nx, ny, ring) {
  let total = 0;
  for (let pass = 0; pass < 40; pass++) {
    let c = 0;
    for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const i = y * nx + x, a = L[i], b = L[i + 1], d = L[i + nx + 1], e = L[i + nx];
      const sa = a >= 0, sb = b >= 0, sd = d >= 0, se = e >= 0;
      if (sa === sd && sb === se && sa !== sb) { // solid diagonal over a hole diagonal: fill one hole
        if (sa) L[i + 1] = a; else L[i] = b;
        c++; continue;
      }
      if (a >= 0 && a === d && b !== a && e !== a) { if (!ring[i + 1]) L[i + 1] = a; else L[i + nx] = a; c++; }
      else if (b >= 0 && b === e && a !== b && d !== b) { if (!ring[i]) L[i] = b; else L[i + nx + 1] = b; c++; }
    }
    total += c; if (!c) break;
  }
  return total;
}

// Join every solid island that does not touch the rim to the rest with a bridge mc cells wide (shortest path through holes).
function bridge(L, nx, ny, mc, fill) {
  const S = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0));
  const comps = islands(S, nx, ny).filter((s) => s.c === 1);
  if (comps.length <= 1) return 0;
  const id = new Int32Array(nx * ny).fill(-1); comps.forEach((s, k) => s.cells.forEach((p) => { id[p] = k; }));
  const main = id[0]; let n = 0;
  for (let k = 0; k < comps.length; k++) {
    if (k === main) continue;
    const prev = new Int32Array(nx * ny).fill(-2), q = [];
    for (const p of comps[k].cells) { prev[p] = -1; q.push(p); }
    let hit = -1, hitFrom = -1;
    for (let h = 0; h < q.length && hit < 0; h++) {
      const p = q[h], x = p % nx, y = (p / nx) | 0;
      for (const r of [x > 0 ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, y > 0 ? p - nx : -1, y < ny - 1 ? p + nx : -1]) {
        if (r < 0 || prev[r] !== -2) continue;
        if (L[r] >= 0 && id[r] !== k) { hit = r; hitFrom = p; break; } // reached another island (or the main body)
        if (L[r] < 0) { prev[r] = p; q.push(r); }
      }
    }
    if (hit < 0) continue;
    for (let p = hitFrom; p >= 0 && prev[p] !== -1 && prev[p] !== -2; p = prev[p]) { // path cells (holes) from the hit back to the island
      const x = p % nx, y = (p / nx) | 0;
      // square centred on the path (a square anchored at its corner left 1-cell contacts where the path met a body to its left or above: 0.4 mm neck measured in the sliced file)
      const h = Math.ceil(mc / 2);
      for (let yy = Math.max(0, y - h); yy <= Math.min(ny - 1, y + h); yy++) for (let xx = Math.max(0, x - h); xx <= Math.min(nx - 1, x + h); xx++) if (L[yy * nx + xx] < 0) L[yy * nx + xx] = fill;
    }
    // a bridge may join islands to each other; the outer loop in layeredCard repeats until one body is left
    n++;
  }
  return n;
}

export function layeredCard(image, layers, opts = {}) {
  const { palette, nozzle = 0.4 } = opts;
  const flat = flatCard(image, { palette, nozzle });
  const { nx, ny, cell, pictureLayer: PIC, backing: b, grid } = flat.stats;
  const { w: W, h: H, t: T } = flat.size;
  const iw = image.width, ih = image.height, N = layers.count;
  if (layers.layer.length !== iw * ih) throw new Error('layers must be one byte per image pixel');
  const mc = Math.ceil(2 * nozzle / Math.min(cell[0], cell[1]) - 1e-9);   // two nozzle widths in cells: smallest cut-out
  const rc = Math.ceil(RIM_MM / Math.max(cell[0], cell[1]));
  const ring = new Uint8Array(nx * ny); for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (x < rc || y < rc || x >= nx - rc || y >= ny - rc) ring[y * nx + x] = 1;

  // layer map on the cell grid: majority layer of the picture pixels in each cell
  const map = new Uint8Array(nx * ny), votes = new Uint32Array(N);
  for (let cy = 0; cy < ny; cy++) {
    const y0 = Math.floor(cy * ih / ny), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * ih / ny));
    for (let cx = 0; cx < nx; cx++) {
      const x0 = Math.floor(cx * iw / nx), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * iw / nx));
      votes.fill(0); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) votes[layers.layer[y * iw + x]]++;
      let best = 0; for (let k = 1; k < N; k++) if (votes[k] > votes[best]) best = k;
      map[cy * nx + cx] = best;
    }
  }
  // speck rule: a same-layer region narrower than mc cells (bounding box) is absorbed by its commonest neighbouring layer
  let specks = 0;
  for (let pass = 0; pass < 4; pass++) {
    const small = islands(map, nx, ny).filter((s) => s.w < mc || s.h < mc); if (!small.length) break;
    for (const s of small) {
      const cnt = new Array(N).fill(0), own = new Set(s.cells);
      for (const p of s.cells) { const x = p % nx, y = (p / nx) | 0; for (const r of [x > 0 ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, y > 0 ? p - nx : -1, y < ny - 1 ? p + nx : -1]) if (r >= 0 && !own.has(r)) cnt[map[r]]++; }
      let best = -1; cnt.forEach((n, k) => { if (n && (best < 0 || n > cnt[best])) best = k; });
      if (best >= 0) { for (const p of s.cells) map[p] = best; specks++; }
    }
  }

  const Z = [0, T - PIC, T, T + GAP], cw = cell[0], ch = cell[1];
  const pieces = [];
  for (let k = 0; k < N; k++) {
    const L = new Int8Array(nx * ny);
    for (let i = 0; i < nx * ny; i++) L[i] = ring[i] ? b : map[i] > k ? b : map[i] === k ? grid[i] : -1;
    let settled = false, bridges = 0;
    const kept = new Uint8Array(nx * ny);   // cells the slit filling, corner fixing and bridges added: never cut again, so the two rules cannot undo each other forever
    for (let it = 0; it < 12 && !settled; it++) {
      let ch0 = 0;
      const hole = Uint8Array.from(L, (v) => (v < 0 ? 1 : 0)), op = open(hole, nx, ny, mc);   // pin-holes and slits narrower than mc are filled
      for (let i = 0; i < nx * ny; i++) if (hole[i] && !op[i]) { L[i] = b; kept[i] = 1; ch0++; }
      // solid strips narrower than mc are cut (a 1-cell, 0.4 mm neck held the character in the sliced file); bridge() below rejoins what they held
      const sol = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0)), so = open(sol, nx, ny, mc);
      for (let i = 0; i < nx * ny; i++) if (sol[i] && !so[i] && !ring[i] && !kept[i]) { L[i] = -1; ch0++; }
      const before = Int8Array.from(L);
      ch0 += fixCorners(L, nx, ny, ring);
      const nb = bridge(L, nx, ny, mc, b); bridges += nb; ch0 += nb;
      for (let i = 0; i < nx * ny; i++) if (before[i] < 0 && L[i] >= 0) kept[i] = 1;   // corner fills and bridges are never cut either
      settled = ch0 === 0;
    }
    const solid = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0));
    const neck = neckMM(solid, ring, nx, ny, cw, ch, 2 * nozzle);
    const rim = k < N - 1;   // the front piece needs no raised rim
    const parts = [];
    for (let ci = 0; ci < palette.length; ci++) {
      const mine = Uint8Array.from(L, (v) => (v === ci ? 1 : 0));
      if (!mine.some((v) => v)) continue;
      const occ = [ci === b ? solid : new Uint8Array(nx * ny), mine, ci === b && rim ? ring : new Uint8Array(nx * ny)];
      parts.push({ label: `${layers.names[k]} colour ${ci + 1} ${palette[ci]}${ci === b ? ' (backing)' : ''}`, rgb: palette[ci].slice(1), index: ci, mesh: voxelMesh(occ, nx, ny, Z, cw, ch, W, H) });
    }
    pieces.push({ name: layers.names[k], order: k, parts, size: { w: W, h: H, t: rim ? T + GAP : T }, stats: { nx, ny, solid, settled, bridges, minCut: mc, neck } });
  }
  return { pieces, stack: { gap: GAP, total: N * T + (N - 1) * GAP }, stats: { specks, minCutCells: mc, rimCells: rc, cell, T, PIC, RIM_MM } };
}

// Closed solid from voxel levels (occ[level][cell]); one quad per exposed voxel face, vertices shared by grid position.
function voxelMesh(occ, nx, ny, Z, cw, ch, W, H) {
  const verts = [], tris = [], vm = new Map();
  const V = (i, j, k) => { const key = (k * (ny + 1) + j) * (nx + 1) + i; let v = vm.get(key); if (v === undefined) { v = verts.length / 3; verts.push(i * cw - W / 2, H / 2 - j * ch, Z[k]); vm.set(key, v); } return v; };
  const quad = (a, b, c, d) => tris.push(a, b, c, a, c, d);
  const O = (k, x, y) => (k < 0 || k >= occ.length || x < 0 || x >= nx || y < 0 || y >= ny ? 0 : occ[k][y * nx + x]);
  for (let k = 0; k < occ.length; k++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    if (!occ[k][y * nx + x]) continue;
    if (!O(k + 1, x, y)) quad(V(x, y + 1, k + 1), V(x + 1, y + 1, k + 1), V(x + 1, y, k + 1), V(x, y, k + 1));
    if (!O(k - 1, x, y)) quad(V(x, y, k), V(x + 1, y, k), V(x + 1, y + 1, k), V(x, y + 1, k));
    if (!O(k, x + 1, y)) quad(V(x + 1, y + 1, k), V(x + 1, y, k), V(x + 1, y, k + 1), V(x + 1, y + 1, k + 1));
    if (!O(k, x - 1, y)) quad(V(x, y + 1, k + 1), V(x, y, k + 1), V(x, y, k), V(x, y + 1, k));
    if (!O(k, x, y - 1)) quad(V(x, y, k), V(x, y, k + 1), V(x + 1, y, k + 1), V(x + 1, y, k));
    if (!O(k, x, y + 1)) quad(V(x + 1, y + 1, k), V(x + 1, y + 1, k + 1), V(x, y + 1, k + 1), V(x, y + 1, k));
  }
  return { verts, tris };
}
