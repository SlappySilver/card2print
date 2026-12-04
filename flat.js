// Flat colour card: picture -> one solid per filament colour. Pure function, runs in browser and Node.
// Card 63 x 88 mm, SQUARE corners (rounded corners skipped: they would break the grid-aligned solids).
// Picture side is UP (no mirroring problem). Stack: backing colour full card 0..0.4 mm, then a 0.4 mm
// picture layer on top where every cell has its palette colour (backing colour's cells included).
// More than 4 colours: the first four (largest area) print as above; every further group of four is its own thin
// band on top (swapPlan), the print pauses between bands and the owner swaps the four spools. Cells of later
// groups get filler underneath, so every cell column is solid from 0 to its top.
// All numbers below are guesses until a real print: T 0.8, PIC 0.4 (cd-hprint.md sets 0.8 total as a guess).
import { swapPlan } from './swapplan.js';
const W = 63, H = 88, T = 0.8, PIC = 0.4;

const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function lab(r, g, b) {
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));

// 4-connected colour islands: [{c, n, w, h}] (w,h = bounding box in cells)
export function islands(grid, nx, ny) {
  const seen = new Uint8Array(nx * ny), out = [], st = [];
  for (let s = 0; s < nx * ny; s++) {
    if (seen[s]) continue;
    const c = grid[s]; let n = 0, x0 = nx, x1 = 0, y0 = ny, y1 = 0, cells = [];
    st.push(s); seen[s] = 1;
    while (st.length) {
      const p = st.pop(), x = p % nx, y = (p / nx) | 0; n++; cells.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, y > 0 ? p - nx : -1, y < ny - 1 ? p + nx : -1])
        if (q >= 0 && !seen[q] && grid[q] === c) { seen[q] = 1; st.push(q); }
    }
    out.push({ c, n, w: x1 - x0 + 1, h: y1 - y0 + 1, cells });
  }
  return out;
}

// diagonal-only contacts of one colour make edges shared by 4 faces; count them
function cornerTouches(g, nx, ny, key = (c) => c) {
  let n = 0;
  for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const a = key(g[y * nx + x]), b = key(g[y * nx + x + 1]), c = key(g[(y + 1) * nx + x]), d = key(g[(y + 1) * nx + x + 1]);
    if ((a === d && b !== a && c !== a) || (b === c && a !== b && d !== b)) n++;
  }
  return n;
}
// key maps a colour to a class: used with 0/1 for "belongs to a later group", whose merged filler must not touch at corners either
function fixCorners(g, nx, ny, key = (c) => c) {
  for (let pass = 0; pass < 20 && cornerTouches(g, nx, ny, key); pass++)
    for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const i = y * nx + x, a = key(g[i]), b = key(g[i + 1]), c = key(g[i + nx]), d = key(g[i + nx + 1]);
      if (a === d && b !== a && c !== a) g[i + nx + 1] = g[i + 1];
      else if (b === c && a !== b && d !== b) g[i + nx] = g[i];
    }
}

