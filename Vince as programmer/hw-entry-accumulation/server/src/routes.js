const express = require('express');
const pool = require('./db');
const store = require('./entryStore');
const cases = require('./cases');
const flags = require('./flags');
const operators = require('./operators');
const { PLATFORMS } = require('./platforms');

const router = express.Router();

const GROUP_KEYS = {
  hwType: 'hwType', tester: 'tester', platform: 'platform', wsFt: 'wsFt',
  sizeCategory: 'sizeCategory', caseName: 'caseName', caseBasis: 'caseBasis',
};
const SORT_KEYS = new Set(['barcode', 'name', 'hwType', 'tester', 'wsFt', 'stat', 'location', 'entry', 'method', 'logCount',
  'caseName', 'sizeCategory', 'litres']);
const BARCODE_PATTERN = /^[A-Z0-9][A-Z0-9_\-./ ]{0,31}$/;
// hist logging began in Jan 2014, so hardware already in the HWC then has its
// earliest log in 2014; years up to this one are a backlog, not real arrivals.
const HISTORY_START_YEAR = 2014;

function listParam(value) {
  if (value === undefined || value === null || value === '') return null;
  const set = new Set(String(value).split(',').map((v) => v.trim()));
  return set.size ? set : null;
}

function intParam(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function applyFilters(records, query) {
  const hwType = listParam(query.hwType);
  const tester = listParam(query.tester);
  const wsFt = listParam(query.wsFt);
  const platform = listParam(query.platform);
  const method = listParam(query.method);
  const year = listParam(query.year);
  const size = listParam(query.sizeCategory);
  const caseName = listParam(query.caseName);
  const basis = listParam(query.caseBasis);
  const flaggedOnly = query.flagged === '1';
  const q = String(query.q ?? '').trim().toUpperCase();

  return records.filter((r) =>
    (!hwType || hwType.has(r.hwType)) &&
    (!tester || tester.has(r.tester)) &&
    (!wsFt || wsFt.has(r.wsFt)) &&
    (!platform || platform.has(r.platform)) &&
    (!method || method.has(r.method)) &&
    (!year || year.has(r.year === null ? 'none' : String(r.year))) &&
    (!size || size.has(r.sizeCategory ?? 'unknown')) &&
    (!caseName || caseName.has(r.caseName || 'unknown')) &&
    (!basis || basis.has(r.caseBasis)) &&
    (!flaggedOnly || flags.has(r.barcode)) &&
    (!q ||
      r.barcode.includes(q) ||
      r.name.toUpperCase().includes(q) ||
      r.hwType.toUpperCase().includes(q) ||
      r.tester.toUpperCase().includes(q) ||
      r.location.toUpperCase().includes(q) ||
      r.caseName.toUpperCase().includes(q))
  );
}

const getRecords = () => cases.enrich(store.getRecords());

function withFlag(r) {
  const f = flags.get(r.barcode);
  return f ? { ...r, flagged: true, flagNote: f.note } : { ...r, flagged: false };
}

function currentYearInfo() {
  const nowS = Date.now() / 1000;
  const year = store.yearOf(nowS);
  const start = Date.UTC(year, 0, 1) / 1000 - 7 * 3600;
  const end = Date.UTC(year + 1, 0, 1) / 1000 - 7 * 3600;
  return { year, elapsed: (nowS - start) / (end - start) };
}

// Ordinary least squares on (year, count) pairs.
function linearFit(points) {
  if (points.length < 2) return null;
  const n = points.length;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (const p of points) {
    sxy += (p.x - mx) * (p.y - my);
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
  }
  const slope = sxx ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  return {
    slope,
    intercept,
    r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 0,
    predict: (x) => Math.max(0, intercept + slope * x),
  };
}

function countByYear(records) {
  const counts = new Map();
  for (const r of records) {
    if (r.year !== null) counts.set(r.year, (counts.get(r.year) || 0) + 1);
  }
  return counts;
}

router.get('/status', (req, res) => res.json(store.getStatus()));

router.post('/sync', async (req, res, next) => {
  try {
    const [result] = await Promise.all([store.sync({ full: req.query.full === 'true' }), cases.refresh()]);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/filters', (req, res) => {
  const records = getRecords();
  const distinct = (key) => [...new Set(records.map((r) => r[key]))].sort((a, b) => String(a).localeCompare(String(b)));
  res.json({
    hwTypes: distinct('hwType'),
    testers: distinct('tester'),
    wsFts: distinct('wsFt'),
    years: distinct('year').filter((y) => y !== null).sort((a, b) => b - a),
    platforms: PLATFORMS,
    methods: store.METHODS,
    sizeCategories: [...cases.SIZE_ORDER, 'unknown'],
    sizeLabels: cases.SIZE_LABELS,
    caseNames: [...distinct('caseName').filter(Boolean), 'unknown'],
    flagCount: Object.keys(flags.all()).length,
    neverHwcCount: store.getRecords().filter((r) => r.method === 'never_hwc').length,
  });
});

router.get('/hardware', (req, res) => {
  const rows = applyFilters(getRecords(), req.query);

  const sort = SORT_KEYS.has(req.query.sort) ? req.query.sort : 'entry';
  const dir = req.query.dir === 'asc' ? 1 : -1;
  rows.sort((a, b) => {
    const av = a[sort];
    const bv = b[sort];
    // Missing values always sort last regardless of direction.
    if (av === null || av === '') return bv === null || bv === '' ? 0 : 1;
    if (bv === null || bv === '') return -1;
    return (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv))) * dir;
  });

  const pageSize = intParam(req.query.pageSize, 50, 10, 500);
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = intParam(req.query.page, 1, 1, pages);
  res.json({ total: rows.length, page, pages, pageSize, rows: rows.slice((page - 1) * pageSize, page * pageSize).map(withFlag) });
});

