import { caseDimensions, packageDimensionEvidence } from './cases.js';
import { CLASSES, classifyItems } from './classify.js';
import { normCabinet, normDrawer } from './scope.js';
import { occupancyEvidence } from './occupancy.js';

const key = (v) => String(v ?? '').trim().toUpperCase();
const valid = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const volume = (d) => d[0] * d[1] * d[2] / 1e6;

/** Exact three contiguous Jenks groups on log storage-envelope volume. Equal sizes never split. */
export function volumeBreaks(dimensions) {
  const values = dimensions.map(volume).sort((a, b) => a - b);
  if (new Set(values).size < 3) return null;
  const n = values.length;
  const sum = new Float64Array(n + 1);
  const sum2 = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const x = Math.log(values[i]);
    sum[i + 1] = sum[i] + x;
    sum2[i + 1] = sum2[i] + x * x;
  }
  const score = (a, b) => Math.max(0, sum2[b] - sum2[a] - (sum[b] - sum[a]) ** 2 / (b - a));
  const dp = Array.from({ length: 4 }, () => new Float64Array(n + 1).fill(Infinity));
  const prev = Array.from({ length: 4 }, () => new Int32Array(n + 1).fill(-1));
  dp[0][0] = 0;
  for (let g = 1; g <= 3; g++) for (let b = g; b <= n; b++) {
    for (let a = g - 1; a < b; a++) {
      if (a && values[a] === values[a - 1]) continue;
      const s = dp[g - 1][a] + score(a, b);
      if (s < dp[g][b]) { dp[g][b] = s; prev[g][b] = a; }
    }
  }
  const high = prev[3][n];
  const low = prev[2][high];
  const two = prev[2][n];
  return {
    tinyMax: Math.sqrt(values[low - 1] * values[low]),
    midMax: Math.sqrt(values[high - 1] * values[high]),
    samples: n,
    gvf2: score(0, n) > 0 ? 1 - dp[2][n] / score(0, n) : 1,
    gvf3: score(0, n) > 0 ? 1 - dp[3][n] / score(0, n) : 1,
    twoThreshold: Math.sqrt(values[two - 1] * values[two]),
    gaps: [values[low] / values[low - 1], values[high] / values[high - 1]],
    ranges: [[values[0], values[low - 1], low], [values[low], values[high - 1], high - low], [values[high], values[n - 1], n - high]],
  };
}

export function gridEnvelope(dims, cabinet) {
  const [a, b] = dims;
  const options = [[a, b], [b, a]].map(([w, d]) => ({
    widthMm: w, depthMm: d,
    columns: Math.floor(cabinet.widthMm / w),
    rows: Math.floor(cabinet.depthMm / d),
  }));
  options.forEach((o) => { o.capacity = o.columns * o.rows; });
  return options.sort((a, b) => b.capacity - a.capacity)[0];
}

