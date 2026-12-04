// PASS/FAIL for colour-swap pauses in export3mf.js (no browser). Hand-made 6- and 9-colour cards (boxes), exported, unzipped, then sliced headless
// with Bambu Studio; the pauses are read back out of the G-code.   node test/test_swaps.mjs
// JSZIP_DIR: a folder whose node_modules has jszip. BAMBU_STUDIO: path to bambu-studio.exe (default: Program Files). Slices at most one at a time, 180 s / 1.5 GB each.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
const OUT = path.join(ROOT, 'test/out/swaps'); fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
let fails = 0, notRun = 0, passes = 0;
const check = (ok, msg) => { if (ok) passes++; else fails++; console.log((ok ? 'PASS ' : 'FAIL ') + msg); return ok; };
const skip = (msg) => { notRun++; console.log('NOT RUN ' + msg); };
const done = () => { console.log(`${passes} passed, ${fails} failed, ${notRun} NOT RUN`); process.exit(fails ? 1 : 0); };

let JSZip;
try { JSZip = createRequire(process.env.JSZIP_DIR ? process.env.JSZIP_DIR + '/' : import.meta.url)('jszip'); }
catch { console.log('NOT RUN swaps: jszip not found (set JSZIP_DIR to a folder whose node_modules has it)'); console.log('1 test file NOT RUN, nothing else runs without jszip'); process.exit(0); }
const { projectFile, multiFilamentSettings, settingsJson, CARD_LAYER } = await import(pathToFileURL(path.join(ROOT, 'export3mf.js')).href);
const base = JSON.parse(fs.readFileSync(path.join(ROOT, 'bambu/p1s-base.json'), 'utf8')), keys = JSON.parse(fs.readFileSync(path.join(ROOT, 'bambu/filament-keys.json'), 'utf8'));

// ---- a made-up card: colour 0 = backing (0..0.4 mm), colours 1..n-1 in 3 x 3 patches. Colour c is in group floor(c/4) on filament c%4+1.
// Group 0 sits in the 0.4..0.8 picture layer; group g >= 1 in a thin band of 0.24 mm on top, from 0.8 + 0.24 (g-1); a patch of a later group stands on filler (filament 1).
const W = 63, H = 88, BAND = 0.24, PALETTE = ['#f2ead2', '#d6402b', '#f2c230', '#2b6fd6', '#1c1f1d', '#2fa04a', '#8a4fc0', '#f08a30', '#8fd0e8', '#c0c0c0', '#7a4a2a', '#ff69b4'];
const bandStart = (g) => (g === 0 ? 0.4 : 0.8 + BAND * (g - 1)), bandEnd = (g) => (g === 0 ? 0.8 : bandStart(g) + BAND);
function box(x0, y0, x1, y1, z0, z1) {
  const verts = [x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1], tris = [];
  for (const t of [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]) tris.push(...t);
  return { verts, tris };
}
const merge = (ms) => { const verts = [], tris = []; for (const m of ms) { const b = verts.length / 3; verts.push(...m.verts); tris.push(...m.tris.map((t) => t + b)); } return { verts, tris }; };
function card(n) {   // -> items for projectFile
  const by = new Map();   // filament -> boxes
  const add = (fil, b, band = 0) => by.set(band + ':' + fil, [...(by.get(band + ':' + fil) || []), b]);   // one part per band and filament, as flat.js makes them
  add(1, box(-W / 2, -H / 2, W / 2, H / 2, 0, 0.4));
  for (let c = 1; c < n; c++) {
    const g = Math.floor(c / 4), fil = (c % 4) + 1, i = (c - 1) % 3, j = Math.floor((c - 1) / 3);
    const x0 = -W / 2 + 4 + i * 20, y0 = -H / 2 + 4 + j * 27, x1 = x0 + 16, y1 = y0 + 22;
    for (let h = 0; h < g; h++) add(1, box(x0, y0, x1, y1, bandStart(h), bandEnd(h)), h);   // filler under the patch, in each earlier band
    add(fil, box(x0, y0, x1, y1, bandStart(g), bandEnd(g)), g);
  }
  return [...by].map(([k, bs]) => { const fil = +k.split(':')[1]; return { key: 'f' + k, label: `band ${k}`, mesh: merge(bs), cx: 128, cy: 128, filament: fil, group: 'card' }; });
}
const expectedPauses = (n) => Array.from({ length: Math.ceil(n / 4) - 1 }, (_, k) => +(bandStart(k + 1) + CARD_LAYER).toFixed(4));   // first layer of each extra band
const modelTop = (n) => bandEnd(Math.floor((n - 1) / 4));
const settings4 = (nozzle = 0.4) => multiFilamentSettings(base, keys, CARD_LAYER, PALETTE.slice(0, 4).map((c) => c.slice(1)), nozzle);
const exportCard = (n, pauses, nozzle = 0.4) => projectFile(JSZip, [{ name: 'test', filament: 1, items: card(n) }], settings4(nozzle), 256, 1, pauses === undefined ? undefined : { pauses });
const unzip = async (bytes) => { const z = await JSZip.loadAsync(bytes), o = {}; for (const [k, v] of Object.entries(z.files)) if (!v.dir) o[k] = Buffer.from(await v.async('uint8array')); return o; };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

