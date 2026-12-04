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
  return JSON.stringify(cfg, null, 4);
}

/**
 * plates: [{ name, filament (1-based), items: [{ key, label, mesh, cx, cy, filament?, group? }] }] (an item's own filament wins) in bed coordinates.
 * Items of one plate sharing a `group` become ONE object whose parts (each on its own filament) sit at the group's first cx, cy;
 * the slicer then sees one object (separate overlapping objects fail its G-code conflict check). Writes one .3mf Bambu Studio opens as a project: every plate, each object on its plate's filament.
 */
export async function projectFile(JSZip, plates, settings, bed = 256, scale = 1) {

  const objects = [], groups = new Map(), objIndex = new Map(), items = [], perPlate = plates.map(() => []), instances = new Map();
  const cols = plateGrid(plates.length), stride = bed * 1.2;
  plates.forEach((pl, k) => {
    const ox = (k % cols) * stride, oy = -Math.floor(k / cols) * stride;
    for (const it of pl.items) {
      const fil = it.filament ?? pl.filament, key = it.key + '|' + fil;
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
