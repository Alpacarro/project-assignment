import { normCabinet, normDrawer, parseScope } from './scope.js';
import { halves, PX_PER_CM, DRAWING_WIDTH, DRAWING_HEIGHT } from './current-room.js';
import { freqScore } from './frequency.js';
import { familyKey } from './family.js';
import { caseDimensions, packageDimensionEvidence } from './cases.js';
import { sourceCabinet, SOURCE_CABINETS, physicalLevel } from './packed-shelves.js';
import { classifyItems, isLevelDrawer } from './classify.js';
import { landmarks, checkHandHeight, stairAllowed } from './ergonomics.js';
import { distanceField, segmentHitsRect } from './grid-route.js';
import { validateLayout, buildRoom, cabinetRect } from './room.js';

export { distanceField };

const rank = (names) => { const i = SOURCE_CABINETS.findIndex((s) => s.names === names); return i < 0 ? SOURCE_CABINETS.length : i; };

// Walking grid: 5 drawing px ≈ 7.6 cm per cell.
export const CELL_PX = 5;

/**
 * Room boundary from the PDF (drawing px). Everything outside the outer walls is blocked so a route cannot leave the
 * room. Outer walls are drawn as 15 cm double lines at x = 47–57 (left), 1374–1384 (right) and y = 1204–1214 (bottom).
 */
export const OUTSIDE = [
  { x: 0, y: 0, width: 57, height: DRAWING_HEIGHT },
  { x: 1374, y: 0, width: DRAWING_WIDTH - 1374, height: DRAWING_HEIGHT },
  { x: 0, y: 1204, width: DRAWING_WIDTH, height: DRAWING_HEIGHT - 1204 },
];
/**
 * Partition between the desk zone and the cabinet room: a 12 cm double line at y = 223–231. Its only opening is
 * x = 1165–1266 (≈ 1.5 m), at the top of the right-hand walkway, where the drawing shows a threshold line instead.
 */
export const TOP_PARTITION = [
  { x: 57, y: 223, width: 1108, height: 8 },
  { x: 1266, y: 223, width: 118, height: 8 },
];

export const isDesk = (c) => /desk/i.test(`${c.name} ${c.notes}`);

/** Blocked cells: walls and every outline (any category), grown by the walking clearance. */
export function buildGrid(map, { clearancePx = 10, topPartition = true } = {}) {
  const cols = Math.ceil(DRAWING_WIDTH / CELL_PX), rows = Math.ceil(DRAWING_HEIGHT / CELL_PX);
  const blocked = new Uint8Array(cols * rows);
  const mark = (r, grow) => {
    const c0 = Math.max(0, Math.floor((r.x - grow) / CELL_PX)), c1 = Math.min(cols - 1, Math.floor((r.x + r.width + grow) / CELL_PX));
    const r0 = Math.max(0, Math.floor((r.y - grow) / CELL_PX)), r1 = Math.min(rows - 1, Math.floor((r.y + r.height + grow) / CELL_PX));
    for (let y = r0; y <= r1; y++) blocked.fill(1, y * cols + c0, y * cols + c1 + 1);
  };
  for (const r of [...OUTSIDE, ...(topPartition ? TOP_PARTITION : [])]) mark(r, clearancePx);
  for (const c of map.cabinets) mark(c, clearancePx);
  return { cols, rows, blocked, clearancePx };
}

const cellOf = (g, x, y) => {
  const c = Math.floor(x / CELL_PX), r = Math.floor(y / CELL_PX);
  return c < 0 || r < 0 || c >= g.cols || r >= g.rows ? -1 : r * g.cols + c;
};
const centre = (g, cell) => ({ x: (cell % g.cols + 0.5) * CELL_PX, y: (Math.floor(cell / g.cols) + 0.5) * CELL_PX });