// ---- 1. export: no pauses = unchanged
const head = path.join(OUT, 'export3mf_head.mjs');
fs.writeFileSync(head, execFileSync('git', ['show', 'HEAD:export3mf.js'], { cwd: ROOT, maxBuffer: 1 << 24 }));
const old = await import(pathToFileURL(head).href);
const oldFiles = await unzip(await old.projectFile(JSZip, [{ name: 'test', filament: 1, items: card(9) }], settings4(), 256));
for (const [label, arg] of [['absent', undefined], ['empty list', []]]) {
  const nf = await unzip(await exportCard(9, arg));
  check(Object.keys(nf).join() === Object.keys(oldFiles).join() && Object.keys(nf).every((k) => sha(nf[k]) === sha(oldFiles[k])), `pauses ${label}: every file in the .3mf has the same sha256 as HEAD's export (${Object.keys(nf).length} files)`);
}

// ---- 2. settings and pauses go together
const rgbsOf = (n) => PALETTE.slice(0, n).map((c) => c.slice(1));
const settingsFor = (n, nozzle = 0.4) => multiFilamentSettings(base, keys, CARD_LAYER, rgbsOf(n), nozzle);
const exportSwap = (n, pauses, nozzle = 0.4) => projectFile(JSZip, [{ name: 'test', filament: 1, items: card(n) }], settingsFor(n, nozzle), 256, 1, pauses === undefined ? undefined : { pauses });
const plan = (n) => expectedPauses(n).map((topZ) => ({ topZ }));
{
  const four = JSON.parse(settingsFor(4)), swap = JSON.parse(settingsFor(6));
  check(four.change_filament_gcode === base.change_filament_gcode, '4 colours: change_filament_gcode is the profile\'s, untouched');
  check(swap.filament_colour.length === 6 && /M620 S\{next_extruder % 4\}A/.test(swap.change_filament_gcode) && /^T\{next_extruder % 4\}$/m.test(swap.change_filament_gcode) && /M400 U1/.test(swap.change_filament_gcode) && !/\[next_extruder\]A|^T\[next_extruder\]/m.test(swap.change_filament_gcode), '6 colours: 6 project filaments; M620/T/M621 remapped to slot = filament % 4; pause inside the change');
  const f6 = await unzip(await exportSwap(6, plan(6)));
  check(!('Metadata/custom_gcode_per_layer.xml' in f6), '6 colours: no per-layer pause file (the pause lives in the change G-code)');
  const ms = f6['Metadata/model_settings.config'].toString(), ex = [...ms.matchAll(/key="extruder" value="(\d+)"/g)].map((m) => +m[1]);
  check(Math.max(...ex) === 6 && ex.some((e) => e > 4), `6 colours: parts of the extra band are on filaments 5-6 (extruders seen ${[...new Set(ex)].sort()})`);
}
const refuse = async (label, n, pauses, nozzle, re) => {
  try { await exportSwap(n, pauses, nozzle); check(false, `refused: ${label} (it was accepted)`); } catch (e) { check(re.test(e.message), `refused: ${label} -> ${e.message.slice(0, 90)}`); }
};
await refuse('above the model top (1.2 > 1.04)', 6, [{ topZ: 1.2 }], 0.4, /above the model top/);
await refuse('at the first layer (0.16)', 6, [{ topZ: 0.16 }], 0.4, /first layer/);
await refuse('below the first layer (0.08)', 6, [{ topZ: 0.08 }], 0.4, /first layer/);
await refuse('between layers (0.85)', 6, [{ topZ: 0.85 }], 0.4, /not on a layer boundary/);
await refuse('not a number', 6, [{ topZ: NaN }], 0.4, /must be a number/);
await refuse('falling order', 9, [{ topZ: 1.12 }, { topZ: 0.88 }], 0.4, /rising order/);
await refuse('same layer twice', 9, [{ topZ: 0.88 }, { topZ: 0.88 }], 0.4, /rising order/);
await refuse('0.2 nozzle: at its first layer (0.08)', 6, [{ topZ: 0.08 }], 0.2, /first layer/);
await refuse('pauses with only 4 project filaments', 4, [{ topZ: 0.88 }], 0.4, /swap settings/);
for (const nz of [0.4, 0.2]) { try { await exportSwap(6, plan(6), nz); check(true, `${nz} nozzle: 0.88 accepted`); } catch (e) { check(false, `${nz} nozzle: 0.88 refused: ${e.message}`); } }
const layerOf = (nozzle) => { const c = JSON.parse(settingsJson(base, CARD_LAYER, 'ffffff', nozzle)); return `layer_height ${c.layer_height}, first layer ${c.initial_layer_print_height}`; };
console.log(`settings: 0.4 nozzle: ${layerOf(0.4)}; 0.2 nozzle: ${layerOf(0.2)}`);

