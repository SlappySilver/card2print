// node test/test_layered.mjs : layered 3D card. (1) known-answer on hand-made masks, (2) structure, (3) the real card.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layeredCard, minWidth, layerWarnings } from '../layered.js';
import { isClosed, volume, bbox } from './meshcheck.mjs';
import { decodePng } from './route/png.mjs';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0; const check = (ok, msg) => { console.log((ok ? 'PASS ' : 'FAIL ') + msg); if (!ok) fails++; };
const PAL = ['#d03030', '#30a040', '#3050d0', '#e0c020'], NAMES = ['background', 'character', 'frame'];

// ---- (1) known answer. Image 157 x 220 = one pixel per cell. Window x 20..136, y 30..179 is the artwork; the frame is the rest.
// Character rectangle x 50..99, y 70..129 floats in the window (it must be bridged to stay one piece).
const NX = 157, NY = 220, cw = 63 / NX, chh = 88 / NY;
const img = { width: NX, height: NY, data: new Uint8ClampedArray(NX * NY * 4) };
for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) img.data.set([...[[200, 40, 40], [40, 160, 60], [50, 80, 210]][(x * 3 / NX) | 0], 255], (y * NX + x) * 4);
const mk = (flipX) => { const layer = new Uint8Array(NX * NY).fill(2); for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { const fx = flipX ? NX - 1 - x : x; if (fx >= 20 && fx < 137 && y >= 30 && y < 180) layer[y * NX + x] = (fx >= 50 && fx < 100 && y >= 70 && y < 130) ? 1 : 0; } return { layer, count: 3, names: NAMES }; };
const at = (res, piece, cx, cy) => { // is there material under the cell centre? (bottom faces at z=0 of any part containing the point)
  const X = (cx + .5) * cw - 31.5, Y = 44 - (cy + .5) * chh;
  for (const part of res.pieces[piece].parts) { const v = part.mesh.verts, t = part.mesh.tris; for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3; if (v[a + 2] || v[b + 2] || v[c + 2]) continue;
    const xs = [v[a], v[b], v[c]], ys = [v[a + 1], v[b + 1], v[c + 1]];
    if (X >= Math.min(...xs) && X <= Math.max(...xs) && Y >= Math.min(...ys) && Y <= Math.max(...ys)) return true; } }
  return false; };
// spots: [cell x, cell y, expected solid in piece 0, 1, 2]
const SPOTS = [[5, 100, 1, 1, 1], [150, 10, 1, 1, 1], [30, 160, 1, 0, 0], [120, 40, 1, 0, 0], [110, 150, 1, 0, 0], [60, 100, 1, 1, 0], [95, 125, 1, 1, 0], [52, 100, 1, 1, 0], [103, 100, 1, 0, 0]];
const spotsOK = (res) => SPOTS.every(([x, y, ...e]) => e.every((want, p) => at(res, p, x, y) === !!want));
const res1 = layeredCard(img, mk(false), { palette: PAL.slice(0, 3), nozzle: 0.4 });
SPOTS.forEach(([x, y, ...e]) => check(e.every((w, p) => at(res1, p, x, y) === !!w), `known answer: cell (${x},${y}) solid in pieces [${e}] as expected`));
const swapped = mk(false); swapped.layer = swapped.layer.map((v) => 2 - v);               // layers 0 and 2 exchanged
check(!spotsOK(layeredCard(img, swapped, { palette: PAL.slice(0, 3) })), 'negative control: swapped layers FAIL the known-answer spots');
check(!spotsOK(layeredCard(img, mk(true), { palette: PAL.slice(0, 3) })), 'negative control: flipped masks FAIL the known-answer spots');
check(res1.pieces[1].stats.bridges > 0, `floating character is bridged to the rim (${res1.pieces[1].stats.bridges} bridge(s))`);

