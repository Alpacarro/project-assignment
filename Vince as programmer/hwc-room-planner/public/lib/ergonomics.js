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

/** Lifting check for a hand height V (cm) and a size class. */
export function checkHandHeight(V, cls, cfg, lm = landmarks(cfg.operator)) {
  const c = cfg.classes[cls];
  const [loK, hiK] = cfg.zones[cls];
  const lo = lm[loK];
  const hi = lm[hiK];
  const reasons = [];
  if (V < lo - 1e-9) reasons.push(`hand height ${V.toFixed(1)} cm is below ${LANDMARK_LABELS[loK]} (${lo.toFixed(1)} cm)`);
  if (V > hi + 1e-9) reasons.push(`hand height ${V.toFixed(1)} cm is above ${LANDMARK_LABELS[hiK]} (${hi.toFixed(1)} cm)`);
  let n = null;
  let li = null;
  // NIOSH is only defined up to V = 175 cm. Tiny items (< 2 kg) above that are governed by reach alone.
  if (cls !== 'T' || V <= 175) {
    n = niosh({
      Vcm: V,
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
  return { ok: reasons.length === 0, V, lo, hi, loK, hiK, niosh: n, li, reasons };
}

export function checkShelf(surfaceMm, cls, cfg, lm = landmarks(cfg.operator)) {
  const c = cfg.classes[cls];
  const chk = checkHandHeight((surfaceMm + c.gripMm) / 10, cls, cfg, lm);
  if (surfaceMm + c.clearMm > cfg.cabinet.heightMm) {
    chk.ok = false;
    chk.reasons.push('shelf opening exceeds cabinet height');
  }
  return chk;
}

/** Continuous hand-height ranges (cm) in which a class passes every rule. */
export function allowedBands(cls, cfg, lm = landmarks(cfg.operator), step = 0.5) {
  const bands = [];
  let start = null;
  for (let V = 0; V <= 260 + 1e-9; V += step) {
    const ok = checkHandHeight(V, cls, cfg, lm).ok;
    if (ok && start === null) start = V;
    if (!ok && start !== null) {
      bands.push([start, V - step]);
      start = null;
    }
  }
  if (start !== null) bands.push([start, 260]);
  return bands;
}

const stackCode = (stack) => stack.map((s) => s.cls).join('');

function preferStack(a, b) {
  // Heavier classes lower in the cabinet, then the lower worst-case lifting index.
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = CLASS_RANK[a[i].cls] - CLASS_RANK[b[i].cls];
    if (d) return d;
  }
  const maxLi = (s) => Math.max(...s.map((x) => x.li ?? 0));
  return maxLi(a) - maxLi(b);
}

/**
 * Enumerates every shelf stack (bottom → top) that fits the cabinet and passes the lifting rules,
 * keeps the best stack per (L, M, T) count, then drops count vectors dominated by another.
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
      rec([...stack, { cls, surfaceMm: s, clearMm: clear, V: chk.V, li: chk.li, rwl: chk.niosh?.RWL ?? null }], s + clear + cfg.cabinet.shelfMm);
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
      };
    })
    .sort((a, b) => b.counts.L - a.counts.L || b.counts.M - a.counts.M || b.counts.T - a.counts.T);
  return { profiles, stacksEnumerated: stacks.length, countVectors: all.length, landmarks: lm };
}