// ---- 3. slice headless; walk the G-code the way the owner's printer would
const BS = process.env.BAMBU_STUDIO || 'C:/Program Files/Bambu Studio/bambu-studio.exe';
const freeGB = os.freemem() / 2 ** 30;
const can = !fs.existsSync(BS) ? `Bambu Studio not found at ${BS}` : freeGB < 10 ? `only ${freeGB.toFixed(1)} GB free memory (need 10)` : '';
async function slice(name, bytes) {   // one slicer at a time, stopped at 180 s or 1.5 GB
  const f = path.join(OUT, name + '.3mf'), d = path.join(OUT, 'slice_' + name); fs.writeFileSync(f, bytes); fs.mkdirSync(d, { recursive: true });
  const p = spawn(BS, ['--slice', '1', '--outputdir', d, '--allow-newer-file', f], { windowsHide: true, stdio: 'ignore' });
  let stopped = '', code = null; p.on('exit', (c) => { code = c; });
  const t0 = Date.now();
  while (code === null) {
    await new Promise((r) => setTimeout(r, 1000));
    let mb = 0; try { mb = +execFileSync('tasklist', ['/FI', `PID eq ${p.pid}`, '/FO', 'CSV', '/NH']).toString().split('","')[4]?.replace(/[^\d]/g, '') / 1024 || 0; } catch {}
    if (code === null && (mb > 1536 || Date.now() - t0 > 180000)) { stopped = mb > 1536 ? 'memory limit' : 'time limit'; p.kill(); await new Promise((r) => setTimeout(r, 500)); break; }
  }
  const g = path.join(d, 'plate_1.gcode'), rj = path.join(d, 'result.json');
  return { code, stopped, gcode: fs.existsSync(g) ? fs.readFileSync(g, 'utf8') : '', result: fs.existsSync(rj) ? JSON.parse(fs.readFileSync(rj, 'utf8')) : {} };
}
// Events in print order: tool commands (T), pauses (M400 U1), extrusions by kind (model / prime tower / inside a filament change).
function walk(g) {
  const ev = [], layers = []; let z = 0, tool = -1, feat = '', inChange = false, layer = null;
  for (const l of g.split('\n')) {
    let m;
    if ((m = l.match(/^; Z_HEIGHT: ([\d.]+)/))) { z = +m[1]; layer = { z, model: new Set() }; layers.push(layer); }
    else if ((m = l.match(/^; FEATURE: (.*)/))) feat = m[1].trim();
    else if (l.startsWith('; FilamentChangeGCodeStart')) inChange = true;
    else if (l.startsWith('; FilamentChangeGCodeEnd') || l.startsWith('; CP TOOLCHANGE END')) inChange = false;
    else if (l === 'M400 U1') ev.push({ t: 'pause', z });
    else if ((m = l.match(/^\s*T(\d+)\s*(;.*)?$/)) && +m[1] < 1000) { tool = +m[1]; ev.push({ t: 'T', n: tool, z }); }
    else if ((m = l.match(/^G[0123] .*E(-?[\d.]+)/)) && +m[1] > 0 && layer) {
      const kind = inChange ? 'change' : /Prime tower/.test(feat) ? 'tower' : 'model';
      if (kind !== 'change' && !/ [XY]/.test(l)) continue;   // an un-retract on the spot deposits nothing
      if (kind === 'model') layer.model.add(tool);
      ev.push({ t: 'ext', kind, tool, de: +m[1], z });
    }
  }
  return { ev, layers };
}
const bandOfZ = (z) => { let b = 0; while (bandEnd(b) < z - 1e-6) b++; return b; };
// Verdict: [] = good. wantPause = Z of each pause. n = colours of the card.
function verdict(s, n, wantPause) {
  const bad = [], g = s.gcode, { ev, layers } = walk(g);
  if (s.stopped) bad.push('slicer stopped: ' + s.stopped);
  if (s.code !== 0 || s.result.error_string !== 'Success.') bad.push(`slicer exit ${s.code} ${s.result.error_string}`);
  const pIdx = ev.map((e, i) => (e.t === 'pause' ? i : -1)).filter((i) => i >= 0);
  if (pIdx.length !== wantPause.length || pIdx.some((i, k) => Math.abs(ev[i].z - wantPause[k]) > 1e-6)) bad.push(`pauses at Z ${JSON.stringify(pIdx.map((i) => ev[i].z))}, wanted ${JSON.stringify(wantPause)}`);
  if (ev.some((e) => e.t === 'T' && e.n > 3 && e.n !== 255)) bad.push('a tool command above T3 (T' + ev.find((e) => e.t === 'T' && e.n > 3 && e.n !== 255).n + ')');
  if (/^; FEATURE: Support/im.test(g) || !/^; enable_support = 0$/m.test(g)) bad.push('support lines or enable_support not 0');
  const info = [];
  pIdx.forEach((pi, k) => {
    const prevT = ev.slice(0, pi).reverse().find((e) => e.t === 'T');
    // 1. nozzle empty at the pause: the last tool command before it is the unload T255, and nothing was extruded after it
    const emptied = prevT && prevT.n === 255 && !ev.slice(ev.indexOf(prevT), pi).some((e) => e.t === 'ext');
    if (!emptied) bad.push(`pause ${k + 1} (Z ${ev[pi].z}): filament not pulled back first (last tool command before the pause is ${prevT ? 'T' + prevT.n : 'none'}, expected T255 with no extrusion after it)`);
    // 2. after it: every slot the next band prints from gets its own load (T) and purge (change extrusion) before its first model extrusion
    const next = pIdx[k + 1] ?? ev.length, after = ev.slice(pi + 1, next), band = bandOfZ(ev[pi].z), loaded = new Map();
    let purgeMin = Infinity;
    for (const e of after) {
      if (e.t === 'T' && e.n < 255) loaded.set(e.n, 0);
      else if (e.t === 'ext' && e.kind === 'change' && loaded.has(e.tool)) loaded.set(e.tool, loaded.get(e.tool) + e.de);
      else if (e.t === 'ext' && e.kind === 'model') {
        if (!loaded.has(e.tool)) { bad.push(`pause ${k + 1}: slot ${e.tool + 1} prints model at Z ${e.z} with no load after the pause`); break; }
        if (loaded.get(e.tool) < 30) { bad.push(`pause ${k + 1}: slot ${e.tool + 1} prints model at Z ${e.z} after only ${loaded.get(e.tool).toFixed(1)} mm of purge`); break; }
        purgeMin = Math.min(purgeMin, loaded.get(e.tool)); loaded.set(e.tool, Infinity);
      }
    }
    info.push(`pause ${k + 1}: Z ${ev[pi].z}, nozzle emptied by T255, slots loaded after ${[...loaded.keys()].map((t) => t + 1)}, least purge before first model ${purgeMin === Infinity ? 'n/a' : purgeMin.toFixed(0) + ' mm'}`);
  });
  // every layer: the slots that print model are the filaments (mod 4) of the parts that reach that layer
  const parts = card(n).map((it) => { let lo = 9, hi = 0; for (let v = 2; v < it.mesh.verts.length; v += 3) { lo = Math.min(lo, it.mesh.verts[v]); hi = Math.max(hi, it.mesh.verts[v]); } return { slot: it.filament - 1, lo, hi }; });
  for (const L of layers) {
    const want = new Set(parts.filter((p) => p.lo < L.z - 1e-6 && p.hi > L.z - CARD_LAYER + 1e-6).map((p) => p.slot));
    if (L.z > 0.2 && ([...want].some((s) => !L.model.has(s)) || [...L.model].some((s) => !want.has(s)))) { bad.push(`Z ${L.z}: model slots ${[...L.model].map((t) => t + 1)}, parts want ${[...want].map((t) => t + 1)}`); break; }
  }
  return { bad, info, pauses: pIdx.length };
}
if (can) { skip(`slicing 7 files (${can})`); console.log('7 slice check(s) NOT RUN'); done(); }

