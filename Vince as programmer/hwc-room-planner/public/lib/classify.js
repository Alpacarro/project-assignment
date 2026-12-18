import { quantile, naturalBreak2Log } from './stats.js';

export const CLASSES = ['L', 'M', 'T'];

/** Real shelf levels look like "3", "12", "2F", "1B". Codes such as "O", "." or "-" are not levels. */
export const isLevelDrawer = (dr) => /^\d{1,2}[A-Z]?$/.test(dr);

const shelfKey = (it) => `${it.cab}|${it.dr}`;

function majority(v) {
  let best = null;
  let tot = 0;
  for (const c of CLASSES) {
    tot += v[c];
    // Strict ">" keeps the heavier class on ties: the safer assumption for lifting.
    if (best === null || v[c] > v[best]) best = c;
  }
  return { cls: best, tot, share: tot ? v[best] / tot : 0 };
}

/**
 * Size classification from shelf density.
 * Counts use every physical item (any status), because obsolete items still occupy shelf space.
 */
export function classifyItems(items, opts) {
  const counts = new Map();
  for (const it of items) {
    if (!isLevelDrawer(it.dr)) continue;
    counts.set(shelfKey(it), (counts.get(shelfKey(it)) ?? 0) + 1);
  }
  const shelves = [...counts].map(([key, count]) => {
    const [cab, dr] = key.split('|');
    return { key, cab, dr, count, reliable: count >= opts.minShelfItems, cls: null };
  });

  const upper = shelves.filter((s) => s.reliable && s.count >= opts.largeBelow).map((s) => s.count);
  const natural = naturalBreak2Log(upper);
  const tinyFrom = natural?.threshold ?? opts.fallbackBreak;
  const shelfClass = (n) => (n < opts.largeBelow ? 'L' : n < tinyFrom ? 'M' : 'T');
  for (const s of shelves) if (s.reliable) s.cls = shelfClass(s.count);
  const byKey = new Map(shelves.map((s) => [s.key, s]));

  const votesTS = new Map();
  const votesT = new Map();
  const add = (m, k, c) => {
    let v = m.get(k);
    if (!v) m.set(k, (v = { L: 0, M: 0, T: 0 }));
    v[c]++;
  };
  const direct = items.map((it) => {
    const s = isLevelDrawer(it.dr) ? byKey.get(shelfKey(it)) : null;
    return s?.reliable ? s : null;
  });
  items.forEach((it, i) => {
    const s = direct[i];
    if (!s) return;
    add(votesTS, `${it.type}|${it.system}`, s.cls);
    add(votesT, it.type, s.cls);
  });

  const result = items.map((it, i) => {
    const s = direct[i];
    if (s) return { cls: s.cls, src: 'shelf', count: s.count };
    const sparse = isLevelDrawer(it.dr) ? byKey.get(shelfKey(it)) : null;
    const why = sparse ? `sparse shelf (${sparse.count} item${sparse.count === 1 ? '' : 's'})` : `no shelf level ("${it.dr || '—'}")`;
    const ts = votesTS.get(`${it.type}|${it.system}`);
    if (ts) {
      const m = majority(ts);
      if (m.tot >= opts.minGroupVotes) return { cls: m.cls, src: 'type+system', votes: m.tot, share: m.share, why };
    }
    const t = votesT.get(it.type);
    if (t) {
      const m = majority(t);
      if (m.tot >= opts.minGroupVotes) return { cls: m.cls, src: 'type', votes: m.tot, share: m.share, why };
    }
    return { cls: 'M', src: 'default', why };
  });

  const classStats = {};
  for (const c of CLASSES) {
    const arr = shelves.filter((s) => s.cls === c).map((s) => s.count).sort((a, b) => a - b);
    classStats[c] = {
      shelves: arr.length,
      items: arr.reduce((a, b) => a + b, 0),
      min: arr[0] ?? 0,
      max: arr[arr.length - 1] ?? 0,
      p25: quantile(arr, 0.25),
      p50: quantile(arr, 0.5),
      p75: quantile(arr, 0.75),
      p90: quantile(arr, 0.9),
    };
  }
  return { largeBelow: opts.largeBelow, tinyFrom, natural, shelves, result, classStats, votesTS, votesT };
}
