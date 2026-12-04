// Plan for cards with more colours than AMS slots: group colours by slot count, one pause between groups.
const r2 = (x) => Math.round(x * 100) / 100;
const HEX = /^#[0-9a-f]{6}$/i;

// Colour name from hue / saturation / lightness ranges (not nearest of a few points: that called pink "tan" and navy "dark grey").
export function colourName(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = d === 0 ? 0 : mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h *= 60;
  if (l >= 0.93) return 'white';
  if (l <= 0.1) return 'black';
  if (s < 0.12) return l < 0.3 ? 'dark grey' : l < 0.62 ? 'grey' : 'light grey';
  const dark = l < 0.26, light = l > 0.72, mod = (n) => (dark ? 'dark ' : light ? 'light ' : '') + n;
  if (s < 0.25 && h >= 180 && h < 255 && l < 0.4) return 'dark grey-blue';   // muted dark blue: slate
  if (s < 0.3 && (h >= 306 && h < 345) && l < 0.4) return 'dark purple-brown';
  if (h < 12 || h >= 345) return light ? 'pink' : mod('red');
  if (h < 40) return l < 0.5 ? 'brown' : s < 0.5 ? 'tan' : light ? 'light orange' : 'orange';   // dark orange hues are brown, muted light ones tan
  if (h < 68) return l < 0.3 ? 'olive' : mod('yellow');
  if (h < 160) return mod('green');
  if (h < 195) return mod('teal');
  if (h < 255) return mod('blue');
  if (h < 306) return mod('purple');
  return l >= 0.55 ? 'pink' : dark ? 'dark red' : 'dark pink';   // 306 to 345: pink to crimson
}

export function swapPlan(colours, { slots = 4, base = 0.4, pic = 0.4, band = 0.24, layer = 0.08, first = 0.16 } = {}) {
  if (!Array.isArray(colours) || colours.length === 0) throw new Error('The card needs at least one colour.');
  const seen = new Set();
  for (const c of colours) {
    if (typeof c !== 'string' || !HEX.test(c)) throw new Error(`"${c}" is not a colour like #aa22ff.`);
    const k = c.toLowerCase();
    if (seen.has(k)) throw new Error(`The colour ${c} is listed twice; each colour may appear once.`);
    seen.add(k);
  }
  const groups = [];
  for (let i = 0; i < colours.length; i += slots) {
    const g = groups.length;
    const z0 = g === 0 ? base : r2(base + pic + (g - 1) * band);
    groups.push({ colours: colours.slice(i, i + slots), z0: r2(z0), z1: r2(g === 0 ? base + pic : z0 + band) });
  }
  const pauses = groups.slice(1).map((grp, i) => ({
    topZ: r2(grp.z0 + layer),
    // slot s holds group i's colour s; a slot is left out when the next group has no colour for it
    swaps: grp.colours.map((to, s) => ({ slot: s + 1, from: groups[i].colours[s], to })),
  }));
  return { groups, pauses, thickness: groups[groups.length - 1].z1, layer, first };   // first: height of the first layer (0.16 for the 0.4 nozzle, 0.08 for 0.2): the printer counts layers from it
}

// Names for a whole plan: two colours never share a name. Same name twice or more: light / mid / dark by lightness, else 1, 2, 3.
export function colourNames(hexes) {
  const list = [...new Set(hexes.map((h) => h.toLowerCase()))], name = new Map(list.map((h) => [h, colourName(h)]));
  const light = (h) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); return r + g + b; };
  for (const n of new Set(name.values())) {
    const g = list.filter((h) => name.get(h) === n).sort((a, b) => light(b) - light(a));
    if (g.length < 2) continue;
    const words = g.length === 2 ? ['light', 'dark'] : g.length === 3 ? ['light', 'mid', 'dark'] : null;
    const cand = g.map((h, i) => `${words?.[i]} ${n}`), taken = new Set([...name.values()].filter((v) => v !== n));
    const lightness = words && !/^(light|dark) /.test(n) && cand.every((c) => !taken.has(c));
    g.forEach((h, i) => name.set(h, lightness ? cand[i] : `${n} ${i + 1}`));
  }
  return name;
}
const nameOf = (plan) => { const m = colourNames(plan.groups.flatMap((g) => g.colours)); return (c) => `${c} (${m.get(c.toLowerCase())})`; };
const r1 = (x) => Math.round(x * 1e4) / 1e4;

// The steps in the order the owner does them. Every line is plain text, shown as it comes.
export function swapText(plan) {
  const n = plan.groups.reduce((a, g) => a + g.colours.length, 0), k = plan.pauses.length;
  const first = plan.first ?? 0.16, layer = plan.layer ?? 0.08, total = Math.round((plan.thickness - first) / layer) + 1;
  const L = nameOf(plan);
  const out = [
    k ? `This card needs ${n} colours, so the printer will stop by itself ${k} time${k === 1 ? '' : 's'} for you to swap spools.` : `This card has ${n} colour${n === 1 ? '' : 's'}: no swaps needed.`,
    'Before printing, load: ' + plan.groups[0].colours.map((c, i) => `slot ${i + 1} ${L(c)}`).join(', ') + '.',
  ];
  plan.pauses.forEach((p, i) => {
    const at = Math.round((p.topZ - first) / layer) + 1;   // the stop comes before this layer starts
    out.push(`Stop ${i + 1}: the printer pulls the filament back by itself, then stops at the start of layer ${at} of ${total} (about ${Math.round(100 * (at - 1) / total)}% of the layers; the screen shows the layer number). Swap: ` + p.swaps.map((s) => `slot ${s.slot}: take out ${L(s.from)}, put in ${L(s.to)}`).join('; ') + '. Slots not listed stay as they are. Then press resume: the printer loads and cleans out each new spool by itself.');
  });
  if (plan.thickness > 0.8 + 1e-9) out.push(`The card will be ${r1(plan.thickness)} mm thick, with a small step where the extra colours sit.`);
  return out;
}
