import { quantile } from './stats.js';
import { isLevelDrawer } from './classify.js';
import { normCabinet, normDrawer } from './scope.js';

const key = (value) => String(value ?? '').trim().toUpperCase();
const positive = (value) => typeof value === 'number' && Number.isFinite(value) && value > 0;
const median = (values) => quantile([...values].sort((a, b) => a - b), 0.5);

export function caseDimensions(c) {
  if (!c) return null;
  const dims = [c.dimA, c.shape === 'cylinder' ? c.dimA : c.dimB, c.dimC];
  return dims.every(positive) ? dims : null;
}

export const TRAY_BOX_NAMES = ['Mike', 'Slimjim', 'Cargo'];
const trayNames = new Set(TRAY_BOX_NAMES.map((n) => n.toLowerCase()));

/** Catalog class, same as WS Hardware Map: tray box → D class → Small (≤ 100 mm, cylinders too) → Cylindrical → H3, H4, … */
export function caseHeightCategory(c) {
  if (!c) return null;
  if (trayNames.has(String(c.name ?? '').trim().toLowerCase())) return 'tray';
  if (isDSeries(c.name)) return 'd';
  if (!positive(c.dimC)) return null;
  const band = Math.ceil(c.dimC / 50);
  if (band <= 2) return 'small';
  return c.shape === 'cylinder' ? 'cylinder' : band;
}

/**
 * Detailed class: the WS Hardware Map class with Small split back into H1 (≤ 50 mm) and H2 (> 50 to 100 mm).
 * Tray box → D class → H1, H2 (flat cylinders included) → Cylindrical (thicker cylinders) → H3, H4, …
 */
export function caseDetailedCategory(c) {
  const k = caseHeightCategory(c);
  return k === 'small' ? Math.ceil(c.dimC / 50) : k;
}

/** Sort rank: Small, H3 upwards, Cylindrical, D class, tray box, unclassified. */
export const heightCategoryRank = (k) => k === null ? Infinity : typeof k === 'number' ? k : { small: 0, cylinder: 1e6, d: 1e6 + 1, tray: 1e6 + 2 }[k];

export const heightCategoryCode = (k) => k === null ? 'Unclassified' : typeof k === 'number' ? `H${k}` : { small: 'Small', tray: 'Tray box', d: 'D class', cylinder: 'Cylindrical' }[k];

export function heightCategoryLabel(category) {
  if (category === null) return 'Unclassified (missing or invalid height)';
  if (category === 'small') return 'Small: H1–H2, up to 100 mm (incl. small cylinders)';
  if (category === 'tray') return `Tray box: ${TRAY_BOX_NAMES.join(', ')} (other cases go inside)`;
  if (category === 'd') return 'D class: D-series cases';
  if (category === 'cylinder') return 'Cylindrical: thickness >100 mm';
  return `H${category}: >${(category - 1) * 50} to ${category * 50} mm`;
}

export function packageDimensionEvidence(p, c) {
  const raw = [p.lengthMm, p.widthMm, p.heightMm];
  const hasPackageDimensions = raw.some((v) => v != null);
  const catalogDims = caseDimensions(c);
  if (!hasPackageDimensions) return { dims: catalogDims, source: 'linked case measurements' };
  if (!raw.every(positive)) return { dims: null, source: null };
  const packageUpdatedAt = Date.parse(p.updatedAt ?? '');
  const caseUpdatedAt = Date.parse(c?.updatedAt ?? '');
  if (catalogDims && Number.isFinite(caseUpdatedAt) &&
      (!Number.isFinite(packageUpdatedAt) || caseUpdatedAt > packageUpdatedAt)) {
    return { dims: catalogDims, source: 'updated case measurements' };
  }
  return { dims: raw, source: 'package measurements' };
}

export const CASE_CATEGORIES = { S: 'Small', D: 'D-series', C: 'Cylinder', L: 'Large', XL: 'Extra-large' };
// A standalone capital D: "D-Box", "D-Tiny", "Micro-D", "DDX", but not "Donald" or "Edison".
export const isDSeries = (name) => /(^|[^A-Za-z])D([^a-z]|$)/.test(String(name ?? ''));

