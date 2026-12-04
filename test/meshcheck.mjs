// Mesh helpers for tests. mesh = { verts: flat [x,y,z,...] mm, tris: flat indices }.
// Closed = every directed edge a->b appears once and b->a appears once (so every edge has exactly two
// triangles, consistently oriented). Vertices are compared by index, so a mesh must share vertices.
export function isClosed(mesh) {
  const t = mesh.tris, dir = new Map();
  if (!t.length || t.length % 3) return false;
  for (let i = 0; i < t.length; i += 3) for (let e = 0; e < 3; e++) {
    const a = t[i + e], b = t[i + (e + 1) % 3];
    if (a === b) return false;
    const k = a + ',' + b; dir.set(k, (dir.get(k) || 0) + 1);
  }
  for (const [k, n] of dir) { const [a, b] = k.split(','); if (n !== 1 || dir.get(b + ',' + a) !== 1) return false; }
  return true;
}
// signed volume in mm3 (positive when triangles face outward)
export function volume(mesh) {
  const v = mesh.verts, t = mesh.tris; let s = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    s += v[a] * (v[b + 1] * v[c + 2] - v[b + 2] * v[c + 1]) - v[a + 1] * (v[b] * v[c + 2] - v[b + 2] * v[c]) + v[a + 2] * (v[b] * v[c + 1] - v[b + 1] * v[c]);
  }
  return s / 6;
}
export function bbox(mesh) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], v = mesh.verts;
  for (let i = 0; i < v.length; i += 3) for (let a = 0; a < 3; a++) { min[a] = Math.min(min[a], v[i + a]); max[a] = Math.max(max[a], v[i + a]); }
  return { min, max, size: max.map((m, a) => m - min[a]) };
}