// Colours a picture needs. k-means in CIELAB (deterministic: farthest-point start, so a small vivid cluster gets its own
// centre early; 12 passes) for every k = 2..maxColours; the whole error curve is read before choosing.
// Two errors per k, both in dE (Lab distance): E = mean over the picture, W = worst patch = highest mean over a 4 x 4 mm block.
// N = smallest k with BOTH  E(k) <= E(max) + margin * (E(2) - E(max))   (at most a fifth of the possible gain left, margin 0.2)
//                      and  W(k) <= max(tailFloor, tail * W(max))      (no patch worse than 1.5 x the best achievable, never
//                                                                       stricter than 12 dE, about 5 just-noticeable differences).
// k = 1 is allowed (an almost one-colour picture gets one colour); its margin is measured against E(2) as for k >= 2.
// After the choice, any two colours closer than minDist (8 dE) are merged, so no two near-identical colours come back.
// maxColours (default 12) is the ceiling. exact: N (N >= 2) skips the choice and the merge and returns N colours (fewer only if the picture has fewer).
// Returns { palette: ['#rrggbb', ...] biggest cluster first, n, errors: E for k = 1.., worsts: W for k = 1.. }.
export function choosePalette(image, { maxColours = 12, margin = 0.2, tail = 1.5, tailFloor = 12, minDist = 8, exact = 0 } = {}) {
  if (exact) { maxColours = exact; minDist = 0; }   // exact N: take N colours, skip the fewest-that-look-right choice and the merge
  const { width, height, data } = image, step = Math.max(1, Math.ceil(Math.sqrt(width * height / 20000)));
  const L = [], C = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) { const o = (y * width + x) * 4; L.push(lab(data[o], data[o + 1], data[o + 2])); C.push([data[o], data[o + 1], data[o + 2]]); }
  const sw = Math.ceil(width / step), sh = Math.ceil(height / step), bw = Math.min(sw, Math.max(1, Math.round(sw * 4 / W))), bh = Math.min(sh, Math.max(1, Math.round(sh * 4 / H)));
  const n = L.length, d2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const run = (k) => {
    const mean = [0, 1, 2].map((i) => L.reduce((s, p) => s + p[i], 0) / n);
    let first = 0; for (let i = 1; i < n; i++) if (d2(L[i], mean) < d2(L[first], mean)) first = i;
    const cen = [L[first].slice()], near = L.map((p) => d2(p, cen[0]));
    while (cen.length < k) {
      let far = 0; for (let i = 1; i < n; i++) if (near[i] > near[far]) far = i;
      if (near[far] === 0) break; // fewer distinct colours than k
      cen.push(L[far].slice()); for (let i = 0; i < n; i++) near[i] = Math.min(near[i], d2(L[i], L[far]));
    }
    const as = new Int32Array(n);
    for (let it = 0; it < 12; it++) {
      for (let i = 0; i < n; i++) { let b = 0, bd = Infinity; cen.forEach((c, j) => { const d = d2(L[i], c); if (d < bd) { bd = d; b = j; } }); as[i] = b; }
      const sum = cen.map(() => [0, 0, 0, 0]);
      for (let i = 0; i < n; i++) { const s = sum[as[i]]; s[0] += L[i][0]; s[1] += L[i][1]; s[2] += L[i][2]; s[3]++; }
      sum.forEach((s, j) => { if (s[3]) cen[j] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
    }
    const e = new Float64Array(n); let err = 0; for (let i = 0; i < n; i++) { e[i] = Math.sqrt(d2(L[i], cen[as[i]])); err += e[i]; }
    let worst = 0; // worst patch: mean error over a 4 x 4 mm block (a block still big enough to print), blocks half a block apart
    for (let by0 = 0; by0 + bh <= sh; by0 += Math.max(1, bh >> 1)) for (let bx0 = 0; bx0 + bw <= sw; bx0 += Math.max(1, bw >> 1)) {
      let t = 0; for (let y = by0; y < by0 + bh; y++) for (let x = bx0; x < bx0 + bw; x++) t += e[y * sw + x]; worst = Math.max(worst, t / (bw * bh));
    }
    return { err: err / n, worst, as, k: cen.length };
  };
  const runs = [], errors = [], worsts = [];
  for (let k = 1; k <= Math.max(2, maxColours); k++) { const r = run(k); r.err = Math.min(r.err, errors.length ? errors[errors.length - 1] : Infinity); runs.push(r); errors.push(r.err); r.worst = Math.min(r.worst, worsts.length ? worsts[worsts.length - 1] : Infinity); worsts.push(r.worst); }
  let pick = runs.length - 1;
  const eMax = errors[errors.length - 1], wMax = worsts[worsts.length - 1];
  for (let i = 0; i < runs.length && !exact; i++) if (errors[i] <= eMax + margin * (errors[1] - eMax) && worsts[i] <= Math.max(tailFloor, tail * wMax)) { pick = i; break; }
  const { as, k } = runs[pick];
  for (;;) { // merge the closest pair of colours while they are nearer than minDist
    const m = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let i = 0; i < n; i++) { const t = m[as[i]]; t[0] += L[i][0]; t[1] += L[i][1]; t[2] += L[i][2]; t[3]++; }
    let bi = -1, bj = -1, bd = minDist * minDist;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) if (m[i][3] && m[j][3]) { const d = d2(m[i].map((v) => v / m[i][3]), m[j].map((v) => v / m[j][3])); if (d < bd) { bd = d; bi = i; bj = j; } }
    if (bi < 0) break;
    for (let i = 0; i < n; i++) if (as[i] === bj) as[i] = bi;
  }
  const sum = Array.from({ length: k }, () => [0, 0, 0, 0]);
  for (let i = 0; i < n; i++) { const s = sum[as[i]]; s[0] += C[i][0]; s[1] += C[i][1]; s[2] += C[i][2]; s[3]++; }
  const palette = sum.filter((s) => s[3]).sort((a, b) => b[3] - a[3]).map((s) => '#' + [0, 1, 2].map((i) => Math.round(s[i] / s[3]).toString(16).padStart(2, '0')).join(''));
  return { palette, n: palette.length, errors, worsts };
}

