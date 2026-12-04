// Card lookup against the real TCGdex service, and the page, in headless Chrome. `node test/test_cards.mjs`; exit 1 on any FAIL.
// Network: only localhost, api.tcgdex.net and assets.tcgdex.net (about 6 requests a run); every other host (the page's
// three.js / jszip CDN) is blocked, so the 3D viewer and zip writer are NOT exercised here.
import { createRequire } from 'node:module';
import { serve } from '../serve.mjs';
// playwright-core is not a dependency of this tool: PLAYWRIGHT_DIR names a folder whose node_modules has it (see README).
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR ? process.env.PLAYWRIGHT_DIR + '/' : import.meta.url)('playwright-core');

const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

const srv = await serve(0);
const url = `http://127.0.0.1:${srv.address().port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
try {
  const pg = await browser.newPage();
  const errors = [], hosts = {};
  const OK = /^(127\.0\.0\.1|api\.tcgdex\.net|assets\.tcgdex\.net)$/;
  await pg.route('**/*', (r) => {
    const h = new URL(r.request().url()).hostname;
    hosts[h] = (hosts[h] || 0) + 1;
    return OK.test(h) ? r.continue() : r.abort();
  });
  const blocked = (s) => /cdn\.jsdelivr\.net/.test(s);   // expected: the CDN is blocked above
  pg.on('console', (m) => { if (m.type() === 'error' && !blocked(m.text()) && !blocked(m.location().url)) errors.push(m.text()); });
  pg.on('pageerror', (e) => { if (!blocked(e.message) && !blocked(e.stack || '')) errors.push(e.message); });

  await pg.goto(url);
  check(await pg.title() === 'Card2Print', 'page loads, titled Card2Print');

  // 1. functions in cards.js, by name and by set + number
  const r = await pg.evaluate(async () => {
    const { search, picture } = await import('/cards.js');
    const byName = await search('charizard');
    const bySet = await search('base1 4');
    const px = await picture(bySet[0]);
    let nonzero = 0, opaque = 0;
    for (let i = 0; i < px.data.length; i += 4) { if (px.data[i] | px.data[i + 1] | px.data[i + 2]) nonzero++; if (px.data[i + 3] === 255) opaque++; }
    return { byName: byName.map((m) => m.name), bySet, w: px.width, h: px.height, len: px.data.length, nonzero, opaque };
  });
  check(r.byName.length > 0 && r.byName.every((n) => /charizard/i.test(n)), `name search "charizard": ${r.byName.length} matches (${r.byName.slice(0, 3).join(', ')})`);
  check(r.bySet.length === 1 && r.bySet[0].id === 'base1-4' && /charizard/i.test(r.bySet[0].name), `set + number "base1 4": ${JSON.stringify(r.bySet.map((m) => m.id + ' ' + m.name))}`);
  check(r.w > 300 && r.h > r.w && r.len === r.w * r.h * 4, `picture ${r.w} x ${r.h}, ${r.len} RGBA bytes read from the canvas`);
  check(r.nonzero > r.w * r.h * 0.5 && r.opaque > r.w * r.h * 0.5, `pixels are real image data (${r.nonzero} non-black, ${r.opaque} opaque of ${r.w * r.h})`);

  // 2. the page: type, find, pick a match, picture appears, Build enabled
  await pg.fill('#q', 'base1 4');
  await pg.click('#find');
  await pg.waitForSelector('#matches button', { timeout: 15000 });
  await pg.click('#matches button');
  await pg.waitForFunction(() => !document.getElementById('build').disabled, null, { timeout: 15000 });
  check(await pg.locator('#pic').isVisible() && /Charizard/.test(await pg.textContent('#status')), `page shows the chosen card: ${await pg.textContent('#status')}`);
  // colours choice: the flat card picks its own colours (Auto, or a fixed 2 to 12); relief has one filament colour; layered keeps the 1 to 4 loaded
  const opt = () => pg.locator('#ncolours option').allTextContents(), pickers = () => pg.locator('#colours input[type=color]').count();
  check((await opt()).join('|') === 'Auto (what the card needs)|1|2|3|4|5|6|7|8|9|10|11|12' && await pg.inputValue('#ncolours') === 'auto' && await pickers() === 0, 'flat: colours choice is Auto (default), then 1 to 12; pickers appear after a build, one per chosen colour (none yet)');
  await pg.selectOption('#ncolours', '12');
  check(await pg.inputValue('#ncolours') === '12', 'flat: 12 colours can be chosen (no limit of 4)');
  await pg.selectOption('#kind', 'layered');
  check((await opt()).join('|') === '1|2|3|4' && await pickers() === 3, `layered: 1 to 4 colours loaded, three pickers by default (${await pickers()})`);
  await pg.selectOption('#ncolours', '4');
  check(await pickers() === 4, 'layered: four colour pickers when four are loaded');
  await pg.selectOption('#kind', 'relief');
  check(await pickers() === 1 && await pg.locator('#ncwrap').isHidden(), 'relief: one colour picker, no colour count');
  await pg.selectOption('#kind', 'flat');
  check(await pg.inputValue('#ncolours') === 'auto', 'back to flat: Auto again');

  const api = (hosts['api.tcgdex.net'] || 0) + (hosts['assets.tcgdex.net'] || 0);
  check(api <= 12, `service requests this run: ${api} (api ${hosts['api.tcgdex.net'] || 0}, assets ${hosts['assets.tcgdex.net'] || 0})`);
  check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
} catch (e) { check(false, 'test crashed: ' + e.message); }
finally { await browser.close(); srv.close(); }
console.log(fails.length ? `FAIL (${fails.length})` : 'PASS');
process.exit(fails.length ? 1 : 0);
