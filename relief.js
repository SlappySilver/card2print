// Raised relief card: picture brightness -> height on a flat base. Pure function, browser + Node.
export const CARD = { w: 63, h: 88 };          // outline mm (card size given by the owner's brief)
export const BASE = 0.6;                        // GUESS (cd-hprint.md): base thickness mm
export const RANGE = 0.6;                       // GUESS (cd-hprint.md): relief height mm, bright = high
export const BLUR_PASSES = 2;                   // GUESS: two 3x3 binomial passes ~ 1 nozzle width of smoothing

// grid spacing = nozzle diameter: GUESS (a finer grid than the line width cannot be printed anyway)
export function reliefCard(image, opts) {
  const { width: W, height: H, data } = image;
  const s = opts.nozzle === 0.2 ? 0.2 : 0.4;
  const nx = Math.round(CARD.w / s) + 1, ny = Math.round(CARD.h / s) + 1;
  const dx = CARD.w / (nx - 1), dy = CARD.h / (ny - 1);
  // luminance (Rec.709 weights, alpha over white), 0..1
  const lum = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) {
    const a = data[p * 4 + 3] / 255;
    lum[p] = (0.2126 * data[p * 4] + 0.7152 * data[p * 4 + 1] + 0.0722 * data[p * 4 + 2]) / 255 * a + (1 - a);
  }
  // box-average the picture (stretched over the card) into one value per node
  let g = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = Math.min(W - 1, Math.floor(i / nx * W)), x1 = Math.max(x0, Math.min(W - 1, Math.ceil((i + 1) / nx * W) - 1));
      const ya = Math.min(H - 1, Math.floor(j / ny * H)), yb = Math.max(ya, Math.min(H - 1, Math.ceil((j + 1) / ny * H) - 1));
      let sum = 0, n = 0;
      for (let y = ya; y <= yb; y++) for (let x = x0; x <= x1; x++) { sum += lum[y * W + x]; n++; }
      g[j * nx + i] = sum / n;
    }
  }
  for (let k = 0; k < BLUR_PASSES; k++) {
    const o = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      let sum = 0, wsum = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const x = i + a, y = j + b; if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
        const w = (a ? 1 : 2) * (b ? 1 : 2); sum += w * g[y * nx + x]; wsum += w;
      }
      o[j * nx + i] = sum / wsum;
    }
    g = o;
  }
  const verts = [], tris = [];
  const X = i => -CARD.w / 2 + i * dx, Y = j => CARD.h / 2 - j * dy;
  const top = j => i => j * nx + i;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const v = opts.invert ? 1 - g[j * nx + i] : g[j * nx + i];
    verts.push(X(i), Y(j), BASE + RANGE * v);
  }
  const N = nx * ny;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) verts.push(X(i), Y(j), 0);
  const id = (j, i) => j * nx + i;
  // rows go down (y decreasing); top faces counter-clockwise seen from +z
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = id(j, i), b = id(j, i + 1), c = id(j + 1, i + 1), d = id(j + 1, i);
    tris.push(a, d, c, a, c, b);                       // top (up)
    tris.push(N + a, N + b, N + c, N + a, N + c, N + d); // bottom (down)
  }
  const wall = (a, b) => tris.push(a, N + a, N + b, a, N + b, b); // a->b runs so outside is on the right
  for (let i = 0; i < nx - 1; i++) { wall(id(0, i + 1), id(0, i)); wall(id(ny - 1, i), id(ny - 1, i + 1)); }
  for (let j = 0; j < ny - 1; j++) { wall(id(j, 0), id(j + 1, 0)); wall(id(j + 1, nx - 1), id(j, nx - 1)); }
  return {
    parts: [{ label: 'relief card', rgb: opts.rgb, mesh: { verts, tris } }],
    size: { w: CARD.w, h: CARD.h, t: BASE + RANGE },
  };
}
