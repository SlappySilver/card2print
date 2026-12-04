import { search, picture } from './cards.js';
import { flatCard } from './flat.js';
import { reliefCard } from './relief.js';
import { layeredCard } from './layered.js';
import { depthLayers } from './depth.js';
import { projectFile, multiFilamentSettings, CARD_LAYER } from './export3mf.js';

const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; };
let card = null;   // { match, image: { width, height, data } } of the chosen card

// Up to four filament colours: the ones loaded in the printer.
const DEFAULTS = ['#d6402b', '#f2c230', '#2b6fd6', '#1c1f1d'];
function drawColours() {
  $('colours').replaceChildren(...DEFAULTS.slice(0, +$('ncolours').value).map((c, i) => {
    const l = document.createElement('label');
    l.textContent = `Filament ${i + 1}`;
    const p = document.createElement('input');
    p.type = 'color'; p.value = c;
    l.append(p);
    return l;
  }));
}
// Any change after a build makes the offered download and the 3D view stale: take them away until Build is pressed again.
let built = false;
function stale() {
  $('dl').hidden = true;
  if (!built) return;
  built = false;
  import('./viewer.js').then((v) => v.showPlate(null)).catch(() => {});
  $('viewnote').textContent = 'Choices changed: press Build for a new file.';
}
$('ncolours').onchange = () => { drawColours(); stale(); };
for (const id of ['kind', 'nozzle', 'colours']) $(id).addEventListener('input', stale);
drawColours();

async function choose(match, button) {
  for (const b of $('matches').children) b.setAttribute('aria-pressed', String(b === button));
  card = null; $('build').disabled = true; stale();
  status('Loading the picture...');
  try {
    card = { match, image: await picture(match) };
    $('pic').src = match.imageUrl; $('pic').alt = match.name; $('pic').hidden = false;
    $('build').disabled = false;
    status(`${match.name} (${match.set} ${match.number}), ${card.image.width} × ${card.image.height} px.`);
  } catch (e) { status(e.message); }
}

$('findform').onsubmit = async (ev) => {
  ev.preventDefault();
  $('matches').replaceChildren(); $('pic').hidden = true; $('build').disabled = true; card = null; stale();
  $('find').disabled = true;
  status('Searching...');
  try {
    const found = await search($('q').value);
    status(found.length ? `${found.length} match${found.length > 1 ? 'es' : ''}. Pick one.` : 'No card found.');
    $('matches').replaceChildren(...found.map((m) => {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = `${m.name} · ${m.set} ${m.number}`;
      b.onclick = () => choose(m, b);
      return b;
    }));
  } catch (e) { status(e.message); }
  $('find').disabled = false;
};

// Build: the card's pixels + the visitor's choices -> parts -> one Bambu Studio project, shown in the viewer, offered as a download.
// kind: 'flat' | 'relief' | 'layered'; image: { width, height, data } RGBA; opts: { nozzle: 0.4 | 0.2, colours: ['#rrggbb', ...] (1 to 4) }.
const BED = 256, CENTRE = BED / 2, PIECE_GAP = 5;   // PIECE_GAP mm between the layered pieces on the plate (GUESS)
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
const paint = () => new Promise((r) => setTimeout(r, 30));   // let the status line show before a long synchronous step
let dlUrl = null;

