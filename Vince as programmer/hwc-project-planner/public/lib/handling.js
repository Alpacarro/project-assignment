import { tierOf } from './assign.js';

export const BLOCKER_BANDS = ['0', '1', '2', '3', '4', '5+'];
export const TIME_BANDS = [30, 60, 90, 120, 180, Infinity];

/** Modeled retrieval/return seconds and blocking cases for the storage unit holding item i (null if not housed). */
export function unitTimes(P, algo, i) {
  const R = P.results[algo];
  const cfg = R.cfg ?? P.cfg;
  const rep = P.measured?.byItem[i]?.rep ?? i;
  if (!(R.loc.cab[rep] >= 0)) return null;
  const pickSec = cfg.access.pickSec ?? 0;
  const b = P.matchedPack ? R.position?.[rep]?.blockers ?? 0 : 0;
  const access = R.metrics.secOf(rep);
  const blockerSec = cfg.access.blockerSec ?? 0;
  return { rep, blockers: b, retrievalSec: access + b * blockerSec, returnSec: access - pickSec + (cfg.access.returnSec ?? pickSec) + b * blockerSec };
}

/**
 * Pilot indicators for one algorithm of a plan, per storage unit housed:
 *   retrieval t_r = access time (walk, carriages, pick, height, stair/assist) + b × blocker time
 *   return    t_b = access time − pick time + put-back time + b × blocker time
 * where b = cases that must be taken out and put back to reach the unit (above it in a stack or tray,
 * or in front of it on a multi-row shelf). Each blocking case is moved once per retrieval and once per return.
 * Blockers are only modeled for matched-case packing, where every case has a shelf position.
 */
export function handlingIndicators(P, algo) {
  const R = P.results[algo];
  if (!R?.metrics) return null;
  const cfg = R.cfg ?? P.cfg;
  const pickSec = cfg.access.pickSec ?? 0;
  const returnSec = cfg.access.returnSec ?? pickSec;
  const blockerSec = cfg.access.blockerSec ?? 0;
  const housed = Object.values((R.capacity ?? P.capacity).housed).flat();
  const pos = R.position ?? null;
  const blockersModeled = !!P.matchedPack;
  const f = P.f;
  let fSum = 0, retSum = 0, backSum = 0, blockSum = 0, blockedRetr = 0, maxBlockers = 0, casesBlocked = 0;
  let rearRow = 0, stackedUnder = 0, trayUnder = 0, stair = 0, assist = 0;
  const blockerHist = BLOCKER_BANDS.map((label) => ({ label, cases: 0, retrievals: 0 }));
  const timeHist = TIME_BANDS.map((max) => ({ max, cases: 0, retrievals: 0 }));
  for (const i of housed) {
    const { blockers: b, retrievalSec: tr, returnSec: tb } = unitTimes(P, algo, i);
    const w = f[i];
    fSum += w; retSum += w * tr; backSum += w * tb; blockSum += w * b;
    if (b > 0) { casesBlocked++; blockedRetr += w; }
    maxBlockers = Math.max(maxBlockers, b);
    const hb = blockerHist[Math.min(b, 5)];
    hb.cases++; hb.retrievals += w;
    const ht = timeHist.find((x) => tr <= x.max);
    ht.cases++; ht.retrievals += w;
    const p = pos?.[i];
    if (p?.behind) rearRow++;
    if (p?.stack && p.stack.layer < p.stack.layers) stackedUnder++;
    if (p?.inTray && b > (p.frontBlockers ?? 0)) trayUnder++;
    const sh = R.cabinets[R.loc.cab[i]]?.shelves[R.loc.shelf[i]];
    const tier = R.access?.get(i)?.tier ?? (sh ? tierOf(sh) : null);
    if (tier === 1) stair++;
    if (tier === 2) assist++;
  }

  const shelves = R.cabinets.flatMap((c) => c?.shelves ?? []);
  const usedShelves = shelves.filter((s) => s.items.length);
  const W = cfg.cabinet.widthMm;
  const shelfArea = P.matchedPack ? usedShelves.reduce((n, s) => n + W * (s.depthMm ?? cfg.cabinet.depthMm), 0) : null;
  const footprint = P.matchedPack ? usedShelves.reduce((n, s) => n + (s.footprintMm2 ?? 0), 0) : null;
  const slotCap = P.matchedPack || P.rowTrial || R.asStored ? null : shelves.reduce((n, s) => n + (P.cap[s.cls] ?? 0), 0);
  return {
    casesStored: housed.length,
    cabinetsUsed: R.cabinets.filter((c) => c?.shelves.some((s) => s.items.length)).length,
    shelvesUsed: usedShelves.length,
    shelvesTotal: shelves.length,
    floorAreaFilled: shelfArea ? footprint / shelfArea : null,
    slotsFilled: slotCap ? housed.length / slotCap : null,
    space: R.space ?? null,
    retrievalsPerYear: fSum,
    retrievalSec: fSum ? retSum / fSum : 0,
    returnSec: fSum ? backSum / fSum : 0,
    retrievalHoursPerYear: retSum / 3600,
    returnHoursPerYear: backSum / 3600,
    totalHoursPerYear: (retSum + backSum) / 3600,
    blockerHoursPerYear: (2 * blockSum * blockerSec) / 3600,
    blockersModeled,
    meanBlockersPerRetrieval: fSum ? blockSum / fSum : 0,
    blockerMovesPerYear: 2 * blockSum,
    casesBlocked,
    blockedRetrievalShare: fSum ? blockedRetr / fSum : 0,
    maxBlockers,
    blockerHist,
    timeHist,
    difficulties: { rearRow, stackedUnder, trayUnder, stair, assist },
    params: { pickSec, returnSec, blockerSec },
  };
}

/** Summary of operator observations recorded during a pilot (optionally only one algorithm/plan). */
export function observationSummary(list) {
  const nums = (k) => list.map((o) => o[k]).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const mean = (a) => (a.length ? a.reduce((n, v) => n + v, 0) / a.length : null);
  const condition = { good: 0, minor: 0, damaged: 0 };
  for (const o of list) if (o.condition in condition) condition[o.condition]++;
  const difficulty = [1, 2, 3, 4, 5].map((d) => list.filter((o) => o.difficulty === d).length);
  return {
    n: list.length,
    retrievalSec: mean(nums('retrievalSec')),
    returnSec: mean(nums('returnSec')),
    blockersMoved: mean(nums('blockersMoved')),
    difficulty: mean(nums('difficulty')),
    difficultyCounts: difficulty,
    condition,
  };
}
