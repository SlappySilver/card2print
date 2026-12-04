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

// TRUE width, any direction. discFit: a disc of radius R (mm) "fits" at a lattice point (quarter-cell steps, so a cell edge or corner is as good a centre as a cell centre)
// if every cell square overlapping the open disc is solid. fit[] = the lattice points where it fits (the possible disc centres); cov[] = cells whose centre lies in a fitting disc.
// A connection is >= 2R wide where the fitting centres form ONE connected set (4-neighbour on the lattice): two thick parts joined only by a pinch, an offset
// block or a diagonal step leave separate groups of centres, so that pinch is a neck narrower than 2R. Adjacent centres are a quarter cell apart, so a joint made of them is >= 1.98 R wide.
const SUB = 4;
function discFit(solid, nx, ny, cw, ch, R) {
  const K = Math.ceil(R / Math.min(cw, ch)) + 1, eps = 1e-9, LX = SUB * nx + 1, LY = SUB * ny + 1, tpl = [];
  for (let py = 0; py < SUB; py++) for (let px = 0; px < SUB; px++) { const hx = px / SUB, hy = py / SUB, touch = [], cover = [];
    for (let dy = -K; dy <= K; dy++) for (let dx = -K; dx <= K; dx++) {
      if (Math.hypot(Math.max(dx - hx, 0, hx - dx - 1) * cw, Math.max(dy - hy, 0, hy - dy - 1) * ch) < R - eps) touch.push(dx, dy);
      if (Math.hypot((dx + .5 - hx) * cw, (dy + .5 - hy) * ch) <= R + eps) cover.push(dx, dy); }
    tpl.push({ touch, cover }); }
  const fit = new Uint8Array(LX * LY), cov = new Uint8Array(nx * ny);
  for (let j = 0; j < LY; j++) for (let i = 0; i < LX; i++) { const t = tpl[(i % SUB) + SUB * (j % SUB)], x = (i / SUB) | 0, y = (j / SUB) | 0; let ok = true;
    for (let q = 0; q < t.touch.length; q += 2) { const X = x + t.touch[q], Y = y + t.touch[q + 1]; if (X < 0 || Y < 0 || X >= nx || Y >= ny || !solid[Y * nx + X]) { ok = false; break; } }
    if (!ok) continue; fit[j * LX + i] = 1;
    for (let q = 0; q < t.cover.length; q += 2) { const X = x + t.cover[q], Y = y + t.cover[q + 1]; if (X >= 0 && Y >= 0 && X < nx && Y < ny) cov[Y * nx + X] = 1; } }
  return { fit, cov, tpl, LX, LY };
}
// 4-connected groups of fitting centres: label per lattice point (-1 = none), and the group count.
function fitGroups(fit, LX, LY) {
  const lab = new Int32Array(LX * LY).fill(-1), st = []; let n = 0;
  for (let s = 0; s < LX * LY; s++) { if (!fit[s] || lab[s] >= 0) continue; lab[s] = n; st.push(s);
    while (st.length) { const p = st.pop(), i = p % LX; for (const q of [i ? p - 1 : -1, i < LX - 1 ? p + 1 : -1, p - LX, p + LX]) if (q >= 0 && q < LX * LY && fit[q] && lab[q] < 0) { lab[q] = n; st.push(q); } } n++; }
  return { lab, n };
}
// Narrowest connection in mm, capped at cap: twice the largest R at which the fitting centres are still one group (dead-end bumps are counted apart, as stats.thin).
// 0 if the solid is not one body. One measure for the clean-up and for the page warning.
function neckMM(solid, ring, nx, ny, cw, ch, cap) {
  if (islands(solid, nx, ny).filter((s) => s.c === 1).length > 1) return 0;
  const ok = (R) => { const f = discFit(solid, nx, ny, cw, ch, R); return fitGroups(f.fit, f.LX, f.LY).n === 1; };
  if (ok(cap / 2)) return cap;
  let lo = 0, hi = cap / 2; for (let it = 0; it < 9; it++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
  return 2 * lo;
}
// Widen: join every group of fitting centres (except the one in the rim ring) to another group by the cheapest path of disc centres (cost = hole cells the discs along it must fill), then fill those cells.
// Cheapest-path widening changes few cells; it is used for thick parts hanging on a pinch, and for islands. Returns the filled cells (L index list); fills hole cells with v.
function widen(L, solid, f, nx, ny, cw, ch, rc, v, kept) {
  const { fit, tpl, LX, LY } = f, { lab, n } = fitGroups(fit, LX, LY);
  if (n <= 1) return 0;
  let main = -1; for (let j = 0; j < LY && main < 0; j++) { const p = j * LX + Math.round(SUB * rc / 2); if (fit[p]) main = lab[p]; }
  if (main < 0) { const cnt = new Array(n).fill(0); for (let p = 0; p < LX * LY; p++) if (lab[p] >= 0) cnt[lab[p]]++; main = cnt.indexOf(Math.max(...cnt)); }
  const cost = (p) => { const t = tpl[(p % LX % SUB) + SUB * (((p / LX) | 0) % SUB)], x = ((p % LX) / SUB) | 0, y = (((p / LX) | 0) / SUB) | 0; let c = 0;
    for (let q = 0; q < t.touch.length; q += 2) { const X = x + t.touch[q], Y = y + t.touch[q + 1]; if (X < 0 || Y < 0 || X >= nx || Y >= ny) return -1; if (!solid[Y * nx + X]) c++; } return c; };
  const first = new Int32Array(n).fill(-1); for (let p = 0; p < LX * LY; p++) if (lab[p] >= 0 && first[lab[p]] < 0) first[lab[p]] = p;
  const dist = new Float64Array(LX * LY).fill(Infinity), prev = new Int32Array(LX * LY), seen = new Int32Array(LX * LY).fill(-1);
  let filled = 0;
  for (let g = 0; g < n; g++) { if (g === main) continue;
    const touched = [], heap = [], push = (d, p) => { heap.push([d, p]); let i = heap.length - 1; while (i) { const q = (i - 1) >> 1; if (heap[q][0] <= heap[i][0]) break; [heap[q], heap[i]] = [heap[i], heap[q]]; i = q; } },
      pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; const a = 2 * i + 1, b = a + 1; if (a < heap.length && heap[a][0] < heap[m][0]) m = a; if (b < heap.length && heap[b][0] < heap[m][0]) m = b; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const stack = [first[g]], mark = new Set([first[g]]);   // all nodes of group g start at cost 0
    while (stack.length) { const p = stack.pop(); dist[p] = 0; prev[p] = -1; seen[p] = g; touched.push(p); push(0, p); const i = p % LX; for (const q of [i ? p - 1 : -1, i < LX - 1 ? p + 1 : -1, p - LX, p + LX]) if (q >= 0 && q < LX * LY && lab[q] === g && !mark.has(q)) { mark.add(q); stack.push(q); } }
    let hit = -1;
    while (heap.length) { const [d, p] = pop(); if (d > dist[p]) continue; if (lab[p] >= 0 && lab[p] !== g) { hit = p; break; } const i = p % LX;
      for (const q of [i ? p - 1 : -1, i < LX - 1 ? p + 1 : -1, p - LX, p + LX]) { if (q < 0 || q >= LX * LY) continue; const c = fit[q] ? 0 : cost(q); if (c < 0) continue; const nd = d + c; if (seen[q] !== g || nd < dist[q]) { seen[q] = g; dist[q] = nd; prev[q] = p; touched.push(q); push(nd, q); } } }
    for (let p = hit; p >= 0; p = prev[p]) { const t = tpl[(p % LX % SUB) + SUB * (((p / LX) | 0) % SUB)], x = ((p % LX) / SUB) | 0, y = (((p / LX) | 0) / SUB) | 0;
      for (let q = 0; q < t.touch.length; q += 2) { const i = (y + t.touch[q + 1]) * nx + x + t.touch[q]; if (L[i] < 0) { L[i] = v; kept[i] = 1; filled++; } } }
  }
  return filled;
}

// Fill an mc x mc block of holes, starting at cell (x, y) and growing sideways by dir (+1 right, -1 left) and up: a one-cell fill would leave a one-cell neck.
function wideFill(L, nx, ny, x, y, dir, mc, v) {
  for (let yy = y; yy > y - mc; yy--) for (let k = 0; k < mc; k++) { const xx = x + dir * k; if (xx >= 0 && yy >= 0 && xx < nx && L[yy * nx + xx] < 0) L[yy * nx + xx] = v; }
}
// Remove diagonal-only contacts (an edge would be shared by 4 faces and the solid would not be closed).
// Two keys: solid-vs-hole at the base level, and colour at the picture level. Ring cells are never changed.
function fixCorners(L, nx, ny, ring, mc) {
  let total = 0;
  for (let pass = 0; pass < 40; pass++) {
    let c = 0;
    for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const i = y * nx + x, a = L[i], b = L[i + 1], d = L[i + nx + 1], e = L[i + nx];
      const sa = a >= 0, sb = b >= 0, sd = d >= 0, se = e >= 0;
      if (sa === sd && sb === se && sa !== sb) { // solid diagonal over a hole diagonal: fill one hole
        wideFill(L, nx, ny, sa ? x + 1 : x, y, sa ? 1 : -1, mc, sa ? a : b);
        c++; continue;
      }
      if (a >= 0 && a === d && b !== a && e !== a) { if (!ring[i + 1]) L[i + 1] = a; else L[i + nx] = a; c++; }
      else if (b >= 0 && b === e && a !== b && d !== b) { if (!ring[i]) L[i] = b; else L[i + nx + 1] = b; c++; }
    }
    total += c; if (!c) break;
  }
  return total;
}

