// node test/test_flat.mjs
import { readFileSync, existsSync } from 'node:fs';
import { flatCard, islands, choosePalette, exactCard } from '../flat.js';
import { stripedPixels } from './madepng.mjs';
import { isClosed, volume, bbox } from './meshcheck.mjs';

let fails = 0, notRun = 0;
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
  // expected volume: every cell column runs from 0 to the top of its colour's group (grid and plan from the card)
  const { grid, cell } = card.stats, top = new Map(card.parts.filter((p) => p.index >= 0).map((p) => [p.index, card.plan.groups[p.group].z1]));
  let cardVol = 0; for (const c of grid) cardVol += top.get(c) * cell[0] * cell[1];
  let sum = 0, allClosed = true, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (const p of card.parts) {
    allClosed &&= isClosed(p.mesh); sum += volume(p.mesh);
    const b = bbox(p.mesh); b.min.forEach((m, i) => { lo[i] = Math.min(lo[i], m); hi[i] = Math.max(hi[i], b.max[i]); });
  }
  check(`2 ${name}: every part closed`, allClosed);
  check(`2 ${name}: volumes add to the column volume (1%)`, Math.abs(sum - cardVol) / cardVol < 0.01, `sum ${sum.toFixed(2)} card ${cardVol.toFixed(2)}`);
  const sz = hi.map((h, i) => h - lo[i]);
  check(`2 ${name}: bbox 63 x 88, underside z=0, centred`, Math.abs(sz[0] - 63) < 1e-6 && Math.abs(sz[1] - 88) < 1e-6 && Math.abs(lo[2]) < 1e-9 && Math.abs(lo[0] + 31.5) < 1e-6 && Math.abs(lo[1] + 44) < 1e-6, `size ${sz.map((v) => v.toFixed(3))}`);
}
const small = flatCard(pic, { palette: PAL, nozzle: 0.4 });
solids(small, 'known picture');
solids(flatCard(pic, { palette: [PAL[0]], nozzle: 0.2 }), 'one colour 0.2 nozzle');

