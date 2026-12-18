import { DEFAULTS, mergeConfig } from './config.js';
import { CLASSES, classifyItems } from './classify.js';
import { enumerateProfiles } from './ergonomics.js';
import { buildRoom } from './room.js';
import { familyKey, platformOf } from './family.js';
import { freqScore } from './frequency.js';
import { planCapacity } from './capacity.js';
import { placeFrequency, placeFamily, evaluate } from './assign.js';

export function decodeDataset(ds) {
  return ds.items.map((a, i) => ({
    i,
    b: a[0],
    name: a[1],
    type: a[2],
    system: a[3],
    cab: a[4],
    dr: a[5],
    status: a[6],
    loc: a[7],
    r: { m: a[8], y: a[9], y3: a[10], y5: a[11], all: a[12] },
    slot: a[13],
  }));
}

export function runPlan(items, userCfg) {
  const cfg = mergeConfig(DEFAULTS, userCfg);
  const n = items.length;

  const classification = classifyItems(items, cfg.classify);
  const cls = classification.result.map((r) => r.cls);
  const cap = {};
  for (const c of CLASSES) {
    const auto = Math.round(classification.classStats[c].p50) || { L: 12, M: 30, T: 100 }[c];
    cap[c] = Math.max(1, Math.round(cfg.classes[c].capacity ?? auto));
  }

  const f = new Float64Array(n);
  const value = new Float64Array(n);
  const fam = new Array(n);
  const plat = new Array(n);
  items.forEach((it, i) => {
    f[i] = freqScore(it.r, cfg.frequency.window);
    value[i] = 1 + f[i];
    fam[i] = familyKey(it.name);
    plat[i] = platformOf(it.system);
  });

  const excluded = new Set(cfg.statusExclude.map((s) => s.toUpperCase()));
  const active = items.filter((it) => !excluded.has(it.status.toUpperCase())).map((it) => it.i);
  const demand = { L: [], M: [], T: [] };
  for (const i of active) demand[cls[i]].push(i);
  for (const c of CLASSES) demand[c].sort((a, b) => value[b] - value[a] || a - b);

  const ergo = enumerateProfiles(cfg);
  const room = buildRoom(cfg);
  if (!ergo.profiles.length) {
    throw new Error('No shelf profile satisfies the lifting rules — relax the settings (e.g. operator height or shelf heights).');
  }
  const capacity = planCapacity({ profiles: ergo.profiles, cabinetCount: cfg.cabinet.count, demand, cap, value });
  const housedAll = CLASSES.flatMap((c) => capacity.housed[c]);
  const goldenCm = ergo.landmarks.elbow;
  const common = { room, mix: capacity.mix, housed: capacity.housed, cap, f, goldenCm, nItems: n };

  const frequency = placeFrequency(common);
  const family = placeFamily({ ...common, fam, plat });
  const evalArgs = { room, f, fam, housedAll, goldenCm, verticalSecPerCm: cfg.access.verticalSecPerCm };
  frequency.metrics = evaluate({ ...evalArgs, result: frequency });
  family.metrics = evaluate({ ...evalArgs, result: family });

  const status = new Array(n).fill('excluded');
  for (const c of CLASSES) {
    capacity.housed[c].forEach((i) => (status[i] = 'housed'));
    capacity.overflow[c].forEach((i) => (status[i] = 'overflow'));
  }
  const cutoff = {};
  for (const c of CLASSES) {
    const h = capacity.housed[c];
    cutoff[c] = capacity.overflow[c].length && h.length ? value[h[h.length - 1]] : null;
  }

  return {
    cfg,
    items,
    classification,
    cls,
    cap,
    f,
    value,
    fam,
    plat,
    active,
    demand,
    ergo,
    room,
    capacity,
    cutoff,
    status,
    goldenCm,
    results: { frequency, family },
  };
}
