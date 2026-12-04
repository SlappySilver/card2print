import { search, picture } from './cards.js';
import { flatCard, choosePalette } from './flat.js';
import { swapText, colourName } from './swapplan.js';
import { reliefCard } from './relief.js';
import { layeredCard } from './layered.js';
import { depthLayers } from './depth.js';
import { projectFile, multiFilamentSettings, CARD_LAYER } from './export3mf.js';

const $ = (id) => document.getElementById(id);
const status = (t) => { $('status').textContent = t; };
let card = null;   // { match, image: { width, height, data } } of the chosen card

// Flat card: Auto (the card's own colours, as many as it needs) or a fixed 1 to 12, picked by the page; more than the printer's 4 slots means colour swaps at pauses.
// After a build, one picker per chosen colour (in print order) lets the owner put in the colour of the spool they have: the picture regions stay, only the filament colour changes.
// Relief: one filament colour. Layered: the 1 to 4 colours loaded in the printer.
const DEFAULTS = ['#d6402b', '#f2c230', '#2b6fd6', '#1c1f1d'];
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
function drawColours() {
  const kind = $('kind').value, sel = $('ncolours');
  if (sel.dataset.kind !== kind) {
    sel.dataset.kind = kind;
    sel.replaceChildren(...(kind === 'flat' ? [['auto', 'Auto (what the card needs)'], ...range(1, 12).map((n) => [n, n])] : range(1, 4).map((n) => [n, n])).map(([v, t]) => new Option(t, v)));
    sel.value = kind === 'flat' ? 'auto' : '3';
    $('nclabel').textContent = kind === 'flat' ? 'Colours' : 'Colours loaded';
  }
  $('ncwrap').hidden = kind === 'relief';
  const n = kind === 'flat' ? 0 : kind === 'relief' ? 1 : +sel.value;
  flatPick = null;
  showPickers(DEFAULTS.slice(0, n), (i) => `Filament ${i + 1}`);
}
let flatPick = null;   // flat: { key, orig } what the pickers were filled for (card + colours choice) and with
function showPickers(list, label = (i) => `Colour ${i + 1} (slot ${(i % 4) + 1})`) {
  $('colours').replaceChildren(...list.map((c, i) => {
    const l = document.createElement('label');
    l.textContent = label(i);
    const p = document.createElement('input');
    p.type = 'color'; p.value = c;
    l.append(p);
    return l;
  }));
}
const meanColour = ({ data }) => {   // the one colour of a one-colour card
  const t = [0, 0, 0]; let n = 0;
  for (let i = 0; i < data.length; i += 4) { t[0] += data[i]; t[1] += data[i + 1]; t[2] += data[i + 2]; n++; }
  return '#' + t.map((v) => Math.round(v / n).toString(16).padStart(2, '0')).join('');
};
// What the page shows and the text file holds: swapText's lines in order, plus what it does not say for a card of 4 colours or fewer.
function planLines(plan) {
  const lines = swapText(plan);
  if (!lines.some((l) => /slot 1/.test(l))) lines.push('Load: ' + plan.groups[0].colours.map((c, i) => `slot ${i + 1} ${c} (${colourName(c)})`).join(', ') + '.');
  if (plan.thickness > 0.8 + 1e-9 && !lines.some((l) => /thick/.test(l))) lines.push(`The card will be ${plan.thickness} mm thick, with a small step where the extra colours sit.`);
  return lines;
}
// Any change after a build makes the offered download and the 3D view stale: take them away until Build is pressed again.
let built = false;
function stale() {
  $('dl').hidden = true; $('dlplan').hidden = true; $('plan').hidden = true;
  if (!built) return;
  built = false;
  import('./viewer.js').then((v) => v.showPlate(null)).catch(() => {});
  $('viewnote').textContent = 'Choices changed: press Build for a new file.';
}
$('ncolours').onchange = () => { drawColours(); stale(); };
$('kind').addEventListener('input', drawColours);
for (const id of ['kind', 'nozzle', 'colours']) $(id).addEventListener('input', stale);
drawColours();