/** Free cells around an outline (where a person stands next to it), within `reachPx` of its edge. */
export function standCells(g, r, reachPx = g.clearancePx + 2 * CELL_PX) {
  const out = [];
  for (let y = r.y - reachPx; y <= r.y + r.height + reachPx; y += CELL_PX) {
    for (let x = r.x - reachPx; x <= r.x + r.width + reachPx; x += CELL_PX) {
      const cell = cellOf(g, x, y);
      if (cell >= 0 && !g.blocked[cell]) out.push(cell);
    }
  }
  return [...new Set(out)];
}

/**
 * Cells in front of an outline part: the middle of each long side (short sides as a fallback), just outside the
 * clearance. A cabinet is opened from whichever side is reachable with the shortest walk.
 */
export function accessCells(g, part) {
  const off = g.clearancePx + CELL_PX * 0.6, cx = part.x + part.width / 2, cy = part.y + part.height / 2;
  const wide = part.width >= part.height;
  const long = wide ? [[cx, part.y - off], [cx, part.y + part.height + off]] : [[part.x - off, cy], [part.x + part.width + off, cy]];
  const short = wide ? [[part.x - off, cy], [part.x + part.width + off, cy]] : [[cx, part.y - off], [cx, part.y + part.height + off]];
  const cells = (pts) => pts.map(([x, y]) => cellOf(g, x, y)).filter((c) => c >= 0);
  return { long: cells(long), short: cells(short) };
}

/** Cheapest reachable cell among candidates (searching 2 cells around each), never through a wall from the part. */
function bestCell(g, field, candidates, part, walls) {
  let best = null;
  const px = part.x + part.width / 2, py = part.y + part.height / 2;
  for (const cand of candidates) {
    const cx = cand % g.cols, cy = Math.floor(cand / g.cols);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= g.cols || y >= g.rows) continue;
      const cell = y * g.cols + x;
      if (g.blocked[cell] || !Number.isFinite(field.dist[cell])) continue;
      const c = centre(g, cell);
      if (walls.some((w) => segmentHitsRect(px, py, c.x, c.y, w))) continue;
      const d = field.dist[cell] + Math.hypot(dx, dy);
      if (!best || d < best.d) best = { cell, d };
    }
  }
  return best;
}

/** Walking path (drawing px points) from the desk side to a cell. */
export function pathTo(g, field, cell) {
  const pts = [];
  for (let c = cell; c >= 0; c = field.prev[c]) pts.push(centre(g, c));
  return pts.reverse();
}

export const cellsToMetres = (cells) => (cells * CELL_PX) / PX_PER_CM / 100;

/**
 * Hardware Map cabinets on the map with their physical part (a half of a double outline) and one-way walking
 * distance from the desks. deskMode: 'nearest' | 'average' | a desk index (0 = leftmost desk).
 */
export function routeCabinets(map, { clearancePx = 10, topPartition = true, deskMode = 'nearest' } = {}) {
  const g = buildGrid(map, { clearancePx, topPartition });
  const desks = map.cabinets.filter(isDesk).sort((a, b) => a.x - b.x);
  if (!desks.length) throw new Error('No work desk on the map. Write “work desk” in the name or notes of the desk outlines.');
  const fields = desks.map((d) => distanceField(g, standCells(g, d)));
  const walls = [...OUTSIDE, ...(topPartition ? TOP_PARTITION : [])];
  const cabinets = [];
  for (const o of map.cabinets) {
    if (o.kind !== 'ws') continue;
    const names = (o.double ? [o.name, o.name2] : [o.name]).map(normCabinet);
    const parts = o.double ? halves(o) : [o];
    names.forEach((name, k) => {
      if (!name) return;
      const part = parts[k], { long, short } = accessCells(g, part);
      const perDesk = fields.map((f) => bestCell(g, f, long, part, walls) ?? bestCell(g, f, short, part, walls));
      const reachable = perDesk.map((b, i) => ({ i, b })).filter((x) => x.b);
      let chosen = null, oneWayM = null;
      if (reachable.length) {
        if (deskMode === 'average' && reachable.length === perDesk.length) {
          oneWayM = reachable.reduce((n, x) => n + cellsToMetres(x.b.d), 0) / reachable.length;
          chosen = reachable.reduce((a, b) => (b.b.d < a.b.d ? b : a));
        } else {
          const pool = typeof deskMode === 'number' ? reachable.filter((x) => x.i === deskMode) : reachable;
          chosen = (pool.length ? pool : reachable).reduce((a, b) => (b.b.d < a.b.d ? b : a));
          oneWayM = cellsToMetres(chosen.b.d);
        }
      }
      cabinets.push({ name, outlineId: o.id, part, double: !!o.double, oneWayM, desk: chosen?.i ?? null, cell: chosen?.b.cell ?? null,
        footprintCm2: (part.width / PX_PER_CM) * (part.height / PX_PER_CM) });
    });
  }
  return { grid: g, desks, fields, cabinets };
}

