import { isLevelDrawer } from './classify.js';

const litres = (d) => d[0] * d[1] * d[2] / 1e6;
const median = (a) => [...a].sort((a, b) => a - b)[Math.floor(a.length / 2)];
const label = (u) => u.package?.caseId != null ? `case:${u.package.caseId}` : `dims:${u.dims.join(':')}`;
const modes = ['shelf', 'cabinet', 'both'];

function rankCorrelation(rows, count) {
  const pairs = rows.filter((s) => s.measured.length).map((s) => [count(s), median(s.measured.map((u) => litres(u.dims)))]);
  if (pairs.length < 3) return null;
  const ranks = (k) => {
    const sorted = pairs.map((p, i) => ({ value: p[k], i })).sort((a, b) => a.value - b.value);
    const r = new Array(pairs.length);
    for (let a = 0; a < sorted.length;) {
      let b = a + 1;
      while (b < sorted.length && sorted[b].value === sorted[a].value) b++;
      for (let i = a; i < b; i++) r[sorted[i].i] = (a + b - 1) / 2;
      a = b;
    }
    return r;
  };
  const x = ranks(0), y = ranks(1), mean = (pairs.length - 1) / 2;
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < x.length; i++) {
    xx += (x[i] - mean) ** 2; yy += (y[i] - mean) ** 2; xy += (x[i] - mean) * (y[i] - mean);
  }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}

