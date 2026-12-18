import { DEFAULTS, mergeConfig } from './config.js';
import { CLASSES, classifyItems } from './classify.js';
import { enumerateProfiles, enumerateFitAllProfiles } from './ergonomics.js';
import { buildRoom, validateLayout } from './room.js';
import { familyKey, platformOf } from './family.js';
import { freqScore } from './frequency.js';
import { planCapacity, planFitAll } from './capacity.js';
import { placeFrequency, placeFamily, evaluate } from './assign.js';
import { parseScope } from './scope.js';
import { buildMeasuredModel } from './measured-plan.js';
import { enumerateSpaceProfiles } from './space-profiles.js';
import { buildRowTrialModel, runRowTrial } from './row-trial.js';
import { buildMatchedModel, runMatchedPack } from './matched-pack.js';
import { placeAsStored, asStoredMetrics } from './as-stored.js';
import { standardSet } from './standard-set.js';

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

/** Items whose old cabinet matches the project scope, re-indexed 0..n-1. */
export function scopeItems(allItems, scopeExpr) {
  const scope = parseScope(scopeExpr);
  if (scope.errors.length) throw new Error(`Source cabinets: ${scope.errors.join(' ')}`);
  if (scope.empty) throw new Error('Source cabinets: the project lists no source cabinets.');
  return allItems.filter((it) => scope.test(it.cab)).map((it, i) => ({ ...it, i }));
}

/** Effective configuration: defaults ← project settings, with cabinet geometry from the layout. */
export function projectConfig(project, layout) {
  const cfg = mergeConfig(DEFAULTS, project.settings ?? {});
  const c = layout.cabinet;
  cfg.cabinet = { heightMm: c.heightMm, widthMm: c.widthMm, depthMm: c.depthMm, shelfMm: c.shelfThicknessMm, plinthMm: c.plinthMm };
  return cfg;
}

/**
 * Runs the whole plan for a project { layout, scope, settings } over the joined dataset items.
 */
