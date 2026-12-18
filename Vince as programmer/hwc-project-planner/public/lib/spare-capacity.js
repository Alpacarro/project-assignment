import { caseDimensions, caseDetailedCategory, heightCategoryCode, heightCategoryLabel, heightCategoryRank } from './cases.js';
import { trayRole } from './packed-shelves.js';
import { landmarks } from './ergonomics.js';
import { CATEGORY_REACH, OPENING_ALLOWANCE_MM, opening, fitsTrayType, placeInTray, shelfAccess, floorInterval, bestSpot, occupy } from './matched-pack.js';

const EPS = 1e-8;
const MAX_STEPS = 100000;
export const SPARE_POLICIES = ['frequency', 'family', 'space'];
export const SPARE_MODES = ['niosh', 'space'];

/**
 * One new box of case type `c`, prepared like buildMatchedModel prepares a matched unit: D cases stand on their narrow
 * side, small cases go into tray boxes, cylinders stack / stand in rows when enabled, outer tray cases face the aisle.
 */
export function newBoxOf(c, M, cfg) {
  const raw = caseDimensions(c);
  if (!raw) return null;
  const cat = M.caseCats.categorize(c);
  const role = trayRole(c);
  const dc = cfg.dCases ?? {};
  const isD = cat === 'D';
  let dims = raw.slice();
  if (isD && dc.stand !== false) {
    const s = [...dims].sort((a, b) => a - b);
    dims = [s[0], s[2], s[1]];
  }
  const dInTray = isD && dc.intoTrays !== false && M.trayTypes.some((T) => fitsTrayType(dims, T));
  const inTray = M.trayTypes.length > 0 && role !== 'outer tray' && (cat === 'S' || role === 'small tray content' || dInTray);
  const litres = (dims[0] * dims[1] * dims[2]) / 1e6;
  let cls = cat === 'C' ? (litres < M.caseCats.smallMaxL ? 'T' : 'M') : CATEGORY_REACH[cat] ?? 'M';
  const caseKg = M.weight.caseMedian.get(c.id);
  const kg = caseKg ? caseKg.kg : M.weight.kgPerLitre ? litres * M.weight.kgPerLitre : cfg.classes[cls].maxKg;
  let fixed = false, rows = false;
  if (role === 'outer tray') {
    cls = cfg.trays?.reachClass ?? 'T';
    fixed = true;
    dims = [Math.min(dims[0], dims[1]), Math.max(dims[0], dims[1]), dims[2]];
  } else if (isD && !inTray) {
    fixed = true;
    rows = dc.twoRows !== false;
  } else if (cat === 'C') rows = !!cfg.planning.cylinderRows;
  const fo = cfg.floorOnly ?? {};
  const names = new Set((fo.caseNames ?? []).map((n) => String(n).trim().toLowerCase()));
  const box = { caseId: c.id, name: c.name, dims, kg, cls, cat, inTray, fixed, rows, stack: !inTray && cat === 'C' && !!cfg.planning.cylinderStack,
    lowOnly: !inTray && role !== 'outer tray' && (names.has(String(c.name ?? '').trim().toLowerCase()) || (fo.classes ?? []).includes(cls)) };
  const { widthMm: W, depthMm: D, heightMm: Z, plinthMm: z0 } = cfg.cabinet;
  if (!inTray) {
    const [a, b] = dims;
    if (!((a <= W + EPS && b <= D + EPS) || (b <= W + EPS && a <= D + EPS))) box.blocked = 'Base does not fit the cabinet.';
    else if (z0 + Math.max(opening(dims[2]), M.minOpening.mm) > Z) box.blocked = 'Too tall for the cabinet.';
  } else if (!M.trayTypes.some((T) => fitsTrayType(dims, T))) box.blocked = 'Does not fit any tray box.';
  return box;
}

const cloneTray = (t) => ({ type: t.type, usedH: t.usedH, contents: [], layers: t.layers.map((L) => ({ ...L, free: L.free.map((r) => ({ ...r })) })) });

/** How many copies of `dims` still go into tray `t` (the tray is changed). */
function fillTray(t, dims, stack) {
  let n = 0;
  while (n < MAX_STEPS && placeInTray(t, { dims }, stack)) n++;
  return n;
}

/** Tray type holding the most copies of a small case per litre of tray, and how many it holds. */
function bestTray(dims, M, stack) {
  let best = null;
  for (const T of M.trayTypes) {
    if (!fitsTrayType(dims, T)) continue;
    const n = fillTray({ type: T, layers: [], usedH: 0, contents: [] }, dims, stack);
    if (n && (!best || T.vol / n < best.T.vol / best.n)) best = { T, n };
  }
  return best;
}

