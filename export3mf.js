// 3MF project writer (adapted from an earlier 3MF writer) and the card print settings.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const f = (n) => (Math.round(n * 1e4) / 1e4).toString();
const MODEL_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n';
// one <object> of a 3MF model
function objectXml(id, label, mesh) {
  const vs = [], ts = [];
  for (let k = 0; k < mesh.verts.length; k += 3) vs.push(`<vertex x="${f(mesh.verts[k])}" y="${f(mesh.verts[k + 1])}" z="${f(mesh.verts[k + 2])}"/>`);
  for (let k = 0; k < mesh.tris.length; k += 3) ts.push(`<triangle v1="${mesh.tris[k]}" v2="${mesh.tris[k + 1]}" v3="${mesh.tris[k + 2]}"/>`);
  return `<object id="${id}" name="${esc(label)}" type="model"><mesh><vertices>${vs.join('')}</vertices><triangles>${ts.join('')}</triangles></mesh></object>\n`;
}

// Card print settings written into the project, on top of a complete Bambu P1S profile (bambu/p1s-base.json:
// 0.20mm Standard, Generic PLA). "owner" = a rule in the owner's printing notes; "GUESS" = no source, change after a real print.
export const CARD_LAYER = 0.08;   // owner's own 0.08 mm preset (bambu-p1s-setup note); divides the 0.4 mm picture layer (5 layers), the 0.8 mm card (10) and the 2.0 mm rim (25)
export const CARD_SETTINGS = Object.freeze({
  enable_support: '0',               // owner: supports off, fins only where needed (fins-not-tree-supports)
  brim_type: 'no_brim',              // GUESS: no source says a thin flat card needs a brim (base profile has auto_brim); add one if corners lift
  wipe_tower_x: ['170'], wipe_tower_y: ['185'],   // GUESS: beside and behind the card (card y 84..172, layered pieces x 28..228); the base profile's y 217 ran off the 256 mm plate (slicer error -104)
  // first layer 2 x 0.08 = 0.16 keeps the 0.4 / 0.8 mm level steps; the maker's 0.4 nozzle profiles all use 0.2 (fdm_process_common), never below half the nozzle
  initial_layer_print_height: String(2 * CARD_LAYER),
});
// 0.2 mm nozzle: printer name from the owner's preset list (bambu-p1s-setup note); line widths 0.22, first-layer line 0.25 and first layer 0.1 (here 0.08 to keep the level steps) as in the maker's 0.2 nozzle profiles (fdm_process_single_0.08_nozzle_0.2); printer_variant / print_compatible_printers as in machine/Bambu Lab P1S 0.2 nozzle.json, else the slicer refuses the file (-17, measured)
const NOZZLE_02 = { nozzle_diameter: ['0.2'], extruder_nozzle_diameter: ['0.2'], printer_settings_id: 'Bambu Lab P1S 0.2 nozzle', printer_variant: '0.2', retraction_length: ['0.4', '0.4'], max_layer_height: ['0.14'], min_layer_height: ['0.04'], print_compatible_printers: ['Bambu Lab P1S 0.2 nozzle'], line_width: '0.22', initial_layer_print_height: String(CARD_LAYER), initial_layer_line_width: '0.25', outer_wall_line_width: '0.22', inner_wall_line_width: '0.22', top_surface_line_width: '0.22', sparse_infill_line_width: '0.22', internal_solid_infill_line_width: '0.22', initial_layer_infill_line_width: '0.22' };
/** The complete Bambu project settings: base profile + card values + layer height, nozzle and first colour. */
export function settingsJson(base, layer, rgb, nozzle = 0.4) {
  const cfg = { ...base, ...CARD_SETTINGS, ...(nozzle === 0.2 ? NOZZLE_02 : {}) };
  if (nozzle === 0.2) { // start G-code = the maker's P1S 0.2 template; it differs from the 0.4 one (our base) only in: label, one blank line, chamber fan full on beds over 50 C, Z-trim spelling
    const g = base.machine_start_gcode.split('\n'), FAN45 = '    {if (bed_temperature[initial_extruder] >45)||(bed_temperature_initial_layer[initial_extruder] >45)}';
    g.splice(g.lastIndexOf(FAN45), 1, FAN45.replaceAll('45', '50'), '    M106 P3 S255', FAN45.replace('{if', '{elsif'));
    if (g[30] === '') g.splice(30, 1);
    cfg.machine_start_gcode = g.join('\n').replace('machine: P1S-0.4', 'machine: P1S-0.2').replace('G29.1 Z{-0.04}', 'G29.1 Z-0.04');
  }
  cfg.layer_height = String(layer);
  cfg.print_settings_id = `Card2Print card ${layer}mm`;
  cfg.filament_colour = ['#' + rgb.toUpperCase()];
  cfg.different_settings_to_system = [Object.keys(CARD_SETTINGS).concat('layer_height', nozzle === 0.2 ? Object.keys(NOZZLE_02) : []).join(';'), '', ''];
  return JSON.stringify(cfg, null, 4);
}

