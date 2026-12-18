// Shortest walking paths on a square grid around rectangular obstacles (8 directions, no corner cutting).
// Used by the current-room KPI (drawing px) and by placed-cabinet layouts (mm).

const SQRT2 = Math.SQRT2;

/** Shortest walking distance (in cells) from the source cells to every cell. */
export function distanceField(g, sources) {
  const n = g.cols * g.rows, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1);
  const heap = [];
  const push = (cell, d) => {
    heap.push([d, cell]);
    for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m;
      }
    }
    return top;
  };
  for (const s of sources) if (s >= 0 && !g.blocked[s] && dist[s] > 0) { dist[s] = 0; push(s, 0); }
  while (heap.length) {
    const [d, cell] = pop();
    if (d > dist[cell]) continue;
    const cx = cell % g.cols, cy = (cell - cx) / g.cols;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
      const next = y * g.cols + x;
      if (g.blocked[next]) continue;
      if (dx && dy && (g.blocked[cy * g.cols + x] || g.blocked[y * g.cols + cx])) continue;
      const nd = d + (dx && dy ? SQRT2 : 1);
      if (nd < dist[next]) { dist[next] = nd; prev[next] = cell; push(next, nd); }
    }
  }
  return { dist, prev };
}

/** Does the segment (x1, y1) → (x2, y2) cross the rectangle { x, y, width, height }? (Liang–Barsky) */
export function segmentHitsRect(x1, y1, x2, y2, r) {
  let t0 = 0, t1 = 1;
  const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - r.x], [dx, r.x + r.width - x1], [-dy, y1 - r.y], [dy, r.y + r.height - y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
}

/* --------------------------------------------------------------- mm grid for placed-cabinet layouts */

export const ROUTE_CELL_MM = 100;
export const DEFAULT_CLEARANCE_MM = 150;
const SIDES = ['N', 'S', 'E', 'W'];

/** Grid over the room (mm). Every rectangle is grown by the walking clearance; outside the room is not walkable. */
export function buildMmGrid(room, rects, clearanceMm = DEFAULT_CLEARANCE_MM, cellMm = ROUTE_CELL_MM) {
  const cols = Math.max(1, Math.ceil(room.widthMm / cellMm)), rows = Math.max(1, Math.ceil(room.depthMm / cellMm));
  const blocked = new Uint8Array(cols * rows);
  for (const r of rects) {
    const c0 = Math.max(0, Math.floor((r.x - clearanceMm) / cellMm)), c1 = Math.min(cols - 1, Math.floor((r.x + r.width + clearanceMm) / cellMm));
    const r0 = Math.max(0, Math.floor((r.y - clearanceMm) / cellMm)), r1 = Math.min(rows - 1, Math.floor((r.y + r.height + clearanceMm) / cellMm));
    for (let y = r0; y <= r1; y++) if (c1 >= c0) blocked.fill(1, y * cols + c0, y * cols + c1 + 1);
  }
  return { cols, rows, blocked, cellMm, clearanceMm };
}

export const cellAt = (g, x, y) => {
  const c = Math.floor(x / g.cellMm), r = Math.floor(y / g.cellMm);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
};
export const cellCentre = (g, cell) => ({ x: (cell % g.cols + 0.5) * g.cellMm, y: (Math.floor(cell / g.cols) + 0.5) * g.cellMm });

/** The free cell nearest to a point (searching outward up to `maxRing` cells), or -1. */
export function nearestFreeCell(g, x, y, maxRing = 15) {
  const c0 = Math.floor(x / g.cellMm), r0 = Math.floor(y / g.cellMm);
  for (let ring = 0; ring <= maxRing; ring++) {
    let best = -1, bestD = Infinity;
    for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      const c = c0 + dx, r = r0 + dy;
      if (c < 0 || r < 0 || c >= g.cols || r >= g.rows || g.blocked[r * g.cols + c]) continue;
      const d = Math.hypot(dx, dy);
      if (d < bestD) { bestD = d; best = r * g.cols + c; }
    }
    if (best >= 0) return best;
  }
  return -1;
}

/** Long sides first: N/S when the outline is wider than deep, E/W otherwise. */
export const longSides = (r) => (r.width >= r.height ? ['N', 'S'] : ['W', 'E']);

/** Point just outside the middle of one side of a rectangle, beyond the walking clearance. */
export function frontPoint(g, r, side) {
  const off = g.clearanceMm + g.cellMm * 0.6, cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  if (side === 'N') return { x: cx, y: r.y - off };
  if (side === 'S') return { x: cx, y: r.y + r.height + off };
  if (side === 'W') return { x: r.x - off, y: cy };
  return { x: r.x + r.width + off, y: cy };
}

/**
 * Cheapest reachable standing cell in front of a side (searching 2 cells around the front point). A cell seen from
 * the cabinet through a wall does not count, so a cabinet against a wall is never opened from the other side.
 */
function sideAccess(g, field, r, side, walls) {
  const p = frontPoint(g, r, side);
  const c0 = Math.floor(p.x / g.cellMm), r0 = Math.floor(p.y / g.cellMm);
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  let best = null;
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const x = c0 + dx, y = r0 + dy;
    if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
    const cell = y * g.cols + x;
    if (g.blocked[cell] || !Number.isFinite(field.dist[cell])) continue;
    const c = cellCentre(g, cell);
    if (walls.some((w) => segmentHitsRect(cx, cy, c.x, c.y, w))) continue;
    const d = field.dist[cell] + Math.hypot(dx, dy);
    if (!best || d < best.d) best = { cell, d, side };
  }
  return best;
}

/**
 * Where a placed cabinet is opened from: its fixed face, or for face 'auto' the long side (then a short side) with the
 * shortest walk. Returns { side, cell, d (cells) } or null when it cannot be reached.
 */
export function cabinetAccess(g, field, r, face, walls) {
  if (face && face !== 'auto') return sideAccess(g, field, r, face, walls);
  const pick = (sides) => sides.map((s) => sideAccess(g, field, r, s, walls)).filter(Boolean).sort((a, b) => a.d - b.d)[0] ?? null;
  return pick(longSides(r)) ?? pick(SIDES.filter((s) => !longSides(r).includes(s)));
}

/** Path of cell centres from the source to a cell, simplified to its corners (mm points). */
export function pathPoints(g, field, cell) {
  const pts = [];
  for (let c = cell; c >= 0; c = field.prev[c]) pts.push(cellCentre(g, c));
  pts.reverse();
  return pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const a = pts[i - 1], b = pts[i + 1];
    return Math.abs((p.x - a.x) * (b.y - p.y) - (p.y - a.y) * (b.x - p.x)) > 1e-6;
  });
}
