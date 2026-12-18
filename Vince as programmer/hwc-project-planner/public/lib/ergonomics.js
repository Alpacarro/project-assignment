import { CLASSES } from './classify.js';

const CLASS_RANK = { L: 0, M: 1, T: 2 };

export const LANDMARK_LABELS = {
  floor: 'Floor',
  halfKnee: 'Mid-shin',
  knee: 'Knee',
  knuckle: 'Knuckle',
  elbow: 'Elbow',
  shoulder: 'Shoulder',
  eye: 'Eye',
  reach: 'Overhead grip reach',
};

/** Body landmark heights (cm) for the configured operator stature. */
export function landmarks(op) {
  const H = op.statureCm;
  const r = op.ratios;
  return {
    stature: H,
    floor: 0,
    halfKnee: (H * r.knee) / 2,
    knee: H * r.knee,
    knuckle: H * r.knuckle,
    elbow: H * r.elbow,
    shoulder: H * r.shoulder,
    eye: H * r.eye,
    reach: H * r.reach,
  };
}

/**
 * Revised NIOSH Lifting Equation (metric), the method OSHA's Technical Manual uses for lifting tasks.
 * RWL = LC · HM · VM · DM · AM · FM · CM. V0 is the knuckle height (75 cm for the reference population).
 */
export function niosh({ Vcm, Hcm, Dcm, A = 0, FM = 1, coupling = 'fair', LC = 23, V0 = 75 }) {
  const HM = Hcm <= 25 ? 1 : Hcm > 63 ? 0 : 25 / Hcm;
  const VM = Vcm < 0 || Vcm > 175 ? 0 : 1 - 0.003 * Math.abs(Vcm - V0);
  const D = Math.max(25, Dcm);
  const DM = D > 175 ? 0 : 0.82 + 4.5 / D;
  const AM = A > 135 ? 0 : 1 - 0.0032 * A;
  const CM = coupling === 'good' ? 1 : coupling === 'poor' ? 0.9 : Vcm < 75 ? 0.95 : 1;
  return { LC, HM, VM, D, DM, AM, FM, CM, RWL: LC * HM * VM * DM * AM * FM * CM };
}

/**
 * Lifting check for a hand height V (cm, measured from the floor) and a size class.
 * offsetCm > 0 means the operator stands on a step of that height: the zones and the vertical
 * NIOSH factor use the height above the step, the travel distance D still uses the floor height.
 */
export function checkHandHeight(V, cls, cfg, lm = landmarks(cfg.operator), offsetCm = 0) {
  const c = cfg.classes[cls];
  const [loK, hiK] = cfg.zones[cls];
  const lo = lm[loK];
  const hi = lm[hiK];
  const Vr = V - offsetCm;
  const from = offsetCm ? ' above the step' : '';
  const reasons = [];
  if (Vr < lo - 1e-9) reasons.push(`hand height ${Vr.toFixed(1)} cm${from} is below ${LANDMARK_LABELS[loK]} (${lo.toFixed(1)} cm)`);
  if (Vr > hi + 1e-9) reasons.push(`hand height ${Vr.toFixed(1)} cm${from} is above ${LANDMARK_LABELS[hiK]} (${hi.toFixed(1)} cm)`);
  let n = null;
  let li = null;
  // NIOSH is only defined up to V = 175 cm. Tiny items (< 2 kg) above that are governed by reach alone.
  if (cls !== 'T' || c.maxKg > 2 || Vr <= 175) {
    n = niosh({
      Vcm: Vr,
      Hcm: c.hCm,
      Dcm: Math.abs(V - cfg.niosh.destinationCm),
      A: cfg.niosh.asymmetryDeg,
      FM: cfg.niosh.fm,
      coupling: cfg.niosh.coupling,
      LC: cfg.niosh.lcKg,
      V0: lm.knuckle,
    });
    li = n.RWL > 0 ? c.maxKg / n.RWL : Infinity;
    if (li > cfg.niosh.maxLI + 1e-9) {
      reasons.push(`NIOSH lifting index ${Number.isFinite(li) ? li.toFixed(2) : '∞'} > ${cfg.niosh.maxLI} for ${c.maxKg} kg`);
    }
  }
  return { ok: reasons.length === 0, V, Vr, lo, hi, loK, hiK, niosh: n, li, reasons };
}

