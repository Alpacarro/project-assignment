import { CLASSES } from './classify.js';

export const NOT_PLACED = -1;

export function assignmentCoverage(items, loc, eligible) {
  let total = 0, assigned = 0;
  for (const item of items) {
    if (!eligible(item)) continue;
    total++;
    if (loc.cab[item.i] >= 0) assigned++;
  }
  return { assigned, total, fraction: total ? assigned / total : null };
}

function newLocation(n) {
  return {
    cab: new Int16Array(n).fill(NOT_PLACED),
    shelf: new Int8Array(n).fill(-1),
    slot: new Int16Array(n).fill(0),
    rank: new Int32Array(n).fill(0), // position in the class queue the algorithm consumed
  };
}

function cabinetShell(cab, profile) {
  return {
    idx: cab.idx,
    id: cab.id,
    profileId: profile.id,
    profileCode: profile.code,
    shelves: profile.shelves.map((s, k) => ({
      level: k + 1,
      cls: s.cls,
      surfaceMm: s.surfaceMm,
      clearMm: s.clearMm,
      V: s.V,
      Vr: s.Vr ?? s.V,
      li: s.li,
      stair: !!s.stair,
      assist: !!s.assist,
      fromStep: !!s.fromStep,
      reasons: s.reasons ?? [],
      items: [],
    })),
    why: null,
  };
}

/** Access tier of a shelf: 0 floor, 1 staircase, 2 lift assist. */
export const tierOf = (s) => (s.assist ? 2 : s.stair ? 1 : 0);
const TIERS = [0, 1, 2];

/**
 * Shelves of one class ordered best first: floor-reachable shelves, then staircase, then lift assist;
 * inside a tier the hand height closest to elbow height (the "golden zone") comes first.
 */
function shelfOrder(res, cls, goldenCm) {
  return res.shelves
    .map((s, k) => ({ s, k }))
    .filter((x) => x.s.cls === cls)
    .sort((a, b) => tierOf(a.s) - tierOf(b.s) || Math.abs(a.s.V - goldenCm) - Math.abs(b.s.V - goldenCm) || a.k - b.k)
    .map((x) => x.k);
}

function fillShelves(res, cls, items, cap, goldenCm, loc, rankStart, tier = 0) {
  const order = shelfOrder(res, cls, goldenCm).filter((k) => tierOf(res.shelves[k]) === tier);
  order.forEach((k, j) => {
    const chunk = items.slice(j * cap, (j + 1) * cap);
    res.shelves[k].items = chunk;
    chunk.forEach((it, s) => {
      loc.cab[it] = res.idx;
      loc.shelf[it] = k;
      loc.slot[it] = s + 1;
      loc.rank[it] = rankStart + j * cap + s + 1;
    });
  });
}

/** Slots of a class in one cabinet of this profile, for one access tier. */
function tierCount(profile, cls, cap, tier) {
  const counts = [profile.counts, profile.stairCounts, profile.assistCounts][tier];
  return (counts?.[cls] ?? 0) * cap[cls];
}

/**
 * Splits each class's housed items by access tier: the most retrieved get the floor-reachable slots
 * (like the capacity plan), the next the staircase slots, and the rest the lift-assist slots.
 * `limits` = [floorSlots, stairSlots] per class.
 */
function splitByAccess(housed, limits, f) {
  const tiers = TIERS.map(() => ({}));
  for (const c of CLASSES) {
    const byScore = housed[c].slice().sort((a, b) => f[b] - f[a] || a - b);
    let pos = 0;
    TIERS.forEach((t) => {
      const n = t < 2 && limits?.[t] ? Math.min(byScore.length - pos, limits[t][c]) : byScore.length - pos;
      tiers[t][c] = byScore.slice(pos, pos + n);
      pos += n;
    });
  }
  return tiers;
}

/**
 * Algorithm 1 — frequency based (popularity slotting). Also used by algorithm 3 (fit-all) on its own mix.
 * Cabinets are visited in order of access time from the exit; each takes the remaining shelf profile
 * that captures the most retrievals from the hottest items still waiting, then the hottest chunk of each
 * class goes to that class's shelf nearest elbow height.
 */
