// node test/test_relief.mjs
import { readFileSync, existsSync } from 'node:fs';
import { reliefCard } from '../relief.js';
import { isClosed, volume, bbox } from './meshcheck.mjs';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

// known-answer picture 126 x 176 px: grey 128 everywhere, WHITE patch top-left, BLACK patch bottom-right
const IW = 126, IH = 176;
function picture() {
  const data = new Uint8Array(IW * IH * 4);
  const rect = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([v, v, v, 255], (y * IW + x) * 4); };
  rect(0, 0, IW, IH, 128); rect(10, 10, 50, 50, 255); rect(80, 120, 120, 170, 0);
  return { width: IW, height: IH, data };
}
const flip = (img, lr) => { const o = new Uint8Array(img.data.length); for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) { const sx = lr ? IW - 1 - x : x, sy = lr ? y : IH - 1 - y; o.set(img.data.subarray((sy * IW + sx) * 4, (sy * IW + sx) * 4 + 4), (y * IW + x) * 4); } return { ...img, data: o }; };

// surface height at card position (px, py in picture-fraction 0..1, y down) from the top vertices
function zAt(res, nozzle, fx, fy) {
  const nx = Math.round(63 / nozzle) + 1, ny = Math.round(88 / nozzle) + 1;
  const i = Math.round(fx * (nx - 1)), j = Math.round(fy * (ny - 1));
  return res.parts[0].mesh.verts[(j * nx + i) * 3 + 2];
}
const TL = [0.2, 0.15], BR = [0.8, 0.82], TR = [0.8, 0.15], BL = [0.2, 0.82]; // fractions of width/height
const opts = { nozzle: 0.4, rgb: '#ff8800', invert: false };
const run = (img, o = opts) => reliefCard(img, o);

// ---- (1) known answer
const base = run(picture());
const z = (r, p) => zAt(r, 0.4, ...p);
check('bright top-left patch higher than dark bottom-right', z(base, TL) > z(base, BR) + 0.5, `TL ${z(base, TL).toFixed(3)} BR ${z(base, BR).toFixed(3)}`);
const lr = run(flip(picture(), true));
check('left-right flip: bright patch now top-right, top-left drops', z(lr, TR) > z(lr, TL) + 0.2 && z(lr, TR) > z(lr, BL), `TR ${z(lr, TR).toFixed(3)} TL ${z(lr, TL).toFixed(3)}`);
const tb = run(flip(picture(), false));
check('top-bottom flip: bright patch now bottom-left, top-left drops', z(tb, BL) > z(tb, TL) + 0.2 && z(tb, BL) > z(tb, TR), `BL ${z(tb, BL).toFixed(3)} TL ${z(tb, TL).toFixed(3)}`);
const inv = run(picture(), { ...opts, invert: true });
check('invert: dark patch now high, bright now low', z(inv, BR) > z(inv, TL) + 0.5, `BR ${z(inv, BR).toFixed(3)} TL ${z(inv, TL).toFixed(3)}`);
// the original expectation must NOT hold on the flipped pictures (the check can fail)
check('expectation "TL high" fails on lr-flipped picture', !(z(lr, TL) > z(lr, BR) + 0.5));
check('expectation "TL high" fails on tb-flipped picture', !(z(tb, TL) > z(tb, BR) + 0.5));
check('expectation "TL high" fails on inverted picture', !(z(inv, TL) > z(inv, BR) + 0.5));

// ---- (2) solid
for (const nozzle of [0.4, 0.2]) {
  const r = run(picture(), { ...opts, nozzle }), m = r.parts[0].mesh, bb = bbox(m);
  const A = 63 * 88;
  check(`nozzle ${nozzle}: closed solid`, isClosed(m), `${m.tris.length / 3} tris`);
  check(`nozzle ${nozzle}: bbox 63 x 88 x ${r.size.t}`, Math.abs(bb.size[0] - 63) < 1e-6 && Math.abs(bb.size[1] - 88) < 1e-6 && Math.abs(bb.size[2] - r.size.t) < 1e-3 && Math.abs(bb.min[0] + 31.5) < 1e-6 && Math.abs(bb.min[1] + 44) < 1e-6 && bb.min[2] === 0, `size ${bb.size.map(v => v.toFixed(3))}`);
  const v = volume(m);
  check(`nozzle ${nozzle}: volume between base and full block`, v > A * (r.size.t - 0.6) && v < A * r.size.t, `${v.toFixed(0)} mm3 (base ${(A * (r.size.t - 0.6)).toFixed(0)}, block ${(A * r.size.t).toFixed(0)})`);
}

// ---- (3) real card
let notRun = 0;
if (existsSync(new URL('./fixtures/card.rgba', import.meta.url)) && existsSync(new URL('./fixtures/card.json', import.meta.url))) {
  const { width, height } = JSON.parse(readFileSync(new URL('./fixtures/card.json', import.meta.url)));
  const buf = readFileSync(new URL('./fixtures/card.rgba', import.meta.url));
  const real = { width, height, data: new Uint8Array(buf.buffer, buf.byteOffset, buf.length) };
  const t0 = performance.now(), rr = run(real), sec = (performance.now() - t0) / 1000;
  const rm = rr.parts[0].mesh, vv = rm.verts, nx = 158 + 1, ny = 220 + 1;
  let zmin = Infinity, zmax = -Infinity, slope = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const zz = vv[(j * nx + i) * 3 + 2]; zmin = Math.min(zmin, zz); zmax = Math.max(zmax, zz);
    if (i + 1 < nx) slope = Math.max(slope, Math.abs(vv[(j * nx + i + 1) * 3 + 2] - zz) / (63 / (nx - 1)));
    if (j + 1 < ny) slope = Math.max(slope, Math.abs(vv[((j + 1) * nx + i) * 3 + 2] - zz) / (88 / (ny - 1)));
  }
  console.log(`REAL ${width}x${height}: ${rm.tris.length / 3} tris, ${sec.toFixed(2)} s, top height ${zmin.toFixed(3)}..${zmax.toFixed(3)} mm (relief used ${(zmax - zmin).toFixed(3)} of 0.6), steepest slope ${slope.toFixed(2)} (${(Math.atan(slope) * 180 / Math.PI).toFixed(0)} deg from flat)`);
  check('real card: closed solid', isClosed(rm));
  check('real card: volume positive and within block', volume(rm) > 63 * 88 * 0.6 && volume(rm) < 63 * 88 * rr.size.t);
} else { notRun++; console.log('NOT RUN real card: test/fixtures/card.json and card.rgba are missing (see README)'); }
console.log(fails ? `${fails} FAIL` : 'ALL PASS', `; ${notRun} part(s) NOT RUN`); process.exit(fails ? 1 : 0);
