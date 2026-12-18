import { CLASSES } from './classify.js';
import { withExtension } from './ergonomics.js';

/**
 * Stage 1 chooses how many cabinets get each floor-reachable shelf profile (summing to `cabinetCount`)
 * so that the housed value Σ(1 + retrieval score) is maximal. Each class's items are sorted by value,
 * so n shelves of a class always house its n·capacity most valuable items (prefix sums make every
 * evaluation O(1)). Stage 2 then adds staircase shelves above the floor layout.
 */
export function planCapacity({ profiles, cabinetCount, demand, cap, value, cabinetHeightMm = Infinity }) {
  const prefix = {};
  for (const c of CLASSES) {
    const list = demand[c];
    const chunks = Math.ceil(list.length / cap[c]);
    const p = new Float64Array(chunks + 1);
    for (let j = 0; j < chunks; j++) {
      let s = 0;
      for (let k = j * cap[c]; k < Math.min(list.length, (j + 1) * cap[c]); k++) s += value[list[k]];
      p[j + 1] = p[j] + s;
    }
    prefix[c] = p;
  }
  const shelvesOf = (mix) => {
    const n = { L: 0, M: 0, T: 0 };
    mix.forEach((cnt, i) => CLASSES.forEach((c) => (n[c] += cnt * profiles[i].counts[c])));
    return n;
  };
  const score = (mix) => {
    const n = shelvesOf(mix);
    let s = 0;
    let headroom = Infinity;
    for (const c of CLASSES) {
      const p = prefix[c];
      s += p[Math.min(n[c], p.length - 1)];
      if (demand[c].length) headroom = Math.min(headroom, (n[c] * cap[c]) / demand[c].length);
    }
    // Secondary goal: when everything fits, keep spare capacity balanced across classes.
    return s + 1e-6 * Math.min(Number.isFinite(headroom) ? headroom : 0, 100);
  };

  const P = profiles.length;
  const N = cabinetCount;
  let best = null;
  const consider = (mix) => {
    const s = score(mix);
    if (!best || s > best.s + 1e-12) best = { mix: mix.slice(), s };
  };
  for (let i = 0; i < P; i++) {
    const m = new Array(P).fill(0);
    m[i] = N;
    consider(m);
    for (let j = i + 1; j < P; j++) {
      for (let a = 1; a < N; a++) {
        m.fill(0);
        m[i] = a;
        m[j] = N - a;
        consider(m);
      }
    }
  }
  // Local search: move blocks of cabinets between profiles while it helps.
  let improved = true;
  let iterations = 0;
  while (improved && iterations++ < 10_000) {
    improved = false;
    for (const step of [16, 8, 4, 2, 1]) {
      for (let i = 0; i < P; i++) {
        for (let j = 0; j < P; j++) {
          if (i === j || best.mix[i] < step) continue;
          const m = best.mix.slice();
          m[i] -= step;
          m[j] += step;
          const s = score(m);
          if (s > best.s + 1e-12) {
            best = { mix: m, s };
            improved = true;
          }
        }
      }
    }
  }

  // Stage 2 — staircase top-ups. The floor mix above is final; every cabinet of a profile gets the same
  // top-up, chosen to house the most remaining (overflow) value, then the most extra slots.
  const floorShelves = shelvesOf(best.mix);
  const totalShelves = { ...floorShelves };
  const stairShelves = { L: 0, M: 0, T: 0 };
  const housedValue = (n) => CLASSES.reduce((s, c) => s + prefix[c][Math.min(n[c], prefix[c].length - 1)], 0);
  const chosen = profiles
    .map((profile, i) => ({ profile, count: best.mix[i] }))
    .filter((m) => m.count > 0)
    .sort((a, b) => b.count - a.count);
  const mix = chosen.map(({ profile, count }) => {
    const options = profile.extensions?.length ? profile.extensions : [{ code: '', shelves: [], counts: { L: 0, M: 0, T: 0 }, shelfCount: 0 }];
    let pick = null;
    for (const ext of options) {
      const after = Object.fromEntries(CLASSES.map((c) => [c, totalShelves[c] + count * ext.counts[c]]));
      const gain = housedValue(after) - housedValue(totalShelves);
      const extraSlots = CLASSES.reduce((s, c) => s + count * ext.counts[c] * cap[c], 0);
      if (!pick || gain > pick.gain + 1e-9 || (Math.abs(gain - pick.gain) <= 1e-9 && (extraSlots > pick.extraSlots || (extraSlots === pick.extraSlots && ext.shelfCount < pick.ext.shelfCount)))) {
        pick = { ext, gain, extraSlots };
      }
    }
    for (const c of CLASSES) {
      totalShelves[c] += count * pick.ext.counts[c];
      stairShelves[c] += count * pick.ext.counts[c];
    }
    return { profile: withExtension(profile, pick.ext, cabinetHeightMm), count };
  });

  const housed = {};
  const overflow = {};
  const slots = {};
  const floorSlots = {};
  const stairSlots = {};
  const stairHoused = {};
  let valueHoused = 0;
  let valueTotal = 0;
  for (const c of CLASSES) {
    floorSlots[c] = floorShelves[c] * cap[c];
    stairSlots[c] = stairShelves[c] * cap[c];
    slots[c] = floorSlots[c] + stairSlots[c];
    const n = Math.min(demand[c].length, slots[c]);
    housed[c] = demand[c].slice(0, n);
    overflow[c] = demand[c].slice(n);
    // The most valuable items take the floor-reachable slots; the rest go up the staircase.
    stairHoused[c] = housed[c].slice(floorSlots[c]);
    housed[c].forEach((i) => (valueHoused += value[i]));
    demand[c].forEach((i) => (valueTotal += value[i]));
  }
  return {
    mix,
    shelves: totalShelves,
    floorShelves,
    stairShelves,
    slots,
    floorSlots,
    stairSlots,
    housed,
    stairHoused,
    overflow,
    valueHoused,
    valueTotal,
  };
}

