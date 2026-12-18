import { CLASSES } from './classify.js';

/**
 * Chooses how many cabinets get each shelf profile (summing to `cabinetCount`) so that the housed
 * value Σ(1 + retrieval score) is maximal. Each class's items are sorted by value, so n shelves of a
 * class always house its n·capacity most valuable items (prefix sums make every evaluation O(1)).
 */
export function planCapacity({ profiles, cabinetCount, demand, cap, value }) {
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

  const shelves = shelvesOf(best.mix);
  const housed = {};
  const overflow = {};
  const slots = {};
  let valueHoused = 0;
  let valueTotal = 0;
  for (const c of CLASSES) {
    slots[c] = shelves[c] * cap[c];
    const n = Math.min(demand[c].length, slots[c]);
    housed[c] = demand[c].slice(0, n);
    overflow[c] = demand[c].slice(n);
    housed[c].forEach((i) => (valueHoused += value[i]));
    demand[c].forEach((i) => (valueTotal += value[i]));
  }
  return {
    mix: profiles.map((profile, i) => ({ profile, count: best.mix[i] })).filter((m) => m.count > 0),
    shelves,
    slots,
    housed,
    overflow,
    valueHoused,
    valueTotal,
  };
}