// A fixed number of colours: exactly n colours that survive the clean-up of too-thin patches, as far as the picture has them. The clean-up can
// merge a colour away, so ask for more (n, n+1, ... n+8) until n survive. Returns { card (flatCard result), got: colours in it, asked: n }; got < n means the picture has no more.
export function exactCard(image, n, opts = {}) {
  let best = null;
  for (let k = n; k <= n + 8; k++) {
    const palette = choosePalette(image, { exact: k }).palette, card = flatCard(image, { ...opts, palette, thin: true }), got = card.stats.cellsPerColour.filter(Boolean).length;
    if (got === n) return { card, got, asked: n };
    if (got < n && (!best || got > best.got)) best = { card, got, asked: n };
  }
  return best;
}

export function flatCard(image, opts) {
  const { nozzle = 0.4, maxColours = 12 } = opts;
  const palette = opts.palette || choosePalette(image, { maxColours }).palette;
  if (palette.length < 1 || palette.length > 255) throw new Error('palette must hold 1 to 255 colours');
  // spoolColours: what the owner's spools look like, same order as palette. Display and filaments only; the regions come from palette.
  const shown = opts.spoolColours || palette;
  if (shown.length !== palette.length) throw new Error('spoolColours must have as many colours as palette');
  if (nozzle !== 0.4 && nozzle !== 0.2) throw new Error('nozzle must be 0.4 or 0.2');
  const { width: iw, height: ih, data } = image;
  // cell = one nozzle line width (floor so a cell is never narrower than the nozzle); 157 x 220 cells at 0.4
  const nx = Math.floor(W / nozzle), ny = Math.floor(H / nozzle);
  const pl = palette.map((p) => lab(...hex(p)));
  let grid = new Uint8Array(nx * ny);
  for (let cy = 0; cy < ny; cy++) {
    const y0 = Math.floor(cy * ih / ny), y1 = Math.max(y0 + 1, Math.floor((cy + 1) * ih / ny));
    for (let cx = 0; cx < nx; cx++) {
      const x0 = Math.floor(cx * iw / nx), x1 = Math.max(x0 + 1, Math.floor((cx + 1) * iw / nx));
      let r = 0, g = 0, b = 0, n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * iw + x) * 4; r += data[o]; g += data[o + 1]; b += data[o + 2]; n++; }
      const l = lab(r / n, g / n, b / n); let best = 0, bd = Infinity;
      pl.forEach((q, i) => { const d = (q[0] - l[0]) ** 2 + (q[1] - l[1]) ** 2 + (q[2] - l[2]) ** 2; if (d < bd) { bd = d; best = i; } });
      grid[cy * nx + cx] = best;
    }
  }
  const tiny = (g) => islands(g, nx, ny).filter((s) => s.w < 2 && s.h < 2);
  const before = tiny(grid).length;
  for (const s of tiny(grid)) { // single cells: take the most common neighbour colour
    const p = s.cells[0], x = p % nx, y = (p / nx) | 0, cnt = {};
    for (const q of [x > 0 ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, y > 0 ? p - nx : -1, y < ny - 1 ? p + nx : -1]) if (q >= 0) cnt[grid[q]] = (cnt[grid[q]] || 0) + 1;
    grid[p] = +Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
  }
  fixCorners(grid, nx, ny);
  // Patches narrower than two nozzle widths (bounding box, either direction) cannot print as a colour of their own: merge
  // them into the most common neighbour colour. Default: only for an auto-chosen palette or more than 4 colours (a given palette
  // of up to 4 colours keeps exactly the old behaviour); opts.thin true/false overrides (a page that passes a palette it got from choosePalette).
  const strict = opts.thin ?? (!opts.palette || palette.length > 4), minCells = Math.ceil(2 * nozzle / Math.min(W / nx, H / ny) - 1e-9);
  let thinMergedCells = 0;
  const thin = (g) => islands(g, nx, ny).filter((s) => s.w < minCells || s.h < minCells);
  const mergeThin = () => {
    const t = thin(grid);
    for (const s of t) {
      const cnt = {};
      for (const p of s.cells) { const x = p % nx, y = (p / nx) | 0; for (const q of [x > 0 ? p - 1 : -1, x < nx - 1 ? p + 1 : -1, y > 0 ? p - nx : -1, y < ny - 1 ? p + nx : -1]) if (q >= 0 && grid[q] !== s.c) cnt[grid[q]] = (cnt[grid[q]] || 0) + 1; }
      const best = Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0];
      if (best === undefined) continue;
      for (const p of s.cells) grid[p] = +best; thinMergedCells += s.n;
    }
    return t.length;
  };
  for (let pass = 0; strict && pass < 10; pass++) { if (!mergeThin()) break; fixCorners(grid, nx, ny); }
  let used = new Array(palette.length).fill(0);
  grid.forEach((c) => used[c]++);
  // print order: up to 4 colours keep the given order (as before); more: used colours by area, biggest first,
  // so group 0 holds the four covering most area. Group g = order[4g..4g+3], filament = place in the group.
  const order = palette.length <= 4 ? palette.map((_, i) => i) : palette.map((_, i) => i).filter((i) => used[i]).sort((a, b) => used[b] - used[a] || a - b);
  const plan = swapPlan(palette.length <= 4 ? [...new Set(order.map((i) => shown[i].toLowerCase()))] : order.map((i) => shown[i]), { base: T - PIC, pic: PIC, first: nozzle === 0.2 ? 0.08 : 0.16 });
  const G = plan.groups.length, Z = [0, plan.groups[0].z0, ...plan.groups.map((g) => g.z1)], cw = W / nx, ch = H / ny;
  const pos = new Array(palette.length); order.forEach((ci, p) => { pos[ci] = p; });
  const grp = (ci) => (pos[ci] / 4) | 0;
  // cells of later groups share one filler solid per level: no corner-only contacts in it (backing joins the filler at level 1)
  const backing = palette.length <= 4 ? used.indexOf(Math.max(...used)) : order[0];
  for (let pass = 0; pass < 20 && (G > 1 || strict); pass++) {
    const keys = Array.from({ length: G - 1 }, (_, g) => (c) => (grp(c) > g || (g === 0 && c === backing) ? 1 : 0));
    const touch = keys.some((k) => cornerTouches(grid, nx, ny, k)), merged = strict ? mergeThin() : 0;
    if (!touch && !merged) break;
    keys.forEach((k) => fixCorners(grid, nx, ny, k)); fixCorners(grid, nx, ny);
  }
  used = new Array(palette.length).fill(0);
  grid.forEach((c) => used[c]++);

  // global break points per grid line, so faces and walls of every part meet vertex to vertex
  const pts = Array.from({ length: ny + 1 }, () => new Set([0, nx]));
  for (let r = 0; r < ny; r++) for (let x = 1; x < nx; x++)
    if (grid[r * nx + x] !== grid[r * nx + x - 1]) { pts[r].add(x); pts[r + 1].add(x); }
  const P = pts.map((s) => Uint16Array.from([...s].sort((a, b) => a - b)));
  const between = (j, a, b) => { const p = P[j]; let lo = 0, hi = p.length; while (lo < hi) { const m = (lo + hi) >> 1; if (p[m] < a) lo = m + 1; else hi = m; } const o = []; for (; lo < p.length && p[lo] <= b; lo++) o.push(p[lo]); return o; };

  const later = (g) => grid.map((c) => (used[c] && grp(c) > g ? 1 : 0)); // cells that belong to a later group than g
  const parts = [];
  const items = order.filter((ci) => used[ci]).map((ci) => ({ ci, g: grp(ci), occ: null }));
  for (let g = 1; g < G - 1; g++) items.push({ ci: -1, g }); // filler under cells of still later groups
  for (const { ci, g } of items) {
    const lvl = g + 1, occ = Array.from({ length: lvl + 1 }, () => new Uint8Array(nx * ny));
    if (ci >= 0) { grid.forEach((c, i) => { occ[lvl][i] = c === ci ? 1 : 0; }); if (ci === backing) { occ[0].fill(1); later(0).forEach((v, i) => { if (v) occ[1][i] = 1; }); } }
    else later(g).forEach((v, i) => { occ[lvl][i] = v; });
    const verts = [], tris = [], vm = new Map();
    const V = (i, j, k) => { const key = (k * (ny + 1) + j) * (nx + 1) + i; let v = vm.get(key); if (v === undefined) { v = verts.length / 3; verts.push(i * cw - W / 2, H / 2 - j * ch, Z[k]); vm.set(key, v); } return v; };
    const O = (k, x, y) => (k < 0 || k >= occ.length || x < 0 || x >= nx || y < 0 || y >= ny ? 0 : occ[k][y * nx + x]);
    const runs = (f, r) => { const o = []; for (let x = 0; x < nx; x++) if (f(x)) { const s = x; while (x < nx && f(x)) x++; o.push([s, x]); } return o; };
    const wall = (pi, pj, qi, qj, k) => { const a = V(pi, pj, k), b = V(qi, qj, k), c = V(qi, qj, k + 1), d = V(pi, pj, k + 1); tris.push(a, b, c, a, c, d); };
    for (let k = 0; k <= occ.length; k++) for (const up of [true, false]) { // horizontal faces at level k
      const F = (x, y) => (up ? O(k - 1, x, y) && !O(k, x, y) : O(k, x, y) && !O(k - 1, x, y));
      for (let r = 0; r < ny; r++) for (const [x0, x1] of runs((x) => F(x, r), r)) {
        const Tp = between(r, x0, x1), Bp = between(r + 1, x0, x1); let i = 0, j = 0;
        while (i < Bp.length - 1 || j < Tp.length - 1) {
          const t = i < Bp.length - 1 && (j >= Tp.length - 1 || Bp[i + 1] <= Tp[j + 1])
            ? (i++, [V(Bp[i - 1], r + 1, k), V(Bp[i], r + 1, k), V(Tp[j], r, k)])
            : (j++, [V(Tp[j], r, k), V(Tp[j - 1], r, k), V(Bp[i], r + 1, k)]);
          if (up) tris.push(t[0], t[1], t[2]); else tris.push(t[0], t[2], t[1]);
        }
      }
    }
    for (let k = 0; k < occ.length; k++) for (let r = 0; r < ny; r++) { // side walls of each stack level
      for (const [x0, x1] of runs((x) => O(k, x, r), r)) { wall(x0, r, x0, r + 1, k); wall(x1, r + 1, x1, r, k); }
      for (const [x0, x1] of runs((x) => O(k, x, r) && !O(k, x, r - 1), r)) { const p = between(r, x0, x1); for (let i = p.length - 1; i > 0; i--) wall(p[i], r, p[i - 1], r, k); }
      for (const [x0, x1] of runs((x) => O(k, x, r) && !O(k, x, r + 1), r)) { const p = between(r + 1, x0, x1); for (let i = 0; i < p.length - 1; i++) wall(p[i], r + 1, p[i + 1], r + 1, k); }
    }
    const fil = ci >= 0 ? (pos[ci] % 4) + 1 : 1, col = ci >= 0 ? shown[ci] : plan.groups[g].colours[0];
    parts.push({ label: ci >= 0 ? `colour ${ci + 1} ${shown[ci]}${ci === backing ? ' (backing)' : ''}` : `filler group ${g + 1}`, rgb: col.slice(1), index: ci, filament: fil, group: g, mesh: { verts, tris } });
  }
  return { parts, plan, palette, spool: shown, order, size: { w: W, h: H, t: plan.thickness }, stats: { nx, ny, cell: [cw, ch], pictureLayer: PIC, backing, cellsPerColour: used, tinyIslandsBefore: before, tinyIslandsAfter: tiny(grid).length, thinMergedCells, thinLeft: thin(grid).length, minCells, cornerTouches: cornerTouches(grid, nx, ny), grid } };
}
