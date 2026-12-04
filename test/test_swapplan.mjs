import { swapPlan, swapText, colourName, colourNames } from '../swapplan.js';
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('FAIL', m); } };
const eq = (a, b, m) => ok(JSON.stringify(a) === JSON.stringify(b), `${m}: got ${JSON.stringify(a)} want ${JSON.stringify(b)}`);
const mk = (n) => Array.from({ length: n }, (_, i) => '#' + (i + 1).toString(16).padStart(2, '0').repeat(3));
const thick = { 1: 0.8, 4: 0.8, 5: 1.04, 6: 1.04, 8: 1.04, 9: 1.28, 12: 1.28 };
const tops = { 1: [], 4: [], 5: [0.88], 6: [0.88], 8: [0.88], 9: [0.88, 1.12], 12: [0.88, 1.12] };
for (const n of [1, 4, 5, 6, 8, 9, 12]) {
  const cs = mk(n), p = swapPlan(cs);
  eq(p.pauses.length, Math.ceil(n / 4) - 1, `${n}: pause count`);
  eq(p.pauses.map((x) => x.topZ), tops[n], `${n}: topZ`);
  eq(p.thickness, thick[n], `${n}: thickness`);
  eq(p.groups.flatMap((g) => g.colours), cs, `${n}: each colour once, in order`);
  ok(p.groups.every((g) => g.colours.length <= 4), `${n}: slots <= 4`);
  ok(p.pauses.every((x) => x.swaps.every((s) => s.slot >= 1 && s.slot <= 4 && s.from && s.to)), `${n}: swap slots 1..4`);
  const nums = [p.thickness, ...p.groups.flatMap((g) => [g.z0, g.z1]), ...p.pauses.map((x) => x.topZ)];
  ok(nums.every((v) => String(v).length <= 4), `${n}: float noise ${nums}`);
  ok(swapText(p).length >= 1, `${n}: text`);
}
const p6 = swapPlan(mk(6));
eq(p6.groups.map((g) => [g.z0, g.z1]), [[0.4, 0.8], [0.8, 1.04]], '6: group z');
eq(p6.pauses[0].swaps, [{ slot: 1, from: '#010101', to: '#050505' }, { slot: 2, from: '#020202', to: '#060606' }], '6: swaps');
const t6 = swapText(p6), t9 = swapText(swapPlan(mk(9)));
ok(/stop by itself 1 time /.test(t6[0]) && /^Before printing, load: slot 1 .*slot 4 /.test(t6[1]), '6: stops-by-itself line, then the load list, in the owner order');
ok(/^Stop 1: .*pulls the filament back by itself.*layer 10 of 12.*Swap: slot 1: take out #010101.*press resume/.test(t6[2]) && !t6.some((l) => /unload/.test(l)), '6: stop 1 says pull back, layer 10 of 12, the swaps, resume; no unload guess');
ok(t9.filter((l) => /^Stop \d/.test(l)).length === 2 && /layer 13 of 15/.test(t9[3]), '9: two stops, the second at layer 13 of 15');
ok(/layer 11 of 13/.test(swapText(swapPlan(mk(6), { first: 0.08 }))[2]), '6 on the 0.2 nozzle (first layer 0.08): layer 11 of 13');
const t4 = swapText(swapPlan(mk(4)));
ok(/no swaps needed/.test(t4[0]) && /^Before printing, load: slot 1 .*slot 4 /.test(t4[1]) && t4.length === 2, '4: no swaps, but the colours to load are listed');
ok(/slot 1 #010101 \(black\)/.test(swapText(swapPlan(['#010101']))[1]), '1: colour listed with its name');
// names: the four the page auditor found wrong, plus known colours (CSS names)
const names = { '#c86e95': ['pink'], '#a74c68': ['pink', 'dark pink', 'red'], '#b070a8': ['pink', 'purple', 'light purple'], '#273445': ['dark blue', 'blue'],
  '#ff0000': ['red'], '#00ff00': ['green'], '#0000ff': ['blue'], '#ffff00': ['yellow'], '#ffa500': ['orange'], '#808080': ['grey'], '#ffffff': ['white'], '#000000': ['black'],
  '#8b4513': ['brown'], '#008080': ['teal', 'dark teal'], '#800080': ['purple', 'dark purple'], '#d2b48c': ['tan'], '#87ceeb': ['light blue'], '#006400': ['dark green'], '#ff69b4': ['pink'], '#800000': ['dark red'], '#90ee90': ['light green'], '#c0c0c0': ['light grey'] };
for (const [hex, ok_] of Object.entries(names)) ok(ok_.includes(colourName(hex)), `name of ${hex}: got ${colourName(hex)}, accepted ${ok_}`);
// real-card colours the merge auditor found misleading, and colours of one plan sharing a name
const real = { '#374751': ['dark grey-blue'], '#9b543f': ['brown'], '#a6886b': ['tan'], '#523645': ['dark purple-brown'], '#068ed7': ['blue'], '#24b2bd': ['teal'], '#2a2e2f': ['dark grey'], '#3e2c22': ['brown'], '#84a90c': ['green'], '#dbbda3': ['tan'], '#e49e5a': ['orange'], '#be9020': ['yellow'] };
for (const [hex, ok_] of Object.entries(real)) ok(ok_.includes(colourName(hex)), `real card colour ${hex}: got ${colourName(hex)}, wanted ${ok_}`);
const three = colourNames(['#1296dc', '#7ab4e8', '#175c8d']), v3 = [...three.values()];
ok(new Set(v3).size === 3 && three.get('#7ab4e8') === 'light blue' && three.get('#175c8d') === 'dark blue' && three.get('#1296dc') === 'mid blue', `three blues told apart by lightness: ${v3}`);
const four = [...colourNames(['#1296dc', '#7ab4e8', '#175c8d', '#d3e7f4']).values()];
ok(new Set(four).size === 4, `four blues, one already "light blue": all different (${four})`);
const txt = swapText(swapPlan(['#1296dc', '#7ab4e8', '#175c8d', '#d3e7f4', '#231d18', '#9b543f'])).join(' ');
const names6 = txt.match(/#[0-9a-f]{6} \(([^)]*)\)/g).filter((x, i, a) => a.indexOf(x) === i).map((x) => x.replace(/.*\(|\)/g, ''));
ok(names6.length === 6 && new Set(names6).size === 6 && !names6.includes('blue') && !names6.includes('brown'), `six colours in one plan, six different names, no bare blue or brown: ${names6}`);
for (const bad of [[], 'x', ['red'], ['#12345'], [5], ['#aabbcc', '#AABBCC']]) {
  try { swapPlan(bad); ok(false, `accepted ${JSON.stringify(bad)}`); } catch (e) { ok(/colour/.test(e.message) && !/at .*\.js/.test(e.message), `message ${e.message}`); }
}
console.log(fail ? `${fail} FAILED` : 'swapplan: all passed');
process.exit(fail ? 1 : 0);
