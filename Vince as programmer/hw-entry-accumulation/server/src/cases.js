const fs = require('fs');
const path = require('path');

// Case catalog and storage packages come from the WS Hardware Map API; the last
// good copy is kept on disk so this site still works when the map is offline.
const DATA_FILE = path.join(__dirname, '..', 'data', 'case-data.json');
const MAP_URL = process.env.WS_MAP_API_URL || 'http://127.0.0.1:4170';
const MIN_EVIDENCE = 3;

const SIZE_LABELS = { S: 'Small', D: 'D-series', C: 'Cylinder', L: 'Large', XL: 'Extra-large' };
const SIZE_ORDER = ['S', 'D', 'C', 'L', 'XL'];

let caseData = null;
let version = 0;
let lastError = null;
let inFlight = null;

const key = (v) => String(v ?? '').trim().toUpperCase();
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

function load() {
  try {
    caseData = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    version += 1;
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read case data:', err.message);
  }
}

function refresh() {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const res = await fetch(`${MAP_URL}/api/planner/case-data`, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data.cases) || !Array.isArray(data.packages)) throw new Error('invalid case data');
      caseData = data;
      version += 1;
      lastError = null;
      fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
      fs.writeFileSync(`${DATA_FILE}.tmp`, JSON.stringify(data));
      fs.renameSync(`${DATA_FILE}.tmp`, DATA_FILE);
    } catch (err) {
      lastError = `WS Hardware Map unavailable (${err.message})`;
      console.warn('Case data refresh failed:', err.message);
    }
  })().finally(() => { inFlight = null; });
  return inFlight;
}

// Mirrors hwc-project-planner/public/lib/cases.js so both sites agree on sizes.
function caseDimensions(c) {
  if (!c) return null;
  const dims = [c.dimA, c.shape === 'cylinder' ? c.dimA : c.dimB, c.dimC];
  return dims.every(positive) ? dims : null;
}

function packageDimensions(p, c) {
  const raw = [p.lengthMm, p.widthMm, p.heightMm];
  const catalogDims = caseDimensions(c);
  if (!raw.some((v) => v != null)) return catalogDims;
  if (!raw.every(positive)) return null;
  const packageUpdatedAt = Date.parse(p.updatedAt ?? '');
  const caseUpdatedAt = Date.parse(c?.updatedAt ?? '');
  if (catalogDims && Number.isFinite(caseUpdatedAt) && (!Number.isFinite(packageUpdatedAt) || caseUpdatedAt > packageUpdatedAt)) {
    return catalogDims;
  }
  return raw;
}

const isDSeries = (name) => /(^|[^A-Za-z])D([^a-z]|$)/.test(String(name ?? ''));

function categoryModel(cases, smallMaxL = 2, fallbackXlL = 40) {
  const litresOf = (c) => { const d = caseDimensions(c); return d ? (d[0] * d[1] * d[2]) / 1e6 : null; };
  const big = cases.filter((c) => c.shape !== 'cylinder' && !isDSeries(c.name))
    .map((c) => ({ name: c.name, v: litresOf(c) })).filter((x) => x.v != null && x.v >= smallMaxL).sort((a, b) => a.v - b.v);
  const x = big.map((b) => Math.log(b.v));
  const sse = (a) => { const m = a.reduce((s, v) => s + v, 0) / a.length; return a.reduce((s, v) => s + (v - m) ** 2, 0); };
  let split = null;
  for (let k = 1; k < x.length; k++) {
    if (big[k].v === big[k - 1].v) continue;
    const score = sse(x.slice(0, k)) + sse(x.slice(k));
    if (!split || score < split.score) split = { score, below: big[k - 1], above: big[k] };
  }
  const xlFromL = split ? Math.sqrt(split.below.v * split.above.v) : fallbackXlL;
  const byLitres = (v) => (v == null ? null : v < smallMaxL ? 'S' : v < xlFromL ? 'L' : 'XL');
  return {
    smallMaxL,
    xlFromL,
    source: split ? `natural break between ${split.below.name} (${split.below.v.toFixed(1)} L) and ${split.above.name} (${split.above.v.toFixed(1)} L)` : `fallback ${fallbackXlL} L`,
    categorize: (c, litres) => {
      if (c && isDSeries(c.name)) return 'D';
      if (c && c.shape === 'cylinder') return 'C';
      return byLitres(c ? litresOf(c) : litres);
    },
  };
}