// ---------- one Bambu Studio project with every plate ----------
// Bambu lays plates out in a grid, each 1.2 bed widths apart (PartPlate: LOGICAL_PART_PLATE_GAP = 1/5),
// columns = round(sqrt(n)), plus one when sqrt(n) rounds down. Plate k's objects sit at that offset.
function plateGrid(n) { const v = Math.sqrt(n), r = Math.round(v); return v > r ? r + 1 : r; }

/**
 * The profile's filament-change G-code for more than 4 project filaments: filament f is AMS slot f % 4 (the T and M620/M621 lines), and
 * a change that crosses into a higher band of 4 first pulls the filament back to the AMS (the profile's own end-of-print unload:
 * M620 S255 ... T255 ... M621 S255), then pauses (M400 U1). The normal change after it then loads the new spool and purges it.
 */
export function swapChangeGcode(body, n) {
  const out = body.split('\n').map((l) => (/^(M620 S|T|M621 S)\[next_extruder\]/.test(l) ? l.replace('[next_extruder]', '{next_extruder % 4}') : l)).join('\n');
  if (out === body) throw new Error("the profile's change_filament_gcode has no M620/T/M621 [next_extruder] lines to remap");
  const cross = Array.from({ length: Math.ceil(n / 4) - 1 }, (_, k) => `(previous_extruder < ${4 * k + 4} && next_extruder >= ${4 * k + 4})`).join(' || ');
  return `{if previous_extruder >= 0 && next_extruder < 100 && (${cross})}
; SWAP SPOOLS: pull back to the AMS, pause, then load and purge
M204 S9000
G1 Z{max_layer_z + 3.0} F1200
G1 X70 F21000
G1 Y245
G1 Y265 F3000
M400
M106 P1 S0
M106 P2 S0
G1 X100 F12000
M620 S255
G1 X20 Y50 F12000
G1 Y-3
T255
G1 X65 F12000
G1 Y265
G1 X100 F12000
M621 S255
M400 U1
{endif}
` + out;
}

/** Settings for several filaments: every per-filament list repeated, then given each colour. */
export function multiFilamentSettings(base, filamentKeys, layer, rgbs, nozzle = 0.4) {
  const cfg = JSON.parse(settingsJson(base, layer, rgbs[0], nozzle));
  const n = rgbs.length;
  for (const k of filamentKeys) if (Array.isArray(cfg[k]) && cfg[k].length) { const one = cfg[k]; cfg[k] = Array.from({ length: n }, () => one).flat(); }
  cfg.filament_colour = rgbs.map((c) => '#' + c.toUpperCase());
  cfg.filament_multi_colour = cfg.filament_colour.slice();
  cfg.filament_self_index = rgbs.map((_, i) => String(i + 1));
  cfg.filament_map = rgbs.map(() => '1');
  cfg.flush_volumes_matrix = rgbs.flatMap((_, i) => rgbs.map((__, j) => (i === j ? '0' : '280')));
  cfg.flush_volumes_vector = Array(2 * n).fill('140');
  if (n > 4) cfg.change_filament_gcode = swapChangeGcode(cfg.change_filament_gcode, n);
  return JSON.stringify(cfg, null, 4);
}

/**
 * Colour swaps. More colours than the printer has slots: each extra band of colours gets its OWN project filaments (band 1 = 5-8,
 * band 2 = 9-12; multiFilamentSettings makes them from the full colour list) and the filament-change G-code maps them back onto the
 * 4 slots. The pause lives in that change G-code: where a change crosses into a new band the printer first pulls the filament back
 * to the AMS (the profile's own end-of-print unload), then pauses (M400 U1), then the normal change loads and purges the new spool
 * from its slot. So whatever slot was loaded, the nozzle is empty at the pause and every slot of the new band is really loaded.
 * `pauses: [{ topZ }]` (6th argument `{ pauses }`) says where each band starts; an item's `filament` 1..4 is then lifted by 4 per band
 * its top reaches into. Rule checked (bandStarts): layers end at initial_layer_print_height, then every layer_height, so a pause sits
 * on such a top, above the first layer, not above the model top; rising order. The band starts one layer below its topZ.
 * No pauses: the file is byte-for-byte what it was.
 */
