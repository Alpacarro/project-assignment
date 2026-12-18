import { buildMeasuredModel } from './measured-plan.js';
import { trayRole } from './packed-shelves.js';
import { caseDimensions, caseCategoryModel } from './cases.js';
import { CLASSES } from './classify.js';
import { evaluate, NOT_PLACED } from './assign.js';
import { landmarks, niosh } from './ergonomics.js';

const EPS = 1e-8;
export const OPENING_ALLOWANCE_MM = 50;
export const opening = (h) => Math.ceil((h + OPENING_ALLOWANCE_MM) / 10) * 10;
const boxMm3 = (d) => d[0] * d[1] * d[2];
const emptyClasses = () => Object.fromEntries(CLASSES.map((c) => [c, []]));
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const median = (values) => {
  const s = [...values].sort((a, b) => a - b), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/** Weight evidence from recorded package weights: per-case medians and the median density in kg per litre. */
export function weightModel(data) {
  const cases = new Map(data.cases.map((c) => [c.id, c]));
  const byCase = new Map();
  const density = [];
  for (const p of data.packages) {
    if (!positive(p.weightKg)) continue;
    const raw = [p.lengthMm, p.widthMm, p.heightMm];
    const dims = raw.every(positive) ? raw : caseDimensions(cases.get(p.caseId));
    if (p.caseId != null) {
      if (!byCase.has(p.caseId)) byCase.set(p.caseId, []);
      byCase.get(p.caseId).push(p.weightKg);
    }
    if (dims) density.push(p.weightKg / (boxMm3(dims) / 1e6));
  }
  const caseMedian = new Map([...byCase].filter(([, w]) => w.length >= 3).map(([id, w]) => [id, { kg: median(w), n: w.length }]));
  return { caseMedian, kgPerLitre: density.length ? median(density) : null, densitySamples: density.length,
    densityRange: density.length ? [Math.min(...density), Math.max(...density)] : null };
}

/** Smallest shelf opening: the tallest outer tray case (Mike, Slimjim, Cargo) plus the 50 mm allowance. */
export function trayMinOpening(data) {
  const trays = data.cases.filter((c) => trayRole(c) === 'outer tray' && caseDimensions(c));
  if (!trays.length) return { mm: 0, trays: [] };
  const tallest = Math.max(...trays.map((c) => caseDimensions(c)[2]));
  return { mm: opening(tallest), tallestMm: tallest, trays: trays.map((c) => ({ name: c.name, heightMm: caseDimensions(c)[2] })) };
}

/** Reach/lifting class used for each case category (cylinders follow the 2 L small-case limit). */
export const CATEGORY_REACH = { S: 'T', D: 'M', L: 'L', XL: 'L' };

/** Box-aware model where only units with a matched case type and valid dimensions take part. */
export function buildMatchedModel(items, cfg, data) {
  const M = buildMeasuredModel(items, cfg, data);
  const cases = new Map(data.cases.map((c) => [c.id, c]));
  const { widthMm: W, depthMm: D, heightMm: Z, plinthMm } = cfg.cabinet;
  M.weight = weightModel(data);
  M.minOpening = trayMinOpening(data);
  M.caseCats = caseCategoryModel(data.cases);
  const trayReach = cfg.trays?.reachClass ?? 'T';
  M.trayTypes = data.cases.filter((c) => trayRole(c) === 'outer tray' && caseDimensions(c)).map((c) => {
    const [a, b, h] = caseDimensions(c);
    return { id: c.id, name: c.name, short: Math.min(a, b), long: Math.max(a, b), h, vol: a * b * h, reach: trayReach };
  });
  const dc = cfg.dCases ?? {};
  for (const u of M.units) {
    const p = u.package;
    const c0 = cases.get(p?.caseId);
    // D-class cases stand on their narrow side: narrow side to the aisle, longest side into the depth, the middle
    // dimension as height. This also corrects D cases whose dimensions were recorded in another order.
    const isD = !!c0 && M.caseCats.categorize(c0) === 'D';
    const standDims = isD && dc.stand !== false && u.dims ? (([a, b, c]) => [a, c, b])([...u.dims].sort((x, y) => x - y)) : null;
    const dInTray = isD && dc.intoTrays !== false && M.trayTypes.length > 0 && M.trayTypes.some((T) => fitsTrayType(standDims ?? u.dims, T));
    // Small cases (and the known small tray-content cases, and D cases that fit a tray) are stored inside an outer tray box.
    const content = M.trayTypes.length > 0 && !!c0 && trayRole(c0) !== 'outer tray' &&
      (M.caseCats.categorize(c0) === 'S' || trayRole(c0) === 'small tray content' || dInTray);
    if (!p) u.unmatched = 'No case type matched yet: size unknown.';
    else if (p.caseId == null) u.unmatched = 'Package is not linked to a case type.';
    else if (u.estimated) u.unmatched = 'Matched package has incomplete or invalid dimensions.';
    else if (p.tray && !content) u.unmatched = 'Inside a recorded tray: the outer tray case type is not recorded, so its size is unknown.';
    else if (cfg.planning.measuredOnly && p.assumed === 'small-shelf average size') {
      u.unmatched = 'Small hardware on a shelf without entered trays (assumed average size, not measured): left out, this project plans measured hardware only.';
    }
    u.matched = !u.unmatched;
    if (!u.matched) continue;
    if (standDims) {
      u.dims = standDims;
      u.dStand = true;
      if (!content) {
        u.fixed = true;
        u.dRows = dc.twoRows !== false;
      }
      if (u.blocked === 'Box does not fit upright in the cabinet dimensions.' &&
          u.dims[0] <= W + EPS && u.dims[1] <= D + EPS && u.dims[2] + cfg.cabinet.shelfMm + plinthMm <= Z) delete u.blocked;
    }
    const caseName = cases.get(p.caseId)?.name ?? p.caseId;
    u.caseName = cases.get(p.caseId)?.name ?? null;
    u.source = `matched case ${caseName}: ${u.source}`;
    const litres = boxMm3(u.dims) / 1e6;
    u.caseCat = M.caseCats.categorize(cases.get(p.caseId));
    if (u.caseCat) u.cls = u.caseCat === 'C' ? (litres < M.caseCats.smallMaxL ? 'T' : 'M') : CATEGORY_REACH[u.caseCat];
    const caseKg = M.weight.caseMedian.get(p.caseId);
    if (u.weightKg != null) [u.kg, u.kgSource] = [u.weightKg, 'recorded package weight'];
    else if (caseKg) [u.kg, u.kgSource] = [caseKg.kg, `estimated: median of ${caseKg.n} weighed ${caseName} packages`];
    else if (M.weight.kgPerLitre) {
      [u.kg, u.kgSource] = [litres * M.weight.kgPerLitre,
        `estimated from size: ${litres.toFixed(2)} L × ${M.weight.kgPerLitre.toFixed(3)} kg/L (median density of ${M.weight.densitySamples} weighed packages)`];
    } else [u.kg, u.kgSource] = [cfg.classes[u.cls].maxKg, 'assumed: configured class maximum (no recorded weights)'];
    u.kgEstimated = u.weightKg == null;
    u.inTray = content;
    // A whole tray from a small-hardware shelf: one unit with the tray's own size, short side facing the aisle like
    // the planner's trays, and the tray reach class (it may stand above eye level).
    if (p.assumed === 'small-shelf tray' && trayRole(c0) === 'outer tray') {
      u.smallShelfTray = true;
      u.cls = trayReach;
      u.fixed = true;
      u.dims = [Math.min(u.dims[0], u.dims[1]), Math.max(u.dims[0], u.dims[1]), u.dims[2]];
    }
    if (content) {
      if (!M.trayTypes.some((T) => fitsTrayType(u.dims, T))) u.blocked ??= 'Small case does not fit inside any tray box (Mike, Slimjim, Cargo).';
      continue;
    }
    const [a, b] = u.dims;
    if (!((a <= W + EPS && b <= D + EPS) || (b <= W + EPS && a <= D + EPS))) {
      u.blocked ??= 'Box base does not fit the cabinet width/depth in either orientation.';
    }
    if (plinthMm + Math.max(opening(u.dims[2]), M.minOpening.mm) > Z) u.blocked ??= 'Box height plus the 50 mm opening allowance exceeds the cabinet.';
  }
  return M;
}

export const fitsTrayType = (dims, T) => dims[2] <= T.h + EPS &&
  ((dims[0] <= T.short + EPS && dims[1] <= T.long + EPS) || (dims[1] <= T.short + EPS && dims[0] <= T.long + EPS));

/** Put one small case into a tray: same layer if it is not taller than the layer, else a new layer on top (if stacking). */
export function placeInTray(t, u, stack) {
  const h = u.dims[2];
  if (!fitsTrayType(u.dims, t.type)) return false;
  const put = (L, spot) => {
    occupy(L, spot);
    t.contents.push({ u, ix: spot.x, iy: spot.y, iz: L.z, iw: spot.w, id: spot.d, layer: L.no });
    return true;
  };
  for (const L of t.layers) {
    if (h > L.h + EPS) continue;
    const spot = bestSpot(L, u.dims);
    if (spot) return put(L, spot);
  }
  if ((t.layers.length && !stack) || t.usedH + h > t.type.h + EPS) return false;
  const L = { no: t.layers.length + 1, z: t.usedH, h, free: [{ x: 0, y: 0, w: t.type.short, d: t.type.long }] };
  const spot = bestSpot(L, u.dims);
  if (!spot) return false;
  t.layers.push(L);
  t.usedH += h;
  return put(L, spot);
}

function fillTrays(units, type, stack) {
  const trays = [];
  for (const u of units) {
    if (trays.some((t) => placeInTray(t, u, stack))) continue;
    const t = { type, layers: [], usedH: 0, contents: [] };
    placeInTray(t, u, stack);
    trays.push(t);
  }
  return trays;
}

/** Choose the tray type (plus one other type for cases it cannot hold) that needs the least total tray volume. */
export function planTrays(units, types, stack = true) {
  const sorted = units.slice().sort((a, b) => b.dims[2] - a.dims[2] || b.dims[0] * b.dims[1] - a.dims[0] * a.dims[1] || a.rep - b.rep);
  let best = null;
  for (const T of types) {
    const own = sorted.filter((u) => fitsTrayType(u.dims, T)), rest = sorted.filter((u) => !fitsTrayType(u.dims, T));
    let trays = fillTrays(own, T, stack), cost = trays.length * T.vol;
    if (rest.length) {
      let alt = null;
      for (const T2 of types) {
        if (T2 === T || !rest.every((u) => fitsTrayType(u.dims, T2))) continue;
        const tr = fillTrays(rest, T2, stack);
        if (!alt || tr.length * T2.vol < alt.cost) alt = { trays: tr, cost: tr.length * T2.vol };
      }
      if (!alt) continue;
      trays = trays.concat(alt.trays);
      cost += alt.cost;
    }
    if (!best || cost < best.cost) best = { trays, cost };
  }
  if (best) return best.trays;
  // Fallback: each case goes into the smallest tray type that holds it.
  const byType = new Map();
  for (const u of sorted) {
    const T = types.filter((x) => fitsTrayType(u.dims, x)).sort((a, b) => a.vol - b.vol)[0];
    if (!byType.has(T)) byType.set(T, []);
    byType.get(T).push(u);
  }
  return [...byType].flatMap(([T, us]) => fillTrays(us, T, stack));
}

const CLS_RANK = { T: 0, M: 1, L: 2 };

/**
 * Stacks identical cylindrical cases (same case type and dimensions). Layers per stack are limited by
 * the layer count, the stack height and the total stack weight. The most retrieved cases are spread over
 * the tops of the stacks, the next ones one layer down, and so on, so busy cases are rarely underneath.
 * Returned stacks list their contents bottom → top.
 */
export function planCylinderStacks(units, limits, f, maxStackMm = Infinity) {
  const groups = new Map();
  for (const u of units) {
    const key = `${u.package?.caseId}|${u.dims.map((v) => Math.round(v)).join('x')}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(u);
  }
  const stacks = [];
  for (const list of groups.values()) {
    const h = Math.max(...list.map((u) => u.dims[2]));
    const kg = Math.max(...list.map((u) => u.kg ?? 0));
    const byHeight = Math.min(Math.floor((limits.maxHeightMm + EPS) / h), Math.floor((maxStackMm + EPS) / h));
    const byWeight = kg > 0 ? Math.floor((limits.maxKg + EPS) / kg) : Infinity;
    const layers = Math.max(1, Math.min(Math.floor(limits.maxLayers), byHeight, byWeight));
    const hot = list.slice().sort((a, b) => f[b.rep] - f[a.rep] || a.rep - b.rep);
    const cols = Array.from({ length: Math.ceil(hot.length / layers) }, () => []);
    hot.forEach((u, j) => cols[j % cols.length].push(u));
    for (const col of cols) {
      const contents = col.reverse();
      stacks.push({ contents, limit: layers, dims: [contents[0].dims[0], contents[0].dims[1], contents.reduce((n, u) => n + u.dims[2], 0)],
        kg: contents.reduce((n, u) => n + (u.kg ?? 0), 0) });
    }
  }
  return stacks;
}

/** Reach zone and NIOSH check for one box (class zone, estimated kg) whose shelf surface is at zMm; hand at the box top. */
export function liftCheck(box, zMm, cfg, lm, stepCm = 0) {
  const V = (zMm + box.h) / 10, Vr = V - stepCm;
  const [loK, hiK] = cfg.zones[box.cls];
  const lo = lm[loK], hi = lm[hiK];
  const reasons = [];
  if (Vr < lo - 1e-9) reasons.push(`hand ${Vr.toFixed(0)} cm below ${loK} (${lo.toFixed(0)} cm)`);
  if (Vr > hi + 1e-9) reasons.push(`hand ${Vr.toFixed(0)} cm above ${hiK} (${hi.toFixed(0)} cm)`);
  let li = null, rwl = null;
  // NIOSH is defined up to 175 cm; light boxes above that are governed by reach alone, as in the class model.
  if (box.kg > 2 || Vr <= 175) {
    rwl = niosh({ Vcm: Vr, Hcm: cfg.classes[box.cls].hCm, Dcm: Math.abs(V - cfg.niosh.destinationCm), A: cfg.niosh.asymmetryDeg,
      FM: cfg.niosh.fm, coupling: cfg.niosh.coupling, LC: cfg.niosh.lcKg, V0: lm.knuckle }).RWL;
    li = rwl > 0 ? box.kg / rwl : Infinity;
    if (li > cfg.niosh.maxLI + 1e-9) reasons.push(`lifting index ${Number.isFinite(li) ? li.toFixed(2) : '∞'} for ${box.kg.toFixed(1)} kg`);
  }
  return { ok: !reasons.length, V, Vr, li, rwl, reasons, tooHigh: Vr > hi + 1e-9 };
}

/** Shelf access tier from the worst box: 0 floor, 1 staircase, 2 lift assist, null if a box is out of reach. */
export function shelfAccess(boxes, zMm, cfg, lm) {
  const summary = (checks, tier, fromStep = false) => {
    const lis = checks.map((c) => c.li).filter((x) => x != null), rwls = checks.map((c) => c.rwl).filter((x) => x != null);
    const reasons = [...new Set(checks.flatMap((c) => c.reasons))];
    return { tier, stair: tier === 1, assist: tier === 2, fromStep, V: Math.max(...checks.map((c) => c.V)), Vr: Math.max(...checks.map((c) => c.Vr)),
      li: lis.length ? Math.max(...lis) : null, rwl: rwls.length ? Math.min(...rwls) : null,
      reasons: reasons.length > 4 ? [...reasons.slice(0, 4), `${reasons.length - 4} more`] : reasons };
  };
  const floor = boxes.map((b) => liftCheck(b, zMm, cfg, lm));
  if (floor.every((c) => c.ok)) return summary(floor, 0);
  const high = cfg.stair?.enabled && floor.some((c) => c.tooHigh);
  const step = high ? boxes.map((b) => liftCheck(b, zMm, cfg, lm, cfg.stair.stepCm)) : null;
  if (step && boxes.every((b) => cfg.stair.classes.includes(b.cls)) && step.every((c) => c.ok)) return summary(step, 1, true);
  const chk = step ?? floor;
  if (chk.some((c) => c.Vr > lm.reach + 1e-9)) return null;
  return summary(chk, 2, !!step);
}

/** Shelf-surface range (mm, 5 mm grid) where a box passes reach and lifting from the floor; null if nowhere. */
export function floorInterval(box, cfg, lm, cache) {
  const key = `${box.cls}|${box.h}|${box.kg}`;
  if (cache.has(key)) return cache.get(key);
  const { heightMm: Z, plinthMm: z0 } = cfg.cabinet;
  let lo = null, hi = null;
  for (let z = z0; z + box.h <= Z + EPS; z += 5) {
    if (!liftCheck(box, z, cfg, lm).ok) continue;
    lo ??= z;
    hi = z;
  }
  const iv = lo == null ? null : [lo, hi];
  cache.set(key, iv);
  return iv;
}

const intersect = (a, b) => (a && b && Math.max(a[0], b[0]) <= Math.min(a[1], b[1]) ? [Math.max(a[0], b[0]), Math.min(a[1], b[1])] : null);
// Space-saving mode keeps shelves of the same family (then the same case type) next to each other.
const groupCompare = (a, b) => (a.group ?? '').localeCompare(b.group ?? '');
const lexLess = (a, b) => {
  for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > EPS) return a[k] < b[k];
  return false;
};

/**
 * Decides where each low-level-only (ground) shelf goes: its own cabinet at the plinth while a deep-enough cabinet is
 * left, busiest first; once there are more of them than cabinets, the least-retrieved ones go on the next level of a
 * cabinet opened by another ground shelf, up to `levels` ground shelves per cabinet.
 * `open(g)` starts a new cabinet stack; `stackOn(g)` returns a stack that can take g on its next level, or null.
 */
function placeGround(groundShelves, levels, cabinetDepths, heat, open, stackOn, space = false) {
  const cabsFor = (d) => (cabinetDepths ? cabinetDepths.filter((x) => x + EPS >= d).length : Infinity);
  // Space-saving: the tallest shelves of each depth first, so the shallow cabinets' low levels hold the shallow shelves
  // that would waste the most depth (opening × unused depth) in a deeper cabinet.
  const sorted = groundShelves.slice().sort((a, b) => b.depthMm - a.depthMm ||
    (space ? b.clearMm - a.clearMm || groupCompare(a, b) : heat(b) - heat(a)) || b.units.length - a.units.length);
  const stacks = [];
  for (const g of sorted) {
    const target = stacks.length >= cabsFor(g.depthMm) && levels > 1 ? stackOn(g, stacks) : null;
    if (!target) stacks.push(open(g));
  }
  return stacks;
}

/**
 * Lifting-aware stacking: low-level-only shelves open cabinets at the plinth (see placeGround). Then each cabinet is
 * filled bottom-up with the shelf whose floor-safe range ends lowest (the most constrained), then staircase shelves;
 * remaining shelves go on lift-assist positions (only on the low levels when `assistFirstLevelOnly`).
 */
function stackWithLifting(shelves, cfg, lm, assistFirstLevelOnly = false, cabinetDepths = null, heat = () => 0, space = false) {
  const { heightMm: Z, plinthMm: z0, shelfMm: t } = cfg.cabinet;
  const levels = Math.max(1, Math.floor(cfg.floorOnly?.levels ?? 1));
  const left = new Set(shelves.filter((s) => !s.ground));
  const bins = [];
  const place = (bin, s, z, acc) => {
    const prev = bin.shelves.at(-1);
    // A gap left to reach a safe height is added to the opening of the shelf below, so it is counted as used space.
    if (prev && z > bin.top + EPS) prev.s.clearMm += z - bin.top;
    bin.shelves.push({ s, z, acc });
    bin.top = z + s.clearMm + t;
    (bin.groups ??= new Set()).add(s.group);
    left.delete(s);
  };
  // Space-saving mode, at equal height: a shelf as deep as the cabinet first (a shallower shelf in a deeper cabinet
  // wastes the depth behind it), then a shelf of a family / case type already in this cabinet.
  const spacePref = (bin, s) => (s.depthMm + EPS < bin.depthMm ? 2 : 0) + (bin.groups?.has(s.group) ? 0 : 1);
  const fill = (bin) => {
    for (;;) {
      let pick = null;
      for (const s of left) {
        if (s.depthMm > bin.depthMm + EPS || !s.iv) continue;
        const z = Math.max(bin.top, s.iv[0]);
        if (z > s.iv[1] + EPS || z + s.clearMm > Z + EPS) continue;
        const acc = shelfAccess(s.boxes, z, cfg, lm);
        if (acc?.tier !== 0) continue;
        const pref = space ? spacePref(bin, s) : 0;
        if (!pick || z < pick.z - EPS || (Math.abs(z - pick.z) <= EPS && (pref < pick.pref || (pref === pick.pref &&
          (s.iv[1] < pick.s.iv[1] || (s.iv[1] === pick.s.iv[1] && s.clearMm > pick.s.clearMm)))))) pick = { s, z, acc, pref };
      }
      if (!pick) for (const s of left) {
        if (s.depthMm > bin.depthMm + EPS || bin.top + s.clearMm > Z + EPS) continue;
        const acc = shelfAccess(s.boxes, bin.top, cfg, lm);
        const pref = space ? spacePref(bin, s) : 0;
        if (acc?.tier === 1 && (!pick || pref < pick.pref || (pref === pick.pref && s.clearMm > pick.s.clearMm))) pick = { s, z: bin.top, acc, pref };
      }
      if (!pick) break;
      place(bin, pick.s, pick.z, pick.acc);
    }
  };
  // Low levels are always used, even when the lift fails there (lift assist on those levels).
  const lowAccess = (g, z) => shelfAccess(g.boxes, z, cfg, lm) ?? { tier: 2, assist: true, stair: false, fromStep: false,
    V: z / 10, Vr: z / 10, li: null, rwl: null, reasons: ['outside the lifting model'] };
  const groundBins = placeGround(shelves.filter((s) => s.ground), levels, cabinetDepths, heat, (g) => {
    const bin = { shelves: [], top: z0, depthMm: g.depthMm, ground: true, groundCount: 1, heat: heat(g) };
    place(bin, g, z0, lowAccess(g, z0));
    return bin;
  }, (g, stacks) => {
    const bin = stacks.filter((b) => b.groundCount < levels && b.depthMm + EPS >= g.depthMm && b.top + g.clearMm <= Z + EPS)
      .sort(space ? (a, b) => a.depthMm - b.depthMm || spacePref(a, g) - spacePref(b, g) || a.top - b.top : (a, b) => a.heat - b.heat || a.top - b.top)[0];
    if (!bin) return null;
    place(bin, g, bin.top, lowAccess(g, bin.top));
    bin.groundCount++; bin.heat += heat(g);
    return bin;
  }, space);
  for (const bin of groundBins) { fill(bin); bins.push(bin); }
  while (left.size) {
    const bin = { shelves: [], top: z0, depthMm: Math.max(...[...left].map((s) => s.depthMm)) };
    fill(bin);
    if (!bin.shelves.length) break;
    bins.push(bin);
  }
  for (const s of [...left]) {
    // A shelf fits any cabinet at least as deep as the shelf (e.g. a 550 mm shelf above an 800 mm first level).
    const fits = bins.filter((b) => b.depthMm + EPS >= s.depthMm);
    if (space) fits.sort((a, b) => a.depthMm - b.depthMm);
    for (const bin of [...fits, { shelves: [], top: z0, depthMm: s.depthMm, fresh: true }]) {
      if (bin.top + s.clearMm > Z + EPS) continue;
      const acc = shelfAccess(s.boxes, bin.top, cfg, lm);
      if (!acc || (assistFirstLevelOnly && acc.tier === 2 && bin.shelves.length)) continue;
      place(bin, s, bin.top, acc);
      if (bin.fresh) { delete bin.fresh; bins.push(bin); }
      break;
    }
  }
  return { bins, unplaced: [...left] };
}

/** Space-only stacking: low-level-only shelves open cabinets (see placeGround), then best-fit decreasing of shelf heights (opening plus one board). */
function stackBySpace(shelves, cfg, cabinetDepths = null, heat = () => 0, space = false) {
  const { heightMm: Z, plinthMm: z0, shelfMm: t } = cfg.cabinet;
  const levels = Math.max(1, Math.floor(cfg.floorOnly?.levels ?? 1));
  const bins = [];
  const put = (bin, s) => {
    bin.shelves.push({ s, z: bin.top, acc: null });
    bin.top += s.clearMm + t;
    bin.left -= s.clearMm + t;
    (bin.groups ??= new Set()).add(s.group);
  };
  const spacePref = (bin, s) => (s.depthMm + EPS < bin.depthMm ? 2 : 0) + (bin.groups?.has(s.group) ? 0 : 1);
  bins.push(...placeGround(shelves.filter((x) => x.ground), levels, cabinetDepths, heat, (s) => {
    const bin = { left: Z - z0 + t, top: z0, shelves: [], depthMm: s.depthMm, ground: true, groundCount: 1, heat: heat(s) };
    put(bin, s);
    return bin;
  }, (s, stacks) => {
    const bin = stacks.filter((b) => b.groundCount < levels && b.depthMm + EPS >= s.depthMm && b.left >= s.clearMm + t - EPS)
      .sort(space ? (a, b) => a.depthMm - b.depthMm || spacePref(a, s) - spacePref(b, s) || a.top - b.top : (a, b) => a.heat - b.heat || a.top - b.top)[0];
    if (!bin) return null;
    put(bin, s);
    bin.groundCount++; bin.heat += heat(s);
    return bin;
  }, space));
  for (const s of shelves.filter((x) => !x.ground).sort((a, b) => b.clearMm - a.clearMm || (space ? groupCompare(a, b) : 0))) {
    const cost = s.clearMm + t;
    let target = null;
    for (const bin of bins) {
      if (bin.depthMm + EPS < s.depthMm || bin.left < cost - EPS) continue;
      const better = !target || (space && spacePref(bin, s) !== spacePref(target, s) ? spacePref(bin, s) < spacePref(target, s) : bin.left < target.left);
      if (better) target = bin;
    }
    if (!target) bins.push(target = { left: Z - z0 + t, top: z0, shelves: [], depthMm: s.depthMm });
    put(target, s);
  }
  return { bins, unplaced: [] };
}

/**
 * MaxRects best-short-side-fit on the shelf floor (x across the width from the left, y into the depth from the front).
 * Both 90° base orientations are tried; boxes are never tipped or stacked.
 */
export function bestSpot(s, dims, frontOnly = false, fixed = false) {
  const orientations = fixed || dims[0] === dims[1] ? [[dims[0], dims[1]]] : [[dims[0], dims[1]], [dims[1], dims[0]]];
  let best = null;
  for (const r of s.free) for (const [w, d] of orientations) {
    if (w > r.w + EPS || d > r.d + EPS) continue;
    if (frontOnly) {
      // Single front row: the box must touch the aisle edge; use as little shelf width as possible.
      if (r.y > EPS) continue;
      if (!best || w < best.w - EPS || (Math.abs(w - best.w) <= EPS && r.x < best.x)) best = { x: r.x, y: 0, w, d, short: w, long: r.w - w };
      continue;
    }
    const short = Math.min(r.w - w, r.d - d), long = Math.max(r.w - w, r.d - d);
    if (!best || short < best.short - EPS || (Math.abs(short - best.short) <= EPS &&
        (long < best.long - EPS || (Math.abs(long - best.long) <= EPS && (r.y < best.y - EPS || (Math.abs(r.y - best.y) <= EPS && r.x < best.x)))))) {
      best = { x: r.x, y: r.y, w, d, short, long };
    }
  }
  return best;
}

export function occupy(s, p) {
  const next = [];
  for (const r of s.free) {
    if (p.x >= r.x + r.w - EPS || p.x + p.w <= r.x + EPS || p.y >= r.y + r.d - EPS || p.y + p.d <= r.y + EPS) { next.push(r); continue; }
    if (p.x > r.x + EPS) next.push({ x: r.x, y: r.y, w: p.x - r.x, d: r.d });
    if (p.x + p.w < r.x + r.w - EPS) next.push({ x: p.x + p.w, y: r.y, w: r.x + r.w - p.x - p.w, d: r.d });
    if (p.y > r.y + EPS) next.push({ x: r.x, y: r.y, w: r.w, d: p.y - r.y });
    if (p.y + p.d < r.y + r.d - EPS) next.push({ x: r.x, y: p.y + p.d, w: r.w, d: r.y + r.d - p.y - p.d });
  }
  const inside = (a, b) => a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.w <= b.x + b.w + EPS && a.y + a.d <= b.y + b.d + EPS;
  s.free = next.filter((a, i) => !next.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
}

function pack({ cfg, room, measured, units, f, fam, plat, algo, nItems }) {
  const { widthMm: W, depthMm: D, heightMm: Z, plinthMm: z0, shelfMm: t } = cfg.cabinet;
  const lifting = !cfg.planning.volumeOnly;
  const frontOnly = !cfg.planning.allowBehind;
  const lm = landmarks(cfg.operator);
  const minOpen = measured.minOpening.mm;
  const ivCache = new Map();
  const boxOf = (u) => ({ cls: u.cls, h: u.dims[2], kg: u.kg });
  const loc = {
    cab: new Int16Array(nItems).fill(NOT_PLACED), shelf: new Int16Array(nItems).fill(-1),
    slot: new Int16Array(nItems), rank: new Int32Array(nItems),
  };
  const position = new Array(nItems).fill(null);
  const status = new Array(nItems).fill('excluded');
  const capacity = { housed: emptyClasses(), overflow: emptyClasses(), shelves: {}, slots: {},
    floorSlots: {}, stairSlots: { L: 0, M: 0, T: 0 }, mix: [], dynamic: true };

  const familyStats = new Map();
  for (const u of units) {
    const i = u.rep;
    if (!familyStats.has(fam[i])) familyStats.set(fam[i], { key: fam[i], platform: plat[i], n: 0, heat: 0 });
    const g = familyStats.get(fam[i]);
    g.n++; g.heat += f[i];
  }
  const families = [...familyStats.values()].sort((a, b) => b.heat - a.heat || a.key.localeCompare(b.key));
  families.forEach((g, i) => { g.rank = i + 1; });
  const familyRank = new Map(families.map((g) => [g.key, g.rank]));

  const contentsOf = (u) => (u.tray ? u.contents.map((c) => c.u) : u.stack ? u.stack.contents : [u]);
  const overflow = (u) => { for (const c of contentsOf(u)) { status[c.rep] = 'overflow'; capacity.overflow[c.cls].push(c.rep); } };
  // Small cases go into tray boxes first; each tray then packs like one box, short side facing the aisle.
  const trays = planTrays(units.filter((u) => u.inTray && !u.blocked), measured.trayTypes, cfg.planning.stackInTray !== false)
    .map((t, k) => ({ id: `tray-${k + 1}`, trayNo: k + 1, tray: t, contents: t.contents, rep: t.contents[0].u.rep, fixed: true,
      dims: [t.type.short, t.type.long, t.type.h], cls: t.type.reach, kg: t.contents.reduce((n, c) => n + c.u.kg, 0), members: [] }));
  // Optional: identical cylindrical cases are stacked; each stack then packs like one box.
  const cylRows = !!cfg.planning.cylinderRows;
  const stackLimitMm = Z - z0 - OPENING_ALLOWANCE_MM - 10;
  const stacks = cfg.planning.cylinderStack
    ? planCylinderStacks(units.filter((u) => !u.blocked && !u.inTray && u.caseCat === 'C'), cfg.stacking, f, stackLimitMm).map((s, k) => ({
      id: `stack-${k + 1}`, stackNo: k + 1, stack: s, rep: s.contents.at(-1).rep, fixed: false, dims: s.dims, members: [],
      cls: s.contents.reduce((c, u) => (CLS_RANK[u.cls] > CLS_RANK[c] ? u.cls : c), s.contents[0].cls), kg: s.kg, caseCat: 'C' }))
    : [];
  const stacked = new Set(stacks.flatMap((s) => s.stack.contents));
  // Cylinders (stacked or single) may stand in several rows on their own shelves when cylinder rows are enabled;
  // D cases standing on their narrow side may stand in front and back rows on their own shelves.
  const multiRow = (u) => (cylRows && u.caseCat === 'C' && !u.tray) || !!u.dRows;
  // Lifting checks for a stack: the top case (highest hand position) and the bottom case (lowest hand position).
  const boxesOf = (u) => {
    if (!u.stack) return [boxOf(u)];
    const c = u.stack.contents, heaviest = Math.max(...c.map((x) => x.kg));
    return [{ cls: u.cls, h: u.dims[2], kg: heaviest }, { cls: u.cls, h: c[0].dims[2], kg: c[0].kg }];
  };

  // Tallest first so each shelf opening is set by its first box; equal heights keep the larger base first.
  // Space-saving mode ignores retrieval scores: equal heights keep the widest first (first-fit decreasing),
  // then identical case types and families next to each other so they land on the same shelves.
  const spaceFirst = algo === 'space';
  const caseKeyOf = (u) => (u.tray ? `tray:${u.tray.type.name}` : `case:${(u.stack ? u.stack.contents[0] : u).package?.caseId ?? ''}`);
  const faceWidth = (u) => (u.fixed ? u.dims[0] : Math.min(u.dims[0], u.dims[1]));
  const queue = [...units.filter((u) => !u.blocked && !u.inTray && !stacked.has(u)), ...trays, ...stacks].sort(spaceFirst
    ? (a, b) => Math.max(opening(b.dims[2]), minOpen) - Math.max(opening(a.dims[2]), minOpen) || faceWidth(b) - faceWidth(a) ||
      Math.max(b.dims[0], b.dims[1]) - Math.max(a.dims[0], a.dims[1]) || caseKeyOf(a).localeCompare(caseKeyOf(b)) ||
      fam[a.rep].localeCompare(fam[b.rep]) || a.rep - b.rep
    : (a, b) => opening(b.dims[2]) - opening(a.dims[2]) ||
    Math.max(b.dims[0], b.dims[1]) - Math.max(a.dims[0], a.dims[1]) ||
    (algo === 'family' ? familyRank.get(fam[a.rep]) - familyRank.get(fam[b.rep]) : 0) ||
    f[b.rep] - f[a.rep] || a.rep - b.rep);
  for (const u of units) if (u.blocked) { status[u.rep] = 'overflow'; capacity.overflow[u.cls].push(u.rep); }

  const depthOptions = [...new Set(room.cabinets.map((c) => c.depthMm ?? D))].sort((a, b) => a - b);
  // Space-saving mode: a single-row box that fits the shallowest cabinet depth starts a shelf that only takes such
  // boxes, so the shelf can go into a shallow cabinet instead of wasting the depth behind it in a deep one.
  const shallowMm = spaceFirst && depthOptions.length > 1 && depthOptions[0] < D - EPS ? depthOptions[0] : null;
  const shallowUnit = (u, rows) => shallowMm != null && frontOnly && !rows &&
    (u.fixed ? u.dims[1] : Math.max(u.dims[0], u.dims[1])) <= shallowMm + EPS;
  const shelves = [];
  const fo = cfg.floorOnly ?? {};
  const foNames = new Set((fo.caseNames ?? []).map((n) => String(n).trim().toLowerCase()).filter(Boolean));
  const foClasses = new Set(fo.classes ?? []);
  // Why a box may only stand on the lowest shelf levels (fo.levels); trays and cylinder stacks follow the normal rules.
  const lowLevels = Math.max(1, Math.floor(fo.levels ?? 1));
  const lowText = lowLevels === 1 ? 'first-level only' : `first ${lowLevels} levels only`;
  const groundReason = (u, iv) => {
    if (u.tray || u.stack || u.smallShelfTray) return null;
    if (u.caseName && foNames.has(u.caseName.toLowerCase())) return `${u.caseName} cases are ${lowText}`;
    if (foClasses.has(u.cls)) return `${cfg.classes[u.cls]?.label ?? u.cls} boxes are ${lowText}`;
    if (fo.nioshFail && lifting && !iv) return `fails reach / NIOSH lifting at every shelf height, so ${lowText}`;
    return null;
  };
  for (const u of queue) {
    const need = Math.max(opening(u.dims[2]), minOpen);
    const boxes = boxesOf(u);
    const iv = lifting ? boxes.map((b) => floorInterval(b, cfg, lm, ivCache)).reduce((a, b) => intersect(a, b)) : null;
    const rows = multiRow(u);
    const ground = groundReason(u, iv);
    for (const c of contentsOf(u)) c.floorOnly = ground;
    // Lifting mode keeps boxes together only if the shelf still has a height where all of them pass from the floor.
    // First-level shelves always sit at the plinth, so only other first-level-only boxes share them.
    const compatible = (s) => !!s.ground === !!ground && (ground || !lifting || (s.iv ? !!intersect(s.iv, iv) : !iv)) && !!s.multiRow === rows;
    const shallow = shallowUnit(u, rows), ck = caseKeyOf(u), fk = fam[u.rep];
    let pick = null;
    for (const s of shelves) {
      if (s.clearMm < need || !compatible(s)) continue;
      if (spaceFirst && s.shallow && !shallow) continue;
      const spot = bestSpot(s, u.dims, frontOnly && !rows, u.fixed);
      if (!spot) continue;
      if (spaceFirst) {
        // Least extra headroom first; then a shelf of the same depth kind; then the tightest gap (a gap left now usually
        // stays empty); then a shelf already holding the same case type and family. The sorted queue keeps identical
        // cases and families consecutive, so they still fill the same shelves.
        const score = [s.clearMm - need, !!s.shallow === shallow ? 0 : 1, frontOnly && !rows ? spot.long : spot.short,
          s.cases.has(ck) ? 0 : 1, s.fams.has(fk) ? 0 : 1];
        if (!pick || lexLess(score, pick.score)) pick = { s, spot, score };
        continue;
      }
      if (!pick || s.clearMm < pick.s.clearMm || (s.clearMm === pick.s.clearMm && spot.short < pick.spot.short - EPS)) pick = { s, spot };
    }
    if (!pick) {
      const s = { clearMm: need, free: [{ x: 0, y: 0, w: W, d: shallow ? shallowMm : D }], units: [], boxes: [], iv: ground ? null : iv, multiRow: rows,
        ground: !!ground, shallow, cases: new Map(), fams: new Map() };
      const spot = bestSpot(s, u.dims, frontOnly && !rows, u.fixed);
      if (!spot) { overflow(u); continue; }
      shelves.push(s);
      pick = { s, spot };
    }
    const { s, spot } = pick;
    s.units.push({ u, xMm: spot.x, yMm: spot.y, widthMm: spot.w, depthMm: spot.d });
    s.boxes.push(...boxes);
    s.cases.set(ck, (s.cases.get(ck) ?? 0) + 1);
    s.fams.set(fk, (s.fams.get(fk) ?? 0) + 1);
    if (lifting && s.iv) s.iv = intersect(s.iv, iv);
    occupy(s, spot);
  }

  const top = (m) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
  const packableShelves = [];
  for (const s of shelves) {
    s.group = `${top(s.fams)}|${top(s.cases)}`;
    const occupiedDepth = Math.max(...s.units.map((p) => p.yMm + p.depthMm));
    s.depthMm = depthOptions.find((depth) => depth + EPS >= occupiedDepth);
    if (s.depthMm == null) {
      for (const p of s.units) overflow(p.u);
    } else packableShelves.push(s);
  }
  const shelfHeat = spaceFirst ? () => 0 : (s) => s.units.reduce((n, p) => n + contentsOf(p.u).reduce((m, c) => m + f[c.rep], 0), 0);
  const cabinetDepths = room.cabinets.map((c) => c.depthMm ?? D);
  const { bins, unplaced } = lifting ? stackWithLifting(packableShelves, cfg, lm, !!fo.nioshFail, cabinetDepths, shelfHeat, spaceFirst)
    : stackBySpace(packableShelves, cfg, cabinetDepths, shelfHeat, spaceFirst);
  for (const s of unplaced) for (const p of s.units) {
    for (const c of contentsOf(p.u)) c.liftBlocked = fo.nioshFail
      ? `No reachable shelf position without a lift assist above the ${lowLevels === 1 ? 'first level' : `first ${lowLevels} levels`}, and no free low level left.`
      : 'No reachable shelf position: the box is out of reach at every height in this cabinet.';
    overflow(p.u);
  }
  for (const bin of bins) {
    bin.units = bin.shelves.reduce((n, x) => n + x.s.units.reduce((m, p) => m + contentsOf(p.u).length, 0), 0);
    bin.heat = bin.shelves.reduce((n, x) => n + x.s.units.reduce((m, p) => m + contentsOf(p.u).reduce((k, c) => k + f[c.rep], 0), 0), 0);
  }
  const orderedCabs = room.cabinets.slice().sort((a, b) => a.accessSec - b.accessSec || a.idx - b.idx);
  const depthOf = (c) => c.depthMm ?? D;
  const binGroup = (bin) => {
    const m = new Map();
    for (const x of bin.shelves) m.set(x.s.group, (m.get(x.s.group) ?? 0) + x.s.units.length);
    return { group: top(m) };
  };
  // Depths are nested, so every group can get a deep-enough cabinet iff, for each depth d, groups needing ≥ d ≤ cabinets ≥ d.
  const feasible = (bs, cs) => [...new Set(bs.map((b) => b.depthMm))]
    .every((d) => bs.filter((b) => b.depthMm >= d - EPS).length <= cs.filter((c) => depthOf(c) + EPS >= d).length);
  const kept = [];
  if (spaceFirst) {
    // Space-saving: retrieval time is ignored. Deepest groups first, each into the shallowest free cabinet that fits
    // (less empty depth behind the boxes), in cabinet order with groups sorted by family, so related groups sit side by side.
    const free = room.cabinets.slice().sort((a, b) => a.idx - b.idx);
    for (const bin of bins.slice().sort((a, b) => b.depthMm - a.depthMm || groupCompare(binGroup(a), binGroup(b)) || b.units - a.units)) {
      const k = free.map((c, j) => [c, j]).filter(([c]) => depthOf(c) + EPS >= bin.depthMm).sort((a, b) => depthOf(a[0]) - depthOf(b[0]) || a[1] - b[1])[0]?.[1];
      if (k == null) continue;
      bin.cabIdx = free[k].idx;
      kept.push(bin);
      free.splice(k, 1);
    }
  } else if (feasible(bins, orderedCabs)) {
    // Busiest shelf group first, to the nearest cabinet that still leaves a deep-enough cabinet for every other group.
    const waiting = new Set(bins), free = new Set(orderedCabs);
    for (const bin of bins.slice().sort((a, b) => b.heat - a.heat || b.units - a.units)) {
      waiting.delete(bin);
      for (const cab of orderedCabs) {
        if (!free.has(cab) || depthOf(cab) + EPS < bin.depthMm) continue;
        free.delete(cab);
        if (feasible([...waiting], [...free])) { bin.cabIdx = cab.idx; kept.push(bin); break; }
        free.add(cab);
      }
    }
  } else {
    // More groups than suitable cabinets: deepest groups first into the shallowest cabinet that fits; the rest overflow.
    const availableCabs = new Set(orderedCabs);
    for (const bin of bins.slice().sort((a, b) => b.depthMm - a.depthMm || b.units - a.units || b.heat - a.heat)) {
      const cab = [...availableCabs].filter((c) => depthOf(c) + EPS >= bin.depthMm)
        .sort((a, b) => depthOf(a) - depthOf(b) || a.accessSec - b.accessSec || a.idx - b.idx)[0];
      if (!cab) continue;
      bin.cabIdx = cab.idx;
      kept.push(bin);
      availableCabs.delete(cab);
    }
  }
  for (const bin of bins.filter((b) => !kept.includes(b))) for (const x of bin.shelves) for (const p of x.s.units) {
    if (x.s.ground) for (const c of contentsOf(p.u)) c.liftBlocked = lowLevels === 1 ? 'First-level only, and every cabinet’s first level is already taken.'
      : `First ${lowLevels} levels only, and every cabinet’s first ${lowLevels} levels are already taken.`;
    overflow(p.u);
  }

  const cabinets = room.cabinets.map((c) => ({ idx: c.idx, id: c.id, depthMm: c.depthMm ?? D, profileId: '', profileCode: '', shelves: [],
    why: { algo: 'matched-pack', mode: algo, lifting } }));
  let rank = 0;
  kept.forEach((bin) => {
    const cab = cabinets[bin.cabIdx];
    // Height where the next shelf could start (spare-capacity analysis).
    cab.topMm = bin.top;
    for (const { s, z, acc } of bin.shelves) {
      const counts = new Map();
      for (const p of s.units) counts.set(p.u.cls, (counts.get(p.u.cls) ?? 0) + 1);
      const sh = { cls: [...counts].sort((a, b) => b[1] - a[1])[0][0], clearMm: s.clearMm, depthMm: cab.depthMm, items: [],
        li: acc?.li ?? null, rwl: acc?.rwl ?? null, stair: !!acc?.stair, assist: !!acc?.assist, fromStep: !!acc?.fromStep,
        reasons: acc?.assist ? acc.reasons : [], level: cab.shelves.length + 1, surfaceMm: z,
        V: acc ? acc.V : z / 10, Vr: acc?.Vr, mixedClasses: [...counts.keys()], ground: !!s.ground,
        maxKg: Math.max(...s.units.map((p) => p.u.kg)), free: s.free };
      // Front-to-back, then left-to-right, so slot numbers follow the order an operator sees them.
      s.units.sort((a, b) => a.yMm - b.yMm || a.xMm - b.xMm);
      if (s.multiRow) {
        // Same-footprint positions are interchangeable: the busiest stacks/cases take the front positions.
        const heat = (u) => contentsOf(u).reduce((n, c) => n + f[c.rep], 0);
        const byFoot = new Map();
        for (const p of s.units) {
          const k = `${Math.round(p.widthMm)}x${Math.round(p.depthMm)}`;
          if (!byFoot.has(k)) byFoot.set(k, []);
          byFoot.get(k).push(p);
        }
        for (const ps of byFoot.values()) {
          const us = ps.map((p) => p.u).sort((a, b) => heat(b) - heat(a) || a.rep - b.rep);
          ps.forEach((p, k) => { p.u = us[k]; });
        }
      }
      const caseCount = (p) => (p.u.stack ? p.u.stack.contents.length : 1);
      const inFront = (p) => s.units.filter((q) => q !== p && q.yMm + q.depthMm <= p.yMm + EPS && q.xMm < p.xMm + p.widthMm - EPS && q.xMm + q.widthMm > p.xMm + EPS);
      sh.usedMm3 = W * cab.depthMm * s.clearMm;
      sh.filledMm3 = 0;
      sh.footprintMm2 = 0;
      sh.trays = [];
      sh.stacks = [];
      sh.multiRow = !!s.multiRow;
      const house = (i, cls) => {
        sh.items.push(i);
        loc.cab[i] = cab.idx; loc.shelf[i] = cab.shelves.length; loc.slot[i] = sh.items.length; loc.rank[i] = ++rank;
        status[i] = 'housed';
        capacity.housed[cls].push(i);
      };
      for (const p of s.units) {
        sh.footprintMm2 += p.widthMm * p.depthMm;
        const front = inFront(p);
        const frontCases = front.reduce((n, q) => n + caseCount(q), 0);
        const behind = front.length > 0;
        if (p.u.stack) {
          const st = p.u.stack, n = st.contents.length;
          const info = { no: p.u.stackNo, xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, depthMm: p.depthMm, heightMm: st.dims[2],
            layers: n, kg: st.kg, behind, items: [] };
          sh.stacks.push(info);
          let z = 0;
          st.contents.forEach((u, k) => {
            const i = u.rep;
            sh.filledMm3 += boxMm3(u.dims);
            position[i] = { xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, depthMm: p.depthMm, heightMm: u.dims[2], behind,
              stack: { no: info.no, layer: k + 1, layers: n, zMm: z }, blockers: frontCases + (n - k - 1), frontBlockers: frontCases };
            z += u.dims[2];
            info.items.push(i);
            house(i, u.cls);
          });
          continue;
        }
        if (p.u.tray) {
          const t = p.u.tray, filled = t.contents.reduce((n, c) => n + boxMm3(c.u.dims), 0);
          const info = { no: p.u.trayNo, type: t.type.name, xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, depthMm: p.depthMm,
            heightMm: t.type.h, layers: t.layers.length, kg: p.u.kg, fill: filled / t.type.vol, items: [], layout: t };
          sh.trays.push(info);
          for (const c of t.contents) {
            const i = c.u.rep;
            // Cases on a higher tray layer whose footprint overlaps this one must be lifted out first.
            const above = t.contents.filter((o) => o.layer > c.layer && o.ix < c.ix + c.iw - EPS && o.ix + o.iw > c.ix + EPS &&
              o.iy < c.iy + c.id - EPS && o.iy + o.id > c.iy + EPS).length;
            sh.filledMm3 += boxMm3(c.u.dims);
            position[i] = { xMm: p.xMm + c.ix, yMm: p.yMm + c.iy, widthMm: c.iw, depthMm: c.id, heightMm: c.u.dims[2], behind,
              inTray: { no: info.no, type: info.type, layer: c.layer, zMm: c.iz, xMm: c.ix, yMm: c.iy }, blockers: frontCases + above, frontBlockers: frontCases };
            info.items.push(i);
            house(i, c.u.cls);
          }
          continue;
        }
        const i = p.u.rep;
        sh.filledMm3 += boxMm3(p.u.dims);
        position[i] = { xMm: p.xMm, yMm: p.yMm, widthMm: p.widthMm, depthMm: p.depthMm, heightMm: p.u.dims[2],
          behind, blockers: frontCases, frontBlockers: frontCases };
        house(i, p.u.cls);
      }
      sh.capacity = sh.items.length;
      cab.shelves.push(sh);
    }
  });

  for (const cab of cabinets) {
    cab.usedMm3 = cab.shelves.reduce((n, s) => n + s.usedMm3, 0);
    cab.filledMm3 = cab.shelves.reduce((n, s) => n + s.filledMm3, 0);
    cab.availableMm3 = W * cab.depthMm * (Z - z0);
    const profile = { id: `P-${algo}-${cab.idx}`, code: `${cab.shelves.length} shelves · ${cab.shelves.reduce((n, s) => n + s.items.length, 0)} boxes`,
      shelves: cab.shelves, counts: Object.fromEntries(CLASSES.map((c) => [c, cab.shelves.filter((s) => s.cls === c).length])) };
    cab.profileId = profile.id; cab.profileCode = profile.code;
    capacity.mix.push({ profile, count: 1 });
  }
  for (const c of CLASSES) {
    capacity.shelves[c] = cabinets.reduce((n, cab) => n + cab.shelves.filter((s) => s.mixedClasses.includes(c)).length, 0);
    capacity.slots[c] = capacity.housed[c].length;
    capacity.floorSlots[c] = capacity.slots[c];
  }

  const usedMm3 = cabinets.reduce((n, c) => n + c.usedMm3, 0);
  const filledMm3 = cabinets.reduce((n, c) => n + c.filledMm3, 0);
  const availableMm3 = cabinets.reduce((n, c) => n + c.availableMm3, 0);
  const space = {
    availableMm3, usedMm3, filledMm3, wastedMm3: usedMm3 - filledMm3, freeMm3: availableMm3 - usedMm3,
    requiredAllMm3: units.reduce((n, u) => n + boxMm3(u.dims), 0),
    usedVsAvailable: availableMm3 ? usedMm3 / availableMm3 : 0,
    filledVsUsed: usedMm3 ? filledMm3 / usedMm3 : 0,
    wastedVsFilled: filledMm3 ? (usedMm3 - filledMm3) / filledMm3 : 0,
    cabinetsUsed: kept.length, shelves: shelves.length,
  };

  for (const u of measured.units) for (const i of u.members) {
    if (!measured.eligible(measured.items[i]) || !u.matched) continue;
    for (const field of Object.keys(loc)) loc[field][i] = loc[field][u.rep];
    position[i] = position[u.rep]; status[i] = status[u.rep];
  }
  const result = { cabinets, loc, position, status, capacity, families, space, path: orderedCabs.map((c) => c.idx) };
  result.metrics = evaluate({ result, room, f, fam, housedAll: Object.values(capacity.housed).flat(),
    goldenCm: lifting ? lm.elbow : 0, verticalSecPerCm: lifting ? cfg.access.verticalSecPerCm : 0,
    stairSec: lifting && cfg.stair?.enabled ? cfg.stair.penaltySec : 0, assistSec: lifting ? cfg.fitAll.assistSec : 0 });
  return result;
}

export function runMatchedPack(context) {
  const { cfg, items, measured, f, fam, plat, room } = context;
  measured.items = items;
  const units = measured.units.filter((u) => u.active && u.matched);
  const active = units.map((u) => u.rep);
  const activeHardware = units.flatMap((u) => u.members.filter((i) => measured.eligible(items[i])));
  const algos = cfg.planning.spaceFirst ? ['frequency', 'family', 'space'] : ['frequency', 'family'];
  const results = Object.fromEntries(algos.map((algo) => [algo,
    pack({ cfg, room, measured, units, f, fam, plat, algo, nItems: items.length })]));
  const demand = Object.fromEntries(CLASSES.map((c) => [c, active.filter((i) => measured.byItem[i].cls === c)]));
  return { ...context, active, activeHardware, results, demand, capacity: results.frequency.capacity,
    status: results.frequency.status, goldenCm: cfg.planning.volumeOnly ? 0 : landmarks(cfg.operator).elbow,
    ergo: { landmarks: landmarks(cfg.operator) }, cutoff: { L: null, M: null, T: null }, matchedPack: true };
}