/**
 * Spare capacity of one plan result for one new box: how many such boxes still fit, assuming only this kind arrives.
 * `niosh`: every new box passes the reach zone and NIOSH lifting index from the floor or the step (staircase classes),
 * low-level-only boxes use only the lowest shelf levels, as in the plan. Without it only the physical space counts.
 * Places counted: gaps on used shelves (and room left in their tray boxes), new shelves above the top shelf of used
 * cabinets, and empty cabinets. The current plan is not changed.
 */
export function spareFor(R, box, { cfg, M, room, niosh }) {
  const out = { gaps: 0, newShelves: 0, emptyCabinets: 0, total: 0 };
  if (!box || box.blocked) return out;
  const { widthMm: W, heightMm: Z, plinthMm: z0, shelfMm: t } = cfg.cabinet;
  const lm = landmarks(cfg.operator);
  const frontOnly = !cfg.planning.allowBehind;
  const minOpen = M.minOpening.mm;
  const levels = Math.max(1, Math.floor(cfg.floorOnly?.levels ?? 1));
  const stackInTray = cfg.planning.stackInTray !== false;
  const ivCache = new Map();

  // A storage position: a tray box full of the new case, a cylinder stack, or one box.
  let pos;
  if (box.inTray) {
    const tray = bestTray(box.dims, M, stackInTray);
    if (!tray) return out;
    const { T, n } = tray;
    pos = { dims: [T.short, T.long, T.h], fixed: true, rows: false, layers: () => 1, per: () => n,
      boxes: () => [{ cls: T.reach, h: T.h, kg: n * box.kg }], lowOnly: false };
  } else if (box.stack) {
    const h = box.dims[2], lim = cfg.stacking;
    const stackLimitMm = Z - z0 - OPENING_ALLOWANCE_MM - 10;
    const maxLayers = Math.max(1, Math.min(Math.floor(lim.maxLayers), Math.floor((lim.maxHeightMm + EPS) / h),
      Math.floor((stackLimitMm + EPS) / h), box.kg > 0 ? Math.floor((lim.maxKg + EPS) / box.kg) : Infinity));
    pos = { dims: box.dims, fixed: false, rows: box.rows, maxLayers, layers: (clearMm) => {
      for (let k = maxLayers; k >= 1; k--) if (opening(k * h) <= clearMm + EPS) return k;
      return 0;
    }, per: (k) => k, boxes: (k) => [{ cls: box.cls, h: k * h, kg: box.kg }, { cls: box.cls, h, kg: box.kg }], lowOnly: false };
  } else {
    pos = { dims: box.dims, fixed: box.fixed, rows: box.rows, layers: (clearMm) => (opening(box.dims[2]) <= clearMm + EPS ? 1 : 0),
      per: () => 1, boxes: () => [{ cls: box.cls, h: box.dims[2], kg: box.kg }], lowOnly: box.lowOnly };
  }
  // First-levels-only boxes in the plan: listed names / classes, and (with nioshFail) boxes that fail at every height.
  if (niosh && !box.inTray && !box.stack && !pos.lowOnly && cfg.floorOnly?.nioshFail && !floorInterval(pos.boxes(1)[0], cfg, lm, ivCache)) {
    pos.lowOnly = true;
  }
  const lowOnly = niosh && pos.lowOnly;
  const reachable = (k, z) => (shelfAccess(pos.boxes(k), z, cfg, lm)?.tier ?? 9) <= 1;
  const single = frontOnly && !pos.rows;
  const countSpots = (free) => {
    const s = { free };
    let n = 0;
    for (;;) {
      const spot = bestSpot(s, pos.dims, single, pos.fixed);
      if (!spot || n >= MAX_STEPS) return n;
      occupy(s, spot);
      n++;
    }
  };
  const perShelfCache = new Map();
  const perShelf = (depthMm) => {
    if (!perShelfCache.has(depthMm)) perShelfCache.set(depthMm, countSpots([{ x: 0, y: 0, w: W, d: depthMm }]));
    return perShelfCache.get(depthMm);
  };

  // 1 · Gaps on the shelves already in use (and room left inside their tray boxes).
  for (const cab of R.cabinets) for (const sh of cab.shelves) {
    if (box.inTray) for (const tr of sh.trays ?? []) {
      if (!tr.layout || !fitsTrayType(box.dims, tr.layout.type) || (niosh && sh.assist)) continue;
      out.gaps += fillTray(cloneTray(tr.layout), box.dims, stackInTray);
    }
    if (!!sh.multiRow !== !!pos.rows) continue;
    if (niosh && !!sh.ground !== lowOnly) continue;
    let k = pos.layers(sh.clearMm);
    if (niosh && !lowOnly) while (k > 0 && !reachable(k, sh.surfaceMm)) k--;
    if (!k) continue;
    const free = (sh.free ?? []).map((r) => ({ ...r, d: Math.min(r.d, sh.depthMm - r.y) })).filter((r) => r.d > EPS && r.w > EPS);
    out.gaps += countSpots(free) * pos.per(k);
  }

  // 2 · New shelves in the free height of used cabinets, 3 · shelves in empty cabinets.
  const k = pos.maxLayers ?? 1;
  const need = Math.max(opening(pos.dims[2] * (pos.maxLayers ?? 1)), minOpen);
  const fillCabinet = (cab, start, level0) => {
    const each = perShelf(cab.depthMm) * pos.per(k);
    if (!each) return 0;
    let n = 0, z = start, level = level0;
    while (z + need <= Z + EPS) {
      if (lowOnly && level >= levels) break;
      if (niosh && !lowOnly && !reachable(k, z)) { z += 5; continue; }
      n += each;
      level++;
      z += need + t;
    }
    return n;
  };
  for (const cab of R.cabinets) {
    // Low-level-only boxes may only extend a cabinet whose shelves are all low-level shelves (stacked from the plinth).
    if (cab.shelves.length) {
      if (!lowOnly || cab.shelves.every((s) => s.ground)) out.newShelves += fillCabinet(cab, cab.topMm ?? Z, cab.shelves.length);
    } else out.emptyCabinets += fillCabinet({ depthMm: cab.depthMm ?? room.cabinets[cab.idx]?.depthMm ?? cfg.cabinet.depthMm }, z0, 0);
  }
  out.total = out.gaps + out.newShelves + out.emptyCabinets;
  return out;
}