// ---- more than 4 colours: patches of known area, palette order shuffled against area order
const parts9 = (widths, heights, assign, pal) => { // 3 x 3 (or 2 x 3) patches, row-major, assign[p] = palette index
  const data = new Uint8Array(IW * IH * 4), box = [];
  let y0 = 0, p = 0;
  for (const h of heights) { let x0 = 0; for (const w of widths) {
    const c = hexRgb(pal[assign[p]]);
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data.set([...c, 255], (y * IW + x) * 4);
    box.push({ x0, y0, w, h, area: w * h, ci: assign[p] }); x0 += w; p++;
  } y0 += h; }
  return { img: { width: IW, height: IH, data }, box };
};
const hexRgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
const at = (card, x, y, z) => card.parts.filter((p) => inside(p.mesh, x, y, z));
function multi(name, pal, assign, widths, heights, groups, thick) {
  const { img, box } = parts9(widths, heights, assign, pal), card = flatCard(img, { palette: pal, nozzle: 0.4 });
  const rank = box.slice().sort((a, b) => b.area - a.area).map((b) => b.ci); // palette indices, biggest area first
  check(`4 ${name}: ${groups} groups, thickness ${thick} mm`, card.plan.groups.length === groups && card.size.t === thick && card.plan.thickness === thick, `groups ${card.plan.groups.length} t ${card.size.t}`);
  const real = card.parts.filter((p) => p.index >= 0);
  check(`4 ${name}: one part per colour, filament 1..4 and group follow area order (first four = biggest areas)`,
    real.length === pal.length && rank.every((ci, r) => { const p = real.find((q) => q.index === ci); return p && p.group === Math.floor(r / 4) && p.filament === (r % 4) + 1; }));
  check(`4 ${name}: every part has filament 1..4 and a group`, card.parts.every((p) => Number.isInteger(p.filament) && p.filament >= 1 && p.filament <= 4 && Number.isInteger(p.group) && p.group >= 0 && p.group < groups));
  solids(card, name);
  // no floating: at patch points and on every 97th grid cell, solid from 0 to the column top, nothing above, top part = the colour
  const Z = [0, ...card.plan.groups.map((g) => [g.z0, g.z1]).flat()].filter((v, i, a) => i === 0 || v !== a[i - 1]);
  let bad = 0, n = 0;
  const column = (x, y, ci) => { x += 0.0137; y += 0.0137; // off the grid lines, as in test 1
    const g = card.plan.groups[Math.floor(rank.indexOf(ci) / 4)]; n++;
    for (let k = 0; k + 1 < Z.length && Z[k] < g.z1 - 1e-9; k++) if (at(card, x, y, (Z[k] + Z[k + 1]) / 2).length !== 1) bad++;
    if (at(card, x, y, g.z1 + 0.01).length) bad++;
    const t = at(card, x, y, g.z1 - 0.01);
    if (t.length !== 1 || t[0].index !== ci) bad++;
  };
  for (const b of box) for (const [fx, fy] of [[0.5, 0.5], [0.25, 0.25]]) column(((b.x0 + fx * b.w) / IW) * 63 - 31.5, 44 - (b.y0 + fy * b.h) / 2, b.ci);
  const g = card.stats.grid, { nx, ny } = card.stats;
  for (let i = 3; i < g.length; i += 97) column(((i % nx) + 0.5) * 63 / nx - 31.5, 44 - (Math.floor(i / nx) + 0.5) * 88 / ny, g[i]);
  check(`4 ${name}: no floating cells, ${n} columns checked (every level solid, top is its own colour)`, bad === 0, `bad ${bad}`);
  return card;
}
const P9 = ['#d8341c', '#f0c030', '#202020', '#f2ead2', '#2b6fd6', '#2e9e4a', '#8a3fb0', '#808080', '#f08a30'];
multi('6 colours', P9.slice(0, 6), [3, 0, 5, 1, 4, 2], [70, 56], [80, 56, 40], 2, 1.04);
const nine = multi('9 colours', P9, [4, 7, 1, 8, 0, 5, 2, 6, 3], [60, 40, 26], [80, 56, 40], 3, 1.28);
check('4 9 colours: pauses at 0.88 and 1.12', nine.plan.pauses.map((p) => p.topZ).join() === '0.88,1.12');
// up to 4 colours: same as the old file (triangle counts measured from the committed flat.js before this change)
check('4 three colours: unchanged (716 / 4490 / 508 triangles, 0.8 mm, one group, filaments 1..3)',
  small.parts.map((p) => p.mesh.tris.length / 3).join() === '716,4490,508' && small.size.t === 0.8 && small.plan.groups.length === 1 && small.parts.every((p, i) => p.group === 0 && p.filament === i + 1));
check('4 five colours no longer refused', flatCard(pic, { palette: [...PAL, '#ffff00', '#00ffff'], nozzle: 0.4 }).plan.groups.length === 1); // only 3 are used, so still 1 group