export function checkShelf(surfaceMm, cls, cfg, lm = landmarks(cfg.operator), { stair = false } = {}) {
  const c = cfg.classes[cls];
  const chk = checkHandHeight((surfaceMm + c.gripMm) / 10, cls, cfg, lm, stair ? cfg.stair.stepCm : 0);
  if (surfaceMm + c.clearMm > cfg.cabinet.heightMm) {
    chk.ok = false;
    chk.reasons.push('shelf opening exceeds cabinet height');
  }
  return chk;
}

export const stairAllowed = (cls, cfg) => !!cfg.stair?.enabled && (cfg.stair.classes ?? []).includes(cls);

/**
 * How a shelf at surface height z can be used for class k: from the floor if possible; otherwise,
 * when the shelf is too high and the class may be handled on the staircase, from the step.
 */
export function shelfAccess(surfaceMm, cls, cfg, lm = landmarks(cfg.operator)) {
  const floor = checkShelf(surfaceMm, cls, cfg, lm);
  if (floor.ok) return { ok: true, stair: false, chk: floor };
  const tooHigh = floor.V > floor.hi + 1e-9;
  const fits = surfaceMm + cfg.classes[cls].clearMm <= cfg.cabinet.heightMm;
  if (tooHigh && fits && stairAllowed(cls, cfg)) {
    const step = checkShelf(surfaceMm, cls, cfg, lm, { stair: true });
    if (step.ok) return { ok: true, stair: true, chk: step };
  }
  return { ok: false, stair: false, chk: floor };
}

/** Continuous hand-height ranges (cm, from the floor) in which a class passes every rule. */
export function allowedBands(cls, cfg, lm = landmarks(cfg.operator), step = 0.5, { stair = false } = {}) {
  const bands = [];
  let start = null;
  const offset = stair ? cfg.stair.stepCm : 0;
  const pass = (V) => {
    if (!stair) return checkHandHeight(V, cls, cfg, lm).ok;
    // Staircase band: only where the floor rule fails because the shelf is too high.
    const floor = checkHandHeight(V, cls, cfg, lm);
    return !floor.ok && V > floor.hi && checkHandHeight(V, cls, cfg, lm, offset).ok;
  };
  for (let V = 0; V <= 300 + 1e-9; V += step) {
    const ok = pass(V);
    if (ok && start === null) start = V;
    if (!ok && start !== null) {
      bands.push([start, V - step]);
      start = null;
    }
  }
  if (start !== null) bands.push([start, 300]);
  return bands;
}

// Stair shelves are written in lower case, e.g. LLTTtt = 2 Large, 2 Tiny, then 2 Tiny from the step.
// Lift-assist shelves (fit-all only) get a star, e.g. LLL*T = the third Large shelf needs a lift assist.
const stackCode = (stack) => stack.map((s) => (s.assist ? `${s.cls}*` : s.stair ? s.cls.toLowerCase() : s.cls)).join('');

/**
 * Access tier of a shelf for the fit-all layout: 0 = floor (passes every rule), 1 = staircase (passes
 * from the step), 2 = lift assist (fails the lifting rules but the hand can still reach it, from the
 * step when the shelf is too high). null = cannot be used at all.
 */
export function shelfTier(surfaceMm, cls, cfg, lm = landmarks(cfg.operator)) {
  if (surfaceMm + cfg.classes[cls].clearMm > cfg.cabinet.heightMm) return null;
  const acc = shelfAccess(surfaceMm, cls, cfg, lm);
  if (acc.ok) return { tier: acc.stair ? 1 : 0, stair: acc.stair, assist: false, chk: acc.chk };
  const fromStep = !!cfg.stair?.enabled && acc.chk.V > acc.chk.hi + 1e-9;
  const chk = fromStep ? checkShelf(surfaceMm, cls, cfg, lm, { stair: true }) : acc.chk;
  if (chk.Vr > lm.reach + 1e-9) return null;
  // Optional: lift-assist shelves must stay where the NIOSH equation is defined (hand ≤ 175 cm above the stand).
  if (cfg.fitAll?.nioshRangeOnly && (cls !== 'T' || cfg.classes.T.maxKg > 2) && chk.Vr > 175 + 1e-9) return null;
  return { tier: 2, stair: false, assist: true, fromStep, chk };
}

/**
 * Whole-cabinet stacks for the fit-all algorithm: every shelf sequence (bottom → top) that physically
 * fits, with each shelf tagged floor / staircase / lift assist. One stack per (L, M, T) count vector is
 * kept (fewest lift-assist shelves, then fewest staircase shelves), and dominated vectors are dropped.
 */