export function placeFrequency({ room, mix, housed, tierSlots, cap, f, goldenCm, nItems, algo = 'frequency' }) {
  const loc = newLocation(nItems);
  const remaining = new Map(mix.map((m) => [m.profile.id, m.count]));
  const split = splitByAccess(housed, tierSlots, f);
  const queue = (list) => {
    const pre = new Float64Array(list.length + 1);
    list.forEach((it, i) => (pre[i + 1] = pre[i] + f[it]));
    return { list, pre, pos: 0 };
  };
  // q[t][c]: queue of class c in access tier t; offset[t][c]: rank of its first item within the class.
  const q = TIERS.map((t) => Object.fromEntries(CLASSES.map((c) => [c, queue(split[t][c])])));
  const offset = TIERS.map((t) => Object.fromEntries(CLASSES.map((c) => [c, TIERS.slice(0, t).reduce((s, u) => s + split[u][c].length, 0)])));
  const order = [...room.cabinets].sort((a, b) => a.accessSec - b.accessSec || a.idx - b.idx);
  const cabinets = new Array(room.cabinets.length);
  for (const cab of order) {
    let best = null;
    const candidates = [];
    for (const m of mix) {
      const left = remaining.get(m.profile.id);
      if (!left) continue;
      let gain = 0;
      for (const c of CLASSES) {
        for (const t of TIERS) {
          const Q = q[t][c];
          const a = Q.pos;
          const b = Math.min(Q.list.length, a + tierCount(m.profile, c, cap, t));
          gain += Q.pre[b] - Q.pre[a];
        }
      }
      candidates.push({ code: m.profile.code, gain });
      if (!best || gain > best.gain + 1e-9 || (Math.abs(gain - best.gain) <= 1e-9 && left > best.left)) {
        best = { profile: m.profile, gain, left };
      }
    }
    remaining.set(best.profile.id, best.left - 1);
    const res = cabinetShell(cab, best.profile);
    for (const c of CLASSES) {
      for (const t of TIERS) {
        const Q = q[t][c];
        const start = Q.pos;
        const items = Q.list.slice(start, start + tierCount(best.profile, c, cap, t));
        Q.pos += items.length;
        fillShelves(res, c, items, cap[c], goldenCm, loc, offset[t][c] + start, t);
      }
    }
    res.why = {
      algo,
      accessRank: cab.accessRank,
      accessSec: cab.accessSec,
      gain: best.gain,
      candidates: candidates.sort((a, b) => b.gain - a.gain),
    };
    cabinets[cab.idx] = res;
  }
  return { cabinets, loc };
}

/**
 * Algorithm 2 — family based.
 * Families are ordered (platform heat ↓, then family heat ↓) and streamed along a contiguous path of
 * cabinet faces (nearest the exit first, inside a face from the centre aisle outwards). Each class has
 * its own stream in the same family order; every cabinet picks the remaining profile that keeps the
 * Large / Mid / Tiny streams on the same family, so one family's boards, cards and checkers stay together.
 */