/**
 * Case categories: D-series by name, then cylinders, then Small (< smallMaxL litres), Large and Extra-large.
 * The Large/Extra-large boundary is the best two-group split of log envelope litres, one vote per case type.
 */
export function caseCategoryModel(cases, { smallMaxL = 2, fallbackXlL = 40 } = {}) {
  const litres = (c) => { const d = caseDimensions(c); return d ? d[0] * d[1] * d[2] / 1e6 : null; };
  const big = cases.filter((c) => c.shape !== 'cylinder' && !isDSeries(c.name))
    .map((c) => ({ name: c.name, v: litres(c) })).filter((x) => x.v != null && x.v >= smallMaxL).sort((a, b) => a.v - b.v);
  const x = big.map((b) => Math.log(b.v));
  const sse = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return a.reduce((s, v) => s + (v - m) ** 2, 0); };
  let split = null;
  for (let k = 1; k < x.length; k++) {
    if (big[k].v === big[k - 1].v) continue;
    const score = sse(x.slice(0, k)) + sse(x.slice(k));
    if (!split || score < split.score) split = { score, below: big[k - 1], above: big[k] };
  }
  const xlFromL = split ? Math.sqrt(split.below.v * split.above.v) : fallbackXlL;
  const categorize = (c) => {
    if (!c) return null;
    if (isDSeries(c.name)) return 'D';
    if (c.shape === 'cylinder') return 'C';
    const v = litres(c);
    if (v == null) return null;
    return v < smallMaxL ? 'S' : v < xlFromL ? 'L' : 'XL';
  };
  return { smallMaxL, xlFromL, split, samples: big.length,
    source: split ? `natural break between ${split.below.name} (${split.below.v.toFixed(1)} L) and ${split.above.name} (${split.above.v.toFixed(1)} L)` : `fallback ${fallbackXlL} L`,
    categorize, litres };
}

export function categorizeCase(c, cfg, tinyFrom, volumeClasses = null) {
  const dims = caseDimensions(c);
  if (!dims) return { dims: null, cls: null, grid: null, reason: 'Missing or invalid dimensions' };
  const [a, b, h] = dims;
  const { widthMm: w, depthMm: d, heightMm, plinthMm, shelfMm } = cfg.cabinet;
  const grid = Math.max(Math.floor(w / a) * Math.floor(d / b), Math.floor(w / b) * Math.floor(d / a));
  if (!grid || h > heightMm - plinthMm - shelfMm) {
    return { dims, grid, cls: null, reason: 'Does not fit upright in cabinet' };
  }
  const litres = a * b * h / 1e6;
  const cls = volumeClasses
    ? litres <= volumeClasses.tinyMax ? 'T' : litres <= volumeClasses.midMax ? 'M' : 'L'
    : grid < cfg.classify.largeBelow ? 'L' : grid < tinyFrom ? 'M' : 'T';
  return { dims, grid, cls, reason: h <= cfg.classes[cls].clearMm ? 'Fits class opening' : 'Taller than class opening' };
}