// today's design (before this change): 4 project filaments, the pause as a per-layer custom G-code in the .3mf. The walk must reject it.
async function oldStyle(n) {
  const z = await JSZip.loadAsync(await projectFile(JSZip, [{ name: 'test', filament: 1, items: card(n) }], settings4(), 256));
  z.file('Metadata/custom_gcode_per_layer.xml', '<?xml version="1.0" encoding="utf-8"?>\n<custom_gcodes_per_layer>\n<plate>\n<plate_info id="1"/>\n' + expectedPauses(n).map((t) => `<layer top_z="${t}" type="1" extruder="1" color="" extra="x" gcode="M601"/>\n`).join('') + '<mode value="MultiAsSingle"/>\n</plate>\n</custom_gcodes_per_layer>\n');
  return z.generateAsync({ type: 'uint8array' });
}
const mut = verdict(await slice('old_style_9', await oldStyle(9)), 9, expectedPauses(9));
check(mut.bad.some((b) => /not pulled back/.test(b)), `mutant (the old xml pause, 4 filaments) is caught: ${mut.bad.slice(0, 2).join(' | ').slice(0, 260)}`);
for (const [n, nozzle] of [[6, 0.4], [7, 0.4], [9, 0.4], [12, 0.4], [6, 0.2]]) {
  const want = expectedPauses(n), s = await slice(`S${n}_n${nozzle}`, await exportSwap(n, plan(n), nozzle)), v = verdict(s, n, want);
  check(v.bad.length === 0, `${n} colours, ${nozzle} nozzle, sliced: ${v.pauses} pause(s), layer_height ${s.result.layer_height?.toFixed(3)}; ${v.info.join('; ')}${v.bad.length ? ' BAD: ' + v.bad.join('; ') : ''}`);
}
done();