export function buildMeasuredModel(items, cfg, data) {
  if (!data) throw new Error('Box-aware planning needs case data. Refresh case data or disable box-aware planning in Parameters.');
  const excluded = new Set(cfg.statusExclude.map(key));
  const eligible = (it) => !excluded.has(key(it.status));
  const cases = new Map(data.cases.map((c) => [c.id, c]));
  const packages = new Map();
  for (const p of data.packages) for (const m of p.members) packages.set(key(m.barcode), p);
  const groups = new Map();
  for (const it of items) {
    const p = packages.get(key(it.b));
    const id = p ? `package:${p.id}` : `hardware:${it.i}`;
    if (!groups.has(id)) groups.set(id, { id, package: p, members: [] });
    groups.get(id).members.push(it.i);
  }
  const units = [...groups.values()];
  const densityItems = units.map((u, i) => {
    u.rep = u.members.find((m) => eligible(items[m])) ?? u.members[0];
    u.active = u.members.some((m) => eligible(items[m]));
    const locations = new Map((u.package?.members ?? u.members.map((m) => ({
      cabinet: items[m].cab, drawer: items[m].dr,
    }))).map((m) => {
      const cab = normCabinet(u.package?.tray?.cabinet ?? m.cabinet);
      const dr = normDrawer(u.package?.tray?.drawer ?? m.drawer);
      return [JSON.stringify([cab, dr]), { cab, dr }];
    }));
    const location = locations.size === 1 ? [...locations.values()][0] : null;
    return { ...items[u.rep], i, cab: location?.cab ?? '', dr: location?.dr ?? '' };
  });
  const density = classifyItems(densityItems, cfg.classify);
  const densityByItem = new Array(items.length);
  units.forEach((u, i) => u.members.forEach((m) => { densityByItem[m] = density.result[i]; }));
  density.result = densityByItem;
  const measurements = [];
  const samples = new Map();
  const groupKeys = (it) => [
    key(it.type) && key(it.system) ? JSON.stringify(['system', key(it.type), key(it.system)]) : null,
    key(it.type) ? JSON.stringify(['type', key(it.type)]) : null,
  ];
  for (const u of units) {
    const evidence = u.package ? packageDimensionEvidence(u.package, cases.get(u.package.caseId)) : null;
    u.invalidPackageDimensions = !!(u.package &&
      [u.package.lengthMm, u.package.widthMm, u.package.heightMm].some((v) => v != null) && !evidence?.dims);
    u.dims = evidence?.dims ?? null;
    u.source = u.dims ? evidence.source : null;
    u.weightKg = valid(u.package?.weightKg) ? u.package.weightKg : null;
    if (!u.dims || u.package?.trialAssumedTray) continue;
    measurements.push(u.dims);
    if (!gridEnvelope(u.dims, cfg.cabinet).capacity) continue;
    for (const i of u.members) for (const group of groupKeys(items[i]).filter(Boolean)) {
      if (!samples.has(group)) samples.set(group, new Map());
      samples.get(group).set(u.id, u.dims);
    }
  }
  const occupancy = cfg.planning.volumeOnly && !cfg.planning.frontRowTrial && !cfg.planning.matchedPack ? occupancyEvidence(units, densityItems) : null;
  const catalogDimensions = data.cases.map(caseDimensions).filter(Boolean);
  let breaks = volumeBreaks(cfg.planning.volumeOnly ? catalogDimensions : measurements);
  let breakSource = 'project-linked measured packages';
  if (cfg.planning.volumeOnly) breakSource = 'case catalog: one sample per measured case type (not barcode-frequency weighted)';
  if (!breaks) {
    breaks = volumeBreaks(cfg.planning.volumeOnly ? measurements : catalogDimensions);
    breakSource = cfg.planning.volumeOnly
      ? 'project-linked measured packages (too few distinct catalog sizes)'
      : 'case catalog (too few distinct linked sizes)';
  }
  if (!breaks) {
    breaks = { tinyMax: 5, midMax: 25, samples: 0 };
    breakSource = 'explicit fallback: 5 L / 25 L (too few distinct measured sizes)';
  }
  const byItem = new Array(items.length);
  for (const [unitIndex, u] of units.entries()) {
    if (!u.dims) {
      const candidates = [];
      for (const i of u.members) {
        const occupancyEstimate = occupancy?.estimates[unitIndex];
        let found = occupancyEstimate ? { ...occupancyEstimate, source: `estimated: validated ${occupancy.selected.mode} occupancy` } : null;
        const keys = groupKeys(items[i]);
        for (let k = 0; k < keys.length; k++) {
          if (found) break;
          const sample = samples.get(keys[k]);
          if (!sample || sample.size < 3) continue;
          const sorted = [...sample.values()].sort((a, b) => volume(a) - volume(b));
          found = { dims: sorted[Math.floor(sorted.length / 2)], source: k ? 'estimated: same hardware type' : 'estimated: same type + tester', samples: sorted.length };
          break;
        }
        if (!found) {
          const c = density.result[i].cls;
          const count = Math.max(1, Math.round(cfg.classes[c].capacity ?? density.classStats[c].p50) || { L: 12, M: 30, T: 100 }[c]);
          const columns = Math.max(1, Math.ceil(Math.sqrt(count * cfg.cabinet.widthMm / cfg.cabinet.depthMm)));
          const rows = Math.max(1, Math.ceil(count / columns));
          found = { dims: [cfg.cabinet.widthMm / columns, cfg.cabinet.depthMm / rows, cfg.classes[c].clearMm],
            source: `estimated: legacy ${c} shelf density`, samples: 0 };
        }
        candidates.push(found);
      }
      // Missing shared-box measurements use a conservative envelope of member estimates, never a fraction of a box.
      u.dims = [0, 0, 0];
      for (const c of candidates) {
        const base = c.dims.slice(0, 2).sort((a, b) => a - b);
        u.dims = u.dims.map((v, k) => Math.max(v, [...base, c.dims[2]][k]));
      }
      u.source = [...new Set(candidates.map((c) => c.source))].join('; ');
      u.samples = Math.min(...candidates.map((c) => c.samples));
      u.occupancy = occupancy?.estimates[unitIndex] ?? null;
      u.estimated = true;
    } else u.estimated = false;
    const v = volume(u.dims);
    u.cls = v <= breaks.tinyMax ? 'T' : v <= breaks.midMax ? 'M' : 'L';
    const scopeMembers = new Set(u.members.map((i) => key(items[i].b)));
    // A tray recorded on a small-hardware shelf moves as one unit, even when some hardware in it is obsolete or scrap.
    const wholeTray = u.package?.assumed === 'small-shelf tray';
    u.mixedStatus = u.active && u.members.some((i) => !eligible(items[i]));
    if (u.package?.members.some((m) => !scopeMembers.has(key(m.barcode)))) {
      u.blocked = 'Shared box includes hardware outside this project snapshot/scope; match or expand scope before moving it.';
    } else if (u.mixedStatus && !wholeTray) {
      u.blocked = 'Shared box mixes active and excluded statuses; resolve the package/status before moving it.';
    } else if (!gridEnvelope(u.dims, cfg.cabinet).capacity ||
        u.dims[2] + cfg.cabinet.shelfMm + cfg.cabinet.plinthMm > cfg.cabinet.heightMm) {
      u.blocked = 'Box does not fit upright in the cabinet dimensions.';
    } else if (u.invalidPackageDimensions) {
      u.blocked = 'Recorded package dimensions are incomplete or invalid; correct the source measurements.';
    }
    for (const i of u.members) byItem[i] = u;
  }
  const effective = structuredClone(cfg);
  const packing = {};
  for (const c of CLASSES) {
    const group = units.filter((u) => u.active && !u.blocked && u.cls === c);
    const dims = [0, 0, 0];
    let maxKg = cfg.classes[c].maxKg;
    for (const u of group) {
      const base = u.dims.slice(0, 2).sort((a, b) => a - b);
      [...base, u.dims[2]].forEach((v, k) => { dims[k] = Math.max(dims[k], v); });
      if (u.weightKg !== null) maxKg = Math.max(maxKg, u.weightKg);
    }
    if (!group.length) {
      packing[c] = { capacity: 1, widthMm: 0, depthMm: 0, rows: 1, columns: 1, heightMm: 0 };
      continue;
    }
    const grid = gridEnvelope(dims, cfg.cabinet);
    // Sorted envelopes may not fit even though individual rotated boxes do; use a one-box-per-shelf cell.
    packing[c] = grid.capacity ? { ...grid, heightMm: dims[2] }
      : { capacity: 1, widthMm: cfg.cabinet.widthMm, depthMm: cfg.cabinet.depthMm, rows: 1, columns: 1, heightMm: dims[2] };
    const manual = cfg.classes[c].capacity;
    if (manual != null) packing[c].capacity = Math.min(packing[c].capacity, Math.max(1, Math.floor(manual)));
    effective.classes[c] = { ...effective.classes[c],
      clearMm: Math.max(cfg.planning.volumeOnly ? 0 : cfg.classes[c].clearMm, Math.ceil((dims[2] + 20) / 10) * 10),
      gripMm: cfg.planning.volumeOnly ? dims[2] : Math.max(cfg.classes[c].gripMm, dims[2]),
      maxKg,
    };
  }
  effective.fitAll.largeClearMm = Math.max(effective.fitAll.largeClearMm, effective.classes.L.clearMm);
  const spaceLitres = units.filter((u) => u.active).reduce((sum, u) => sum + volume(u.dims), 0);
  return { units, byItem, breaks, breakSource, packing, density, occupancy, spaceLitres,
    cfg: effective, eligible, generatedAt: data.generatedAt };
}