export function enumerateFitAllProfiles(cfg) {
  const lm = landmarks(cfg.operator);
  const best = new Map();
  const tally = (st) => {
    const z = () => ({ L: 0, M: 0, T: 0 });
    const t = { counts: z(), stairCounts: z(), assistCounts: z(), totalCounts: z() };
    for (const s of st) {
      t.totalCounts[s.cls]++;
      (s.assist ? t.assistCounts : s.stair ? t.stairCounts : t.counts)[s.cls]++;
    }
    t.assistShelves = st.filter((s) => s.assist).length;
    t.stairShelves = st.filter((s) => s.stair).length;
    return t;
  };
  const better = (a, b) => a.assistShelves - b.assistShelves || a.stairShelves - b.stairShelves || preferStack(a.stack, b.stack);
  const rec = (stack, s) => {
    if (stack.length) {
      const t = { stack, ...tally(stack) };
      const key = `${t.totalCounts.L}-${t.totalCounts.M}-${t.totalCounts.T}`;
      const prev = best.get(key);
      if (!prev || better(t, prev) < 0) best.set(key, t);
    }
    for (const cls of CLASSES) {
      const tier = shelfTier(s, cls, cfg, lm);
      if (!tier) continue;
      const clear = cfg.classes[cls].clearMm;
      const c = tier.chk;
      rec(
        [...stack, { cls, stair: tier.stair, assist: tier.assist, fromStep: !!tier.fromStep, surfaceMm: s, clearMm: clear, V: c.V, Vr: c.Vr, li: c.li, rwl: c.niosh?.RWL ?? null, reasons: tier.assist ? c.reasons : [] }],
        s + clear + cfg.cabinet.shelfMm,
      );
    }
  };
  rec([], cfg.cabinet.plinthMm);
  const all = [...best.values()];
  const dominated = (p) =>
    all.some(
      (q) =>
        q !== p &&
        CLASSES.every((c) => q.totalCounts[c] >= p.totalCounts[c]) &&
        q.assistShelves <= p.assistShelves &&
        q.stairShelves <= p.stairShelves &&
        (CLASSES.some((c) => q.totalCounts[c] > p.totalCounts[c]) || q.assistShelves < p.assistShelves || q.stairShelves < p.stairShelves),
    );
  return all
    .filter((p) => !dominated(p))
    .map(({ stack, ...t }) => {
      const top = stack[stack.length - 1];
      const usedTopMm = top.surfaceMm + top.clearMm;
      return {
        id: `F-${stackCode(stack)}`,
        code: stackCode(stack),
        shelves: stack,
        ...t,
        usedTopMm,
        unusedTopMm: cfg.cabinet.heightMm - usedTopMm,
        maxLi: Math.max(...stack.map((s) => s.li ?? 0)),
      };
    })
    .sort((a, b) => a.assistShelves - b.assistShelves || b.totalCounts.L - a.totalCounts.L || b.totalCounts.M - a.totalCounts.M || b.totalCounts.T - a.totalCounts.T);
}

function preferStack(a, b) {
  // Fewer staircase shelves, then heavier classes lower in the cabinet, then the lower worst-case lifting index.
  const stairs = (s) => s.filter((x) => x.stair).length;
  const ds = stairs(a) - stairs(b);
  if (ds) return ds;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = CLASS_RANK[a[i].cls] - CLASS_RANK[b[i].cls];
    if (d) return d;
  }
  const maxLi = (s) => Math.max(...s.map((x) => x.li ?? 0));
  return maxLi(a) - maxLi(b);
}

/**
 * Enumerates every floor-reachable shelf stack (bottom → top) that fits the cabinet and passes the
 * lifting rules, keeps the best stack per (L, M, T) count, then drops count vectors dominated by
 * another. Each floor profile also lists its staircase "top-ups": stacks of stair-only shelves that
 * fill the space above its highest floor shelf (the floor layout itself is never changed by them).
 */
