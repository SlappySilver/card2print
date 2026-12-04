// Flat colour card: picture -> one solid per filament colour. Pure function, runs in browser and Node.
// Card 63 x 88 mm, SQUARE corners (rounded corners skipped: they would break the grid-aligned solids).
// Picture side is UP (no mirroring problem). Stack: backing colour full card 0..0.4 mm, then a 0.4 mm
// picture layer on top where every cell has its palette colour (backing colour's cells included).
// All numbers below are guesses until a real print: T 0.8, PIC 0.4 (cd-hprint.md sets 0.8 total as a guess).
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
function cornerTouches(g, nx, ny) {
  let n = 0;
  for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const a = g[y * nx + x], b = g[y * nx + x + 1], c = g[(y + 1) * nx + x], d = g[(y + 1) * nx + x + 1];
    if ((a === d && b !== a && c !== a) || (b === c && a !== b && d !== b)) n++;
  }
  return n;
}
function fixCorners(g, nx, ny) {
  for (let pass = 0; pass < 20 && cornerTouches(g, nx, ny); pass++)
    for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
      const i = y * nx + x, a = g[i], b = g[i + 1], c = g[i + nx], d = g[i + nx + 1];
      if (a === d && b !== a && c !== a) g[i + nx + 1] = b;
      else if (b === c && a !== b && d !== b) g[i + nx] = a;
    }
}

export function flatCard(image, opts) {
  const { palette, nozzle = 0.4 } = opts;
  if (!palette || palette.length < 1 || palette.length > 4) throw new Error('palette must hold 1 to 4 colours');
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
  const used = new Array(palette.length).fill(0);
  grid.forEach((c) => used[c]++);
  const backing = used.indexOf(Math.max(...used));

  // global break points per grid line, so faces and walls of every part meet vertex to vertex
  const pts = Array.from({ length: ny + 1 }, () => new Set([0, nx]));
  for (let r = 0; r < ny; r++) for (let x = 1; x < nx; x++)
    if (grid[r * nx + x] !== grid[r * nx + x - 1]) { pts[r].add(x); pts[r + 1].add(x); }
  const P = pts.map((s) => Uint16Array.from([...s].sort((a, b) => a - b)));
  const between = (j, a, b) => { const p = P[j]; let lo = 0, hi = p.length; while (lo < hi) { const m = (lo + hi) >> 1; if (p[m] < a) lo = m + 1; else hi = m; } const o = []; for (; lo < p.length && p[lo] <= b; lo++) o.push(p[lo]); return o; };

  const Z = [0, T - PIC, T], cw = W / nx, ch = H / ny;
  const parts = [];
  for (let ci = 0; ci < palette.length; ci++) {
    if (!used[ci]) continue;
    const mine = new Uint8Array(nx * ny); grid.forEach((c, i) => { mine[i] = c === ci ? 1 : 0; });
    const occ = ci === backing ? [new Uint8Array(nx * ny).fill(1), mine] : [new Uint8Array(nx * ny), mine];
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
    parts.push({ label: `colour ${ci + 1} ${palette[ci]}${ci === backing ? ' (backing)' : ''}`, rgb: palette[ci].slice(1), index: ci, mesh: { verts, tris } });
  }
  return { parts, size: { w: W, h: H, t: T }, stats: { nx, ny, cell: [cw, ch], pictureLayer: PIC, backing, cellsPerColour: used, tinyIslandsBefore: before, tinyIslandsAfter: tiny(grid).length, cornerTouches: cornerTouches(grid, nx, ny), grid } };
}