// ---- (2) structure
const total = (r) => r.pieces.reduce((s, p) => s + p.size.t, 0);
const structure = (r, label) => {
  r.pieces.forEach((p, k) => {
    check(p.order === k && p.name === NAMES[k], `${label}: piece ${k} is ${NAMES[k]} (back to front)`);
    check(p.parts.length > 0 && p.parts.every((q) => isClosed(q.mesh) && volume(q.mesh) > 0), `${label}: piece ${k} every part closed with positive volume (${p.parts.length} parts)`);
    const all = { verts: p.parts.flatMap((q) => q.mesh.verts), tris: [] }; let o = 0; for (const q of p.parts) { for (const i of q.mesh.tris) all.tris.push(i + o); o += q.mesh.verts.length / 3; }
    const bb = bbox(all); check(Math.abs(bb.size[0] - 63) < 1e-6 && Math.abs(bb.size[1] - 88) < 1e-6 && Math.abs(bb.min[2]) < 1e-9 && Math.abs(bb.size[2] - p.size.t) < 1e-9 && Math.abs(bb.min[0] + 31.5) < 1e-6 && Math.abs(bb.min[1] + 44) < 1e-6, `${label}: piece ${k} bbox 63 x 88 x ${bb.size[2].toFixed(2)}, underside z=0, centred`);
  });
  check(Math.abs(total(r) - r.stack.total) < 1e-9 && r.stack.total === 3 * 0.8 + 2 * r.stack.gap, `${label}: stack total ${r.stack.total.toFixed(2)} mm = 3 x 0.8 + 2 x ${r.stack.gap} gap = sum of piece heights`);
};
structure(res1, 'synthetic');