/** Analysis only: never changes classification, ergonomics or placement inputs. */
export function analyzeCases(data, P) {
  const cases = data.cases.map((c) => ({ ...c, ...categorizeCase(c, P.cfg, P.classification.tinyFrom, P.measured?.breaks) }));
  const byCase = new Map(cases.map((c) => [c.id, c]));
  const byBarcode = new Map();
  for (const p of data.packages) for (const m of p.members) byBarcode.set(key(m.barcode), p);
  const projectItems = new Map(P.items.map((it) => [key(it.b), it]));
  const groups = new Map();
  const addSample = (group, id, value) => {
    if (!groups.has(group)) groups.set(group, new Map());
    groups.get(group).set(id, value);
  };
  const packages = [];
  const packageInfo = new Map();
  for (const p of data.packages) {
    const matched = p.members.map((m) => projectItems.get(key(m.barcode))).filter(Boolean);
    if (!matched.length) continue;
    const c = byCase.get(p.caseId);
    const dimensionEvidence = packageDimensionEvidence(p, c);
    const { dims } = dimensionEvidence;
    const litres = dims ? dims.reduce((a, b) => a * b, 1) / 1e6 : null;
    const share = litres === null ? null : litres / p.members.length;
    const locations = new Map(p.members.map((m) => {
      const cab = normCabinet(p.tray?.cabinet ?? m.cabinet ?? '');
      const dr = normDrawer(p.tray?.drawer ?? m.drawer ?? '');
      return [JSON.stringify([cab, dr]), { cab, dr }];
    }));
    const location = locations.size === 1 ? [...locations.values()][0] : null;
    const info = {
      ...p, case: c, dims, litres, share, matched, location,
      evidence: dims ? dimensionEvidence.source === 'updated case measurements' ? 'Updated case catalog dimensions'
        : dimensionEvidence.source === 'package measurements' ? 'Recorded package dimensions' : 'Linked case dimensions'
        : 'Dimensions missing / invalid',
    };
    packages.push(info);
    packageInfo.set(p.id, info);
    if (share === null) continue;
    for (const it of matched) {
      if (key(it.type) && key(it.system)) addSample(JSON.stringify(['system', key(it.type), key(it.system)]), p.id, share);
      if (key(it.type)) addSample(JSON.stringify(['type', key(it.type)]), p.id, share);
      addSample(JSON.stringify(['density', P.classification.densityResult?.[it.i].cls ?? P.cls[it.i]]), p.id, share);
    }
  }
  const estimates = P.items.map((it) => {
    const p = packageInfo.get(byBarcode.get(key(it.b))?.id);
    if (p?.dims) return { share: p.share, source: p.evidence, samples: 1, package: p, estimated: false };
    const options = [
      [JSON.stringify(['system', key(it.type), key(it.system)]), 'Estimated: same type + tester'],
      [JSON.stringify(['type', key(it.type)]), 'Estimated: same hardware type'],
      [JSON.stringify(['density', P.classification.densityResult?.[it.i].cls ?? P.cls[it.i]]), 'Estimated: same shelf-density class'],
    ];
    for (const [group, source] of options) {
      const sample = groups.get(group);
      if (!sample || sample.size < 3) continue;
      const values = [...sample.values()];
      return { share: median(values), source, samples: values.length,
        min: Math.min(...values), max: Math.max(...values), estimated: true, package: p };
    }
    return { share: null, source: 'Insufficient measured samples (need 3 independent packages)', samples: 0, estimated: true, package: p };
  });
  const shelves = new Map();
  for (const it of P.items) {
    const p = packageInfo.get(byBarcode.get(key(it.b))?.id);
    const location = p?.tray ? { cab: normCabinet(p.tray.cabinet), dr: normDrawer(p.tray.drawer) } : { cab: it.cab, dr: it.dr };
    if (!isLevelDrawer(location.dr)) continue;
    const id = JSON.stringify([location.cab, location.dr]);
    if (!shelves.has(id)) shelves.set(id, { ...location, total: 0, linked: 0, measured: 0, packages: new Set(), litres: 0 });
    const s = shelves.get(id);
    s.total++;
    if (p) s.linked++;
    if (!p?.dims || !p.location || p.location.cab !== location.cab || p.location.dr !== location.dr) continue;
    s.measured++;
    if (!s.packages.has(p.id)) {
      s.packages.add(p.id);
      s.litres += p.litres;
    }
  }
  for (const c of cases) c.projectPackages = packages.filter((p) => p.caseId === c.id).length;
  return {
    cases, packages, estimates,
    shelves: [...shelves.values()].sort((a, b) => a.cab.localeCompare(b.cab, undefined, { numeric: true }) || a.dr.localeCompare(b.dr, undefined, { numeric: true })),
    linked: P.items.filter((it) => byBarcode.has(key(it.b))).length,
    measured: estimates.filter((e) => !e.estimated).length,
    estimated: estimates.filter((e) => e.estimated && e.share !== null).length,
    ambiguous: packages.filter((p) => !p.location).length,
  };
}