/** Counts physical boxes, not barcodes; all statuses describe current occupied space. */
export function occupancyEvidence(units, densityItems) {
  const shelves = new Map(), cabinets = new Map();
  for (let i = 0; i < units.length; i++) {
    const loc = densityItems[i];
    if (!loc.cab) continue;
    if (!cabinets.has(loc.cab)) cabinets.set(loc.cab, { cabinet: loc.cab, total: 0, measured: [], shelves: new Set() });
    const cab = cabinets.get(loc.cab);
    cab.total++;
    if (units[i].dims) cab.measured.push(units[i]);
    if (!isLevelDrawer(loc.dr)) continue;
    const key = JSON.stringify([loc.cab, loc.dr]);
    cab.shelves.add(key);
    if (!shelves.has(key)) shelves.set(key, { key, cabinet: loc.cab, level: loc.dr, total: 0, measured: [] });
    const shelf = shelves.get(key);
    shelf.total++;
    if (units[i].dims) shelf.measured.push(units[i]);
  }
  const features = units.map((u, i) => {
    const loc = densityItems[i];
    const shelf = shelves.get(JSON.stringify([loc.cab, loc.dr]));
    const cab = cabinets.get(loc.cab);
    return shelf && cab ? { shelf: shelf.total, cabinet: cab.total, cabinetId: loc.cab, shelfId: shelf.key } : null;
  });
  const training = units.flatMap((u, i) => u.dims && features[i] ? [{ unit: u, feature: features[i] }] : []);
  // The distance only depends on the (shelf, cabinet) counts, so training boxes are grouped by those counts (members
  // sorted by unit id). Walking the groups nearest first gives the same 7 neighbours, in the same (distance, unit id)
  // order, as sorting every box, without comparing every pair of boxes.
  const byId = (a, b) => a.unit.id.localeCompare(b.unit.id);
  const groupsFor = new Map();
  const groupsOf = (mode, keys) => {
    if (!groupsFor.has(mode)) {
      const m = new Map();
      for (const s of training) {
        const key = keys.map((k) => s.feature[k]).join('|');
        if (!m.has(key)) m.set(key, { feature: s.feature, members: [] });
        m.get(key).members.push(s);
      }
      for (const g of m.values()) g.members.sort(byId);
      groupsFor.set(mode, [...m.values()]);
    }
    return groupsFor.get(mode);
  };
  const predict = (feature, mode, excludeCabinet = null) => {
    if (!feature) return null;
    const keys = mode === 'both' ? ['shelf', 'cabinet'] : [mode];
    const groups = groupsOf(mode, keys).map((g) => ({ g, distance: Math.sqrt(keys.reduce((sum, k) => sum + Math.log(g.feature[k] / feature[k]) ** 2, 0) / keys.length) }))
      .sort((a, b) => a.distance - b.distance);
    const best = [];
    for (let a = 0; a < groups.length && best.length < 7;) {
      let b = a + 1;
      while (b < groups.length && groups[b].distance === groups[a].distance) b++;
      const batch = groups.slice(a, b).flatMap((x) => x.g.members.filter((s) => s.feature.cabinetId !== excludeCabinet));
      if (b - a > 1) batch.sort(byId);
      for (const s of batch.slice(0, 7 - best.length)) best.push({ ...s, distance: groups[a].distance });
      a = b;
    }
    const near = best.filter((s) => s.distance <= Math.log(2));
    if (near.length < 3 || new Set(near.map((s) => s.feature.shelfId)).size < 3 ||
        new Set(near.map((s) => s.feature.cabinetId)).size < 2) return null;
    const votes = new Map();
    for (const s of near) {
      const id = label(s.unit);
      if (!votes.has(id)) votes.set(id, []);
      votes.get(id).push(s.unit);
    }
    const winner = [...votes].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
    const purity = winner[1].length / near.length;
    if (purity < 0.6) return null;
    const sorted = winner[1].slice().sort((a, b) => litres(a.dims) - litres(b.dims));
    const representative = sorted[Math.floor(sorted.length / 2)];
    return { dims: representative.dims, caseLabel: winner[0], samples: near.length, purity,
      neighbours: new Set(near.map((s) => s.feature.shelfId)).size,
      min: Math.min(...near.map((s) => litres(s.unit.dims))), max: Math.max(...near.map((s) => litres(s.unit.dims))) };
  };
  // Leave-one-cabinet-out baseline (most common case and median volume of the other cabinets), once per cabinet.
  const baselineOf = new Map();
  const baseline = (cabinetId) => {
    if (!baselineOf.has(cabinetId)) {
      const others = training.filter((x) => x.feature.cabinetId !== cabinetId);
      const votes = new Map();
      for (const x of others) votes.set(label(x.unit), (votes.get(label(x.unit)) ?? 0) + 1);
      baselineOf.set(cabinetId, { common: [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0],
        medianLitres: median(others.map((x) => litres(x.unit.dims))) });
    }
    return baselineOf.get(cabinetId);
  };
  const validations = modes.map((mode) => {
    let correct = 0, baselineCorrect = 0;
    const errors = [], baselineErrors = [];
    for (const s of training) {
      // Entire cabinets are held out, not random members of the same shelf or package.
      const prediction = predict(s.feature, mode, s.feature.cabinetId);
      if (!prediction) continue;
      const { common, medianLitres } = baseline(s.feature.cabinetId);
      const v = litres(s.unit.dims);
      correct += Number(prediction.caseLabel === label(s.unit));
      baselineCorrect += Number(common === label(s.unit));
      errors.push(Math.abs(Math.log(litres(prediction.dims) / v)));
      baselineErrors.push(Math.abs(Math.log(medianLitres / v)));
    }
    const tested = errors.length;
    const accuracy = tested ? correct / tested : null;
    const baselineAccuracy = tested ? baselineCorrect / tested : null;
    const error = tested ? errors.reduce((a, b) => a + b, 0) / tested : null;
    const baselineError = tested ? baselineErrors.reduce((a, b) => a + b, 0) / tested : null;
    const accepted = tested >= 10 && tested >= training.length / 2 &&
      new Set(training.map((s) => s.feature.cabinetId)).size >= 3 &&
      accuracy >= baselineAccuracy + 0.05 && error < baselineError * 0.9;
    return { mode, tested, total: training.length, accuracy, baselineAccuracy,
      volumeErrorFactor: tested ? Math.exp(error) : null,
      baselineVolumeErrorFactor: tested ? Math.exp(baselineError) : null,
      accepted };
  });
  const selected = validations.filter((v) => v.accepted).sort((a, b) => a.volumeErrorFactor - b.volumeErrorFactor)[0] ?? null;
  return {
    shelves: [...shelves.values()], cabinets: [...cabinets.values()], training: training.length, validations, selected,
    shelfCorrelation: rankCorrelation([...shelves.values()], (s) => s.total),
    cabinetCorrelation: rankCorrelation([...cabinets.values()], (s) => s.total),
    estimates: units.map((u, i) => !u.dims && selected ? predict(features[i], selected.mode) : null),
  };
}