// The plain warnings for the page: a piece that holds on by a strip under two nozzle widths, a piece whose clean-up did not settle.
export function layerWarnings(pieces, nozzle) {
  let w = '';
  for (const pc of pieces) if (pc.stats.neck < 2 * nozzle - 1e-9) w += ` Warning: the ${pc.name} piece holds on by a strip about ${pc.stats.neck.toFixed(2)} mm wide (under two nozzle widths, ${(2 * nozzle).toFixed(1)} mm): it may break off.`;
  for (const pc of pieces) if (pc.stats.settled === false) w += ` Warning: the ${pc.name} piece was still changing when the clean-up stopped; check its small parts and thin strips in the slicer preview.`;
  return w;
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
    let settled = false, bridges = 0, passes = 0;
    // Rules that could undo each other are ordered so they cannot: a cell goes solid -> cut -> refilled (then kept: never cut again), never back, so the loop ends.
    // Per pass: (1) cut-outs too narrow for a disc of two nozzle widths are filled, (2) solid cells in no solid disc (thin tails) are cut, (3) diagonal-only contacts are filled wide,
    // (4) every group of disc centres except the rim's is joined to another by the cheapest path and the discs along it filled (widens a thin neck, re-attaches an island at full width).
    // Thin tails are removed (fewer cells than widening them); parts that are thick but hang on a pinch are widened (removing them would lose the picture).
    const kept = new Uint8Array(nx * ny), LIMIT = opts.maxPasses ?? 40;
    for (let it = 0; it < LIMIT && !settled; it++) {
      passes++; let ch0 = 0;
      const hole = Uint8Array.from(L, (v) => (v < 0 ? 1 : 0)), hf = discFit(hole, nx, ny, cw, ch, nozzle);
      for (let i = 0; i < nx * ny; i++) if (hole[i] && !hf.cov[i]) { L[i] = b; kept[i] = 1; ch0++; }
      const sol = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0)), sf = discFit(sol, nx, ny, cw, ch, nozzle);
      for (let i = 0; i < nx * ny; i++) if (sol[i] && !sf.cov[i] && !ring[i] && !kept[i]) { L[i] = -1; ch0++; }
      const before = Int8Array.from(L); ch0 += fixCorners(L, nx, ny, ring, mc);
      for (let i = 0; i < nx * ny; i++) if (before[i] < 0 && L[i] >= 0) kept[i] = 1;
      const sol2 = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0)), w = widen(L, sol2, discFit(sol2, nx, ny, cw, ch, nozzle), nx, ny, cw, ch, rc, b, kept);
      if (w) bridges++; ch0 += w;
      settled = ch0 === 0;
    }
    // last: dead-end spikes the kept fills left (solid cells in no solid disc) are trimmed one cluster at a time, if that keeps one body, one group of disc centres and no narrow cut-out
    if (settled) {
      const sol = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0)), sf = discFit(sol, nx, ny, cw, ch, nozzle), seen = new Uint8Array(nx * ny), clusters = [];
      for (let i = 0; i < nx * ny; i++) { if (!sol[i] || sf.cov[i] || ring[i] || seen[i]) continue; const cl = [i], st = [i]; seen[i] = 1;
        while (st.length) { const p = st.pop(), x = p % nx; for (const q of [x ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, p - nx, p + nx]) if (q >= 0 && q < nx * ny && sol[q] && !sf.cov[q] && !ring[q] && !seen[q]) { seen[q] = 1; st.push(q); cl.push(q); } }
        clusters.push(cl); }
      for (const cl of clusters.slice(0, 80)) {
        const T2 = Int8Array.from(L); for (const i of cl) T2[i] = -1;
        const s2 = Uint8Array.from(T2, (v) => (v >= 0 ? 1 : 0)), f2 = discFit(s2, nx, ny, cw, ch, nozzle), h2 = Uint8Array.from(T2, (v) => (v < 0 ? 1 : 0)), hf2 = discFit(h2, nx, ny, cw, ch, nozzle);
        if (fitGroups(f2.fit, f2.LX, f2.LY).n === 1 && islands(s2, nx, ny).filter((q) => q.c === 1).length === 1 && !h2.some((v, i) => v && !hf2.cov[i])) L.set(T2);
      }
    }
    const solid = Uint8Array.from(L, (v) => (v >= 0 ? 1 : 0));
    const neck = neckMM(solid, ring, nx, ny, cw, ch, 2 * nozzle), tf = discFit(solid, nx, ny, cw, ch, nozzle); let thin = 0; for (let i = 0; i < nx * ny; i++) if (solid[i] && !ring[i] && !tf.cov[i]) thin++;
    const rim = k < N - 1;   // the front piece needs no raised rim
    const parts = [];
    for (let ci = 0; ci < palette.length; ci++) {
      const mine = Uint8Array.from(L, (v) => (v === ci ? 1 : 0));
      if (!mine.some((v) => v)) continue;
      const occ = [ci === b ? solid : new Uint8Array(nx * ny), mine, ci === b && rim ? ring : new Uint8Array(nx * ny)];
      parts.push({ label: `${layers.names[k]} colour ${ci + 1} ${palette[ci]}${ci === b ? ' (backing)' : ''}`, rgb: palette[ci].slice(1), index: ci, mesh: voxelMesh(occ, nx, ny, Z, cw, ch, W, H) });
    }
    pieces.push({ name: layers.names[k], order: k, parts, size: { w: W, h: H, t: rim ? T + GAP : T }, stats: { nx, ny, solid, settled, passes, thin, bridges, minCut: mc, neck } });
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
