// The Build button for all three kinds, in headless Chrome on the locally served page, then the colour-swap flow (made-up pictures
// with 4, 6 and 9 clear colours: plan text, instruction file, pause entries in the .3mf), then real slices of the flat card and the 6-colour card.
// `node test/test_page.mjs`; prints PASS/FAIL/NOT RUN lines, exit 1 on any FAIL. Downloads go to test/out/ (git-ignored).
// WAIT_MS = how long to wait for a build (default 240000). PLANT_HANG=1 makes the project files never arrive: the run must end in FAIL, not hang.
// Network: localhost, api/assets.tcgdex.net (card), cdn.jsdelivr.net (jszip, three.js, and for the layered kind the depth
// library) and huggingface (depth model, about 23 MB once; the browser profile is fresh each run so it downloads each run).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../serve.mjs';
import { madePng, stripedPixels } from './madepng.mjs';
// playwright-core is not a dependency of this tool: PLAYWRIGHT_DIR names a folder whose node_modules has it (see README).
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR ? process.env.PLAYWRIGHT_DIR + '/' : import.meta.url)('playwright-core');

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');
fs.mkdirSync(OUT, { recursive: true });
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };
let notRun = 0;
const skip = (what) => { notRun++; console.log(`NOT RUN ${what}`); };
const WAIT = +process.env.WAIT_MS || 240000;
// press Build and wait for the status line to say Done or Build failed; null (and a FAIL line) when it never does
async function build(pg, what) {
  const t0 = Date.now();
  await pg.click('#build');
  const st = await pg.waitForFunction(() => /^(Done|Build failed)/.test(document.getElementById('status').textContent), null, { timeout: WAIT }).then(() => pg.textContent('#status'), () => null);
  if (st === null) check(false, `${what}: the build did not finish within ${WAIT / 1000} s (status "${await pg.textContent('#status')}")`);
  if (st === null) throw new Error('stopped: a build that never finishes leaves the page locked');   // ends the run in FAIL instead of waiting on a locked page
  return st === null ? null : { st, secs: ((Date.now() - t0) / 1000).toFixed(1) };
}
// two .3mf files hold the same entries with the same bytes (the zip's own timestamps are ignored: JSZip stamps the build time)
const sameEntries = (pg, a, b, norm = false) => pg.evaluate(async ([x, y, norm]) => {
  const txt = async (z, n) => { const t = await z.file(n).async('string'); return norm ? t.replace(/#[0-9a-fA-F]{6}/g, '#') : t; };   // norm: part names carry the colour; leave that out
  const [za, zb] = await Promise.all([x, y].map((v) => JSZip.loadAsync(v, { base64: true })));
  const na = Object.keys(za.files).sort(), nb = Object.keys(zb.files).sort(), diff = na.join() !== nb.join() ? ['entry names'] : [];
  if (!diff.length) for (const n of na) if (!za.files[n].dir && (await txt(za, n)) !== (await txt(zb, n))) diff.push(n);
  return { entries: na.length, diff };
}, [toB64(a), toB64(b), norm]);
const toB64 = (file) => fs.readFileSync(file).toString('base64');
// open a .3mf with the page's own JSZip: the numbers the checks need
const zipInfo = (pg, file) => pg.evaluate(async (b64) => {
  const z = await JSZip.loadAsync(b64, { base64: true });
  const cfg = JSON.parse(await z.file('Metadata/project_settings.config').async('string')), ms = await z.file('Metadata/model_settings.config').async('string');
  const pz = z.file('Metadata/custom_gcode_per_layer.xml');
  return { names: Object.keys(z.files), filaments: cfg.filament_colour.length, colours: cfg.filament_colour, support: cfg.enable_support, pauseXml: pz ? await pz.async('string') : null, extruders: [...ms.matchAll(/<part [^>]*>[\s\S]*?key="extruder" value="(\d+)"/g)].map((m) => +m[1]) };
}, toB64(file));

let fake = null;   // a made-up card picture (PNG bytes) answered in place of the card service, once set
const FAKE = { id: 'test-1', localId: '1', name: 'Testmon', image: 'https://assets.tcgdex.net/en/test/test-1' };
const cors = { 'access-control-allow-origin': '*' };
const fakeCard = (r) => {   // same stand-in the site test uses
  const u = new URL(r.request().url());
  if (u.hostname === 'assets.tcgdex.net') return r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'image/png' }, body: fake });
  const body = /\/cards\/test-1$/.test(u.pathname) ? FAKE : /\/cards$/.test(u.pathname) ? [FAKE] : null;
  return body === null ? r.fulfill({ status: 404, headers: cors, body: 'not found' }) : r.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) });
};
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
    if (process.env.PLANT_HANG && /p1s-base\.json/.test(r.request().url())) return new Promise(() => {});   // never answered
    if (fake && /\.tcgdex\.net$/.test(h)) return fakeCard(r);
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
    const seen = new Set();
    const b = build(pg, kind);
    // the plain progress line while the depth model loads must show for the layered kind
    if (kind === 'layered') await pg.waitForFunction(() => /Loading the depth model/.test(document.getElementById('status').textContent), null, { timeout: 20000 }).then(() => seen.add('loading'), () => {});
    const got = await b;
    if (!got) continue;
    const { st, secs } = got;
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
    const want = { flat: { f: info.filaments }, relief: { f: 1 }, layered: { f: 3 } }[kind];   // flat: the card's own colours
    console.log(`  ${kind}: ${info.objects} objects, ${info.parts} parts, ${info.items} placed, ${info.filaments} filaments ${info.colours}, extruders used ${[...new Set(info.extruders)].sort()}, x positions ${[...new Set(info.tx)]}, ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
    check(info.names.includes('3D/3dmodel.model') && info.names.includes('Metadata/project_settings.config'), `${kind}: the .3mf is a zip that opens (${info.names.length} entries)`);
    check(info.filaments === want.f && (kind !== 'flat' || (info.filaments >= 2 && info.filaments <= 12)), `${kind}: ${info.filaments} filaments (expected ${kind === 'flat' ? '2 to 12: one per colour the card needs' : want.f})`);
    check(info.objects === info.items && info.parts === info.extruders.length && info.extruders.every((e) => e >= 1 && e <= info.filaments), `${kind}: every object placed once; its ${info.parts} parts each on a filament 1..${info.filaments}`);
    if (kind === 'flat') {
      check(info.objects === 1 && info.parts >= 2 && info.parts <= 14 && info.tx[0] === 128, `flat: one object of ${info.parts} colour parts (2 to 14) at the plate centre x=128`);
      const plan = await pg.textContent('#plan'), swaps = !/no swaps needed/.test(plan);
      check(swaps === (info.filaments > 4) && swaps === await pg.locator('#dlplan').isVisible(), `flat (real card, Auto, ${info.filaments} colours): the page ${swaps ? 'gives swap steps and the instruction file' : 'says no swaps are needed and offers no instruction file'} ("${plan.slice(0, 70)}")`);
    }
    if (kind === 'relief') check(info.objects === 1 && info.parts === 1 && info.tx[0] === 128, 'relief: one object, one part, at the plate centre');
    if (kind === 'layered') check(info.objects === 3 && new Set(info.tx).size === 3 && Math.min(...info.tx) < 128 && Math.max(...info.tx) > 128, `layered: ${info.objects} pieces side by side (x ${[...new Set(info.tx)]}), ${info.parts} parts`);
    check(info.support === '0' && info.brim === 'no_brim' && info.layer === '0.08' && /Card2Print/.test(info.id) && !/Brick|Lego/i.test(JSON.stringify(info)), `${kind}: settings say supports off (${info.support}), brim ${info.brim}, layer ${info.layer}, first layer ${info.first}, name "${info.id}"`);
    const note = await pg.textContent('#viewnote');
    check(/part/.test(note) && !/unavailable/.test(note), `${kind}: 3D view shows it ("${note}")`);
  }
  // a choice changed after a build must take the old download away (it would no longer match the screen)
  await pg.locator('#colours input').first().fill('#00ff00');
  check(await pg.locator('#dl').isHidden(), 'colour changed after a build: the old download is no longer offered');

  // ---- colour swaps: made-up pictures with 4, 6 and 9 clear colours, answered in place of the card service
  const pick = async (png) => {
    fake = png;
    await pg.fill('#q', 'Testmon'); await pg.click('#find');
    await pg.waitForSelector('#matches button'); await pg.click('#matches button');
    await pg.waitForFunction(() => !document.getElementById('build').disabled && /Testmon/.test(document.getElementById('status').textContent));
    await pg.selectOption('#kind', 'flat');
  };
  let nDl = 0;   // each download is kept under its own name: they all suggest the same one
  const download = async (sel) => { const [d] = await Promise.all([pg.waitForEvent('download'), pg.click(sel)]); const f = path.join(OUT, `d${++nDl}_` + d.suggestedFilename()); await d.saveAs(f); return f; };
  const lines = async () => (await pg.locator('#plan div').allTextContents());
  const planFiles = {}, EDIT = '#123456';
  await pick(madePng(6));
  const opts = await pg.locator('#ncolours option').allTextContents();
  check(opts[0] === 'Auto (what the card needs)' && opts.slice(1).join() === '1,2,3,4,5,6,7,8,9,10,11,12' && await pg.inputValue('#ncolours') === 'auto', `flat: colours choice is Auto (default) then 1 to 12 (${opts.join(' | ')})`);
  const CASES = [[4, 'auto', 4, 0, 0.8], [6, 'auto', 6, 1, 1.04], [9, 'auto', 9, 2, 1.28], [9, '5', 5, 1, 1.04], [6, '2', 2, 0, 0.8]];
  for (const [pic, choice, n, pauses, thick] of CASES) {
    const tag = `${pic}-colour picture, colours ${choice}`;
    await pick(madePng(pic));
    await pg.selectOption('#ncolours', choice);
    const got = await build(pg, tag);
    if (!got) continue;
    check(/^Done/.test(got.st), `${tag}: build finished in ${got.secs} s: ${got.st}`);
    if (!/^Done/.test(got.st)) continue;
    const text = await lines();
    const joined = text.join('\n');
    const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
    check(pauses === 0 ? /^This card has \d+ colours?: no swaps needed\.$/.test(text[0]) && joined.includes(`has ${n} colour`) : joined.includes(`This card needs ${n} colours, so the printer will stop by itself ${pauses} time`),
      `${tag}: plan says ${n} colours and ${pauses ? plural(pauses, 'pause') : 'no swaps needed'} (${JSON.stringify(text[0])})`);
    const f3 = await download('#dl'), info = await zipInfo(pg, f3);
    check(info.pauseXml === null, `${tag}: no per-layer pause entry in the .3mf (the pause is in the filament-change G-code)`);
    check(info.filaments === n && info.extruders.every((e) => e >= 1 && e <= n) && info.support === '0', `${tag}: ${info.filaments} filaments in the project (expected ${n}: one per colour), every part on one of them, supports off (${info.support})`);
    if (pauses === 0) { check(await pg.locator('#dlplan').isHidden(), `${tag}: no instruction file offered`); }
    else {
      check(joined.includes('Before printing, load:') && Array.from({ length: pauses }, (_, i) => joined.includes(`Stop ${i + 1}:`)).every(Boolean) && joined.includes(`The card will be ${thick} mm thick, with a small step where the extra colours sit.`),
        `${tag}: plan names what to load first, each stop, and the thickness ${thick} mm with the step`);
      const txt = fs.readFileSync(await download('#dlplan'), 'utf8');
      check(text.every((l) => txt.includes(l)) && /-flat-swaps\.txt$/.test((await pg.getAttribute('#dlplan', 'download'))), `${tag}: the instruction file holds the same ${text.length} lines as the page`);
    }
    planFiles[`${pic}/${choice}`] = f3;
    // a choice changed after a build takes plan and instruction file away with the download
    await pg.selectOption('#ncolours', choice === 'auto' ? '3' : 'auto');
    check(await pg.locator('#plan').isHidden() && await pg.locator('#dlplan').isHidden() && await pg.locator('#dl').isHidden(), `${tag}: changing the colours choice hides the plan, the instruction file and the download`);
  }
  // ---- a fixed colour count: the clean-up of too-thin patches must not leave fewer colours than asked when the picture has them
  for (const [noise, want, say] of [[true, 7, false], [false, 7, true]]) {
    const tag = `picture with a hair-thin stripe${noise ? ' and noise' : ''}, colours ${want}`;
    await pick(madePng(6, 490, 683, stripedPixels(noise)));
    await pg.selectOption('#ncolours', String(want));
    const got = await build(pg, tag);
    if (!got) continue;
    const text = (await lines()).join(String.fromCharCode(10)), have = +(text.match(/This card (?:needs|has) (\d+) colour/) || [])[1];
    check(noise ? have === want && !/Asked for/.test(got.st) : have === 6 && got.st.includes('Asked for 7 colours, this card only gave 6 that are big enough to print.'), `${tag}: the plan has ${have} colours; ${noise ? 'exactly the 7 asked, no complaint' : 'asked 7, the page says plainly that only 6 are big enough to print'} (${got.st})`);
  }
  // ---- pickers: one per chosen colour, in print order, pre-filled and editable; an edited colour goes into the file and the instructions
  const pickerVals = () => pg.locator('#colours input[type=color]').evaluateAll((els) => els.map((e) => e.value));
  const pickReal = async () => {
    fake = null;
    await pg.fill('#q', 'base1 4'); await pg.click('#find');
    await pg.waitForSelector('#matches button'); await pg.click('#matches button');
    await pg.waitForFunction(() => !document.getElementById('build').disabled && /Charizard/.test(document.getElementById('status').textContent));
    await pg.selectOption('#kind', 'flat');
  };
  const editRound = async (tag, pickFn, choice, nWant) => {
    await pickFn(); await pg.selectOption('#ncolours', choice);
    check((await pickerVals()).length === 0, `${tag}: no pickers before a build`);
    const a = await build(pg, tag + ' (first build)');
    if (!a) return;
    const vals = await pickerVals(), n = nWant ?? vals.length;
    const text = (await lines()).join(' ');
    const fa = await download('#dl'), ia = await zipInfo(pg, fa);
    const proj = ia.colours.map((c) => (c[0] === '#' ? c : '#' + c).toLowerCase());
    check(vals.length === n && n >= 1 && text.includes(`${n} colour`) && vals.join() === proj.join(), `${tag}: ${vals.length} pickers for ${n} colour(s), pre-filled in print order and equal to the project's ${proj.length} filament colours (${vals.join(' ')})`);
    check(vals.every((v) => text.toLowerCase().includes(v)), `${tag}: the plan names every picker colour (slots to load)`);
    const last = n - 1;
    await pg.locator('#colours input').first().fill(EDIT);
    if (last > 0) await pg.locator('#colours input').nth(last).fill('#654321');
    check(await pg.locator('#dl').isHidden() && (await pickerVals()).length === n, `${tag}: editing a picker takes the old download away and keeps the pickers`);
    const b = await build(pg, tag + ' (after edits)');
    if (!b) return;
    const vals2 = await pickerVals(), text2 = (await lines()).join(' ').toLowerCase();
    const fb = await download('#dl'), ib = await zipInfo(pg, fb);
    const proj2 = ib.colours.map((c) => (c[0] === '#' ? c : '#' + c).toLowerCase());
    check(proj2[0] === EDIT && (last === 0 || proj2[last] === '#654321'), `${tag}: the edited colour is in the .3mf filament colours (${proj2.join(' ')})`);
    check(text2.includes(EDIT) && (last === 0 || text2.includes('#654321')) && (vals2[0] === EDIT), `${tag}: the instruction text names the edited colours`);
    if (last >= 4) { const txt = fs.readFileSync(await download('#dlplan'), 'utf8').toLowerCase(); check(txt.includes(EDIT) && txt.includes('#654321'), `${tag}: the instruction file names the edited colours too`); }
    const same = await sameEntries(pg, fa, fb, true), plain = await sameEntries(pg, fa, fb);
    check(same.diff.length === 0 && plain.diff.includes('Metadata/project_settings.config'), `${tag}: the shapes did not change, only the colours (entries that changed: ${plain.diff.join(', ')}; part names carry the colour; with colours masked: ${same.diff.join(', ') || 'none'})`);
  };
  await editRound('3-colour picture', () => pick(madePng(3)), 'auto', 3);
  await editRound('6-colour picture', () => pick(madePng(6)), 'auto', 6);
  await editRound('9-colour picture', () => pick(madePng(9)), 'auto', 9);
  await editRound('one colour chosen on the 6-colour picture', () => pick(madePng(6)), '1', 1);
  await editRound('one-colour picture, Auto', () => pick(madePng(1)), 'auto', null);
  await editRound('real card (Charizard base1 4), Auto', pickReal, 'auto', null);
  await editRound('real card, 7 colours chosen', pickReal, '7', 7);
  // a search forced while a build runs must not leave Build enabled with no card
  await pick(madePng(4));
  const forced = await pg.evaluate(() => { document.getElementById('findform').requestSubmit(); document.getElementById('build').disabled = false; document.getElementById('build').click(); return document.getElementById('status').textContent; });
  await pg.waitForTimeout(300);
  check(/Pick a card first/.test(forced) && await pg.locator('#build').isDisabled(), `no card: Build says "${forced}" and stays off`);
  await pick(madePng(4)); await pg.selectOption('#ncolours', 'auto');
  // 4 colours or fewer: the download is the same bytes as before the colour-swap change (HEAD's page, same colours typed into its pickers)
  const f4 = planFiles['4/auto'];
  if (f4) {
    await pick(madePng(4)); await pg.selectOption('#ncolours', 'auto');
    const again = await build(pg, '4-colour rebuild');
    if (again) { const f4b = await download('#dl'); const r = await sameEntries(pg, f4, f4b); check(r.entries > 3 && !r.diff.length, `4-colour card: building twice gives the same ${r.entries} entries with the same bytes (differs: ${r.diff.join(', ') || 'none'}); the comparison below can work`); }
    let head = null, headDir = path.join(os.tmpdir(), `card2print_head_${process.pid}`);
    try { fs.mkdirSync(headDir, { recursive: true }); execFileSync('git', ['-C', fileURLToPath(new URL('..', import.meta.url)), 'archive', 'HEAD', '--format=tar', '-o', path.join(headDir, 'h.tar')]); execFileSync('tar', ['-xf', 'h.tar'], { cwd: headDir }); head = headDir; } catch (e) { skip(`4-colour byte comparison with HEAD: no git archive (${e.message.split('\n')[0]})`); }
    if (head && fs.readFileSync(path.join(head, 'index.html'), 'utf8').includes('id="dlplan"')) { skip('4-colour byte comparison with HEAD: HEAD already holds the colour-swap page, nothing older to compare with'); head = null; }
    if (head) {
      const hs = await serve(0, head), hp = await browser.newPage();
      hp.setDefaultTimeout(WAIT);
      await hp.route('**/*', (r) => { const h = new URL(r.request().url()).hostname; if (/\.tcgdex\.net$/.test(h)) return fakeCard(r); return OK.test(h) ? r.continue() : r.abort(); });
      await hp.goto(`http://127.0.0.1:${hs.address().port}/`);
      await hp.fill('#q', 'Testmon'); await hp.click('#find'); await hp.waitForSelector('#matches button'); await hp.click('#matches button');
      await hp.waitForFunction(() => !document.getElementById('build').disabled);
      await hp.selectOption('#ncolours', '4');
      const cols = (await zipInfo(pg, f4)).colours.map((c) => (c[0] === '#' ? c : '#' + c).toLowerCase());
      for (let i = 0; i < 4; i++) await hp.locator('#colours input').nth(i).fill(cols[i]);
      const headBuild = async (colours, tag) => {   // type the colours into HEAD's pickers, build, download -> file
        for (let i = 0; i < 4; i++) await hp.locator('#colours input').nth(i).fill(colours[i]);
        await hp.click('#build');
        const ok = await hp.waitForFunction(() => /^(Done|Build failed)/.test(document.getElementById('status').textContent), null, { timeout: WAIT }).then(() => true, () => false);
        if (!ok) { check(false, `4-colour card on HEAD page (${tag}): build did not finish`); return null; }
        const [d] = await Promise.all([hp.waitForEvent('download'), hp.click('#dl')]); const fh = path.join(OUT, `head_${tag}_` + d.suggestedFilename()); await d.saveAs(fh); return fh;
      };
      const fh = await headBuild(cols, 'same');
      if (fh) {
        const a = fs.readFileSync(f4), b = fs.readFileSync(fh), r = await sameEntries(pg, f4, fh);
        check(r.entries > 3 && !r.diff.length, `4-colour card: every one of the ${r.entries} entries is byte-identical to HEAD's page with the same colours (differs: ${r.diff.join(', ') || 'none'}); whole zip ${a.length} vs ${b.length} bytes, ${a.equals(b) ? 'identical' : 'differs only in zip timestamps'}`);
      }
      // the comparison must be able to fail: HEAD with a different colour typed in (its regions follow the typed colours, so the shapes differ too)
      const fhe = await headBuild([EDIT, ...cols.slice(1)], 'different');
      if (fhe) { const w = await sameEntries(pg, f4, fhe); check(w.diff.length > 0, `4-colour comparison is able to fail: the same card with ${EDIT} typed into HEAD's first picker differs in ${w.diff.join(', ') || 'nothing'}`); }
      await hp.close(); hs.close();
    }
    fs.rmSync(headDir, { recursive: true, force: true });
  }
  files.six = planFiles['6/auto']; files.nine = planFiles['9/auto'];
  check(errors.length === 0, `no console errors (${errors.length}${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''})`);
  console.log('  requests by host:', JSON.stringify(hosts));
} catch (e) { check(false, 'test run threw: ' + e.message); }
finally { await browser.close(); srv.close(); }

