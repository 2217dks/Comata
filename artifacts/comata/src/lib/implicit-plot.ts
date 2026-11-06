/** Bounded marching squares/tetrahedra for safe compiled zero-level equations.
 * Coordinates are mathematical x,y,z (renderers decide screen orientation).
 */
export type Vec = [number, number, number];
type Sample = { p: Vec; v: number };
type Field = (x: number, y: number, z: number) => number;
function sample(f: Field, p: Vec): Sample {
  let v = NaN;
  try { v = f(...p); } catch { /* domain hole */ }
  return { p, v: Number.isFinite(v) && Math.abs(v) < 1e12 ? v : NaN };
}
function crossing(a: Sample, b: Sample, f: Field): Vec | null {
  if (!Number.isFinite(a.v) || !Number.isFinite(b.v) || (a.v < 0) === (b.v < 0)) return null;
  const t = a.v / (a.v - b.v);
  const p = a.p.map((v, i) => v + t * (b.p[i] - v)) as Vec;
  // A sign change across an asymptote is not a root.
  const residual = sample(f, p).v;
  return Number.isFinite(residual) && Math.abs(residual) <= Math.max(1e-7, Math.max(Math.abs(a.v), Math.abs(b.v)) * 0.3) ? p : null;
}
export function contour2D(f: Field, box: { x: number; y: number; w: number; h: number }, columns: number, rows: number): [Vec, Vec][] {
  const at = (i: number, j: number) => sample(f, [box.x + i * box.w / columns, box.y + j * box.h / rows, 0]);
  let bottom = Array.from({ length: columns + 1 }, (_, i) => at(i, 0));
  const lines: [Vec, Vec][] = [];
  for (let j = 0; j < rows; j++) {
    const top = Array.from({ length: columns + 1 }, (_, i) => at(i, j + 1));
    for (let i = 0; i < columns; i++) {
      const corners = [bottom[i], bottom[i + 1], top[i + 1], top[i]];
      const edges = corners.map((c, k) => crossing(c, corners[(k + 1) % 4], f));
      const hits = edges.filter((p): p is Vec => p !== null);
      if (hits.length === 2) lines.push([hits[0], hits[1]]);
      else if (hits.length === 4) {
        const center = sample(f, [(corners[0].p[0] + corners[2].p[0]) / 2, (corners[0].p[1] + corners[2].p[1]) / 2, 0]).v;
        const same = (center < 0) === (corners[0].v < 0);
        lines.push(...(same ? [[hits[0], hits[1]], [hits[2], hits[3]]] : [[hits[0], hits[3]], [hits[1], hits[2]]]) as [Vec, Vec][]);
      }
    }
    bottom = top;
  }
  return lines;
}
export function implicitSurface(f: Field, radius = 4, n = 26): number[] {
  const width = n + 1;
  const grid: Sample[] = [];
  const index = (x: number, y: number, z: number) => x + width * (y + width * z);
  for (let z = 0; z <= n; z++) for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
    grid.push(sample(f, [x * 2 * radius / n - radius, y * 2 * radius / n - radius, z * 2 * radius / n - radius]));
  }
  const triangles: number[] = [];
  const tetrahedra = [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]];
  const emit = (a: Vec | null, b: Vec | null, c: Vec | null) => { if (a && b && c) triangles.push(...a, ...b, ...c); };
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const corners = [[x,y,z],[x+1,y,z],[x+1,y+1,z],[x,y+1,z],[x,y,z+1],[x+1,y,z+1],[x+1,y+1,z+1],[x,y+1,z+1]].map(([i,j,k]) => grid[index(i,j,k)]);
    if (corners.every(c => c.v >= 0) || corners.every(c => c.v < 0)) continue;
    for (const indices of tetrahedra) {
      const tetra = indices.map(i => corners[i]);
      if (tetra.some(c => !Number.isFinite(c.v))) continue;
      const inside = tetra.filter(c => c.v < 0), outside = tetra.filter(c => c.v >= 0);
      const edge = (a: Sample, b: Sample) => crossing(a, b, f);
      if (inside.length === 1) emit(...outside.map(b => edge(inside[0], b)) as [Vec | null, Vec | null, Vec | null]);
      else if (inside.length === 3) emit(...inside.map(a => edge(a, outside[0])) as [Vec | null, Vec | null, Vec | null]);
      else if (inside.length === 2) {
        const a = edge(inside[0], outside[0]), b = edge(inside[0], outside[1]), c = edge(inside[1], outside[0]), d = edge(inside[1], outside[1]);
        emit(a, b, c); emit(b, d, c);
      }
    }
  }
  return triangles;
}
