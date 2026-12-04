// The Build button for all three kinds, in headless Chrome on the locally served page, then one real slice of the flat card.
// `node test/test_page.mjs`; prints PASS/FAIL lines, exit 1 on any FAIL. Downloads go to test/out/ (git-ignored).
// Network: localhost, api/assets.tcgdex.net (card), cdn.jsdelivr.net (jszip, three.js, and for the layered kind the depth
// library) and huggingface (depth model, about 23 MB once; the browser profile is fresh each run so it downloads each run).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../serve.mjs';
// playwright-core is not a dependency of this tool: PLAYWRIGHT_DIR names a folder whose node_modules has it (see README).
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR ? process.env.PLAYWRIGHT_DIR + '/' : import.meta.url)('playwright-core');

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

const srv = await serve(0);
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const files = {};
try {
  const pg = await browser.newPage();
  pg.setDefaultTimeout(240000);
  const errors = [], hosts = {};
  const OK = /^(127\.0\.0\.1|api\.tcgdex\.net|assets\.tcgdex\.net|cdn\.jsdelivr\.net|huggingface\.co|[\w.-]+\.hf\.co)$/;
  await pg.route('**/*', (r) => {
    const h = new URL(r.request().url()).hostname;
    hosts[h] = (hosts[h] || 0) + 1;
    return OK.test(h) ? r.continue() : r.abort();
  });
  pg.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  pg.on('pageerror', (e) => errors.push(e.message));
  await pg.goto(url);
  await pg.fill('#q', 'base1 4');
  await pg.click('#find');
  await pg.waitForSelector('#matches button');
  await pg.click('#matches button');
  await pg.waitForFunction(() => !document.getElementById('build').disabled);

  for (const kind of ['flat', 'relief', 'layered']) {
    await pg.selectOption('#kind', kind);
    const t0 = Date.now(), seen = new Set();
    await pg.click('#build');
    // the plain progress line while the depth model loads must show for the layered kind
    if (kind === 'layered') await pg.waitForFunction(() => /Loading the depth model/.test(document.getElementById('status').textContent), null, { timeout: 20000 }).then(() => seen.add('loading'), () => {});
    await pg.waitForFunction(() => /^(Done|Build failed)/.test(document.getElementById('status').textContent));
    const st = await pg.textContent('#status');
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    check(/^Done/.test(st), `${kind}: build finished in ${secs} s: ${st}`);
    if (kind === 'layered') check(seen.has('loading'), 'layered: the "Loading the depth model (about 23 MB ...)" line was shown');
    if (!/^Done/.test(st)) continue;
    const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#dl')]);
    const name = dl.suggestedFilename();
    check(name === `charizard-base1-4-${kind}.3mf`, `${kind}: download named after the card and kind: ${name}`);
    const file = path.join(OUT, name);
    await dl.saveAs(file);
    files[kind] = file;
    // open the zip with the page's own JSZip and read the numbers
    const info = await pg.evaluate(async (b64) => {
      const z = await JSZip.loadAsync(b64, { base64: true });
      const model = await z.file('3D/3dmodel.model').async('string'), ms = await z.file('Metadata/model_settings.config').async('string');
      const cfg = JSON.parse(await z.file('Metadata/project_settings.config').async('string'));
      const tx = [...model.matchAll(/<item [^>]*transform="[^"]*? ([-\d.]+) ([-\d.]+) 0"/g)].map((m) => +m[1]);
      return {
        names: Object.keys(z.files), objects: (ms.match(/<object id/g) || []).length, items: (model.match(/<item /g) || []).length,
        parts: (ms.match(/<part /g) || []).length, extruders: [...ms.matchAll(/<part [^>]*>[\s\S]*?key="extruder" value="(\d+)"/g)].map((m) => +m[1]), tx,
        filaments: cfg.filament_colour.length, colours: cfg.filament_colour, support: cfg.enable_support, brim: cfg.brim_type, layer: cfg.layer_height,
        first: cfg.initial_layer_print_height, id: cfg.print_settings_id, nozzle: cfg.nozzle_diameter, infill: cfg.sparse_infill_density,
      };
    }, fs.readFileSync(file).toString('base64'));
    const want = { flat: { f: 3 }, relief: { f: 1 }, layered: { f: 3 } }[kind];
    console.log(`  ${kind}: ${info.objects} objects, ${info.parts} parts, ${info.items} placed, ${info.filaments} filaments ${info.colours}, extruders used ${[...new Set(info.extruders)].sort()}, x positions ${[...new Set(info.tx)]}, ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
    check(info.names.includes('3D/3dmodel.model') && info.names.includes('Metadata/project_settings.config'), `${kind}: the .3mf is a zip that opens (${info.names.length} entries)`);
    check(info.filaments === want.f, `${kind}: ${info.filaments} filaments (expected ${want.f})`);
    check(info.objects === info.items && info.parts === info.extruders.length && info.extruders.every((e) => e >= 1 && e <= info.filaments), `${kind}: every object placed once; its ${info.parts} parts each on a filament 1..${info.filaments}`);
    if (kind === 'flat') check(info.objects === 1 && info.parts >= 2 && info.parts <= 3 && info.tx[0] === 128, `flat: one object of ${info.parts} colour parts (2 to 3) at the plate centre x=128`);
    if (kind === 'relief') check(info.objects === 1 && info.parts === 1 && info.tx[0] === 128, 'relief: one object, one part, at the plate centre');
    if (kind === 'layered') check(info.objects === 3 && new Set(info.tx).size === 3 && Math.min(...info.tx) < 128 && Math.max(...info.tx) > 128, `layered: ${info.objects} pieces side by side (x ${[...new Set(info.tx)]}), ${info.parts} parts`);
    check(info.support === '0' && info.brim === 'no_brim' && info.layer === '0.08' && /Card2Print/.test(info.id) && !/Brick|Lego/i.test(JSON.stringify(info)), `${kind}: settings say supports off (${info.support}), brim ${info.brim}, layer ${info.layer}, first layer ${info.first}, name "${info.id}"`);
    const note = await pg.textContent('#viewnote');
    check(/part/.test(note) && !/unavailable/.test(note), `${kind}: 3D view shows it ("${note}")`);
  }
  // a choice changed after a build must take the old download away (it would no longer match the screen)
  await pg.locator('#colours input').first().fill('#00ff00');
  check(await pg.locator('#dl').isHidden(), 'colour changed after a build: the old download is no longer offered');
  check(errors.length === 0, `no console errors (${errors.length}${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''})`);
  console.log('  requests by host:', JSON.stringify(hosts));
} catch (e) { check(false, 'test run threw: ' + e.message); }
finally { await browser.close(); srv.close(); }

// One real slice of the flat card with the Bambu Studio command line, the way the sister tool's slice_project.mjs calls it
// (that script needs the jszip package, which is not installed there, so only its CLI call is repeated here).
if (files.flat) {
  const BAMBU = 'C:/Program Files/Bambu Studio/bambu-studio.exe', free = os.freemem() / 2 ** 30;
  if (free < 10) check(false, `slice not started: only ${free.toFixed(1)} GB free memory (needs 10)`);
  else {
    const dir = path.join(OUT, 'slice'); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    const t0 = Date.now();
    const child = spawn(BAMBU, ['--slice', '1', '--outputdir', dir, '--allow-newer-file', files.flat], { stdio: 'ignore' });
    let peak = 0, why = '';
    const exited = new Promise((ok) => child.on('exit', (c) => ok(c)));
    const watch = setInterval(() => {   // 180 s and 1.5 GB limits
      try {
        const kb = Number((execFileSync('tasklist', ['/FI', `PID eq ${child.pid}`, '/FO', 'CSV', '/NH'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('","')[4] || '').replace(/[^0-9]/g, '')) / 1024;   // working set, MB
        peak = Math.max(peak, kb);
        if (kb > 1536) why = 'memory limit 1.5 GB';
      } catch { /* exited */ }
      if (Date.now() - t0 > 180000) why = why || 'time limit 180 s';
      if (why) { try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } }
    }, 2000);
    const code = await exited; clearInterval(watch);
    const secs = ((Date.now() - t0) / 1000).toFixed(0);
    const rf = path.join(dir, 'result.json'), gf = path.join(dir, 'plate_1.gcode');
    const res = fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')) : null;
    console.log(`  slicer: exit ${code}, ${secs} s, peak memory ${res?.peak_rss_mb?.toFixed(0) ?? '?'} MB (slicer's own figure; limit 1536)${why ? ', STOPPED: ' + why : ''}, result.json: ${res ? `return_code ${res.return_code}, ${res.error_string || 'no error text'}, warnings: ${(res.sliced_plates || []).map((p) => p.warning_message).filter(Boolean).join(' / ') || 'none'}` : 'missing'}`);
    check(!why && res?.return_code === 0 && fs.existsSync(gf), 'slice: Bambu Studio sliced the flat card to G-code');
    if (fs.existsSync(gf)) {
      const g = fs.readFileSync(gf, 'utf8'), h = (re) => (g.match(re) || [])[1];
      const layers = +h(/; total layer number: (\d+)/), time = h(/; total estimated time: ([^\n]+)/), used = h(/; total filament weight \[g\] : ([^\n]+)/);
      const nfil = used ? used.split(',').filter((x) => +x > 0).length : 0;
      console.log(`  slice numbers: ${nfil} filaments used (${used} g), ${layers} layers, estimated print time ${time}`);
      check(nfil >= 2 && layers > 0, 'slice: more than one filament used and layers counted');
      fs.rmSync(gf);   // large; the numbers are kept above
    }
  }
}
console.log(fails.length ? `FAILED ${fails.length}` : 'ALL PASS');
process.exit(fails.length ? 1 : 0);