// ---- (2b) known answers for the strip rule: no connection or strip of a piece may be narrower than two nozzle widths in TRUE width (any direction).
// The measure below is NOT layered.js's: exact Euclidean distance on a 0.1-nozzle raster, then the widest-path bottleneck between thick bodies ("neck": two bodies each at least 0.05 mm thicker than the joint
// between them) and, apart, whether every cell lies in a disc ("cover"). It is checked on hand masks with known widths first.
function edt(mask, W, H) { // exact squared Euclidean distance (Felzenszwalb) to the nearest pixel where mask == 1
  const INF = 1e20, f = new Float64Array(Math.max(W, H)), d = new Float64Array(Math.max(W, H)), v = new Int32Array(Math.max(W, H)), z = new Float64Array(Math.max(W, H) + 1), out = new Float64Array(W * H);
  const pass = (n) => { let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let qq = 1; qq < n; qq++) { let s; while (true) { s = ((f[qq] + qq * qq) - (f[v[k]] + v[k] * v[k])) / (2 * qq - 2 * v[k]); if (s <= z[k]) { k--; if (k < 0) { k = 0; break; } } else break; } k++; v[k] = qq; z[k] = s; z[k + 1] = INF; }
    k = 0; for (let qq = 0; qq < n; qq++) { while (z[k + 1] < qq) k++; d[qq] = (qq - v[k]) ** 2 + f[v[k]]; } };
  for (let i = 0; i < W; i++) { for (let j = 0; j < H; j++) f[j] = mask[j * W + i] ? 0 : INF; pass(H); for (let j = 0; j < H; j++) out[j * W + i] = d[j]; }
  for (let j = 0; j < H; j++) { for (let i = 0; i < W; i++) f[i] = out[j * W + i]; pass(W); for (let i = 0; i < W; i++) out[j * W + i] = d[i]; }
  return out;
}
function measureGrid(solid, ring, nx, ny, cw, ch, q, cap) { // -> { neck (mm, cap if none), cover (mm), necks: [[width, x, y]] }
  const W = Math.round(nx * cw / q), H = Math.round(ny * ch / q), R = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) R[j * W + i] = solid[Math.min(ny - 1, Math.floor((j + .5) * q / ch)) * nx + Math.min(nx - 1, Math.floor((i + .5) * q / cw))];
  const ev = []; for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) { const c = y * nx + x; if (solid[c] && !ring[c]) ev.push(Math.min(H - 1, Math.floor((y + .5) * ch / q)) * W + Math.min(W - 1, Math.floor((x + .5) * cw / q))); }
  const hole = new Uint8Array(W * H), dt = new Float32Array(W * H); for (let p = 0; p < W * H; p++) hole[p] = R[p] ? 0 : 1;
  const d2 = edt(hole, W, H); for (let p = 0; p < W * H; p++) { const i = p % W, j = (p / W) | 0; dt[p] = R[p] ? Math.min(Math.sqrt(d2[p]), Math.min(i + 1, j + 1, W - i, H - j)) * q : 0; }
  const unc = (r) => { const core = new Uint8Array(W * H); for (let p = 0; p < W * H; p++) core[p] = dt[p] >= r - 1e-9 ? 1 : 0; const e = edt(core, W, H); let bad = 0; for (const p of ev) if (Math.sqrt(e[p]) * q > r + 1e-9) bad++; return bad; };
  let cover = cap; if (unc(cap / 2)) { let lo = 0, hi = cap / 2; while (hi - lo > 0.0025) { const m = (lo + hi) / 2; if (unc(m)) lo = m; else hi = m; } cover = 2 * lo; }
  const idx = []; for (let p = 0; p < W * H; p++) if (dt[p] > 0) idx.push(p); idx.sort((a, b) => dt[b] - dt[a]);
  const par = new Int32Array(W * H).fill(-1), peak = new Float32Array(W * H), f = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; }, necks = [];
  for (const p of idx) { par[p] = p; peak[p] = dt[p]; const i = p % W;
    for (const n of [i > 0 ? p - 1 : -1, i < W - 1 ? p + 1 : -1, p - W, p + W]) { if (n < 0 || n >= W * H || par[n] < 0) continue; const a = f(p), b = f(n); if (a === b) continue;
      if (Math.min(peak[a], peak[b]) >= dt[p] + 0.05 && 2 * dt[p] < cap - q / 2) necks.push([2 * dt[p], (p % W) * q, ((p / W) | 0) * q]);
      par[b] = a; peak[a] = Math.max(peak[a], peak[b]); } }
  return { neck: necks.length ? Math.min(...necks.map((n) => n[0])) : cap, cover, necks };
}
const bodies = (solid, nx, ny) => { const seen = new Uint8Array(nx * ny); let n = 0; for (let s = 0; s < nx * ny; s++) { if (!solid[s] || seen[s]) continue; n++; const st = [s]; seen[s] = 1; while (st.length) { const p = st.pop(), x = p % nx; for (const q of [x ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, p - nx, p + nx]) if (q >= 0 && q < nx * ny && solid[q] && !seen[q]) { seen[q] = 1; st.push(q); } } } return n; };
{ // the measure on hand masks: two 20 x 20 blocks joined by 1, 2, 3 cell straight strips and 2 / 3 per row diagonal bands (0.4 mm cells): expected neck 0.40, 0.80, 1.00 (cap), 0.40, 0.566 mm
  const nx = 80, ny = 60, none = new Uint8Array(nx * ny), blocks = (m, diag) => { for (let y = 20; y < 40; y++) for (let x = 0; x < 20; x++) { if (diag) { m[(y - 15) * nx + x + 5] = 1; m[(y + 15) * nx + x + 55] = 1; } else { m[y * nx + x] = 1; m[y * nx + x + 60] = 1; } } };
  for (const [name, w, mk, diag] of [
    ['straight 1 cell', 0.4, (m) => { for (let x = 20; x < 60; x++) m[30 * nx + x] = 1; }],
    ['straight 2 cells', 0.8, (m) => { for (let x = 20; x < 60; x++) { m[30 * nx + x] = 1; m[31 * nx + x] = 1; } }],
    ['straight 3 cells', 1.2, (m) => { for (let x = 20; x < 60; x++) for (let y = 29; y < 32; y++) m[y * nx + x] = 1; }],
    ['diagonal 2 per row', 0.4, (m) => { for (let t = 10; t < 50; t++) for (let k = 0; k < 2; k++) m[t * nx + t + 10 + k] = 1; }, 1],
    ['diagonal 3 per row', 0.566, (m) => { for (let t = 10; t < 50; t++) for (let k = 0; k < 3; k++) m[t * nx + t + 10 + k] = 1; }, 1]]) {
    const m = new Uint8Array(nx * ny); blocks(m, diag); mk(m); const r = measureGrid(m, none, nx, ny, 0.4, 0.4, 0.04, 1.0);
    check(Math.abs(r.neck - Math.min(w, 1.0)) <= 0.05, `neck measure on a hand mask (${name}): ${r.neck.toFixed(3)} mm, expected ${Math.min(w, 1.0)}`); }
}
// Island (character, layer 1) joined to the frame through (a) a straight 2 cell strip, (b) a diagonal step 2 cells per row, (c) a diagonal-only touch (corner contact),
// (d) a diagonal band 3 cells per row (true width 1.41 cells = 0.566 mm at 0.4: a disc of 2 cells fits every cell of it, but the discs only touch at corners).
const stripCase = (kind, nozzle) => {
  const nx = Math.floor(63 / nozzle + 1e-9), ny = Math.floor(88 / nozzle + 1e-9), image = { width: nx, height: ny, data: new Uint8ClampedArray(nx * ny * 4).fill(255) };
  const layer = new Uint8Array(nx * ny).fill(2), set = (x, y, v) => { layer[y * nx + x] = v; };
  for (let y = 30; y < ny - 40; y++) for (let x = 20; x < nx - 20; x++) set(x, y, 0);                 // window
  for (let y = 80; y < 110; y++) for (let x = 60; x < 90; x++) set(x, y, 1);                           // character 30 x 30 cells
  if (kind === 'a') for (let y = 94; y < 96; y++) for (let x = 20; x < 60; x++) set(x, y, 1);          // straight strip, 2 cells wide
  if (kind === 'b' || kind === 'd') for (let t = 0; t < 39; t++) for (let k = 0; k < (kind === 'b' ? 2 : 3); k++) set(58 - t + k - (kind === 'b' ? 0 : 1), 80 - t, 1);   // diagonal band, 2 or 3 cells per row
  if (kind === 'c') for (let y = 110; y < 140; y++) for (let x = 20; x < 60; x++) set(x, y, 2);       // frame peninsula touching the character at one corner only
  return { image, layers: { layer, count: 3, names: NAMES }, nx, ny };
};
const ringOf = (res, nx, ny) => { const rc = res.stats.rimCells, ring = new Uint8Array(nx * ny); for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) if (x < rc || y < rc || x >= nx - rc || y >= ny - rc) ring[y * nx + x] = 1; return ring; };
// a piece's cells as a layer map for a second run (1 pixel = 1 cell): the clean-up applied to its own output must change nothing
const again = (image, res, k, nozzle) => { const p = res.pieces[k], nx = p.stats.nx, layer = new Uint8Array(nx * p.stats.ny); p.stats.solid.forEach((v, i) => { layer[i] = v ? k : 0; });
  const r2 = layeredCard({ width: nx, height: p.stats.ny, data: new Uint8ClampedArray(nx * p.stats.ny * 4).fill(255) }, { layer, count: 3, names: NAMES }, { palette: PAL.slice(0, 3), nozzle }); return r2.pieces[k].stats.solid.reduce((n, v, i) => n + (v !== p.stats.solid[i] ? 1 : 0), 0); };