export function runPlan(allItems, project, caseData = null) {
  const check = validateLayout(project.layout);
  if (check.errors.length) throw new Error(`Layout file: ${check.errors.join(' ')}`);
  const layout = check.layout;
  let cfg = projectConfig(project, layout);
  if (cfg.planning.volumeOnly && !cfg.planning.caseAware) throw new Error('Volume/space-only planning requires box-aware planning.');
  if (cfg.planning.frontRowTrial && (!cfg.planning.caseAware || !cfg.planning.volumeOnly)) {
    throw new Error('Front-row trial requires box-aware, volume/space-only planning.');
  }
  if (cfg.planning.matchedPack && (!cfg.planning.caseAware || cfg.planning.frontRowTrial)) {
    throw new Error('Matched-case packing requires box-aware planning and cannot be combined with the front-row trial.');
  }
  const standard = cfg.planning.standardSet ? standardSet(allItems, caseData) : null;
  // The standard comparison set replaces the project's source cabinets and status filter: every barcode in it counts.
  if (standard) cfg.statusExclude = [];
  const items = standard ? standard.items.map((it, i) => ({ ...it, i })) : scopeItems(allItems, project.scope);
  if (!items.length) throw new Error(standard ? 'The standard comparison set is empty: no hardware has a matched, measured case.' : 'No hardware in the Hardware Map matches this project’s source cabinets.');
  const n = items.length;

  let classification = classifyItems(items, cfg.classify);
  const buildModel = cfg.planning.matchedPack ? buildMatchedModel : cfg.planning.frontRowTrial ? buildRowTrialModel : buildMeasuredModel;
  const measured = cfg.planning.caseAware ? buildModel(items, cfg, caseData) : null;
  if (measured) {
    cfg = measured.cfg;
    classification = measured.density;
    classification.densityResult = classification.result;
    classification.result = items.map((it) => {
      const u = measured.byItem[it.i];
      return { cls: u.cls, src: u.source, unit: u.id };
    });
  }
  const cls = classification.result.map((r) => r.cls);
  const cap = {};
  for (const c of CLASSES) {
    const auto = Math.round(classification.classStats[c].p50) || { L: 12, M: 30, T: 100 }[c];
    cap[c] = measured ? measured.packing[c].capacity : Math.max(1, Math.round(cfg.classes[c].capacity ?? auto));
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
  const activeHardware = items.filter((it) => !excluded.has(it.status.toUpperCase())).map((it) => it.i);
  const active = measured ? measured.units.filter((u) => u.active).map((u) => u.rep) : activeHardware;
  const blocked = measured ? measured.units.filter((u) => u.active && u.blocked) : [];
  const itemF = f.slice();
  if (measured) for (const u of measured.units) {
    f[u.rep] = u.members.filter((i) => measured.eligible(items[i])).reduce((sum, i) => sum + itemF[i], 0);
    value[u.rep] = 1 + f[u.rep];
  }
  const tag = (P) => Object.assign(P, { standardSet: standard ? { count: items.length, units: standard.units, scope: standard.scope } : null });
  if (cfg.planning.matchedPack) return tag(runMatchedPack({ cfg, layout, layoutWarnings: check.warnings,
    items, classification, cls, cap, f, value, fam, plat, active, activeHardware, measured, itemF,
    room: buildRoom(layout, cfg) }));
  if (cfg.planning.frontRowTrial) return tag(runRowTrial({ cfg, layout, layoutWarnings: check.warnings,
    items, classification, cls, cap, f, value, fam, plat, active, activeHardware, measured, itemF,
    room: buildRoom(layout, cfg) }));
  const demand = { L: [], M: [], T: [] };
  for (const i of active) if (!measured?.byItem[i].blocked) demand[cls[i]].push(i);
  for (const c of CLASSES) demand[c].sort((a, b) => value[b] - value[a] || a - b);

  const ergo = cfg.planning.volumeOnly ? enumerateSpaceProfiles(cfg) : enumerateProfiles(cfg);
  const room = buildRoom(layout, cfg);
  if (!ergo.profiles.length) {
    throw new Error(cfg.planning.volumeOnly ? 'No dimension-only shelf profile fits the cabinet.' : 'No shelf profile satisfies the lifting rules — relax the settings (e.g. operator height or shelf heights).');
  }
  const capacity = planCapacity({ profiles: ergo.profiles, cabinetCount: room.cabinets.length, demand, cap, value, cabinetHeightMm: cfg.cabinet.heightMm });
  const housedAll = CLASSES.flatMap((c) => capacity.housed[c]);
  const goldenCm = cfg.planning.volumeOnly ? 0 : ergo.landmarks.elbow;
  const common = { room, mix: capacity.mix, housed: capacity.housed, tierSlots: [capacity.floorSlots, capacity.stairSlots], cap, f, goldenCm, nItems: n };

  const frequency = placeFrequency(common);
  const family = placeFamily({ ...common, fam, plat });
  const evalArgs = {
    room,
    f,
    fam,
    housedAll,
    goldenCm,
    verticalSecPerCm: cfg.planning.volumeOnly ? 0 : cfg.access.verticalSecPerCm,
    stairSec: !cfg.planning.volumeOnly && cfg.stair?.enabled ? cfg.stair.penaltySec : 0,
  };
  frequency.metrics = evaluate({ ...evalArgs, result: frequency });
  family.metrics = evaluate({ ...evalArgs, result: family });
  const fitall = cfg.fitAll?.enabled && !cfg.planning.volumeOnly ? runFitAll({ cfg, room, demand, cap, value, f, fam, goldenCm, nItems: n, evalArgs }) : null;
  // Hardware kept where it is stored now (cabinet names on the layout = Hardware Map cabinets), next to the planned algorithms.
  const asis = cfg.planning.asStored ? placeAsStored({ items, room, active, cls, value, cfg, nItems: n, measured }) : null;
  if (asis) {
    const housedAs = CLASSES.flatMap((c) => asis.capacity.housed[c]);
    asis.metrics = asStoredMetrics({ result: asis, room, f, housedAll: housedAs, cfg, base: evaluate({ ...evalArgs, result: asis, housedAll: housedAs }) });
  }

  if (measured) {
    for (const u of blocked) {
      demand[u.cls].push(u.rep);
      for (const C of [capacity, ...(fitall ? [fitall.capacity] : [])]) {
        C.overflow[u.cls].push(u.rep);
        C.valueTotal += value[u.rep];
      }
      if (fitall) fitall.status[u.rep] = 'overflow';
    }
    // Shelves contain one representative per physical box. Barcode lookups share that box's slot.
    for (const R of [frequency, family, ...(fitall ? [fitall] : [])]) {
      for (const u of measured.units) for (const i of u.members) {
        if (!measured.eligible(items[i])) continue;
        for (const field of ['cab', 'shelf', 'slot', 'rank']) R.loc[field][i] = R.loc[field][u.rep];
        if (R.status) R.status[i] = R.status[u.rep];
      }
    }
  }

  const status = new Array(n).fill('excluded');
  for (const c of CLASSES) {
    capacity.housed[c].forEach((i) => (status[i] = 'housed'));
    capacity.overflow[c].forEach((i) => (status[i] = 'overflow'));
  }
  if (measured) for (const u of measured.units) for (const i of u.members) {
    if (measured.eligible(items[i])) status[i] = status[u.rep];
  }
  const cutoff = {};
  for (const c of CLASSES) {
    const h = capacity.housed[c];
    cutoff[c] = capacity.overflow[c].length && h.length ? value[h[h.length - 1]] : null;
  }

  return tag({
    cfg,
    layout,
    layoutWarnings: check.warnings,
    items,
    classification,
    cls,
    cap,
    f,
    value,
    fam,
    plat,
    active,
    activeHardware,
    measured,
    itemF,
    demand,
    ergo,
    room,
    capacity,
    cutoff,
    status,
    goldenCm,
    results: { ...(asis ? { asis } : {}), frequency, family, ...(fitall ? { fitall } : {}) },
  });
}

/** Lifting rules used by the fit-all layout: the same, but with the tighter Large opening. */
export function fitAllConfig(cfg) {
  const L = cfg.classes.L;
  const clear = cfg.fitAll?.largeClearMm ?? L.clearMm;
  // The grip height moves down with the opening (the case sits on the shelf, the hand at its top handle).
  return mergeConfig(cfg, { classes: { L: { clearMm: clear, gripMm: Math.max(0, L.gripMm - (L.clearMm - clear)) } } });
}

/**
 * Algorithm 3 — fit-all. Own whole-cabinet layout (floor, staircase and lift-assist shelves) chosen to
 * leave no item without a slot, then frequency-based placement on that layout.
 */
function runFitAll({ cfg, room, demand, cap, value, f, fam, goldenCm, nItems, evalArgs }) {
  const fcfg = fitAllConfig(cfg);
  const profiles = enumerateFitAllProfiles(fcfg);
  if (!profiles.length) return null;
  const capacity = planFitAll({ profiles, cabinetCount: room.cabinets.length, demand, cap, value, f, stairSec: fcfg.stair?.enabled ? fcfg.stair.penaltySec : 0, assistSec: fcfg.fitAll.assistSec });
  const result = placeFrequency({ room, mix: capacity.mix, housed: capacity.housed, tierSlots: [capacity.floorSlots, capacity.stairSlots], cap, f, goldenCm, nItems, algo: 'fitall' });
  const housedAll = CLASSES.flatMap((c) => capacity.housed[c]);
  result.metrics = evaluate({ ...evalArgs, housedAll, result, assistSec: fcfg.fitAll.assistSec });
  const status = new Array(nItems).fill('excluded');
  for (const c of CLASSES) {
    capacity.housed[c].forEach((i) => (status[i] = 'housed'));
    capacity.overflow[c].forEach((i) => (status[i] = 'overflow'));
  }
  return { ...result, capacity, status, cfg: fcfg, profiles };
}