async function choose(match, button) {
  for (const b of $('matches').children) b.setAttribute('aria-pressed', String(b === button));
  card = null; $('build').disabled = true; stale();
  flatPick = null; if ($('kind').value === 'flat') $('colours').replaceChildren();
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
// kind: 'flat' | 'relief' | 'layered'; image: { width, height, data } RGBA; opts: { nozzle: 0.4 | 0.2, colours: ['#rrggbb', ...] (relief 1, layered 1 to 4), count: 'auto' | 2 to 12 (flat) }.
const BED = 256, CENTRE = BED / 2, PIECE_GAP = 5;   // PIECE_GAP mm between the layered pieces on the plate (GUESS)
const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const getJSON = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
const paint = () => new Promise((r) => setTimeout(r, 30));   // let the status line show before a long synchronous step
let dlUrl = null, planUrl = null;

async function buildCard(kind, card, opts) {
  const { nozzle, colours, count } = opts, { image } = card;
  let items, rgbs, plan, warn = '';
  if (kind === 'flat') {
    const palette = count === 'auto' ? undefined : count === '1' ? [meanColour(image)] : choosePalette(image, { exact: +count }).palette;
    let r = flatCard(image, { palette, nozzle, thin: palette ? true : undefined });
    // the pickers hold the colour of each spool, in print order; new ones are filled with the colours the card needs
    const orig = r.order.map((i) => r.palette[i]), key = `${card.match.id}|${count}`;
    if (!(flatPick && flatPick.key === key && flatPick.orig.join() === orig.join())) { flatPick = { key, orig }; showPickers(orig); }
    const mine = [...$('colours').querySelectorAll('input')].map((q) => q.value), sc = [...r.palette];   // sc: spool colour of each picture colour
    r.order.forEach((ci, k) => { sc[ci] = mine[k]; });
    const m = (c) => { const k = r.palette.findIndex((x) => x.toLowerCase() === c.toLowerCase()); return k < 0 ? c : sc[k]; };
    if (sc.some((c, i) => c.toLowerCase() !== r.palette[i].toLowerCase())) r = flatCard(image, { palette: r.palette, spoolColours: sc, nozzle, thin: true });   // same regions, the owner's spool colours
    plan = r.plan;
    rgbs = plan.groups.flatMap((g) => g.colours).map((c) => c.slice(1));   // every colour is its own project filament; the change G-code maps them onto the 4 slots
    items = r.parts.map((p, i) => ({ key: `flat${i}`, label: p.label, mesh: p.mesh, cx: CENTRE, cy: CENTRE, filament: p.filament, rgb: m('#' + p.rgb).slice(1), group: 'card' }));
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
    for (const pc of r.pieces) if (pc.stats.settled === false) warn += ` Warning: the ${pc.name} piece was still changing when the clean-up stopped; check its small parts and thin strips in the slicer preview.`;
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
  const bytes = await projectFile(JSZip, [{ name: card.match.name, filament: 1, items }], settings, BED, 1, { pauses: plan ? plan.pauses.map((p) => ({ topZ: p.topZ })) : [] });
  if (dlUrl) URL.revokeObjectURL(dlUrl);
  dlUrl = URL.createObjectURL(new Blob([bytes], { type: 'model/3mf' }));
  const dl = $('dl');
  const stem = slug(card.match.name + ' ' + card.match.id);
  dl.href = dlUrl; dl.download = `${stem}-${kind}.3mf`; dl.hidden = false; built = true;
  if (plan) {   // the printer only shows a generic pause: the same words as a text file for the person at the printer
    const lines = planLines(plan);
    $('plan').replaceChildren(...lines.map((t) => Object.assign(document.createElement('div'), { textContent: t })));
    $('plan').hidden = false;
    if (plan.pauses.length) {
      if (planUrl) URL.revokeObjectURL(planUrl);
      planUrl = URL.createObjectURL(new Blob([`${card.match.name} (${card.match.set} ${card.match.number}): colour swaps\n\n${lines.join('\n')}\n`], { type: 'text/plain' }));
      $('dlplan').href = planUrl; $('dlplan').download = `${stem}-${kind}-swaps.txt`; $('dlplan').hidden = false;
    }
  }
  const tris = items.reduce((a, it) => a + it.mesh.tris.length / 3, 0);
  status(`Done: ${items.length} part${items.length > 1 ? 's' : ''}, ${rgbs.length} filament${rgbs.length > 1 ? 's' : ''}, ${tris} triangles, ${(bytes.length / 1048576).toFixed(1)} MB.${warn}`);
  try {   // the 3D view needs three.js from the CDN; the download stands without it
    (await import('./viewer.js')).showPlate({ items, scale: 1 });
    $('viewnote').textContent = `${card.match.name}, ${kind}: ${items.length} part${items.length > 1 ? 's' : ''} on the plate.`;
  } catch (e) { $('viewnote').textContent = '3D view unavailable (' + e.message + '); the download still works.'; }
}

$('build').onclick = async () => {
  if (!card) { status('Pick a card first.'); $('build').disabled = true; return; }
  $('build').disabled = true; $('dl').hidden = true; $('dlplan').hidden = true; $('plan').hidden = true;
  for (const el of document.querySelectorAll('#matches button, #find, #kind, #nozzle, #ncolours, #colours input')) el.disabled = true;   // the file must match what is on screen
  status('Building...');
  await paint();
  try {
    await buildCard($('kind').value, card, {
      nozzle: +$('nozzle').value,
      colours: [...$('colours').querySelectorAll('input')].map((p) => p.value),
      count: $('ncolours').value,
    });
  } catch (e) { status('Build failed: ' + e.message); }
  for (const el of document.querySelectorAll('#matches button, #find, #kind, #nozzle, #ncolours, #colours input')) el.disabled = false;
  $('build').disabled = !card;
};