/**
 * Spare capacity of every matched-case policy, per detailed size class (H1, H2, … Cylindrical, D class, Tray box).
 * Each class is sized by its most common case type in the WS Hardware Map packages.
 */
export function analyzeSpareCapacity(P, caseData) {
  if (!P?.matchedPack || !caseData) return null;
  const M = P.measured, cfg = P.cfg;
  const cases = new Map(caseData.cases.map((c) => [c.id, c]));
  const byClass = new Map();
  for (const p of caseData.packages) {
    const c = cases.get(p.caseId);
    if (!c || p.assumed === 'small-shelf average size') continue;
    const key = caseDetailedCategory(c);
    if (key === null) continue;
    if (!byClass.has(key)) byClass.set(key, new Map());
    const m = byClass.get(key);
    m.set(c.id, (m.get(c.id) ?? 0) + 1);
  }
  const policies = SPARE_POLICIES.filter((k) => P.results[k]);
  const stored = Object.fromEntries(policies.map((k) => [k, new Map()]));
  for (const u of M.units) {
    if (!u.active || !u.matched) continue;
    const key = caseDetailedCategory(cases.get(u.package?.caseId));
    for (const k of policies) {
      if (P.results[k].status[u.rep] !== 'housed') continue;
      stored[k].set(key, (stored[k].get(key) ?? 0) + 1);
    }
  }
  const classes = [...byClass].sort(([a], [b]) => heightCategoryRank(a) - heightCategoryRank(b)).map(([key, counts]) => {
    const [repId, repCount] = [...counts].sort((a, b) => b[1] - a[1] || String(cases.get(a[0]).name).localeCompare(String(cases.get(b[0]).name)))[0];
    const box = newBoxOf(cases.get(repId), M, cfg);
    const packages = [...counts.values()].reduce((a, b) => a + b, 0);
    const results = Object.fromEntries(policies.map((k) => [k, {
      stored: stored[k].get(key) ?? 0,
      ...Object.fromEntries(SPARE_MODES.map((mode) => [mode, spareFor(P.results[k], box, { cfg, M, room: P.room, niosh: mode === 'niosh' })])),
    }]));
    return { key, code: heightCategoryCode(key), label: heightCategoryLabel(key), caseTypes: counts.size, packages,
      rep: { ...box, share: repCount / packages }, results };
  });
  const emptyCabinets = Object.fromEntries(policies.map((k) => [k, P.results[k].cabinets.filter((c) => !c.shelves.length).length]));
  return { policies, classes, emptyCabinets };
}