// Real slices with the Bambu Studio command line, one at a time, the way the sister tool's slice_project.mjs calls it
// (that script needs the jszip package, which is not installed there, so only its CLI call is repeated here).
const BAMBU = process.env.BAMBU_STUDIO || 'C:/Program Files/Bambu Studio/bambu-studio.exe';
async function slice(file, label) {   // -> { code, why, res, gcode: text or '' }
  const dir = path.join(OUT, 'slice_' + label); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  const child = spawn(BAMBU, ['--slice', '1', '--outputdir', dir, '--allow-newer-file', file], { stdio: 'ignore' });
  let why = '';
  const exited = new Promise((ok) => child.on('exit', (c) => ok(c)));
  const watch = setInterval(() => {   // 180 s and 1.5 GB limits
    try {
      const kb = Number((execFileSync('tasklist', ['/FI', `PID eq ${child.pid}`, '/FO', 'CSV', '/NH'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split('","')[4] || '').replace(/[^0-9]/g, '')) / 1024;   // working set, MB
      if (kb > 1536) why = 'memory limit 1.5 GB';
    } catch { /* exited */ }
    if (Date.now() - t0 > 180000) why = why || 'time limit 180 s';
    if (why) { try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* gone */ } }
  }, 2000);
  const code = await exited; clearInterval(watch);
  const rf = path.join(dir, 'result.json'), gf = path.join(dir, 'plate_1.gcode');
  const res = fs.existsSync(rf) ? JSON.parse(fs.readFileSync(rf, 'utf8')) : null;
  console.log(`  slicer (${label}): exit ${code}, ${((Date.now() - t0) / 1000).toFixed(0)} s, peak memory ${res?.peak_rss_mb?.toFixed(0) ?? '?'} MB (slicer's own figure; limit 1536)${why ? ', STOPPED: ' + why : ''}, result.json: ${res ? `return_code ${res.return_code}, ${res.error_string || 'no error text'}, warnings: ${(res.sliced_plates || []).map((p) => p.warning_message).filter(Boolean).join(' / ') || 'none'}` : 'missing'}`);
  const gcode = fs.existsSync(gf) ? fs.readFileSync(gf, 'utf8') : '';
  if (gcode) fs.rmSync(gf);   // large; the numbers are read from the text kept in memory
  return { code, why, res, gcode };
}
const jobs = [['flat', files.flat, 'the real flat card'], ['six', files.six, 'the 6-colour card'], ['nine', files.nine, 'the 9-colour card']].filter(([, f]) => f);
const freeGB = os.freemem() / 2 ** 30;
if (!fs.existsSync(BAMBU)) skip(`${jobs.length} slice(s): Bambu Studio not found at ${BAMBU} (${jobs.map((j) => j[2]).join('; ')})`);
else if (freeGB < 10) check(false, `slice not started: only ${freeGB.toFixed(1)} GB free memory (needs 10)`);
else for (const [key, file, what] of jobs) {
  const { code, why, res, gcode: g } = await slice(file, key);
  check(!why && res?.return_code === 0 && !!g, `slice: Bambu Studio sliced ${what} to G-code`);
  if (!g) continue;
  const h = (re) => (g.match(re) || [])[1];
  const layers = +h(/; total layer number: (\d+)/), time = h(/; total estimated time: ([^\n]+)/), used = h(/; total filament weight \[g\] : ([^\n]+)/);
  const nfil = used ? used.split(',').filter((x) => +x > 0).length : 0, m400 = (g.match(/^M400 U1$/gm) || []).length;
  console.log(`  slice numbers (${key}): ${nfil} filaments used (${used} g), ${layers} layers, estimated print time ${time}, ${m400} pause(s)`);
  check(nfil >= 2 && layers > 0, `slice (${key}): more than one filament used and layers counted`);
  if (key === 'six' || key === 'nine') {
    const want = key === 'six' ? 1 : 2, lines = g.split('\n'), at = lines.flatMap((l, i) => (l === 'M400 U1' ? [i] : []));
    check(m400 === want, `slice (${key}): exactly ${want} pause(s) (M400 U1 x ${m400})`);
    const lastTool = at.map((i) => { for (let k = i - 1; k >= 0; k--) { const t = lines[k].match(/^T(\d+)$/); if (t) return +t[1]; } return null; });
    check(at.length === want && lastTool.every((t) => t === 255), `slice (${key}): the last tool line before each pause is T255 (${lastTool.join(', ')})`);
    const tools = [...new Set(lines.map((l) => l.match(/^T(\d+)$/)).filter(Boolean).map((t) => +t[1]).filter((t) => t < 100))];
    check(tools.every((t) => t <= 3), `slice (${key}): no tool T4 or higher (tools ${tools.sort().join(',')})`);
    check(/^; enable_support = 0$/m.test(g) && !/^; FEATURE: Support/im.test(g), `slice (${key}): supports off, no support lines`);
  }
}
console.log(`${fails.length ? 'FAILED ' + fails.length : 'ALL PASS'}; ${notRun} NOT RUN`);
process.exit(fails.length ? 1 : 0);
