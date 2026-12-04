// Checks the BUILT site folder (scripts/build_site.mjs makes it) in headless Chrome. Needs no card service, no card
// pictures and no slicer: the test answers the card service itself with a made-up card and a picture it draws, and
// answers the depth-model library with a stand-in that returns a made-up depth map.
//   node test/test_site.mjs <built site folder>      (CHROME = Chrome; PLAYWRIGHT_DIR = a folder whose node_modules has playwright-core)
// Prints PASS/FAIL/NOT RUN lines; the last line says the result and how many were NOT RUN. Exit 1 on any FAIL.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { serve } from '../serve.mjs';
import { madePng } from './madepng.mjs';
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR ? process.env.PLAYWRIGHT_DIR + '/' : import.meta.url)('playwright-core');

const SITE = path.resolve(process.argv[2] || process.env.SITE_DIR || '_site');
if (!fs.existsSync(path.join(SITE, 'index.html'))) { console.log(`FAIL no built site at ${SITE}`); process.exit(1); }
process.on('uncaughtException', (e) => { console.log('FAIL crashed: ' + (e.stack || e)); process.exit(1); });
const results = { fail: 0, notRun: 0 };
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) results.fail++; };
const notRun = (what) => { console.log(`NOT RUN ${what}`); results.notRun++; };
const done = () => { console.log(`${results.fail ? 'FAILED ' + results.fail : 'ALL PASS'}; ${results.notRun} NOT RUN`); process.exit(results.fail ? 1 : 0); };

// ---- static scan of the built files
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(SITE).filter((f) => /\.(js|html)$/.test(f));
const read = (f) => fs.readFileSync(f, 'utf8');
const rel = (f) => path.relative(SITE, f).split(path.sep).join('/');
const ver = read(path.join(SITE, 'index.html')).match(/viewer\.js\?v=([\w.-]+)/)?.[1];
check(!!ver, `index.html asks for its own script with a version stamp (?v=${ver})`);
const unstamped = [];
for (const f of files) for (const m of read(f).matchAll(/(['"`])([^'"`\s]*?\.(?:js|json)(?:\?[^'"`\s]*)?)\1/g)) {
  const p = m[2];
  if (/^(https?:|\/\/|three(\/|$))/.test(p)) continue;
  if (p.startsWith('/')) { unstamped.push(`${rel(f)}: root-absolute path ${m[0]} (the site lives under /card2print/)`); continue; }
  if (!p.endsWith('?v=' + ver)) unstamped.push(`${rel(f)}: ${m[0]}`);
}
check(!unstamped.length, `every own .js/.json address in the built site carries ?v=${ver} (${unstamped.length} not${unstamped.length ? ': ' + unstamped.join(', ') : ''})`);

// every address on a public CDN must name an exact version: pkg@1.2.3 (jsDelivr, unpkg, esm.sh) or /libs/pkg/1.2.3/ (cdnjs)
const loose = [];
let cdnCount = 0;
for (const f of files) for (const m of read(f).matchAll(/https?:\/\/(?:[\w-]+\.)*(?:jsdelivr\.net|unpkg\.com|esm\.sh|cdnjs\.cloudflare\.com|skypack\.dev|jspm\.io)[^'"`\s)]*/g)) {
  cdnCount++;
  const u = m[0];
  const exact = /\/ajax\/libs\/[\w.-]+\/\d+\.\d+\.\d+\//.test(u) || /\/(?:@[\w.-]+\/)?[\w.-]+@\d+\.\d+\.\d+(?:-[\w.]+)?(?:[\/?]|$)/.test(u);
  if (!exact) loose.push(`${rel(f)}: ${u}`);
}
check(cdnCount > 0 && !loose.length, `every CDN address in the built site is pinned to an exact version (${cdnCount} found; not exact: ${loose.join(', ') || 'none'})`);