router.get('/hardware/:barcode', async (req, res, next) => {
  try {
    const barcode = String(req.params.barcode).trim().toUpperCase();
    if (!barcode || barcode.length > 32) return res.status(400).json({ error: 'Invalid barcode' });

    const [[inventory]] = await pool.query(
      `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, WS_FT, STAT, LOCATION, SITE
       FROM hw_inventory WHERE BARCODE = ? LIMIT 1`,
      [barcode]
    );
    if (!inventory) return res.status(404).json({ error: 'Hardware not found' });

    const [rows] = await pool.query(
      `SELECT histID, HWNAME, OPER_NAME, LOCATION, LOG_TIMESTAMP
       FROM hist WHERE BARCODE = ? ORDER BY LOG_TIMESTAMP, histID`,
      [barcode]
    );
    const valid = store.toLogs(rows);
    const { method, entryIdx, transitIdx } = store.locateEntry(valid, store.usesHcRule(inventory.WS_FT) ? operators.hcNames().set : null);
    // histID is not unique in this table, so rows are identified by position.
    const entryRow = entryIdx >= 0 ? valid[entryIdx].idx : -1;
    const transitRow = transitIdx >= 0 ? valid[transitIdx].idx : -1;
    const epochByRow = new Map(valid.map((l) => [l.idx, l.epoch]));
    const record = getRecords().find((r) => r.barcode === barcode);

    res.json({
      inventory,
      method,
      entry: entryIdx >= 0 ? valid[entryIdx].epoch : null,
      flag: flags.get(barcode),
      hwcReason: record?.hwcReason ?? null,
      caseInfo: record && {
        caseName: record.caseName, caseCode: record.caseCode, sizeCategory: record.sizeCategory,
        litres: record.litres, caseBasis: record.caseBasis, caseEvidence: record.caseEvidence,
      },
      logs: rows.map((r, i) => ({
        timestamp: r.LOG_TIMESTAMP,
        epoch: epochByRow.get(i) ?? null,
        location: r.LOCATION,
        operator: r.OPER_NAME,
        hwName: r.HWNAME,
        role: i === entryRow ? 'entry' : i === transitRow ? 'transit' : null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/summary', (req, res) => {
  const records = applyFilters(getRecords(), req.query);
  const { year: currentYear, elapsed } = currentYearInfo();
  const fitYears = intParam(req.query.fitYears, 5, 2, 20);
  const horizon = intParam(req.query.horizon, 3, 1, 10);

  const added = countByYear(records);
  const viaTransit = countByYear(records.filter((r) => r.method === 'transit'));
  const viaHc = countByYear(records.filter((r) => r.method === 'hc_log'));
  const datedYears = [...added.keys()];
  const firstYear = datedYears.length ? Math.min(...datedYears) : currentYear;

  const years = [];
  let cumulative = 0;
  for (let y = firstYear; y <= currentYear; y++) {
    const count = added.get(y) || 0;
    cumulative += count;
    years.push({
      year: y,
      added: count,
      viaTransit: viaTransit.get(y) || 0,
      viaHc: viaHc.get(y) || 0,
      cumulative,
      partial: y === currentYear,
      baseline: y <= HISTORY_START_YEAR,
    });
  }

  const fitPoints = years
    .filter((y) => !y.partial && !y.baseline && y.year >= currentYear - fitYears)
    .map((y) => ({ x: y.year, y: y.added }));
  const fit = linearFit(fitPoints);

  let forecast = null;
  if (fit) {
    const ytd = added.get(currentYear) || 0;
    let running = cumulative - ytd;
    const points = [];
    for (let y = currentYear; y < currentYear + horizon + 1; y++) {
      const predicted = y === currentYear ? Math.max(fit.predict(y), ytd) : fit.predict(y);
      running += predicted;
      points.push({ year: y, added: Math.round(predicted), cumulative: Math.round(running) });
    }
    forecast = {
      fitFrom: fitPoints[0].x,
      fitTo: fitPoints[fitPoints.length - 1].x,
      slope: fit.slope,
      r2: fit.r2,
      points,
    };
  }

  const byMethod = Object.fromEntries(store.METHODS.map((m) => [m, 0]));
  for (const r of records) byMethod[r.method] += 1;

  res.json({
    total: records.length,
    byMethod,
    historyStartYear: HISTORY_START_YEAR,
    currentYear,
    yearElapsed: elapsed,
    currentYearPace: elapsed > 0 ? Math.round((added.get(currentYear) || 0) / elapsed) : null,
    years,
    forecast,
  });
});

router.get('/analysis', (req, res) => {
  const key = GROUP_KEYS[req.query.by] || 'hwType';
  const byVolume = req.query.measure === 'volume';
  const records = applyFilters(getRecords(), req.query);
  const { year: currentYear } = currentYearInfo();
  const span = intParam(req.query.span, 10, 3, 30);
  const top = intParam(req.query.top, 12, 3, 100);
  const years = Array.from({ length: span }, (_, i) => currentYear - span + 1 + i);
  const yearIndex = new Map(years.map((y, i) => [y, i]));

  const groups = new Map();
  let unknownVolume = 0;
  for (const r of records) {
    const label = r[key] || (key === 'sizeCategory' || key === 'caseName' ? 'unknown' : '(blank)');
    let g = groups.get(label);
    if (!g) {
      g = { label, counts: new Array(years.length).fill(0), inThailand: 0 };
      groups.set(label, g);
    }
    if (byVolume && r.volumeShare === null) unknownVolume += 1;
    // Litres, so a shared storage package is counted once.
    const amount = byVolume ? r.volumeShare ?? 0 : 1;
    g.inThailand += amount;
    const i = yearIndex.get(r.year);
    if (i !== undefined) g.counts[i] += amount;
  }

  const describe = (g) => {
    const complete = years
      .map((y, i) => ({ x: y, y: g.counts[i] }))
      .filter((p) => p.x < currentYear && p.x > HISTORY_START_YEAR);
    const fit = linearFit(complete);
    const last3 = complete.slice(-3);
    return {
      ...g,
      windowTotal: g.counts.reduce((s, c) => s + c, 0),
      lastYear: complete.length ? complete[complete.length - 1].y : 0,
      avg3: last3.length ? last3.reduce((s, p) => s + p.y, 0) / last3.length : 0,
      slope: fit ? fit.slope : 0,
      nextYear: fit ? Math.round(fit.predict(currentYear + 1)) : null,
    };
  };

  const sorted = [...groups.values()].map(describe).sort((a, b) => b.windowTotal - a.windowTotal || b.inThailand - a.inThailand);
  const shown = sorted.slice(0, top);
  const rest = sorted.slice(top);
  if (rest.length) {
    shown.push(describe({
      label: `Other (${rest.length})`,
      other: true,
      counts: years.map((_, i) => rest.reduce((s, g) => s + g.counts[i], 0)),
      inThailand: rest.reduce((s, g) => s + g.inThailand, 0),
    }));
  }

  const totals = describe({
    label: 'Total',
    counts: years.map((_, i) => sorted.reduce((s, g) => s + g.counts[i], 0)),
    inThailand: sorted.reduce((s, g) => s + g.inThailand, 0),
  });

  res.json({
    by: key, measure: byVolume ? 'volume' : 'count', unknownVolume, records: records.length,
    years, currentYear, historyStartYear: HISTORY_START_YEAR, groups: shown, totals, groupCount: sorted.length,
  });
});

router.get('/case-summary', (req, res) => {
  const records = applyFilters(getRecords(), req.query);
  const { year: currentYear } = currentYearInfo();
  const fitYears = intParam(req.query.fitYears, 5, 2, 20);
  const horizon = intParam(req.query.horizon, 3, 1, 10);
  const sizes = [...cases.SIZE_ORDER, 'unknown'];

  const coverage = { measured: 0, estimated: 0, unknown: 0 };
  const bySize = Object.fromEntries(sizes.map((s) => [s, { count: 0, litres: 0 }]));
  const yearMap = new Map();
  let firstYear = currentYear;
  for (const r of records) {
    coverage[r.caseBasis] += 1;
    const s = bySize[r.sizeCategory ?? 'unknown'];
    s.count += 1;
    s.litres += r.volumeShare ?? 0;
    if (r.year === null) continue;
    firstYear = Math.min(firstYear, r.year);
    if (!yearMap.has(r.year)) yearMap.set(r.year, Object.fromEntries(sizes.map((z) => [z, { count: 0, litres: 0 }])));
    const y = yearMap.get(r.year)[r.sizeCategory ?? 'unknown'];
    y.count += 1;
    y.litres += r.volumeShare ?? 0;
  }

  const years = [];
  const running = Object.fromEntries(sizes.map((s) => [s, 0]));
  for (let y = firstYear; y <= currentYear; y++) {
    const added = yearMap.get(y) || Object.fromEntries(sizes.map((z) => [z, { count: 0, litres: 0 }]));
    for (const s of sizes) running[s] += added[s].litres;
    years.push({
      year: y,
      partial: y === currentYear,
      baseline: y <= HISTORY_START_YEAR,
      added,
      addedLitres: sizes.reduce((t, s) => t + added[s].litres, 0),
      cumulativeLitres: { ...running },
    });
  }

  const fitPoints = years.filter((y) => !y.partial && !y.baseline && y.year >= currentYear - fitYears)
    .map((y) => ({ x: y.year, y: y.addedLitres }));
  const fit = linearFit(fitPoints);
  let forecast = null;
  if (fit && years.length) {
    const ytd = years[years.length - 1].addedLitres;
    let total = sizes.reduce((t, s) => t + running[s], 0) - ytd;
    const points = [];
    for (let y = currentYear; y <= currentYear + horizon; y++) {
      const add = y === currentYear ? Math.max(fit.predict(y), ytd) : fit.predict(y);
      total += add;
      points.push({ year: y, addedLitres: add, cumulativeLitres: total });
    }
    forecast = { fitFrom: fitPoints[0].x, fitTo: fitPoints[fitPoints.length - 1].x, slope: fit.slope, r2: fit.r2, points };
  }

  res.json({
    info: cases.getInfo(), minEvidence: cases.MIN_EVIDENCE, sizeLabels: cases.SIZE_LABELS, sizes,
    total: records.length, coverage, bySize, years, forecast, currentYear, historyStartYear: HISTORY_START_YEAR,
  });
});

router.post('/cases/refresh', async (req, res) => {
  await cases.refresh();
  res.json(cases.getInfo());
});

router.get('/flags', (req, res) => {
  const byBarcode = new Map(getRecords().map((r) => [r.barcode, r]));
  const list = Object.entries(flags.all()).map(([barcode, f]) => {
    const r = byBarcode.get(barcode);
    return {
      barcode, ...f,
      record: r || null,
      changed: Boolean(r && f.snapshot && (r.entry !== f.snapshot.entry || r.method !== f.snapshot.method)),
    };
  });
  list.sort((a, b) => b.flaggedAt.localeCompare(a.flaggedAt));
  res.json(list);
});

function flagBarcode(req, res) {
  const barcode = String(req.params.barcode ?? '').trim().toUpperCase();
  if (!BARCODE_PATTERN.test(barcode)) {
    res.status(400).json({ error: 'Invalid barcode' });
    return null;
  }
  return barcode;
}

router.put('/flags/:barcode', (req, res) => {
  const barcode = flagBarcode(req, res);
  if (!barcode) return;
  const record = store.getRecords().find((r) => r.barcode === barcode);
  if (!record) return res.status(404).json({ error: 'Hardware not found in Thailand inventory' });
  const note = typeof req.body?.note === 'string' ? req.body.note.trim() : '';
  if (note.length > flags.MAX_NOTE) return res.status(400).json({ error: `Note is limited to ${flags.MAX_NOTE} characters` });
  res.json(flags.upsert(barcode, note, { entry: record.entry, method: record.method }));
});

router.delete('/flags/:barcode', (req, res) => {
  const barcode = flagBarcode(req, res);
  if (!barcode) return;
  if (!flags.remove(barcode)) return res.status(404).json({ error: 'Not flagged' });
  res.json({ removed: true });
});

router.get('/operators', (req, res) => res.json(operators.list()));

// WS/CSP hardware that never entered the HWC, grouped by cause.
router.get('/never-hwc', (req, res) => {
  const groups = new Map();
  for (const r of getRecords()) {
    if (!r.hwcReasonKind) continue;
    const id = `${r.hwcReasonKind}|${r.hwcReasonKey}`;
    let g = groups.get(id);
    if (!g) {
      g = { id, kind: r.hwcReasonKind, key: r.hwcReasonKey, count: 0, years: {}, hardware: [] };
      if (r.hwcReasonKind === 'outside_list') g.operator = operators.wsInfo(r.hwcReasonKey);
      groups.set(id, g);
    }
    g.count += 1;
    const y = r.oldRuleEntry === null ? 'none' : store.yearOf(r.oldRuleEntry);
    g.years[y] = (g.years[y] || 0) + 1;
    g.hardware.push({
      barcode: r.barcode, name: r.name, hwType: r.hwType, tester: r.tester, platform: r.platform,
      location: r.location, firstSeen: r.oldRuleEntry, hcOperators: r.hcOperators, flagged: flags.has(r.barcode),
    });
  }
  const list = [...groups.values()].sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
  for (const g of list) g.hardware.sort((a, b) => (b.firstSeen ?? 0) - (a.firstSeen ?? 0));
  res.json({ hcNameCount: operators.hcNames().set.size, groups: list });
});

router.post('/operators/include', (req, res) => {
  const { names, include } = req.body ?? {};
  if (!Array.isArray(names) || !names.length || names.length > 5000 || typeof include !== 'boolean' ||
      !names.every((n) => typeof n === 'string' && n.length <= 200)) {
    return res.status(400).json({ error: 'Expected { names: string[], include: boolean }' });
  }
  res.json({ changed: operators.setIncluded(names, include) });
});

router.post('/operators/rebuild', (req, res) => {
  const records = store.getRecords();
  if (!records.length) return res.status(409).json({ error: 'Hardware list is not loaded yet' });
  operators.rebuild(records).catch((err) => console.error('Operator rebuild failed:', err.message));
  res.status(202).json({ started: true });
});

router.post('/operators/hide', (req, res) => {
  const { names, hide } = req.body ?? {};
  if (!Array.isArray(names) || !names.length || names.length > 5000 || typeof hide !== 'boolean' ||
      !names.every((n) => typeof n === 'string' && n.length <= 200)) {
    return res.status(400).json({ error: 'Expected { names: string[], hide: boolean }' });
  }
  res.json({ changed: operators.setHidden(names, hide) });
});

module.exports = router;