const judge = (label, nozzle, res, nx, ny, k, image) => {
  const p = res.pieces[k], mm = (res.stats.cell[0] + res.stats.cell[1]) / 2, m = measureGrid(p.stats.solid, ringOf(res, nx, ny), nx, ny, res.stats.cell[0], res.stats.cell[1], nozzle / 10, 2 * nozzle), nb = bodies(p.stats.solid, nx, ny);
  console.log(`  ${label}: narrowest neck ${m.neck.toFixed(2)} mm (${m.necks.length} under), thinnest cover ${m.cover.toFixed(2)} mm, page reports ${p.stats.neck.toFixed(2)} mm, ${nb} body, settled ${p.stats.settled} after ${p.stats.passes} passes, ${p.stats.thin} thin cells`);
  check(m.neck >= 2 * nozzle - nozzle / 20 && !m.necks.length, `${label}: no connection narrower than 2 nozzle widths (${(2 * nozzle).toFixed(2)} mm); true neck ${m.neck.toFixed(2)} mm`);
  check(nb === 1 && p.stats.settled, `${label}: one body, clean-up ended (${p.stats.passes} passes)`);
  check(Math.abs(p.stats.neck - m.neck) < 0.03, `${label}: the width the page reports (${p.stats.neck.toFixed(2)} mm) equals the true neck (${m.neck.toFixed(2)} mm)`);
  if (image) { const ag = again(image, res, k, nozzle), lim = 0;
    check(ag <= lim, `${label}: a second clean-up of the result changes ${ag} cells (allowed ${lim})`); }
  return m;
};
for (const nozzle of [0.4, 0.2]) for (const kind of ['a', 'b', 'c', 'd']) {
  const c = stripCase(kind, nozzle), res = layeredCard(c.image, c.layers, { palette: PAL.slice(0, 3), nozzle });
  judge(`strip ${kind} @ ${nozzle} nozzle`, nozzle, res, c.nx, c.ny, 1, c.image);
}
// A reading below the limit must be reported as such: with the clean-up stopped after 1 pass (maxPasses) the strip is still thin, the piece says so, and the warning texts come out.
// (A page that always reported the full width, or never warned, fails these.)
{
  const c = stripCase('d', 0.4), short = layeredCard(c.image, c.layers, { palette: PAL.slice(0, 3), nozzle: 0.4, maxPasses: 1 }), full = layeredCard(c.image, c.layers, { palette: PAL.slice(0, 3), nozzle: 0.4 });
  const thin = short.pieces.filter((p) => p.stats.neck < 0.8 - 1e-9), unsettled = short.pieces.filter((p) => p.stats.settled === false);
  check(thin.length > 0 && unsettled.length > 0, `clean-up stopped after 1 pass: ${thin.length} piece(s) read a neck under 0.8 mm (${thin.map((p) => p.stats.neck.toFixed(2))}), ${unsettled.length} not settled`);
  const w = layerWarnings(short.pieces, 0.4);
  check(/holds on by a strip about 0\.\d\d mm wide \(under two nozzle widths, 0\.8 mm\): it may break off\./.test(w) && /was still changing when the clean-up stopped/.test(w), `warning text for the short run: ${w.trim().slice(0, 160)}`);
  check(layerWarnings(full.pieces, 0.4) === '', 'the full clean-up of the same card gives no warning');
}
// Busy card: diagonal stripes at 30/45/60 degrees plus noise in the depth, 3 layers, through the whole clean-up (0.4 nozzle; the 0.2 run is 4 times the raster).
{
  let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32), W = 600, H = 825, G = 24, n = W / G + 2, gr = Array.from({ length: n * (H / G + 2) }, rnd);
  const noise = (x, y) => { const gx = x / G, gy = y / G, i = Math.floor(gx), j = Math.floor(gy), fx = gx - i, fy = gy - j, g = (a, b) => gr[b * n + a]; return (g(i, j) * (1 - fx) + g(i + 1, j) * fx) * (1 - fy) + (g(i, j + 1) * (1 - fx) + g(i + 1, j + 1) * fx) * fy; };
  const depthAt = (x, y) => Math.max(0, Math.min(1, 0.5 + 0.22 * Math.sin(2 * Math.PI * (x * 0.866 + y * 0.5) / 15) + 0.18 * Math.sin(2 * Math.PI * (x * 0.707 - y * 0.707) / 23) + 0.12 * Math.sin(2 * Math.PI * (x * 0.5 + y * 0.866) / 9) + 0.35 * (noise(x, y) - 0.5)));
  const data = new Uint8ClampedArray(W * H * 4), dep = new Float32Array(W * H), cols = [[26, 26, 26], [242, 238, 221], [224, 96, 42], [43, 111, 214]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { dep[y * W + x] = depthAt(x, y); data.set([...cols[Math.floor(rnd() * 1.2 + dep[y * W + x] * 3.2) % 4], 255], (y * W + x) * 4); }
  const image = { width: W, height: H, data }, { depthLayers } = await import('../depth.js'), X0 = Math.round(0.11 * W), Y0 = Math.round(0.118 * H);   // the depth model is replaced by the known depth, cropped to the artwork window
  const lay = await depthLayers(image, { layers: 3, depthFn: (rgba, w, h) => { const d = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = Math.round(255 * depthAt(X0 + x, Y0 + y)); return d; } }), layer = lay.layer;
  const nozzle = 0.4, res = layeredCard(image, { layer, count: 3, names: NAMES }, { palette: ['#1a1a1a', '#f2eedd', '#e0602a', '#2b6fd6'], nozzle }), nx = res.pieces[0].stats.nx, ny = res.pieces[0].stats.ny;
  res.pieces.forEach((p, k) => { const m = judge(`busy card @ 0.4 nozzle, ${p.name}`, nozzle, res, nx, ny, k, true); });
  const raw = (k) => { let ch = 0, tot = 0; const lm = new Uint8Array(nx * ny); for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) { const v = [0, 0, 0], y0 = Math.floor(cy * H / ny), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * H / ny)), x0 = Math.floor(cx * W / nx), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * W / nx)); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) v[layer[y * W + x]]++; lm[cy * nx + cx] = v.indexOf(Math.max(...v)); }
    const ring = ringOf(res, nx, ny); for (let i = 0; i < nx * ny; i++) { const s0 = ring[i] || lm[i] >= k ? 1 : 0; tot += s0; if (s0 !== res.pieces[k].stats.solid[i]) ch++; } return 100 * ch / tot; };
  const pct = res.pieces.map((p, k) => raw(k)); console.log(`  busy card cells changed vs the raw layer map: ${pct.map((v) => v.toFixed(1) + ' %').join(' / ')}`);
  check(pct.every((v) => v < 10), 'busy card: under 10 % of every piece changed by the clean-up');
}