// ---- a made-up card and a picture the test draws (not card art): coloured frame, window with a gradient and a disc
const W = 490, H = 683;
function drawPng() {
  const px = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let c = [240, 200, 60];   // frame
    const inWin = x > 0.11 * W && x < 0.895 * W && y > 0.118 * H && y < 0.519 * H;
    if (inWin) {
      const d = Math.hypot(x - 0.5 * W, y - 0.32 * H);
      c = d < 0.17 * W ? [200, 40, 40] : [30, 60 + Math.round(120 * (y / H)), 200 - Math.round(100 * (x / W))];
    } else if (y > 0.6 * H && y < 0.64 * H) c = [30, 30, 30];
    px.set([...c, 255], (y * W + x) * 4);
  }
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
  const chunk = (t, d) => { const b = Buffer.alloc(12 + d.length); b.writeUInt32BE(d.length, 0); b.write(t, 4); d.copy(b, 8); b.writeUInt32BE(zlib.crc32(b.subarray(4, 8 + d.length)) >>> 0, 8 + d.length); return b; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
let PNG = drawPng();   // replaced by a 6-colour picture for the colour-swap check below
const CARD = { id: 'test-1', localId: '1', name: 'Testmon', image: 'https://assets.tcgdex.net/en/test/test-1' };
// Stand-in for the depth library (transformers.js): the same two names depth.js uses, a made-up depth map (left dark, right bright).
const FAKE_LIB = `export class RawImage { constructor(data, width, height, channels) { this.data = data; this.width = width; this.height = height; this.channels = channels; } }
export async function pipeline() { return async (img) => { const d = new Uint8Array(img.width * img.height); for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) d[y * img.width + x] = Math.floor(255 * x / img.width); return { depth: { width: img.width, height: img.height, data: d } }; }; }`;

// served only under /card2print/, as GitHub Pages serves a project site: a root-absolute path ("/app.js") must fail here too
// the pause lives in the filament-change G-code: the unload (T255) comes first, then M400 U1
const pauseIn = (g) => ({ pause: /M400 U1/.test(g), unloadFirst: g.indexOf('T255') >= 0 && g.indexOf('T255') < g.indexOf('M400 U1') });
const srv = await serve(0, SITE, '/card2print/');
const url = `http://127.0.0.1:${srv.address().port}/card2print/`;
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const pg = await browser.newPage();
  pg.setDefaultTimeout(60000);
  const errors = [], own = [], other = [];
  const cors = { 'access-control-allow-origin': '*' };
  await pg.route('**/*', (r) => {
    const u = new URL(r.request().url());
    if (u.hostname === '127.0.0.1') return r.continue();
    if (u.hostname === 'api.tcgdex.net') {
      const body = /\/cards\/test-1$/.test(u.pathname) ? CARD : /\/cards$/.test(u.pathname) && /Testmon|test/i.test(u.searchParams.get('name') || '') ? [CARD] : (/\/cards\//.test(u.pathname) ? null : []);
      return body === null ? r.fulfill({ status: 404, headers: cors, body: 'not found' }) : r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    }
    if (u.hostname === 'assets.tcgdex.net') return r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/png' }, body: PNG });
    if (u.hostname === 'cdn.jsdelivr.net' && /@huggingface\/transformers/.test(u.pathname)) return r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/javascript' }, body: FAKE_LIB });
    if (u.hostname === 'cdn.jsdelivr.net') return r.continue();   // three.js and jszip, the real ones
    other.push(u.hostname); return r.abort();
  });
  pg.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  pg.on('pageerror', (e) => errors.push(e.message));
  pg.on('response', (r) => { const u = new URL(r.url()); if (u.hostname === '127.0.0.1') own.push({ u: u.pathname + u.search, s: r.status() }); });
  await pg.goto(url, { waitUntil: 'networkidle' });
  const gone = own.filter((r) => r.s !== 200);   // fail fast: a missing own file breaks the page, so name it now instead of waiting
  if (gone.length) { check(false, `the page asked its own site (under ${new URL(url).pathname}) for files it does not have: ${gone.map((g) => g.s + ' ' + g.u).join(', ')}`); throw new Error('stopped: page did not load'); }
  await pg.waitForFunction(() => typeof JSZip !== 'undefined');

  // search and choose
  await pg.fill('#q', 'Testmon');
  await pg.click('#find');
  await pg.waitForSelector('#matches button');
  const label = await pg.textContent('#matches button');
  check(/Testmon/.test(label), `typing a name lists the made-up card ("${label}")`);
  await pg.click('#matches button');
  await pg.waitForFunction(() => !document.getElementById('build').disabled);
  const shown = await pg.evaluate(() => { const i = document.getElementById('pic'); return { hidden: i.hidden, w: i.naturalWidth, h: i.naturalHeight }; });
  check(!shown.hidden && shown.w === W && shown.h === H, `choosing it shows the picture (${shown.w} x ${shown.h}, drawn ${W} x ${H})`);

  // Build each kind, download, open the zip
  const want = { flat: { f: null, objects: 1 }, relief: { f: 1, objects: 1 }, layered: { f: 3, objects: 3 } };
  for (const kind of ['flat', 'relief', 'layered']) {
    await pg.selectOption('#kind', kind);
    await pg.click('#build');
    await pg.waitForFunction(() => /^(Done|Build failed)/.test(document.getElementById('status').textContent), null, { timeout: +process.env.WAIT_MS || 120000 });
    const st = await pg.textContent('#status');
    check(/^Done/.test(st), `${kind}: build finished: ${st}`);
    if (!/^Done/.test(st)) continue;
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#dl')]);
    const name = dl.suggestedFilename();
    check(name === `testmon-test-1-${kind}.3mf`, `${kind}: download named after the card and kind: ${name}`);
    const file = path.join(os.tmpdir(), `test_site_${process.pid}_${kind}.3mf`);
    await dl.saveAs(file);
    const info = await pg.evaluate(async (b64) => {
      const z = await JSZip.loadAsync(b64, { base64: true });
      const model = await z.file('3D/3dmodel.model').async('string'), ms = await z.file('Metadata/model_settings.config').async('string');
      const cfg = JSON.parse(await z.file('Metadata/project_settings.config').async('string'));
      return {
        entries: Object.keys(z.files).length, objects: (ms.match(/<object id/g) || []).length, items: (model.match(/<item /g) || []).length,
        parts: (ms.match(/<part /g) || []).length, extruders: [...ms.matchAll(/<part [^>]*>[\s\S]*?key="extruder" value="(\d+)"/g)].map((m) => +m[1]),
        filaments: cfg.filament_colour.length, support: cfg.enable_support, gcode: cfg.change_filament_gcode || '',
      };
    }, fs.readFileSync(file).toString('base64'));
    fs.rmSync(file);
    const w = want[kind];
    console.log(`  ${kind}: ${info.entries} zip entries, ${info.objects} objects, ${info.parts} parts, ${info.filaments} filaments, extruders used ${[...new Set(info.extruders)].sort()}`);
    check(info.entries > 3 && info.objects === w.objects && info.items === w.objects, `${kind}: the .3mf is a zip that opens and holds ${w.objects} placed object(s) (${info.objects} objects, ${info.items} placed)`);
    check((w.f === null ? info.filaments >= 2 && info.filaments <= 12 : info.filaments === w.f) && info.parts >= w.objects && info.parts === info.extruders.length && info.extruders.every((e) => e >= 1 && e <= info.filaments), `${kind}: ${info.filaments} filaments (expected ${w.f ?? '2 to 12: the card picks its own'}); each of ${info.parts} parts on a filament 1..${info.filaments}`);
    check(info.support === '0', `${kind}: supports off in the project settings (${info.support})`);
    const p = pauseIn(info.gcode);
    check(p.pause === info.filaments > 4 && (!p.pause || p.unloadFirst), `${kind}: ${info.filaments} filaments: pause in the filament-change G-code ${p.pause ? 'present, after the unload' : 'absent'} (expected ${info.filaments > 4 ? 'present' : 'absent'}: only cards over 4 colours pause)`);
    if (kind === 'flat') { const n = await pg.locator('#colours input[type=color]').count(); check(n === info.filaments, `flat: one colour picker per colour after the build (${n} pickers, ${info.filaments} filaments)`); }
  }

  // colour swaps: a made-up picture with 6 clear colours -> plan on the page, instruction file, one pause in the .3mf
  PNG = madePng(6);
  await pg.fill('#q', 'Testmon'); await pg.click('#find'); await pg.waitForSelector('#matches button'); await pg.click('#matches button');
  await pg.waitForFunction(() => !document.getElementById('build').disabled);
  await pg.selectOption('#kind', 'flat');
  await pg.click('#build');
  await pg.waitForFunction(() => /^(Done|Build failed)/.test(document.getElementById('status').textContent), null, { timeout: +process.env.WAIT_MS || 120000 });
  const plan = await pg.textContent('#plan');
  check(/needs 6 colours/.test(plan) && /stop by itself 1 time(?!s)/.test(plan) && /Stop 1:/.test(plan) && /\d+(\.\d+)? mm thick/.test(plan) && await pg.locator('#dlplan').isVisible(), `6 colours: the page shows the swap plan (colours, stop count, the stop, thickness) and the instruction file link ("${plan.slice(0, 60)}...")`);
  const [d6] = await Promise.all([pg.waitForEvent('download'), pg.click('#dl')]);
  const f6 = path.join(os.tmpdir(), `test_site_${process.pid}_six.3mf`); await d6.saveAs(f6);
  const six = await pg.evaluate(async (b64) => { const z = await JSZip.loadAsync(b64, { base64: true }); const c = JSON.parse(await z.file('Metadata/project_settings.config').async('string')); return { g: c.change_filament_gcode || '', f: c.filament_colour.length }; }, fs.readFileSync(f6).toString('base64'));
  fs.rmSync(f6);
  const p6 = pauseIn(six.g), pick6 = await pg.locator('#colours input[type=color]').count();
  check(six.f === 6 && p6.pause && p6.unloadFirst, `6 colours: 6 filaments in the project (${six.f}) and the pause (M400 U1) in the filament-change G-code after the T255 unload (pause ${p6.pause}, unload first ${p6.unloadFirst})`);
  check(pick6 === 6, `6 colours: one colour picker per chosen colour after the build (${pick6})`);

  check(errors.length === 0, `page loaded and built all three kinds with no console error (${errors.length}${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''})`);
  const bad = own.filter((r) => r.s !== 200 || !r.u.startsWith('/card2print/') || (/\.(js|json)(\?|$)/.test(r.u) && !r.u.endsWith('?v=' + ver)));
  const jsReq = own.filter((r) => /\.(js|json)(\?|$)/.test(r.u)).length;
  check(jsReq >= 8 && !bad.length, `the page asked its own site for ${jsReq} scripts/data files, all answered 200 and all stamped ?v=${ver} (bad: ${bad.map((b) => b.s + ' ' + b.u).join(', ') || 'none'})`);
  check(other.length === 0, `no request left for any other host (${[...new Set(other)].join(', ') || 'none'})`);
} catch (e) { check(false, 'test run threw: ' + e.message.split('\n')[0]); }
finally { await browser?.close(); srv.close(); }
notRun('the real card service and real card pictures (answered by the test with a made-up card)');
notRun('the real depth model download from Hugging Face (answered by a stand-in library; real depth is checked on the PC by test_depth.mjs)');
notRun('slicing in Bambu Studio (test_page.mjs and test_swaps.mjs, PC only)');
done();
