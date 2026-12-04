// node test/test_layered.mjs : layered 3D card. (1) known-answer on hand-made masks, (2) structure, (3) the real card.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { layeredCard, minWidth } from '../layered.js';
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

// ---- (3) real card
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