function bandStarts(pauses, settings, topOfModel) {
  const cfg = JSON.parse(settings), layer = +cfg.layer_height, first = +cfg.initial_layer_print_height;
  if (!(layer > 0) || !(first > 0)) throw new Error('pauses need layer_height and initial_layer_print_height in the project settings');
  if ((cfg.filament_colour || []).length <= 4) throw new Error('pauses need the swap settings: give multiFilamentSettings every colour of the card (more than 4), not just the first four');
  let prev = -Infinity;
  const tops = Array.from({ length: Math.round((topOfModel - first) / layer) + 1 }, (_, i) => +(first + i * layer).toFixed(4));
  return pauses.map(({ topZ }) => {
    if (typeof topZ !== 'number' || !isFinite(topZ)) throw new Error(`pause topZ must be a number in mm, got ${topZ}`);
    if (topZ <= first + 1e-6) throw new Error(`pause at ${topZ} mm is at or below the first layer (top ${first} mm): nothing has been printed yet to swap after`);
    if (topZ > topOfModel + 1e-6) throw new Error(`pause at ${topZ} mm is above the model top (${f(topOfModel)} mm): there is no layer there`);
    const k = (topZ - first) / layer;
    if (Math.abs(k - Math.round(k)) > 1e-6) throw new Error(`pause at ${topZ} mm is not on a layer boundary: layers end at ${first}, then every ${layer} mm (nearest: ${tops.reduce((a, t) => Math.abs(t - topZ) < Math.abs(a - topZ) ? t : a)} mm)`);
    if (topZ <= prev + 1e-6) throw new Error(`pauses must be in rising order, one per layer (${topZ} after ${prev})`);
    prev = topZ;
    return topZ - layer;
  });
}

/**
 * plates: [{ name, filament (1-based), items: [{ key, label, mesh, cx, cy, filament?, group? }] }] (an item's own filament wins) in bed coordinates.
 * Items of one plate sharing a `group` become ONE object whose parts (each on its own filament) sit at the group's first cx, cy;
 * the slicer then sees one object (separate overlapping objects fail its G-code conflict check). Writes one .3mf Bambu Studio opens as a project: every plate, each object on its plate's filament.
 */