export function placeFamily({ room, mix, housed, tierSlots, cap, f, fam, plat, goldenCm, nItems }) {
  const loc = newLocation(nItems);
  const split = splitByAccess(housed, tierSlots, f);
  const info = new Map();
  for (const c of CLASSES) {
    for (const it of housed[c]) {
      let x = info.get(fam[it]);
      if (!x) info.set(fam[it], (x = { key: fam[it], heat: 0, n: 0, counts: { L: 0, M: 0, T: 0 }, plats: new Map() }));
      x.heat += f[it];
      x.n++;
      x.counts[c]++;
      x.plats.set(plat[it], (x.plats.get(plat[it]) ?? 0) + 1);
    }
  }
  const platHeat = new Map();
  for (const x of info.values()) {
    x.platform = [...x.plats].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    platHeat.set(x.platform, (platHeat.get(x.platform) ?? 0) + x.heat);
  }
  const families = [...info.values()].sort(
    (a, b) =>
      platHeat.get(b.platform) - platHeat.get(a.platform) ||
      a.platform.localeCompare(b.platform) ||
      b.heat - a.heat ||
      a.key.localeCompare(b.key),
  );
  const famRank = new Map(families.map((x, i) => [x.key, i]));
  families.forEach((x, i) => (x.rank = i + 1));

  const q = {};
  const remSlots = { L: 0, M: 0, T: 0 };
  const familyOrder = (list) => list.slice().sort((a, b) => famRank.get(fam[a]) - famRank.get(fam[b]) || f[b] - f[a] || a - b);
  for (const c of CLASSES) {
    const list = familyOrder(split[0][c]);
    q[c] = { list, ranks: Int32Array.from(list, (it) => famRank.get(fam[it])), pos: 0 };
    for (const m of mix) remSlots[c] += m.count * tierCount(m.profile, c, cap, 0);
  }
  const upperBound = (arr, from, F) => {
    let lo = from;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= F) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // Family-synchronous fill: every stream advances to the family boundary of the slowest stream.
  // A class may leave slots empty only while it has spare capacity left (slack), so nothing is stranded.
  const syncTake = (profile) => {
    let F = Infinity;
    for (const c of CLASSES) {
      const capC = tierCount(profile, c, cap, 0);
      const end = q[c].pos + capC;
      if (capC > 0 && end < q[c].list.length) F = Math.min(F, q[c].ranks[end]);
    }
    const take = {};
    let taken = 0;
    const heads = [];
    for (const c of CLASSES) {
      const { pos, list, ranks } = q[c];
      const capC = tierCount(profile, c, cap, 0);
      const remItems = list.length - pos;
      const slack = remSlots[c] - remItems;
      const most = Math.min(capC, remItems);
      const want = F === Infinity ? most : upperBound(ranks, pos, F) - pos;
      const n = Math.max(Math.max(0, capC - slack), Math.min(want, most));
      take[c] = n;
      taken += n;
      if (pos + n < list.length) heads.push(ranks[pos + n]);
    }
    return { take, taken, spread: heads.length ? Math.max(...heads) - Math.min(...heads) : 0 };
  };

  const faces = new Map();
  for (const cab of room.cabinets) {
    if (!faces.has(cab.faceId)) faces.set(cab.faceId, []);
    faces.get(cab.faceId).push(cab);
  }
  const faceList = [...faces.values()]
    .map((cabs) => ({ cabs: cabs.sort((a, b) => a.pos - b.pos), cost: cabs.reduce((s, c) => s + c.accessSec, 0) / cabs.length }))
    .sort((a, b) => a.cost - b.cost || a.cabs[0].idx - b.cabs[0].idx);
  const path = faceList.flatMap((x) => x.cabs);

  const remaining = new Map(mix.map((m) => [m.profile.id, m.count]));
  const cabinets = new Array(room.cabinets.length);
  path.forEach((cab, step) => {
    let best = null;
    for (const m of mix) {
      const left = remaining.get(m.profile.id);
      if (!left) continue;
      const t = syncTake(m.profile);
      if (
        !best ||
        t.spread < best.spread ||
        (t.spread === best.spread && (t.taken > best.taken || (t.taken === best.taken && left > best.left)))
      ) {
        best = { profile: m.profile, ...t, left };
      }
    }
    remaining.set(best.profile.id, best.left - 1);
    const res = cabinetShell(cab, best.profile);
    const famsHere = new Set();
    for (const c of CLASSES) {
      const start = q[c].pos;
      const items = q[c].list.slice(start, start + best.take[c]);
      q[c].pos += items.length;
      remSlots[c] -= tierCount(best.profile, c, cap, 0);
      items.forEach((it) => famsHere.add(fam[it]));
      fillShelves(res, c, items, cap[c], goldenCm, loc, start);
    }
    res.why = { algo: 'family', step: step + 1, spread: best.spread, families: [...famsHere] };
    cabinets[cab.idx] = res;
  });
  // Staircase (then lift-assist) pass: the remaining, least retrieved items of each class follow the
  // same path, in family order, on the staircase / lift-assist shelves of the cabinets chosen above.
  for (const t of [1, 2]) {
    for (const c of CLASSES) {
      const list = familyOrder(split[t][c]);
      const rankStart = q[c].list.length + (t === 2 ? split[1][c].length : 0);
      let pos = 0;
      for (const idx of path.map((x) => x.idx)) {
        if (pos >= list.length) break;
        const res = cabinets[idx];
        const n = res.shelves.filter((s) => tierOf(s) === t && s.cls === c).length * cap[c];
        if (!n) continue;
        const items = list.slice(pos, pos + n);
        fillShelves(res, c, items, cap[c], goldenCm, loc, rankStart + pos, t);
        items.forEach((it) => res.why.families.includes(fam[it]) || res.why.families.push(fam[it]));
        pos += items.length;
      }
    }
  }
  return { cabinets, loc, families, famRank, path: path.map((c) => c.idx) };
}