/**
 * The same cabinet list from a planner room layout (mm) instead of the current-room map: every named cabinet of the
 * layout (placed cabinets and mobile/static blocks) with its walk from the layout's start point and, in a mobile
 * block, the carriages moved to open its aisle from the parked position.
 */
export function routeLayout(layout, cfg) {
  const valid = validateLayout(layout);
  if (!valid.layout) throw new Error(`The project layout is not valid: ${valid.errors.join(' ')}`);
  const room = buildRoom(valid.layout, cfg);
  const cabinets = room.cabinets.map((c) => {
    const r = cabinetRect(room, c, c.block ? room.blockById.get(c.block).parkedAisle : undefined);
    const part = { x: r.x0, y: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 };
    return { name: normCabinet(c.id), outlineId: c.placedId ?? `${c.block}:${c.rack}:${c.pos}`, part, double: false, oneWayM: c.walkM, moves: c.moves ?? 0,
      desk: 0, cell: null, path: c.route ?? null, mobile: c.kind === 'mobile', footprintCm2: (part.width / 10) * (part.height / 10) };
  });
  for (const name of room.unreachable) cabinets.push({ name: normCabinet(name), oneWayM: null, moves: 0, part: null, footprintCm2: 0 });
  return { layout: valid.layout, room, desks: [valid.layout.exit], cabinets };
}

/**
 * Shelf levels of the existing cabinets (current HWC room only). WS cabinets are numbered from the top (level 1 is the
 * top shelf, higher numbers lower down); J/K/L/O from the bottom, with a level 0. Assumed evenly spaced from the bottom
 * shelf to the cabinet top; edit on the KPI page when measured.
 */
export const CURRENT_LEVELS = [
  { names: 'J, K, L, O', first: 0, levels: 9, bottomMm: 100, fromTop: false },
  { names: 'WS49–64, WS69–74', first: 1, levels: 8, bottomMm: 100, fromTop: true },
  { names: 'WS65–68', first: 1, levels: 8, bottomMm: 100, fromTop: true },
  { names: 'WS1–48', first: 1, levels: 7, bottomMm: 100, fromTop: true },
];

/** Position of a recorded level counted from the bottom shelf (0 = lowest), clamped to the cabinet's levels. */
export function levelIndex(lv, level) {
  const k = level - lv.first;
  return Math.min(Math.max(lv.fromTop ? lv.levels - 1 - k : k, 0), lv.levels - 1);
}

/** Handling allowance above the tallest box of a level, as for the new-room shelves. */
export const OPENING_ALLOWANCE_MM = 50;

/**
 * Shelf levels of each existing cabinet built from the floor up with the hardware recorded on them. WS cabinets
 * (numbered from the top) have their biggest recorded level number on the lowest shelf, then the next numbers upwards
 * to level 1; J/K/L/O start with their lowest level (0). Each level's opening = its tallest measured box + the
 * allowance, rounded up to 10 mm; a level with no measured box, or with hardware of unknown size, gets at least the
 * evenly spaced default. entries: [{ cab, dr, heightMm (null = size unknown) }], all hardware stored in the cabinets.
 * Returns Map(cabinet → { names, heightMm, levels: Map(level → { surfaceMm, openingMm, tallestMm }), topMm, overMm }).
 */