export async function projectFile(JSZip, plates, settings, bed = 256, scale = 1, opts = {}) {
  const topOf = (m) => { let t = 0; for (let v = 2; v < m.verts.length; v += 3) t = Math.max(t, m.verts[v] * scale); return t; };
  const pauses = (Array.isArray(opts) ? opts : opts?.pauses) || [];
  const starts = pauses.length ? bandStarts(pauses, settings, Math.max(0, ...plates.flatMap((pl) => pl.items.map((it) => topOf(it.mesh))))) : [];
  const nFil = starts.length ? JSON.parse(settings).filament_colour.length : 0;

  const objects = [], groups = new Map(), objIndex = new Map(), items = [], perPlate = plates.map(() => []), instances = new Map();
  const cols = plateGrid(plates.length), stride = bed * 1.2;
  plates.forEach((pl, k) => {
    const ox = (k % cols) * stride, oy = -Math.floor(k / cols) * stride;
    for (const it of pl.items) {
      let fil = it.filament ?? pl.filament;
      if (starts.length) {   // lift into the band the part's top reaches
        fil += 4 * starts.filter((b) => b < topOf(it.mesh) - 1e-6).length;
        if (fil > nFil) throw new Error(`"${it.label}" needs filament ${fil} but the settings hold ${nFil} colours`);
      }
      const key = it.key + '|' + fil;
      // refuse anything off the plate in plain words (4 layered pieces side by side already ran off it: slicer error -52)
      const gx = it.group ? (groups.get(k + '|' + it.group)?.x ?? it.cx + ox) - ox : it.cx, gy = it.group ? (groups.get(k + '|' + it.group)?.y ?? it.cy + oy) - oy : it.cy;
      for (let v = 0; v < it.mesh.verts.length; v += 3) {
        const x = gx + it.mesh.verts[v] * scale, y = gy + it.mesh.verts[v + 1] * scale;
        if (x < 0 || x > bed || y < 0 || y > bed) throw new Error(`"${it.label}" does not fit on the ${bed} x ${bed} mm plate (it would reach x ${x.toFixed(0)}, y ${y.toFixed(0)} mm): too many pieces side by side; 3 layered pieces of 63 mm with 5 mm gaps fit, 4 do not.`);
      }
      if (it.group) {
        const gk = k + '|' + it.group, g = groups.get(gk) || { plate: k, label: it.group, parts: [], x: it.cx + ox, y: it.cy + oy };
        groups.set(gk, g);
        objects.push({ label: it.label, mesh: it.mesh, filament: fil, part: true });
        g.parts.push(objects.length);
        continue;
      }
      if (!objIndex.has(key)) { objIndex.set(key, objects.length + 1); objects.push({ label: it.label, mesh: it.mesh, filament: fil }); }
      const obj = objIndex.get(key), inst = instances.get(obj) || 0;
      instances.set(obj, inst + 1);
      items.push({ obj, x: it.cx + ox, y: it.cy + oy });
      perPlate[k].push({ obj, inst });
    }
  });
  [...groups.values()].forEach((g, j) => {   // composite objects: ids after the mesh objects
    g.id = objects.length + 1 + j;
    items.push({ obj: g.id, x: g.x, y: g.y });
    perPlate[g.plate].push({ obj: g.id, inst: 0 });
  });
  // The model is built as bytes, one object at a time: one string holding a big set's every vertex runs to
  // hundreds of MB (2 bytes a character, and each += copies it).
  const enc = new TextEncoder(), chunks = [enc.encode(MODEL_HEAD + '<metadata name="Application">BambuStudio-02.09.01.70</metadata>\n<resources>\n')];
  objects.forEach((o, i) => chunks.push(enc.encode(objectXml(i + 1, o.label, o.mesh))));
  for (const g of groups.values()) chunks.push(enc.encode(`<object id="${g.id}" name="${esc(g.label)}" type="model"><components>${g.parts.map((p) => `<component objectid="${p}"/>`).join('')}</components></object>\n`));
  chunks.push(enc.encode('</resources>\n<build>\n' + items.map((it) => `<item objectid="${it.obj}" transform="${f(scale)} 0 0 0 ${f(scale)} 0 0 0 ${f(scale)} ${f(it.x)} ${f(it.y)} 0"/>\n`).join('') + '</build>\n</model>\n'));
  const model = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0));
  chunks.reduce((at, c) => { model.set(c, at); return at + c.length; }, 0);
  let ms = '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n';
  objects.forEach((o, i) => {
    if (o.part) return;
    ms += `  <object id="${i + 1}">\n    <metadata key="name" value="${esc(o.label)}"/>\n    <metadata key="extruder" value="${o.filament}"/>\n  </object>\n`;
  });
  for (const g of groups.values()) {
    ms += `  <object id="${g.id}">\n    <metadata key="name" value="${esc(g.label)}"/>\n    <metadata key="extruder" value="1"/>\n`;
    for (const p of g.parts) ms += `    <part id="${p}" subtype="normal_part">\n      <metadata key="name" value="${esc(objects[p - 1].label)}"/>\n      <metadata key="extruder" value="${objects[p - 1].filament}"/>\n    </part>\n`;
    ms += '  </object>\n';
  }
  let ident = 100;
  plates.forEach((pl, k) => {
    ms += `  <plate>\n    <metadata key="plater_id" value="${k + 1}"/>\n    <metadata key="plater_name" value="${esc(pl.name)}"/>\n    <metadata key="locked" value="false"/>\n`;
    for (const p of perPlate[k]) ms += `    <model_instance>\n      <metadata key="object_id" value="${p.obj}"/>\n      <metadata key="instance_id" value="${p.inst}"/>\n      <metadata key="identify_id" value="${ident++}"/>\n    </model_instance>\n`;
    ms += '  </plate>\n';
  });
  ms += '</config>\n';
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/><Default Extension="config" ContentType="text/xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  z.file('3D/3dmodel.model', model);
  z.file('Metadata/project_settings.config', settings);
  z.file('Metadata/model_settings.config', ms);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