async function buildCard(kind, card, opts) {
  const { nozzle, colours } = opts, { image } = card;
  let items, rgbs, warn = '';
  if (kind === 'flat') {
    const r = flatCard(image, { palette: colours, nozzle });
    rgbs = colours.map((c) => c.slice(1));
    items = r.parts.map((p, i) => ({ key: `flat${i}`, label: p.label, mesh: p.mesh, cx: CENTRE, cy: CENTRE, filament: p.index + 1, rgb: p.rgb, group: 'card' }));
  } else if (kind === 'relief') {
    rgbs = [colours[0].slice(1)];   // one filament: the relief is one solid
    const r = reliefCard(image, { nozzle, rgb: rgbs[0] });
    items = r.parts.map((p, i) => ({ key: `relief${i}`, label: p.label, mesh: p.mesh, cx: CENTRE, cy: CENTRE, filament: 1, rgb: p.rgb, group: 'card' }));
  } else {
    status('Loading the depth model (about 23 MB the first time; kept by the browser afterwards)...');
    await paint();
    let layers;
    const got = {};   // bytes per model file, from transformers.js progress events
    const progress = (e) => {
      if (e.status !== 'progress' || !e.total) return;
      got[e.file] = [e.loaded, e.total];
      const [l, t] = Object.values(got).reduce(([a, b], [x, y]) => [a + x, b + y], [0, 0]);
      if (t > 1048576) status(`Loading the depth model: ${(l / 1048576).toFixed(1)} of ${(t / 1048576).toFixed(1)} MB...`);
    };
    try { layers = await depthLayers(image, { layers: 3, progress }); }
    catch (e) { throw new Error('the depth model could not be downloaded (no internet connection?). Flat and relief cards work without it; try the layered card again when online.'); }
    status('Depth model ready. Splitting the card into pieces...');
    await paint();
    const r = layeredCard(image, layers, { palette: colours, nozzle });
    rgbs = colours.map((c) => c.slice(1));
    for (const pc of r.pieces) if (pc.stats.neck < 2 * nozzle - 1e-9) warn += ` Warning: the ${pc.name} piece holds on by a strip about ${pc.stats.neck.toFixed(2)} mm wide (under two nozzle widths, ${(2 * nozzle).toFixed(1)} mm): it may break off.`;
    items = r.pieces.flatMap((pc, k) => pc.parts.map((p, i) => ({
      key: `layered${k}-${i}`, group: pc.name, label: `${pc.name} ${p.label}`, mesh: p.mesh, filament: p.index + 1, rgb: p.rgb,
      cx: CENTRE + (k - (r.pieces.length - 1) / 2) * (pc.size.w + PIECE_GAP), cy: CENTRE,   // side by side, in stacking order
    })));
  }
  status('Writing the Bambu Studio project...');
  await paint();
  const [base, keys] = await Promise.all([getJSON('bambu/p1s-base.json'), getJSON('bambu/filament-keys.json')]);
  const settings = multiFilamentSettings(base, keys, CARD_LAYER, rgbs, nozzle);
  if (typeof JSZip === 'undefined') throw new Error('the zip writer (jszip, from cdn.jsdelivr.net) did not load: check the internet connection and reload the page.');
  const bytes = await projectFile(JSZip, [{ name: card.match.name, filament: 1, items }], settings, BED);
  if (dlUrl) URL.revokeObjectURL(dlUrl);
  dlUrl = URL.createObjectURL(new Blob([bytes], { type: 'model/3mf' }));
  const dl = $('dl');
  dl.href = dlUrl; dl.download = `${slug(card.match.name + ' ' + card.match.id)}-${kind}.3mf`; dl.hidden = false; built = true;
  const tris = items.reduce((a, it) => a + it.mesh.tris.length / 3, 0);
  status(`Done: ${items.length} part${items.length > 1 ? 's' : ''}, ${rgbs.length} filament${rgbs.length > 1 ? 's' : ''}, ${tris} triangles, ${(bytes.length / 1048576).toFixed(1)} MB.${warn}`);
  try {   // the 3D view needs three.js from the CDN; the download stands without it
    (await import('./viewer.js')).showPlate({ items, scale: 1 });
    $('viewnote').textContent = `${card.match.name}, ${kind}: ${items.length} part${items.length > 1 ? 's' : ''} on the plate.`;
  } catch (e) { $('viewnote').textContent = '3D view unavailable (' + e.message + '); the download still works.'; }
}

$('build').onclick = async () => {
  $('build').disabled = true; $('dl').hidden = true;
  for (const el of document.querySelectorAll('#matches button, #find, #kind, #nozzle, #ncolours, #colours input')) el.disabled = true;   // the file must match what is on screen
  status('Building...');
  await paint();
  try {
    await buildCard($('kind').value, card, {
      nozzle: +$('nozzle').value,
      colours: [...$('colours').querySelectorAll('input')].map((p) => p.value),
    });
  } catch (e) { status('Build failed: ' + e.message); }
  for (const el of document.querySelectorAll('#matches button, #find, #kind, #nozzle, #ncolours, #colours input')) el.disabled = false;
  $('build').disabled = false;
};
