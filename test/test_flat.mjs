// node test/test_flat.mjs
import { readFileSync, existsSync } from 'node:fs';
import { flatCard, islands } from '../flat.js';
import { isClosed, volume, bbox } from './meshcheck.mjs';

let fails = 0;
const check = (name, ok, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra}`); if (!ok) fails++; };

// ---- known-answer picture, 126 x 176 px (2 px per mm), deliberately not symmetric
const IW = 126, IH = 176, PAL = ['#ff0000', '#00ff00', '#0000ff'];
const RGB = [[255, 0, 0], [0, 255, 0], [0, 0, 255]];
function picture() {
  const data = new Uint8Array(IW * IH * 4);
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) data.set([...RGB[c], 255], (y * IW + x) * 4); };
  rect(0, 0, IW, IH, 1); rect(10, 10, 50, 60, 0); rect(80, 120, 110, 170, 2); rect(60, 100, 80, 120, 0);
  return { width: IW, height: IH, data };
}
const flip = (img, lr) => { const o = new Uint8Array(img.data.length); for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) { const sx = lr ? IW - 1 - x : x, sy = lr ? y : IH - 1 - y; o.set(img.data.subarray((sy * IW + sx) * 4, (sy * IW + sx) * 4 + 4), (y * IW + x) * 4); } return { ...img, data: o }; };
// spots in picture pixels -> palette index expected
const SPOTS = [[30, 35, 0], [95, 145, 2], [70, 110, 0], [100, 30, 1], [20, 150, 1], [100, 90, 1]];

function inside(mesh, x, y, z) { // ray up +z, parity of triangles above (x,y,z)
  const v = mesh.verts, t = mesh.tris; let n = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const d = (v[b] - v[a]) * (v[c + 1] - v[a + 1]) - (v[b + 1] - v[a + 1]) * (v[c] - v[a]);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((x - v[a]) * (v[c + 1] - v[a + 1]) - (y - v[a + 1]) * (v[c] - v[a])) / d;
    const w = ((v[b] - v[a]) * (y - v[a + 1]) - (v[b + 1] - v[a + 1]) * (x - v[a])) / d;
    if (u < 0 || w < 0 || u + w > 1) continue;
    if (v[a + 2] + u * (v[b + 2] - v[a + 2]) + w * (v[c + 2] - v[a + 2]) > z) n++;
  }
  return n % 2 === 1;
}
function spotFails(img, palette) { // number of spots whose top-layer part is not the expected palette colour
  const card = flatCard(img, { palette, nozzle: 0.4 }); let bad = 0;
  for (const [px, py, want] of SPOTS) {
    const x = px / IW * 63 - 31.5 + 0.0137, y = 44 - py / 2 + 0.0137;
    const hits = card.parts.filter((p) => inside(p.mesh, x, y, 0.6)).map((p) => p.index);
    if (hits.length !== 1 || hits[0] !== want) bad++;
  }
  return bad;
}

const pic = picture();
check('1 known picture: all spots on the right colour', spotFails(pic, PAL) === 0);
check('1 mutation: left-right flip is caught', spotFails(flip(pic, true), PAL) > 0);
check('1 mutation: top-bottom flip is caught', spotFails(flip(pic, false), PAL) > 0);
check('1 mutation: two colours swapped is caught', spotFails(pic, [PAL[1], PAL[0], PAL[2]]) > 0);

// ---- closed solids, volume, box
function solids(card, name) {
  const cardVol = 63 * 88 * card.size.t;
  let sum = 0, allClosed = true, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const p of card.parts) {
    allClosed &&= isClosed(p.mesh); sum += volume(p.mesh);
    const b = bbox(p.mesh); b.min.forEach((m, i) => { lo[i] = Math.min(lo[i], m); hi[i] = Math.max(hi[i], b.max[i]); });
  }
  check(`2 ${name}: every part closed`, allClosed);
  check(`2 ${name}: volumes add to card volume (1%)`, Math.abs(sum - cardVol) / cardVol < 0.01, `sum ${sum.toFixed(2)} card ${cardVol.toFixed(2)}`);
  const sz = hi.map((h, i) => h - lo[i]);
  check(`2 ${name}: bbox 63 x 88, underside z=0, centred`, Math.abs(sz[0] - 63) < 1e-6 && Math.abs(sz[1] - 88) < 1e-6 && Math.abs(lo[2]) < 1e-9 && Math.abs(lo[0] + 31.5) < 1e-6 && Math.abs(lo[1] + 44) < 1e-6, `size ${sz.map((v) => v.toFixed(3))}`);
}
const small = flatCard(pic, { palette: PAL, nozzle: 0.4 });
solids(small, 'known picture');
solids(flatCard(pic, { palette: [PAL[0]], nozzle: 0.2 }), 'one colour 0.2 nozzle');

// ---- real card picture
const fx = new URL('./fixtures/', import.meta.url);
if (!existsSync(new URL('card.rgba', fx))) console.log('SKIP 3 real card: test/fixtures/card.rgba missing');
else {
  const { width, height } = JSON.parse(readFileSync(new URL('card.json', fx)));
  const data = new Uint8Array(readFileSync(new URL('card.rgba', fx)));
  const palette = ['#d8341c', '#f0c030', '#202020', '#f2ead2'];
  const t0 = performance.now();
  const card = flatCard({ width, height, data }, { palette, nozzle: 0.4 });
  const sec = (performance.now() - t0) / 1000, s = card.stats;
  console.log(`real card ${width}x${height}: ${card.parts.length} parts, ${sec.toFixed(2)} s, grid ${s.nx}x${s.ny}`);
  for (const p of card.parts) console.log(`  ${p.label}: ${p.mesh.tris.length / 3} triangles, ${s.cellsPerColour[p.index]} picture cells`);
  const isl = islands(s.grid, s.nx, s.ny), nozzle = 0.4;
  const under = isl.filter((i) => i.w * s.cell[0] < nozzle && i.h * s.cell[1] < nozzle).length;
  console.log(`  islands: ${isl.length}; smaller than one nozzle width (0.4): ${under}; single-cell islands before cleanup ${s.tinyIslandsBefore}, after ${s.tinyIslandsAfter}; corner contacts left ${s.cornerTouches}`);
  solids(card, 'real card');
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS');
process.exit(fails ? 1 : 0);