export function enumerateProfiles(cfg) {
  const lm = landmarks(cfg.operator);
  const stacks = [];
  const rec = (stack, s) => {
    let extended = false;
    for (const cls of CLASSES) {
      const chk = checkShelf(s, cls, cfg, lm);
      if (!chk.ok) continue;
      extended = true;
      const clear = cfg.classes[cls].clearMm;
      rec([...stack, { cls, stair: false, surfaceMm: s, clearMm: clear, V: chk.V, Vr: chk.V, li: chk.li, rwl: chk.niosh?.RWL ?? null }], s + clear + cfg.cabinet.shelfMm);
    }
    if (!extended && stack.length) stacks.push(stack);
  };
  rec([], cfg.cabinet.plinthMm);

  const byCounts = new Map();
  for (const st of stacks) {
    const counts = { L: 0, M: 0, T: 0 };
    st.forEach((s) => counts[s.cls]++);
    const key = `${counts.L}-${counts.M}-${counts.T}`;
    const prev = byCounts.get(key);
    if (!prev || preferStack(st, prev.stack) < 0) byCounts.set(key, { stack: st, counts });
  }
  const all = [...byCounts.values()];
  const dominated = (p) =>
    all.some(
      (q) => q !== p && CLASSES.every((c) => q.counts[c] >= p.counts[c]) && CLASSES.some((c) => q.counts[c] > p.counts[c]),
    );
  const profiles = all
    .filter((p) => !dominated(p))
    .map(({ stack, counts }) => {
      const top = stack[stack.length - 1];
      const usedTopMm = top.surfaceMm + top.clearMm;
      return {
        id: `P-${stackCode(stack)}`,
        code: stackCode(stack),
        shelves: stack,
        counts,
        usedTopMm,
        unusedTopMm: cfg.cabinet.heightMm - usedTopMm,
        maxLi: Math.max(...stack.map((s) => s.li ?? 0)),
        extensions: stairExtensions(usedTopMm + cfg.cabinet.shelfMm, cfg, lm),
      };
    })
    .sort((a, b) => b.counts.L - a.counts.L || b.counts.M - a.counts.M || b.counts.T - a.counts.T);
  return { profiles, stacksEnumerated: stacks.length, countVectors: all.length, landmarks: lm };
}

/**
 * Stair-only shelf stacks starting at surface height `start` (above the floor layout), one per
 * count vector, always including the empty top-up. Only classes allowed on the staircase are used.
 */
export function stairExtensions(start, cfg, lm = landmarks(cfg.operator)) {
  const none = { code: '', shelves: [], counts: { L: 0, M: 0, T: 0 }, shelfCount: 0, usedTopMm: start - cfg.cabinet.shelfMm };
  if (!cfg.stair?.enabled) return [none];
  const found = [];
  const rec = (stack, s) => {
    let extended = false;
    for (const cls of CLASSES) {
      if (!stairAllowed(cls, cfg)) continue;
      const acc = shelfAccess(s, cls, cfg, lm);
      if (!acc.ok || !acc.stair) continue;
      extended = true;
      const clear = cfg.classes[cls].clearMm;
      const chk = acc.chk;
      rec([...stack, { cls, stair: true, surfaceMm: s, clearMm: clear, V: chk.V, Vr: chk.Vr, li: chk.li, rwl: chk.niosh?.RWL ?? null }], s + clear + cfg.cabinet.shelfMm);
    }
    if (!extended && stack.length) found.push(stack);
  };
  rec([], start);
  const byCounts = new Map();
  for (const st of found) {
    const counts = { L: 0, M: 0, T: 0 };
    st.forEach((s) => counts[s.cls]++);
    const key = `${counts.L}-${counts.M}-${counts.T}`;
    const maxLi = (x) => Math.max(...x.map((s) => s.li ?? 0));
    const prev = byCounts.get(key);
    if (!prev || maxLi(st) < maxLi(prev.shelves)) {
      const top = st[st.length - 1];
      byCounts.set(key, { code: stackCode(st), shelves: st, counts, shelfCount: st.length, usedTopMm: top.surfaceMm + top.clearMm });
    }
  }
  return [none, ...byCounts.values()];
}

/** A floor profile with a staircase top-up, as used by the capacity plan and the placement. */
export function withExtension(profile, ext, cabinetHeightMm) {
  const shelves = [...profile.shelves, ...ext.shelves];
  const total = { L: profile.counts.L + ext.counts.L, M: profile.counts.M + ext.counts.M, T: profile.counts.T + ext.counts.T };
  const usedTopMm = ext.shelves.length ? ext.usedTopMm : profile.usedTopMm;
  return {
    id: `${profile.id}${ext.code ? `+${ext.code}` : ''}`,
    floorId: profile.id,
    code: profile.code + ext.code,
    shelves,
    counts: profile.counts, // floor-reachable shelves per class
    stairCounts: ext.counts, // staircase shelves per class
    totalCounts: total,
    stairShelves: ext.shelfCount,
    usedTopMm,
    unusedTopMm: cabinetHeightMm - usedTopMm,
    maxLi: Math.max(...shelves.map((s) => s.li ?? 0)),
  };
}