/** Retrieval-time and family-cohesion metrics so the algorithms can be compared like for like. */
export function evaluate({ result, room, f, fam, housedAll, goldenCm, verticalSecPerCm, stairSec = 0, assistSec = 0 }) {
  const { loc, cabinets } = result;
  let fSum = 0;
  let fSec = 0;
  let stairRetrievals = 0;
  let stairItems = 0;
  let assistRetrievals = 0;
  let assistItems = 0;
  const penalty = [0, stairSec, assistSec];
  const secOf = (it) => {
    const cab = room.cabinets[loc.cab[it]];
    const sh = cabinets[loc.cab[it]].shelves[loc.shelf[it]];
    return cab.accessSec + verticalSecPerCm * Math.abs(sh.V - goldenCm) + penalty[tierOf(sh)];
  };
  const famCabs = new Map();
  for (const it of housedAll) {
    const s = secOf(it);
    const sh = cabinets[loc.cab[it]].shelves[loc.shelf[it]];
    if (sh.stair) {
      stairItems++;
      stairRetrievals += f[it];
    }
    if (sh.assist) {
      assistItems++;
      assistRetrievals += f[it];
    }
    fSum += f[it];
    fSec += f[it] * s;
    let x = famCabs.get(fam[it]);
    if (!x) famCabs.set(fam[it], (x = { cabs: new Map(), faces: new Set(), n: 0 }));
    x.cabs.set(loc.cab[it], (x.cabs.get(loc.cab[it]) ?? 0) + 1);
    x.faces.add(room.cabinets[loc.cab[it]].faceId);
    x.n++;
  }
  let multi = 0;
  let oneCab = 0;
  let oneFace = 0;
  let cabSum = 0;
  let modalItems = 0;
  let multiItems = 0;
  for (const x of famCabs.values()) {
    if (x.n < 2) continue;
    multi++;
    multiItems += x.n;
    cabSum += x.cabs.size;
    if (x.cabs.size === 1) oneCab++;
    if (x.faces.size === 1) oneFace++;
    modalItems += Math.max(...x.cabs.values());
  }
  return {
    weightedSec: fSum ? fSec / fSum : 0,
    operatorHoursPerYear: fSec / 3600,
    families: multi,
    meanCabinetsPerFamily: multi ? cabSum / multi : 0,
    pctFamiliesOneCabinet: multi ? oneCab / multi : 0,
    pctFamiliesOneFace: multi ? oneFace / multi : 0,
    pctItemsWithFamilyCore: multiItems ? modalItems / multiItems : 0,
    stairItems,
    stairRetrievalsPerYear: stairRetrievals,
    stairShareOfRetrievals: fSum ? stairRetrievals / fSum : 0,
    assistItems,
    assistRetrievalsPerYear: assistRetrievals,
    assistShareOfRetrievals: fSum ? assistRetrievals / fSum : 0,
    itemsHoused: housedAll.length,
    secOf,
  };
}