export function buildLevelGeometry(entries, levels = CURRENT_LEVELS, allowanceMm = OPENING_ALLOWANCE_MM) {
  const perCab = new Map();
  for (const e of entries) {
    const cab = normCabinet(e.cab), d = normDrawer(e.dr);
    if (!cab || !isLevelDrawer(d)) continue;
    if (!perCab.has(cab)) perCab.set(cab, new Map());
    const lvl = Number(physicalLevel(d)), m = perCab.get(cab);
    const x = m.get(lvl) ?? { tallestMm: 0, unknown: 0 };
    if (e.heightMm > 0) x.tallestMm = Math.max(x.tallestMm, e.heightMm); else x.unknown++;
    m.set(lvl, x);
  }
  const out = new Map();
  for (const [cab, rec] of perCab) {
    const src = sourceCabinet(cab), lv = src && levels.find((l) => l.names === src.names);
    if (!lv) continue;
    const defaultMm = (src.heightMm - lv.bottomMm) / lv.levels;
    const recorded = [...rec.keys()].filter((l) => l >= lv.first);
    const last = recorded.length ? Math.max(...recorded) : lv.first + lv.levels - 1;
    const order = [];
    for (let l = lv.first; l <= last; l++) order.push(l);
    if (lv.fromTop) order.reverse();
    const geo = new Map();
    let surface = lv.bottomMm;
    for (const l of order) {
      const x = rec.get(l);
      const fit = x?.tallestMm ? Math.ceil((x.tallestMm + allowanceMm) / 10) * 10 : 0;
      const openingMm = !x || x.unknown || !fit ? Math.max(fit, defaultMm) : fit;
      geo.set(l, { surfaceMm: surface, openingMm, tallestMm: x?.tallestMm || null });
      surface += openingMm;
    }
    out.set(cab, { names: src.names, heightMm: src.heightMm, levels: geo, topMm: surface, overMm: Math.max(0, surface - src.heightMm) });
  }
  return out;
}

/**
 * Shelf surface height and opening (mm) of a recorded level, or null if the cabinet or level is unknown. With a
 * geometry from buildLevelGeometry the level comes from it; otherwise levels are evenly spaced.
 */
export function levelHeight(cabinet, drawer, levels = CURRENT_LEVELS, geometry = null) {
  const src = sourceCabinet(cabinet);
  const d = normDrawer(drawer);
  if (!src || !isLevelDrawer(d)) return null;
  const level = Number(physicalLevel(d));
  const g = geometry?.get(normCabinet(cabinet))?.levels.get(level);
  if (g) return { surfaceMm: g.surfaceMm, pitchMm: g.openingMm, level, names: src.names };
  const lv = levels.find((l) => l.names === src.names);
  if (!lv) return null;
  const pitchMm = (src.heightMm - lv.bottomMm) / lv.levels;
  const surfaceMm = lv.bottomMm + levelIndex(lv, level) * pitchMm;
  return { surfaceMm, pitchMm, level, names: src.names };
}

/**
 * Same rule as the new-room shelves: floor if the hand height passes the class zone and NIOSH; the step when the
 * shelf is only too high and the class may use the step; otherwise lift assist. Hand height = shelf + grip height,
 * capped by the shelf spacing.
 */
export function levelAccess(shelf, cls, cfg, lm = landmarks(cfg.operator)) {
  const V = (shelf.surfaceMm + Math.min(cfg.classes[cls].gripMm, shelf.pitchMm)) / 10;
  const floor = checkHandHeight(V, cls, cfg, lm);
  if (floor.ok) return { tier: 0, V, chk: floor };
  if (floor.Vr > floor.hi + 1e-9 && stairAllowed(cls, cfg)) {
    const step = checkHandHeight(V, cls, cfg, lm, cfg.stair.stepCm);
    if (step.ok) return { tier: 1, V, chk: step };
  }
  return { tier: 2, V, chk: floor };
}