function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function mode(values) {
  const counts = new Map();
  for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
  let best = null;
  for (const [v, n] of counts) if (!best || n > best[1]) best = [v, n];
  return best ? best[0] : '';
}

const groupKey = (...parts) => JSON.stringify(parts.map(key));

let enrichCache = { records: null, version: -1, result: null, model: null };

// Adds caseName / sizeCategory / litres / volumeShare / caseBasis to each record.
// volumeShare counts a shared storage package once (on its primary barcode).
function enrich(records) {
  if (enrichCache.records === records && enrichCache.version === version) return enrichCache.result;

  const measured = new Map();
  const pairEvidence = new Map();
  const typeEvidence = new Map();
  const model = caseData ? categoryModel(caseData.cases) : null;

  if (caseData) {
    const cases = new Map(caseData.cases.map((c) => [c.id, c]));
    const recordByBarcode = new Map(records.map((r) => [r.barcode, r]));
    for (const p of caseData.packages) {
      const c = p.caseId == null ? null : cases.get(p.caseId) || null;
      const dims = packageDimensions(p, c);
      if (!dims && !c) continue;
      const litres = dims ? (dims[0] * dims[1] * dims[2]) / 1e6 : null;
      const sizeCategory = model.categorize(c, litres);
      const members = p.members.map((m) => ({ barcode: key(m.barcode), role: m.role }));
      const primary = (members.find((m) => m.role === 'primary') || members[0])?.barcode;
      for (const m of members) {
        measured.set(m.barcode, {
          caseName: c?.name ?? '(no case type)',
          caseCode: c?.boxCode ?? '',
          sizeCategory,
          litres,
          volumeShare: m.barcode === primary ? litres : 0,
          packageCode: p.packageCode ?? '',
        });
      }
      const owner = recordByBarcode.get(primary);
      if (!owner || litres == null) continue;
      const sample = { litres, sizeCategory, caseName: c?.name ?? '' };
      for (const [map, k] of [[pairEvidence, groupKey(owner.wsFt, owner.hwType, owner.tester)], [typeEvidence, groupKey(owner.wsFt, owner.hwType)]]) {
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(sample);
      }
    }
  }

  const estimateFor = new Map();
  const estimate = (r) => {
    const pk = groupKey(r.wsFt, r.hwType, r.tester);
    if (estimateFor.has(pk)) return estimateFor.get(pk);
    const pair = pairEvidence.get(pk);
    const type = typeEvidence.get(groupKey(r.wsFt, r.hwType));
    const evidence = pair && pair.length >= MIN_EVIDENCE ? pair : type && type.length >= MIN_EVIDENCE ? type : null;
    const result = evidence && {
      caseName: mode(evidence.map((e) => e.caseName)),
      sizeCategory: mode(evidence.map((e) => e.sizeCategory)),
      litres: median(evidence.map((e) => e.litres)),
      caseEvidence: `${evidence.length} measured packages with the same ${evidence === pair ? 'WS/FT, type and tester' : 'WS/FT and type'}`,
    };
    estimateFor.set(pk, result);
    return result;
  };

  const result = records.map((r) => {
    const m = measured.get(r.barcode);
    if (m) return { ...r, ...m, caseBasis: 'measured', caseEvidence: m.packageCode ? `storage package ${m.packageCode}` : 'measured' };
    const e = estimate(r);
    if (e) return { ...r, ...e, caseCode: '', volumeShare: e.litres, caseBasis: 'estimated' };
    return { ...r, caseName: '', caseCode: '', sizeCategory: null, litres: null, volumeShare: null, caseBasis: 'unknown', caseEvidence: '' };
  });

  enrichCache = { records, version, result, model };
  return result;
}

function getInfo() {
  const model = enrichCache.model || (caseData ? categoryModel(caseData.cases) : null);
  return {
    available: Boolean(caseData),
    generatedAt: caseData?.generatedAt ?? null,
    caseTypes: caseData?.cases.length ?? 0,
    packages: caseData?.packages.length ?? 0,
    error: lastError,
    model: model && { smallMaxL: model.smallMaxL, xlFromL: model.xlFromL, source: model.source },
  };
}

module.exports = { load, refresh, enrich, getInfo, SIZE_LABELS, SIZE_ORDER, MIN_EVIDENCE };