// ---- colour choice from the picture: whole error curve, mean within 0.2 of the gain and worst 4x4 mm patch within 1.5x of the best; ceiling 12; colours >= 8 dE apart
const noisy = (img, seed) => { let s = seed; const d = img.data.slice(); for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[i + c] = Math.max(0, Math.min(255, d[i + c] + ((s >> 16) % 9) - 4)); } return { ...img, data: d }; };
const flat3 = parts9([60, 36, 30], [88, 88], [0, 1, 2, 0, 1, 2], ['#d8341c', '#2b6fd6', '#f2ead2']).img;
const flat9 = parts9([60, 40, 26], [80, 56, 40], [0, 1, 2, 3, 4, 5, 6, 7, 8], P9).img;
const auto5 = () => flatCard(flat9, { nozzle: 0.4, maxColours: 5 }).palette.length <= 5;
const c3 = choosePalette(flat3), c9 = choosePalette(flat9), c9n = choosePalette(noisy(flat9, 7)), c9cap = choosePalette(flat9, { maxColours: 5 });
check('5 3 flat colours -> 3', c3.n === 3, `N ${c3.n} ${c3.palette}`);
check('5 9 flat colours -> 9', c9.n === 9, `N ${c9.n}`);
check('5 9 colours with +-4 noise -> 9', c9n.n === 9, `N ${c9n.n}`);
// with the ceiling at 5 the best achievable is the 5-colour result, so fewer can be enough: the ceiling is what is promised
check('5 ceiling maxColours 5 holds', c9cap.n >= 2 && c9cap.n <= 5 && auto5(), `N ${c9cap.n}`);
check('5 chosen colours are the picture colours', c9.palette.every((h) => P9.includes(h)), c9.palette.join());
const auto = flatCard(flat9, { nozzle: 0.4 });
check('5 flatCard without palette picks 9 and makes 3 groups', auto.palette.length === 9 && auto.plan.groups.length === 3 && auto.parts.every((p) => isClosed(p.mesh)));
// small vivid feature: ~1 % of the area in a far colour. The old stop rule (first extra colour that gains < 1 dE) dropped it
const vivid = (w, h) => { const d = new Uint8Array(IW * IH * 4); for (let y = 0; y < IH; y++) for (let x = 0; x < IW; x++) d.set([...hexRgb(y < IH / 2 ? '#d8341c' : '#f2ead2'), 255], (y * IW + x) * 4); for (let y = 60; y < 60 + h; y++) for (let x = 50; x < 50 + w; x++) d.set([...hexRgb('#14a0a0'), 255], (y * IW + x) * 4); return { width: IW, height: IH, data: d }; };
const cv = choosePalette(vivid(12, 18));
check('5 a feature of 0.97 % of the area in a far colour (teal on red/cream) is kept', cv.n === 3 && cv.palette.some((h) => { const c = hexRgb(h); return Math.abs(c[0] - 0x14) < 12 && Math.abs(c[1] - 0xa0) < 12 && Math.abs(c[2] - 0xa0) < 12; }), cv.palette.join());
// nearly one colour (+-3 noise): one colour, never two near-identical ones
const oneImg = (() => { const d = new Uint8Array(IW * IH * 4); let s = 5; for (let k = 0; k < IW * IH; k++) { for (let c = 0; c < 3; c++) { s = (s * 1103515245 + 12345) & 0x7fffffff; d[k * 4 + c] = [0x79, 0x8d, 0x5b][c] + ((s >> 16) % 7) - 3; } d[k * 4 + 3] = 255; } return { width: IW, height: IH, data: d }; })();
const c1 = choosePalette(oneImg);
// a fixed count survives the thin-patch clean-up: a 2 px stripe of a 7th colour takes one of 7 chosen colours and is merged away, so exactCard asks for one more
const striped = stripedPixels(true), oldWay = flatCard(striped, { palette: choosePalette(striped, { exact: 7 }).palette, nozzle: 0.4, thin: true }).stats.cellsPerColour.filter(Boolean).length, ex7 = exactCard(striped, 7, { nozzle: 0.4 });
check('5 exact count: asking choosePalette alone for 7 gives fewer after the clean-up, exactCard gives 7', oldWay < 7 && ex7.got === 7 && ex7.card.order.length === 7, `old way ${oldWay}, exactCard ${ex7.got}`);
const ex7b = exactCard(stripedPixels(false), 7, { nozzle: 0.4 });
check('5 exact count: a picture with only 6 printable colours: asked 7, got 6 (said so, not hidden)', ex7b.asked === 7 && ex7b.got === 6, `asked ${ex7b.asked} got ${ex7b.got}`);
check('5 nearly one colour -> 1 colour', c1.n === 1, c1.palette.join());
const cx = choosePalette(oneImg, { exact: 4 }), cx6 = choosePalette(flat9, { exact: 6 });
check('5 exact: 4 on a nearly one colour picture gives 4 colours, exact: 6 on 9 flat colours gives 6', cx.n === 4 && cx6.n === 6 && new Set(cx6.palette).size === 6, `${cx.n} ${cx6.n}`);
const labOf = (h) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = hexRgb(h).map(f), t = (u) => (u > 0.008856 ? Math.cbrt(u) : 7.787 * u + 16 / 116); const x = t((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = t(0.2126 * r + 0.7152 * g + 0.0722 * b), z = t((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883); return [116 * y - 16, 500 * (x - y), 200 * (y - z)]; };
const closest = (pal) => { let m = Infinity; for (let i = 0; i < pal.length; i++) for (let j = i + 1; j < pal.length; j++) m = Math.min(m, Math.hypot(...labOf(pal[i]).map((v, k) => v - labOf(pal[j])[k]))); return m; };
check('5 no two chosen colours closer than 8 dE (9 noisy, 9 flat)', closest(c9n.palette) >= 8 && closest(c9.palette) >= 8, `${closest(c9n.palette).toFixed(1)} ${closest(c9.palette).toFixed(1)}`);

// ---- patches narrower than two nozzle widths: merged for auto / >4 colours, untouched for a given palette of up to 4
const thinPic = () => { const { img } = parts9([70, 56], [80, 56, 40], [3, 0, 5, 1, 4, 2], P9.slice(0, 6)); for (let x = 0; x < IW; x++) img.data.set([...hexRgb(P9[4]), 255], (30 * IW + x) * 4); for (let y = 0; y < IH; y += 2) img.data.set([...hexRgb(P9[1]), 255], (y * IW + 20) * 4); return img; }; // 1 px lines
const th = flatCard(thinPic(), { palette: P9.slice(0, 6), nozzle: 0.4 }), st = th.stats;
const minDim = (grid, nx, ny) => Math.min(...islands(grid, nx, ny).map((i) => Math.min(i.w, i.h)));
check('6 six colours with 1 px lines: no patch under two nozzle widths in any band', st.thinLeft === 0 && minDim(st.grid, st.nx, st.ny) >= st.minCells && st.minCells === 2, `merged ${st.thinMergedCells} cells, min patch ${minDim(st.grid, st.nx, st.ny)} cells`);
check('6 thin merging did change cells, and the cards are still closed and solid', st.thinMergedCells > 0 && th.parts.every((p) => isClosed(p.mesh)));
solids(th, 'six colours with thin lines');
const three = flatCard(thinPic(), { palette: P9.slice(0, 3), nozzle: 0.4 }).stats;
check('6 given palette of 3: thin patches left alone (as before this change)', three.thinMergedCells === 0 && three.thinLeft > 0, `left ${three.thinLeft}`);
check('6 thin: true merges for a given palette of 3 too', flatCard(thinPic(), { palette: P9.slice(0, 3), nozzle: 0.4, thin: true }).stats.thinLeft === 0);
const spoolled = flatCard(pic, { palette: PAL, spoolColours: ['#111111', '#222222', '#333333'], nozzle: 0.4 });
check('7 spoolColours changes names/colours only: same triangles, part colours are the spool ones', spoolled.parts.map((p) => p.mesh.tris.length / 3).join() === '716,4490,508' && spoolled.parts.map((p) => p.rgb).join() === '111111,222222,333333' && spoolled.plan.groups[0].colours.join() === '#111111,#222222,#333333');
let thrown = false; try { flatCard(pic, { palette: PAL, spoolColours: ['#111111'] }); } catch { thrown = true; }
check('7 spoolColours of the wrong length is refused', thrown);
console.log(`N: 3-colour picture ${c3.n}, 9-colour picture ${c9.n}, 9 noisy ${c9n.n}, 9 capped at 5 -> ${c9cap.n}`);

// ---- real card picture
const fx = new URL('./fixtures/', import.meta.url);
if (!existsSync(new URL('card.rgba', fx))) { notRun++; console.log('NOT RUN 3 real card: test/fixtures/card.rgba missing'); }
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
  check('3 real card: unchanged triangle counts from before (9716 / 11404 / 19552 / 39242), filaments 1..4', card.parts.map((p) => p.mesh.tris.length / 3).join() === '9716,11404,19552,39242' && card.parts.every((p, i) => p.filament === i + 1 && p.group === 0));
  const auto = choosePalette({ width, height, data });
  console.log(`  fixture card: colour choice N = ${auto.n} (mean dE by k=1..12: ${auto.errors.map((e) => e.toFixed(1))})`);
}
console.log(`${fails ? `${fails} FAILED` : 'ALL PASS'}, ${notRun} NOT RUN`);
process.exit(fails ? 1 : 0);
