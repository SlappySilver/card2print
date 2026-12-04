// PASS/FAIL for depth.js on the real card, in headless Chrome on localhost (model + library come from the CDN/HF).
//   node test/test_depth.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module';
import { decodePng, encodePng } from './route/png.mjs';
// playwright-core is not a dependency: PLAYWRIGHT_DIR names a folder whose node_modules has it (see README).
const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'));
if (!fs.existsSync(path.join(ROOT, 'test/fixtures/card.png'))) { console.log('NOT RUN depth on the real card: test/fixtures/card.png is missing (see README)'); console.log('1 part(s) NOT RUN; nothing else in this test runs without the picture'); process.exit(0); }
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR ? process.env.PLAYWRIGHT_DIR + '/' : import.meta.url)('playwright-core');
const card = decodePng(fs.readFileSync(path.join(ROOT, 'test/fixtures/card.png')));
const { width: W, height: H } = card;
const flip = (im) => { const o = new Uint8ClampedArray(im.data.length); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) o.set(im.data.subarray((y * W + x) * 4, (y * W + x) * 4 + 4), (y * W + (W - 1 - x)) * 4); return o; };
const html = `<!doctype html><meta charset=utf8><script type=module>
import { depthLayers } from '/depth.js';
window.run = async (b64, W, H, layers) => {
  const bin = atob(b64), d = new Uint8ClampedArray(bin.length); for (let i = 0; i < bin.length; i++) d[i] = bin.charCodeAt(i);
  const t = performance.now(); const r = await depthLayers({ width: W, height: H, data: d }, { layers });
  return { raw: Array.from(r.layer), count: r.count, names: r.names, sec: (performance.now() - t) / 1000 };
};
window.ready = true;
</script>`;
const srv = http.createServer((q, r) => { if (q.url === '/') { r.setHeader('content-type', 'text/html'); return r.end(html); }
  const f = path.join(ROOT, decodeURIComponent(q.url)); if (fs.existsSync(f)) { r.setHeader('content-type', f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream'); r.end(fs.readFileSync(f)); } else { r.statusCode = 404; r.end(); } }).listen(0);
const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const p = await b.newPage(); p.on('pageerror', e => console.log('pageerror', e.message));
await p.goto(`http://127.0.0.1:${srv.address().port}/`); await p.waitForFunction('window.ready');
const call = (data, layers) => p.evaluate(([s, W, H, L]) => window.run(s, W, H, L), [Buffer.from(data.buffer, data.byteOffset, data.length).toString('base64'), W, H, layers]);
const res = {}; let fails = 0; const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails++; };
const r = await call(card.data, 3), rf = await call(flip(card), 3);
const L = Uint8Array.from(r.raw), LF = Uint8Array.from(rf.raw);
const share = Array.from({ length: r.count }, (_, k) => L.reduce((n, v) => n + (v === k), 0) / L.length);
console.log(r.names.map((n, k) => `${k} ${n}: ${(share[k] * 100).toFixed(1)}%`).join(' | '), `| ${r.sec.toFixed(1)} s`);
share.forEach((s, k) => check(s > 0, `layer ${k} (${r.names[k]}) non-empty`));
const fr = r.names.indexOf('frame');
for (const [n, fx, fy] of [['top-left corner', .02, .02], ['name bar', .5, .06], ['text box', .5, .7], ['bottom edge', .5, .98]])
  check(L[Math.floor(fy * H) * W + Math.floor(fx * W)] === fr, `${n} in frame layer`);
let same = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) same += L[y * W + x] === LF[y * W + (W - 1 - x)];
check(same / (W * H) >= 0.9, `flipped picture gives flipped layers: ${(same / (W * H) * 100).toFixed(1)}% pixels agree (need 90%)`);
const col = [[40, 40, 160], [60, 200, 90], [230, 60, 60], [250, 220, 40], [200, 80, 200]], out = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) { const c = col[L[i]], g = card.data[i * 4] * .3 + card.data[i * 4 + 1] * .6 + card.data[i * 4 + 2] * .1; out.set([c[0] * .6 + g * .4, c[1] * .6 + g * .4, c[2] * .6 + g * .4, 255], i * 4); }
fs.writeFileSync(path.join(ROOT, 'test/route/layers_3.png'), encodePng({ width: W, height: H, data: out }));
console.log(fails ? `FAIL (${fails})` : 'PASS', '; 0 part(s) NOT RUN'); await b.close(); srv.close(); process.exit(fails ? 1 : 0);