// ---- (3) real card (its picture files are kept out of git: without them this part is NOT RUN)
const FIX = ['test/fixtures/card.json', 'test/fixtures/card.rgba', 'test/route/layers_3.png'], missing = FIX.filter((f) => !fs.existsSync(path.join(ROOT, f)));
if (missing.length) { console.log(`NOT RUN real card: missing ${missing.join(', ')} (kept out of git); the known-answer parts above did run`); console.log(fails ? `FAIL (${fails})` : 'PASS (known-answer parts only; real card NOT RUN)'); process.exit(fails ? 1 : 0); }
const card = JSON.parse(fs.readFileSync(path.join(ROOT, 'test/fixtures/card.json'), 'utf8')), raw = fs.readFileSync(path.join(ROOT, 'test/fixtures/card.rgba'));
const image = { width: card.width, height: card.height, data: new Uint8ClampedArray(raw.buffer, raw.byteOffset, raw.length) };
const lp = decodePng(fs.readFileSync(path.join(ROOT, 'test/route/layers_3.png')));   // colour-coded layers: blue = 0, green = 1, red = 2
const real = { layer: new Uint8Array(lp.width * lp.height), count: 3, names: NAMES };
for (let i = 0; i < real.layer.length; i++) { const r = lp.data[i * 4], g = lp.data[i * 4 + 1], b = lp.data[i * 4 + 2]; real.layer[i] = b > r && b > g ? 0 : g > r && g > b ? 1 : 2; }
const share = [0, 1, 2].map((k) => real.layer.reduce((n, v) => n + (v === k), 0) / real.layer.length);
check(lp.width === card.width && lp.height === card.height && share[0] > .1 && share[1] > .05 && share[2] > .5, `real layers decoded: ${share.map((s) => (s * 100).toFixed(1) + '%').join(' / ')}`);
const t0 = process.hrtime.bigint(), res3 = layeredCard(image, real, { palette: ['#1a1a1a', '#e8d8a0', '#c03020', '#3070c0'], nozzle: 0.4 }), sec = Number(process.hrtime.bigint() - t0) / 1e9;
structure(res3, 'real card');
res3.pieces.forEach((p) => {
  const nx = p.stats.nx, ny = p.stats.ny, hole = Uint8Array.from(p.stats.solid, (v) => 1 - v);
  const wCut = minWidth(hole, nx, ny), tris = p.parts.reduce((n, q) => n + q.mesh.tris.length / 3, 0);
  console.log(`  ${p.name}: ${tris} triangles, ${p.parts.length} parts, smallest cut-out ${wCut === Infinity ? 'none' : wCut + ' cells = ' + (wCut * res3.stats.cell[0]).toFixed(2) + ' mm'}, bridges ${p.stats.bridges}, settled ${p.stats.settled}`);
  check(p.stats.settled && (wCut === Infinity || wCut * Math.min(...res3.stats.cell) >= 0.8 - 1e-9), `real card: ${p.name} cut-outs >= 2 nozzle (0.8 mm) and one body`);
});
console.log(`  real card total ${sec.toFixed(1)} s, speck regions absorbed ${res3.stats.specks}`);
console.log(fails ? `FAIL (${fails})` : 'PASS'); process.exit(fails ? 1 : 0);