/**
 * Current-room KPIs: every active hardware in the project scope stays at its recorded cabinet; each retrieval and
 * each return is a desk → cabinet → desk trip.
 *   retrieval t = 2 d / v + pick time + height time       return t = 2 d / v + put-back time + height time
 *   height time = vertical s/cm × |hand height − elbow height| + step time (shelf above reach) or lift-assist time
 * weighted by the retrieval score f of each barcode (same window as the planner projects). Height time is 0 when
 * cfg.currentRoom.heightRules is false or the shelf level is unknown.
 */
export function currentRoomKpis({ map, items, caseData = null, cfg, scope, route }) {
  const scopeTest = parseScope(scope).test;
  const excluded = new Set((cfg.statusExclude ?? []).map((s) => String(s).toUpperCase()));
  const walk = cfg.access.walkSpeedMps, pick = cfg.access.pickSec ?? 0, putBack = cfg.access.returnSec ?? pick;
  const moveSecEach = cfg.access.carriageMoveSec ?? 0;
  const heightRules = cfg.currentRoom?.heightRules !== false;
  const levels = cfg.currentRoom?.levels ?? CURRENT_LEVELS;
  const lm = heightRules ? landmarks(cfg.operator) : null;
  const vertical = cfg.access.verticalSecPerCm ?? 0;
  const penalty = [0, cfg.stair?.enabled ? cfg.stair.penaltySec : 0, cfg.fitAll?.assistSec ?? 0];
  const clsOf = heightRules ? new Map(classifyItems(items, cfg.classify).result.map((r, i) => [items[i], r.cls])) : null;
  const byName = new Map(route.cabinets.map((c) => [c.name, c]));
  const inScope = items.filter((it) => scopeTest(it.cab));
  const active = inScope.filter((it) => !excluded.has(String(it.status).toUpperCase()));
  const stats = new Map(route.cabinets.map((c) => [c.name, { ...c, items: 0, retrievals: 0, retrievalSec: 0, returnSec: 0, boxMm3: 0, packages: new Set(),
    stairRetrievals: 0, assistRetrievals: 0 }]));
  const pkgOf = new Map();
  const cases = new Map((caseData?.cases ?? []).map((c) => [c.id, c]));
  for (const p of caseData?.packages ?? []) for (const m of p.members) pkgOf.set(String(m.barcode).trim().toUpperCase(), p);
  // Shelf levels built from the floor up with the tallest measured box of each level (all hardware in the cabinets).
  const boxHeight = (it) => {
    const p = pkgOf.get(String(it.b).trim().toUpperCase());
    if (!p || p.assumed === 'small-shelf average size') return null;
    const dims = packageDimensionEvidence(p, cases.get(p.caseId)).dims ?? caseDimensions(cases.get(p.caseId));
    return dims ? dims[2] : null;
  };
  const geometry = heightRules && cfg.currentRoom?.fitLevels !== false
    ? buildLevelGeometry(inScope.map((it) => ({ cab: it.cab, dr: it.dr, heightMm: boxHeight(it) })), levels) : null;
  let located = 0, unreachable = 0, fSum = 0, retSum = 0, backSum = 0, distSum = 0, matched = 0, movesSum = 0;
  let heightSum = 0, levelKnownF = 0, noLevel = 0;
  const tierItems = [0, 0, 0], tierF = [0, 0, 0], byLevel = new Map();
  const notMapped = new Map(), families = new Map();
  for (const it of active) {
    const cab = byName.get(normCabinet(it.cab));
    if (!cab) { notMapped.set(normCabinet(it.cab) || '(no cabinet)', (notMapped.get(normCabinet(it.cab) || '(no cabinet)') ?? 0) + 1); continue; }
    if (cab.oneWayM == null) { unreachable++; continue; }
    located++;
    const f = freqScore(it.r, cfg.frequency?.window);
    // Walk there and back, plus opening the aisle of a mobile cabinet (layout routes only).
    const walkSec = (2 * cab.oneWayM) / walk + (cab.moves ?? 0) * moveSecEach;
    const s = stats.get(cab.name);
    let heightSec = 0;
    if (heightRules) {
      const shelf = levelHeight(it.cab, it.dr, levels, geometry);
      if (shelf) {
        const acc = levelAccess(shelf, clsOf.get(it), cfg, lm);
        heightSec = vertical * Math.abs(acc.V - lm.elbow) + penalty[acc.tier];
        tierItems[acc.tier]++; tierF[acc.tier] += f; levelKnownF += f;
        if (acc.tier === 1) s.stairRetrievals += f;
        if (acc.tier === 2) s.assistRetrievals += f;
        const lk = `${shelf.names}|${shelf.level}`;
        if (!byLevel.has(lk)) byLevel.set(lk, { names: shelf.names, level: shelf.level, surfaceMm: shelf.surfaceMm, minSurfaceMm: Infinity, maxSurfaceMm: -Infinity, items: [0, 0, 0], retrievals: [0, 0, 0], minV: Infinity, maxV: -Infinity });
        const L = byLevel.get(lk);
        L.minSurfaceMm = Math.min(L.minSurfaceMm, shelf.surfaceMm); L.maxSurfaceMm = Math.max(L.maxSurfaceMm, shelf.surfaceMm);
        L.items[acc.tier]++; L.retrievals[acc.tier] += f; L.minV = Math.min(L.minV, acc.V); L.maxV = Math.max(L.maxV, acc.V);
      } else noLevel++;
    }
    s.items++; s.retrievals += f; s.retrievalSec += f * (walkSec + pick + heightSec); s.returnSec += f * (walkSec + putBack + heightSec);
    fSum += f; retSum += f * (walkSec + pick + heightSec); backSum += f * (walkSec + putBack + heightSec); distSum += f * 2 * cab.oneWayM;
    movesSum += f * (cab.moves ?? 0);
    heightSum += f * heightSec;
    const p = pkgOf.get(String(it.b).trim().toUpperCase());
    if (p) {
      const dims = packageDimensionEvidence(p, cases.get(p.caseId)).dims ?? caseDimensions(cases.get(p.caseId));
      if (dims) { matched++; if (!s.packages.has(p.id)) { s.packages.add(p.id); s.boxMm3 += dims[0] * dims[1] * dims[2]; } }
    }
    const fam = familyKey(it.name);
    if (!families.has(fam)) families.set(fam, new Set());
    families.get(fam).add(cab.name);
  }
  const heightMm = cfg.currentRoom?.cabinetHeightMm ?? 2000;
  const cabinets = [...stats.values()].map((s) => {
    const src = sourceCabinet(s.name);
    return { ...s, packages: s.packages.size, dims: src ? [src.widthMm, src.depthMm, src.heightMm] : null,
      stairShare: s.retrievals ? s.stairRetrievals / s.retrievals : 0, assistShare: s.retrievals ? s.assistRetrievals / s.retrievals : 0,
      volumeMm3: src ? src.widthMm * src.depthMm * src.heightMm : s.footprintCm2 * 100 * heightMm,
      roundTripSec: s.oneWayM == null ? null : (2 * s.oneWayM) / walk + (s.moves ?? 0) * moveSecEach + pick,
      meanRetrievalSec: s.retrievals ? s.retrievalSec / s.retrievals : s.oneWayM == null ? null : (2 * s.oneWayM) / walk + (s.moves ?? 0) * moveSecEach + pick };
  });
  const used = cabinets.filter((c) => c.items);
  const volume = cabinets.reduce((n, c) => n + c.volumeMm3, 0), usedVolume = used.reduce((n, c) => n + c.volumeMm3, 0);
  const boxes = cabinets.reduce((n, c) => n + c.boxMm3, 0);
  const groups = new Map();
  for (const c of cabinets) {
    const src = sourceCabinet(c.name), key = src?.names ?? 'Drawing footprint × assumed height';
    if (!groups.has(key)) groups.set(key, { names: key, dims: c.dims, count: 0, volumeMm3: 0, boxMm3: 0 });
    const g = groups.get(key);
    g.count++; g.volumeMm3 += c.volumeMm3; g.boxMm3 += c.boxMm3;
  }
  // Family cohesion like the planner: families with at least two located barcodes, and how many cabinets each spans.
  const famItems = new Map();
  for (const it of active) { const cab = byName.get(normCabinet(it.cab)); if (cab?.oneWayM != null) { const k = familyKey(it.name); famItems.set(k, (famItems.get(k) ?? 0) + 1); } }
  const families2 = [...families].filter(([k]) => famItems.get(k) >= 2);
  return {
    totals: { inScope: inScope.length, active: active.length, located, unreachable, notMapped: [...notMapped].sort((a, b) => b[1] - a[1]),
      coverage: active.length ? located / active.length : null },
    time: {
      retrievalsPerYear: fSum,
      retrievalSec: fSum ? retSum / fSum : 0, returnSec: fSum ? backSum / fSum : 0,
      retrievalHoursPerYear: retSum / 3600, returnHoursPerYear: backSum / 3600, totalHoursPerYear: (retSum + backSum) / 3600,
      metresPerRetrieval: fSum ? distSum / fSum : 0, walkKmPerYear: (2 * distSum) / 1000,
      heightSecPerRetrieval: fSum ? heightSum / fSum : 0,
      carriageMovesPerRetrieval: fSum ? movesSum / fSum : 0, carriageMovesPerYear: 2 * movesSum,
    },
    height: { enabled: heightRules, statureCm: lm?.stature ?? null, elbowCm: lm?.elbow ?? null, reachCm: lm?.reach ?? null, noLevel, levelKnownShare: fSum ? levelKnownF / fSum : 0,
      fitted: geometry ? { cabinets: geometry.size, over: [...geometry.values()].filter((g) => g.overMm > 0).length,
        maxOverMm: Math.max(0, ...[...geometry.values()].map((g) => g.overMm)), allowanceMm: OPENING_ALLOWANCE_MM,
        overCabinets: [...geometry].filter(([, g]) => g.overMm > 0).map(([name, g]) => ({ name, overMm: g.overMm })) } : null,
      floorItems: tierItems[0], stairItems: tierItems[1], assistItems: tierItems[2],
      stairShare: fSum ? tierF[1] / fSum : 0, assistShare: fSum ? tierF[2] / fSum : 0,
      stairRetrievalsPerYear: tierF[1], assistRetrievalsPerYear: tierF[2], penalty, vertical,
      levels: [...byLevel.values()].sort((a, b) => rank(a.names) - rank(b.names) || a.level - b.level) },
    space: { cabinetsMapped: cabinets.length, cabinetsUsed: used.length, volumeMm3: volume, usedVolumeMm3: usedVolume, boxMm3: boxes,
      boxesVsUsed: usedVolume ? boxes / usedVolume : null, matchedItems: matched, matchedShare: located ? matched / located : null, heightMm,
      supplied: cabinets.filter((c) => c.dims).length,
      groups: [...groups.values()].sort((a, b) => rank(a.names) - rank(b.names)) },
    family: { families: families2.length, meanCabinetsPerFamily: families2.length ? families2.reduce((n, [, s]) => n + s.size, 0) / families2.length : 0,
      oneCabinet: families2.length ? families2.filter(([, s]) => s.size === 1).length / families2.length : 0 },
    cabinets: cabinets.sort((a, b) => b.retrievals - a.retrievals || a.name.localeCompare(b.name, undefined, { numeric: true })),
    params: { walk, pick, putBack, carriageMoveSec: moveSecEach },
  };
}