/**
 * Fit-all capacity plan (algorithm 3). Chooses how many cabinets get each whole-cabinet stack so that,
 * in this order of priority,
 *   1. the number of overflow items is minimal (zero whenever the room can physically hold everything),
 *   2. as few lift-assist shelves as possible are actually used,
 *   3. the yearly time penalty Σ φ·(t_s on staircase shelves, t_a on lift-assist shelves) is minimal.
 * Housed items take floor slots first (most retrieved), then staircase slots, then lift-assist slots.
 *
 * Step A — exact DP over the cabinets on (Large shelves, Mid shelves) → most Tiny shelves, with the
 * lift-assist shelves priced in by a Lagrange weight μ (largest μ that keeps the minimum overflow).
 * Step B — exchange local search: swap up to 3 cabinets' stacks at a time while the plan improves.
 */
export function planFitAll({ profiles, cabinetCount, demand, cap, value, f, stairSec = 0, assistSec = 0 }) {
  const D = Object.fromEntries(CLASSES.map((c) => [c, demand[c].length]));
  const NL = Math.min(Math.ceil(D.L / cap.L), cabinetCount * Math.max(...profiles.map((p) => p.totalCounts.L)));
  const NM = Math.min(Math.ceil(D.M / cap.M), cabinetCount * Math.max(...profiles.map((p) => p.totalCounts.M)));
  const W = NM + 1;
  const S = (NL + 1) * W;
  const st = profiles.map((p) => ({ l: p.totalCounts.L, m: p.totalCounts.M, t: p.totalCounts.T, cost: p.assistShelves }));
  const overflowOf = (a, b, t) => Math.max(0, D.L - a * cap.L) + Math.max(0, D.M - b * cap.M) + Math.max(0, D.T - t * cap.T);

  const run = (mu) => {
    let sc = new Float64Array(S).fill(-Infinity);
    let tt = new Int32Array(S);
    let cc = new Int32Array(S);
    sc[0] = 0;
    const choice = [];
    const prev = [];
    for (let k = 0; k < cabinetCount; k++) {
      const ns = new Float64Array(S).fill(-Infinity);
      const nt = new Int32Array(S);
      const nc = new Int32Array(S);
      const ch = new Int16Array(S).fill(-1);
      const pv = new Int32Array(S);
      for (let s = 0; s < S; s++) {
        const v0 = sc[s];
        if (v0 === -Infinity) continue;
        const a = (s / W) | 0;
        const b = s - a * W;
        for (let j = 0; j < st.length; j++) {
          const x = st[j];
          const s2 = Math.min(NL, a + x.l) * W + Math.min(NM, b + x.m);
          const v = v0 + x.t - mu * x.cost;
          const t2 = tt[s] + x.t;
          if (v > ns[s2] + 1e-9 || (v > ns[s2] - 1e-9 && t2 > nt[s2])) {
            ns[s2] = v;
            nt[s2] = t2;
            nc[s2] = cc[s] + x.cost;
            ch[s2] = j;
            pv[s2] = s;
          }
        }
      }
      sc = ns;
      tt = nt;
      cc = nc;
      choice.push(ch);
      prev.push(pv);
    }
    let pick = null;
    for (let s = 0; s < S; s++) {
      if (sc[s] === -Infinity) continue;
      const a = (s / W) | 0;
      const o = overflowOf(a, s - a * W, tt[s]);
      if (!pick || o < pick.o || (o === pick.o && cc[s] < pick.cost)) pick = { s, o, cost: cc[s] };
    }
    const counts = new Array(profiles.length).fill(0);
    let s = pick.s;
    for (let k = cabinetCount - 1; k >= 0; k--) {
      counts[choice[k][s]]++;
      s = prev[k][s];
    }
    return { counts, overflow: pick.o, mu };
  };

  // Step A. μ = 1000 prices one lift-assist shelf like 1000 Tiny shelves. If that run still leaves
  // overflow, the μ = 0 run gives the true minimum and smaller μ are tried until one reaches it.
  let start = run(1000);
  if (start.overflow > 0) {
    const ref = run(0);
    start = ref;
    for (const mu of [10, 0.1, 0.001]) {
      const r = run(mu);
      if (r.overflow <= ref.overflow) {
        start = r;
        break;
      }
    }
  }

  // Step B. Objective of a mix from its shelf totals n[9] = floor L M T, stair L M T, assist L M T.
  const capA = CLASSES.map((c) => cap[c]);
  const DA = CLASSES.map((c) => D[c]);
  const FA = CLASSES.map((c) => {
    const p = new Float64Array(D[c] + 1);
    demand[c].forEach((i, k) => (p[k + 1] = p[k] + f[i]));
    return p;
  });
  const objective = (n, out) => {
    let overflow = 0;
    let assistUsed = 0;
    let penalty = 0;
    for (let k = 0; k < 3; k++) {
      const c = capA[k];
      const fl = n[k] * c;
      const sl = n[3 + k] * c;
      const h = Math.min(DA[k], fl + sl + n[6 + k] * c);
      const a1 = fl < h ? fl : h;
      const a2 = fl + sl < h ? fl + sl : h;
      overflow += DA[k] - h;
      assistUsed += Math.ceil((h - a2) / c);
      const Fk = FA[k];
      penalty += stairSec * (Fk[a2] - Fk[a1]) + assistSec * (Fk[h] - Fk[a2]);
    }
    out[0] = overflow;
    out[1] = assistUsed;
    out[2] = penalty;
    out[3] = n[6] + n[7] + n[8];
    out[4] = n[3] + n[4] + n[5];
    return out;
  };
  const less = (x, y) => {
    for (let k = 0; k < 5; k++) {
      const tol = k === 2 ? 1e-6 : 0;
      if (x[k] < y[k] - tol) return true;
      if (x[k] > y[k] + tol) return false;
    }
    return false;
  };
  const P = profiles.length;
  const V = new Float64Array(P * 9);
  profiles.forEach((p, i) =>
    [p.counts, p.stairCounts, p.assistCounts].forEach((t, g) => CLASSES.forEach((c, k) => (V[i * 9 + g * 3 + k] = t[c]))),
  );
  // Every multiset of 1–3 stacks, with its summed shelf vector (the cabinets to put in).
  const addSets = [[], [], []];
  for (let a = 0; a < P; a++) {
    addSets[0].push([a]);
    for (let b = a; b < P; b++) {
      addSets[1].push([a, b]);
      for (let c = b; c < P; c++) addSets[2].push([a, b, c]);
    }
  }
  const sumVec = (sets) => {
    const out = new Float64Array(sets.length * 9);
    sets.forEach((set, j) => set.forEach((i) => { for (let k = 0; k < 9; k++) out[j * 9 + k] += V[i * 9 + k]; }));
    return out;
  };
  const addVec = addSets.map(sumVec);
  const counts = start.counts.slice();
  const tot = new Float64Array(9);
  counts.forEach((cnt, i) => { for (let k = 0; k < 9; k++) tot[k] += cnt * V[i * 9 + k]; });
  let cur = objective(tot, new Float64Array(5));
  const trial = new Float64Array(9);
  const o = new Float64Array(5);
  for (let iter = 0; iter < 500; iter++) {
    const used = [];
    counts.forEach((c, i) => c > 0 && used.push(i));
    const remSets = [];
    for (let x = 0; x < used.length; x++) {
      remSets.push([used[x]]);
      for (let y = x; y < used.length; y++) {
        if (y === x && counts[used[x]] < 2) continue;
        remSets.push([used[x], used[y]]);
        for (let z = y; z < used.length; z++) {
          const set = [used[x], used[y], used[z]];
          if (set.some((i) => counts[i] < set.filter((j) => j === i).length)) continue;
          remSets.push(set);
        }
      }
    }
    let best = null;
    const base = new Float64Array(9);
    for (const rem of remSets) {
      base.set(tot);
      for (const i of rem) for (let k = 0; k < 9; k++) base[k] -= V[i * 9 + k];
      const g = rem.length - 1;
      const vecs = addVec[g];
      for (let j = 0, J = addSets[g].length; j < J; j++) {
        for (let k = 0; k < 9; k++) trial[k] = base[k] + vecs[j * 9 + k];
        objective(trial, o);
        if (less(o, best ? best.o : cur)) best = { o: o.slice(), rem, add: addSets[g][j], t: trial.slice() };
      }
    }
    if (!best) break;
    best.rem.forEach((i) => counts[i]--);
    best.add.forEach((i) => counts[i]++);
    tot.set(best.t);
    cur = best.o;
  }
  const mix = profiles
    .map((profile, i) => ({ profile, count: counts[i] }))
    .filter((m) => m.count > 0)
    .sort((a, b) => b.count - a.count);
  const z = () => ({ L: 0, M: 0, T: 0 });
  const floorShelves = z();
  const stairShelves = z();
  const assistShelves = z();
  for (const { profile, count } of mix) {
    for (const c of CLASSES) {
      floorShelves[c] += count * profile.counts[c];
      stairShelves[c] += count * profile.stairCounts[c];
      assistShelves[c] += count * profile.assistCounts[c];
    }
  }
  const out = {
    mix, floorShelves, stairShelves, assistShelves,
    shelves: z(), slots: z(), floorSlots: z(), stairSlots: z(), assistSlots: z(),
    housed: {}, stairHoused: {}, assistHoused: {}, overflow: {},
    valueHoused: 0, valueTotal: 0,
    mu: start.mu, penaltySecPerYear: cur[2], assistShelvesUsed: cur[1],
  };
  for (const c of CLASSES) {
    out.shelves[c] = floorShelves[c] + stairShelves[c] + assistShelves[c];
    out.floorSlots[c] = floorShelves[c] * cap[c];
    out.stairSlots[c] = stairShelves[c] * cap[c];
    out.assistSlots[c] = assistShelves[c] * cap[c];
    out.slots[c] = out.shelves[c] * cap[c];
    const n = Math.min(D[c], out.slots[c]);
    out.housed[c] = demand[c].slice(0, n);
    out.overflow[c] = demand[c].slice(n);
    out.stairHoused[c] = out.housed[c].slice(out.floorSlots[c], out.floorSlots[c] + out.stairSlots[c]);
    out.assistHoused[c] = out.housed[c].slice(out.floorSlots[c] + out.stairSlots[c]);
    out.housed[c].forEach((i) => (out.valueHoused += value[i]));
    demand[c].forEach((i) => (out.valueTotal += value[i]));
  }
  return out;
}