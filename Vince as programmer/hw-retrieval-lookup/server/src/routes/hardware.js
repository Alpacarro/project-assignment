const express = require('express');
const pool = require('../db');
const { BASE_WHERE } = require('../constants');
const { computeRetrievalTransactions, retrievalSummary, normalizeLocation } = require('../retrieval');
const { sourceTimestampToEpochSeconds } = require('../sourceTime');
const { PLATFORMS, platformOf, parsePlatformFilter } = require('../platforms');
const { plantDateKey, plantHour, plantStartOfDayEpochSeconds } = require('../plantTime');
const store = require('../retrievalStore');

const router = express.Router();

// Barcode -> inventory row, cached because transaction listings join against every
// row on each request and the inventory changes far more slowly than it is read.
const HARDWARE_MAP_TTL_MS = 60_000;
let hardwareMapCache = { builtAt: 0, map: null };

async function getHardwareMap() {
  if (hardwareMapCache.map && Date.now() - hardwareMapCache.builtAt < HARDWARE_MAP_TTL_MS) {
    return hardwareMapCache.map;
  }

  const [rows] = await pool.query(
    `SELECT UPPER(BARCODE) AS BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER FROM hw_inventory WHERE ${BASE_WHERE}`
  );

  const map = new Map();
  // Platform is resolved once here; deriving it inside the per-transaction loops
  // meant re-normalising tester strings hundreds of thousands of times.
  for (const row of rows) map.set(row.BARCODE, { ...row, PLATFORM: platformOf(row.TESTER) });

  hardwareMapCache = { builtAt: Date.now(), map };
  return map;
}

// Platform is derived from the tester name, so filtering by it means expanding
// the selection into the concrete tester values it covers.
async function testersForPlatforms(platformSet) {
  const map = await getHardwareMap();
  const testers = new Set();
  for (const hw of map.values()) {
    if (hw.TESTER && platformSet.has(hw.PLATFORM)) testers.add(hw.TESTER);
  }
  return [...testers];
}

// Retrieval counts come from the persisted store instead of re-scanning `hist`
// on every request. If the store hasn't been built yet, build it on demand.
// With a location filter, only retrievals sent to a matching location count.
async function fetchRetrievalSummaries(barcodes, locationFilter = null) {
  if (barcodes.length === 0) return {};
  if (!store.isReady()) await store.sync();
  return store.getSummaries(barcodes, store.locationMask(locationFilter));
}

// Transaction-location filter shared by the table, transactions and export
// routes: `txLocation` is a comma-separated list of exact locations and
// `txLocationLike` a case-insensitive "contains" match. Both apply when given.
function parseTxLocationFilter(query) {
  const names = parseList(query.txLocation).map(normalizeLocation);
  const like = String(query.txLocationLike ?? '').trim().toUpperCase();
  if (!names.length && !like) return null;
  return { names: names.length ? new Set(names) : null, like: like || null };
}

// GET /api/hardware/filters -> distinct values for filter dropdowns
router.get('/filters', async (req, res, next) => {
  try {
    const [hwTypes] = await pool.query(
      `SELECT DISTINCT HW_TYPE FROM hw_inventory WHERE ${BASE_WHERE} AND HW_TYPE <> '' ORDER BY HW_TYPE`
    );
    const [testers] = await pool.query(
      `SELECT DISTINCT SYSTEM FROM hw_inventory WHERE ${BASE_WHERE} AND SYSTEM <> '' ORDER BY SYSTEM`
    );
    const [stats] = await pool.query(
      `SELECT DISTINCT STAT FROM hw_inventory WHERE ${BASE_WHERE} AND STAT <> '' ORDER BY STAT`
    );
    const [locations] = await pool.query(
      `SELECT DISTINCT LOCATION FROM hw_inventory WHERE ${BASE_WHERE} AND LOCATION <> '' ORDER BY LOCATION`
    );
    res.json({
      hwTypes: hwTypes.map((r) => r.HW_TYPE),
      testers: testers.map((r) => r.SYSTEM),
      stats: stats.map((r) => r.STAT),
      locations: locations.map((r) => r.LOCATION),
      platforms: PLATFORMS,
      testerPlatforms: Object.fromEntries(testers.map((r) => [r.SYSTEM, platformOf(r.SYSTEM)])),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware -> paginated, filterable table listing
// Columns the table can be sorted by (whitelisted to avoid SQL injection via ORDER BY).
const SORT_COLUMNS = {
  barcode: 'BARCODE',
  name: 'NAME',
  hwType: 'HW_TYPE',
  tester: 'SYSTEM',
  stat: 'STAT',
  location: 'LOCATION',
};

// Retrieval-count metrics aren't stored columns, so sorting by them needs the
// whole filtered set computed in Node first (see METRIC_SORT branch below).
const METRIC_SORT_KEYS = {
  lastMonth: 'last_month',
  lastYear: 'last_year',
  last3Years: 'last_3_years',
  last5Years: 'last_5_years',
};

function parseList(value) {
  if (!value) return [];
  return String(value).split(',').map((v) => v.trim()).filter(Boolean);
}

router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const pageSize = Math.min(Math.max(parseInt(req.query.pageSize, 10) || 25, 1), 200);
    const { search, barcodeLike, nameLike, locationLike, sortDir } = req.query;
    const hwTypes = parseList(req.query.hwType);
    const testers = parseList(req.query.tester);
    const stats = parseList(req.query.stat);
    const locations = parseList(req.query.location);

    const conditions = [BASE_WHERE];
    const params = [];

    if (hwTypes.length) {
      conditions.push(`HW_TYPE IN (${hwTypes.map(() => '?').join(',')})`);
      params.push(...hwTypes);
    }
    if (testers.length) {
      conditions.push(`SYSTEM IN (${testers.map(() => '?').join(',')})`);
      params.push(...testers);
    }
    // Platform isn't a stored column, so it expands into the matching tester list.
    const platformSet = parsePlatformFilter(req.query.platform);
    if (platformSet) {
      const allowed = await testersForPlatforms(platformSet);
      if (!allowed.length) return res.json({ page, pageSize, total: 0, data: [] });
      conditions.push(`SYSTEM IN (${allowed.map(() => '?').join(',')})`);
      params.push(...allowed);
    }
    if (stats.length) {
      conditions.push(`STAT IN (${stats.map(() => '?').join(',')})`);
      params.push(...stats);
    }
    if (locations.length) {
      conditions.push(`LOCATION IN (${locations.map(() => '?').join(',')})`);
      params.push(...locations);
    }
    if (barcodeLike) {
      conditions.push('BARCODE LIKE ?');
      params.push(`%${barcodeLike}%`);
    }
    if (nameLike) {
      conditions.push('NAME LIKE ?');
      params.push(`%${nameLike}%`);
    }
    if (locationLike) {
      conditions.push('LOCATION LIKE ?');
      params.push(`%${locationLike}%`);
    }
    if (search) {
      conditions.push('(BARCODE LIKE ? OR NAME LIKE ? OR HW_TYPE LIKE ? OR SYSTEM LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const whereClause = conditions.join(' AND ');

    const direction = sortDir === 'desc' ? 'DESC' : 'ASC';
    const metricKey = METRIC_SORT_KEYS[req.query.sortBy];
    const sortColumn = SORT_COLUMNS[req.query.sortBy] || 'BARCODE';
    const locationFilter = parseTxLocationFilter(req.query);

    if (metricKey || locationFilter) {
      // Retrieval metrics aren't stored columns, and a retrieval-location filter
      // keeps only hardware with a matching retrieval, so both need every
      // matching row's counts computed before we can order and paginate.
      const order = metricKey ? 'BARCODE ASC' : `${sortColumn} ${direction}, BARCODE ASC`;
      const [allRows] = await pool.query(
        `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, STAT, WS_FT, SITE, LOCATION
         FROM hw_inventory
         WHERE ${whereClause}
         ORDER BY ${order}`,
        params
      );

      const summaries = await fetchRetrievalSummaries(allRows.map((r) => r.BARCODE), locationFilter);
      let withRetrievals = allRows.map((r) => ({
        ...r,
        platform: platformOf(r.TESTER),
        retrievals: summaries[r.BARCODE.toUpperCase()] ?? retrievalSummary([]),
      }));
      if (locationFilter) withRetrievals = withRetrievals.filter((r) => r.retrievals.all_time > 0);

      if (metricKey) {
        withRetrievals.sort((a, b) => {
          const diff = a.retrievals[metricKey] - b.retrievals[metricKey];
          return direction === 'DESC' ? -diff : diff;
        });
      }

      const start = (page - 1) * pageSize;
      const data = withRetrievals.slice(start, start + pageSize);
      return res.json({ page, pageSize, total: withRetrievals.length, data });
    }

    const [[{ total }]] = await pool.query(
      `SELECT COUNT(*) AS total FROM hw_inventory WHERE ${whereClause}`,
      params
    );

    const [rows] = await pool.query(
      `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, STAT, WS_FT, SITE, LOCATION
       FROM hw_inventory
       WHERE ${whereClause}
       ORDER BY ${sortColumn} ${direction}, BARCODE ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, (page - 1) * pageSize]
    );

    const summaries = await fetchRetrievalSummaries(rows.map((r) => r.BARCODE));
    const data = rows.map((r) => ({
      ...r,
      platform: platformOf(r.TESTER),
      retrievals: summaries[r.BARCODE.toUpperCase()] ?? retrievalSummary([]),
    }));

    res.json({ page, pageSize, total, data });
  } catch (err) {
    next(err);
  }
});

// Retrieval transactions grouped by some hw_inventory column, broken down by
// time window (last month/year/3yr/5yr/all time), plus each group's share of
// that window's total. Counts come from the persisted store, so this is cheap.
const ANALYSIS_PERIODS = ['last_month', 'last_year', 'last_3_years', 'last_5_years', 'all_time'];
const ANALYSIS_GROUPS = {
  tester: 'SYSTEM',
  hwType: 'HW_TYPE',
};

async function computeGroupedAnalysis(groupColumn) {
  const [rows] = await pool.query(
    `SELECT BARCODE, ${groupColumn} AS GROUP_LABEL FROM hw_inventory WHERE ${BASE_WHERE}`
  );

  const summaries = store.getAllSummaries();

  const byGroup = {};
  for (const r of rows) {
    // hw_inventory has variants with stray spaces (e.g. 'LTX TS88 '); group them as one.
    const label = String(r.GROUP_LABEL ?? '').trim().replace(/\s+/g, ' ') || 'UNKNOWN';
    const summary = summaries[r.BARCODE.toUpperCase()];
    if (!byGroup[label]) {
      byGroup[label] = {
        hardwareCount: 0,
        ...Object.fromEntries(ANALYSIS_PERIODS.map((p) => [p, 0])),
      };
    }
    byGroup[label].hardwareCount += 1;
    if (!summary) continue;
    for (const period of ANALYSIS_PERIODS) {
      byGroup[label][period] += summary[period];
    }
  }

  const totals = Object.fromEntries(ANALYSIS_PERIODS.map((p) => [p, 0]));
  for (const counts of Object.values(byGroup)) {
    for (const period of ANALYSIS_PERIODS) totals[period] += counts[period];
  }

  const data = Object.entries(byGroup).map(([label, counts]) => ({
    label,
    // Only meaningful when grouping by tester; harmless otherwise.
    platform: groupColumn === ANALYSIS_GROUPS.tester ? platformOf(label) : null,
    hardwareCount: counts.hardwareCount,
    counts,
    percentages: Object.fromEntries(
      ANALYSIS_PERIODS.map((p) => [p, totals[p] ? (counts[p] / totals[p]) * 100 : 0])
    ),
  }));

  return { totals, data };
}

// GET /api/hardware/store/status -> when the scanned data was last updated
router.get('/store/status', (req, res) => {
  res.json(store.getStatus());
});

// POST /api/hardware/store/sync -> pick up hist rows added since the watermark.
// ?full=true forces a complete rescan.
router.post('/store/sync', async (req, res, next) => {
  try {
    const result = await store.sync({ full: req.query.full === 'true' });
    // Rebuild the flattened transaction list now; otherwise the caller's next
    // request pays for it and appears to hang after the sync bar completes.
    store.getTransactionsData();
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/analysis/retrievals-by/:groupKey  (groupKey: tester | hwType)
router.get('/analysis/retrievals-by/:groupKey', async (req, res, next) => {
  try {
    const { groupKey } = req.params;
    const groupColumn = ANALYSIS_GROUPS[groupKey];
    if (!groupColumn) return res.status(400).json({ error: 'Unknown analysis grouping' });

    if (!store.isReady()) await store.sync();

    const payload = await computeGroupedAnalysis(groupColumn);
    res.json({ ...payload, updatedAt: store.getStatus().updatedAt });
  } catch (err) {
    next(err);
  }
});

// Time ranges the timeline views can ask for. `days: null` means "everything".
const TIMELINE_RANGES = {
  today: { label: 'Today', days: 0, granularity: 'hour' },
  last_7_days: { label: 'Last 7 days', days: 7, granularity: 'day' },
  last_30_days: { label: 'Last 30 days', days: 30, granularity: 'day' },
  last_90_days: { label: 'Last 90 days', days: 90, granularity: 'day' },
  last_12_months: { label: 'Last 12 months', days: 365, granularity: 'week' },
  all_time: { label: 'All time', days: null, granularity: 'month' },
};

function startOfDay(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function bucketKey(date, granularity) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());

  if (granularity === 'hour') return `${y}-${m}-${d} ${pad(date.getHours())}:00`;
  if (granularity === 'month') return `${y}-${m}`;
  if (granularity === 'week') {
    const weekStart = startOfDay(date);
    weekStart.setDate(weekStart.getDate() - weekStart.getDay());
    return `${weekStart.getFullYear()}-${pad(weekStart.getMonth() + 1)}-${pad(weekStart.getDate())}`;
  }
  return `${y}-${m}-${d}`;
}

function advanceBucket(date, granularity) {
  const d = new Date(date);
  if (granularity === 'hour') d.setHours(d.getHours() + 1);
  else if (granularity === 'week') d.setDate(d.getDate() + 7);
  else if (granularity === 'month') d.setMonth(d.getMonth() + 1);
  else d.setDate(d.getDate() + 1);
  return d;
}

function bucketStart(date, granularity) {
  const d = new Date(date);
  if (granularity === 'hour') { d.setMinutes(0, 0, 0); return d; }
  if (granularity === 'month') { d.setDate(1); d.setHours(0, 0, 0, 0); return d; }
  if (granularity === 'week') {
    const s = startOfDay(d);
    s.setDate(s.getDate() - s.getDay());
    return s;
  }
  return startOfDay(d);
}

// Daily counts drive the overview stats regardless of the chart's granularity.
function dailyCounts(epochs, fromDate, toDate) {
  const counts = new Map();
  for (let d = startOfDay(fromDate); d <= toDate; d.setDate(d.getDate() + 1)) {
    counts.set(bucketKey(d, 'day'), 0);
  }
  for (const ts of epochs) {
    const key = bucketKey(new Date(ts * 1000), 'day');
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
  }
  return counts;
}

function median(values) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function buildTimelineStats(epochs, fromDate, toDate) {
  const perDay = dailyCounts(epochs, fromDate, toDate);
  const entries = [...perDay.entries()];
  const values = entries.map(([, c]) => c);
  const activeDays = values.filter((v) => v > 0).length;
  const total = values.reduce((sum, v) => sum + v, 0);

  let busiest = { date: null, count: 0 };
  for (const [date, count] of entries) {
    if (count > busiest.count) busiest = { date, count };
  }

  // Average per weekday highlights which days of the week are busiest.
  const weekdayTotals = Array(7).fill(0);
  const weekdayDays = Array(7).fill(0);
  for (const [date, count] of entries) {
    const weekday = new Date(`${date}T00:00:00`).getDay();
    weekdayTotals[weekday] += count;
    weekdayDays[weekday] += 1;
  }
  const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const byWeekday = weekdayNames.map((name, i) => ({
    weekday: name,
    total: weekdayTotals[i],
    average: weekdayDays[i] ? weekdayTotals[i] / weekdayDays[i] : 0,
  }));

  // Compare the most recent 30 days against the 30 before them.
  const recent = values.slice(-30).reduce((s, v) => s + v, 0);
  const previous = values.slice(-60, -30).reduce((s, v) => s + v, 0);

  return {
    total,
    calendarDays: values.length,
    activeDays,
    averagePerDay: values.length ? total / values.length : 0,
    averagePerActiveDay: activeDays ? total / activeDays : 0,
    medianPerDay: median(values),
    maxPerDay: busiest.count,
    busiestDate: busiest.date,
    byWeekday,
    recent30: recent,
    previous30: previous,
    trendPercent: previous ? ((recent - previous) / previous) * 100 : null,
  };
}

// GET /api/hardware/analysis/retrievals-timeline?range=...
router.get('/analysis/retrievals-timeline', async (req, res, next) => {
  try {
    const rangeKey = req.query.range || 'last_30_days';
    const range = TIMELINE_RANGES[rangeKey];
    if (!range) return res.status(400).json({ error: 'Unknown time range' });

    if (!store.isReady()) await store.sync();
    const allEpochs = store.getFlatEpochs();

    const now = new Date();
    let fromDate;
    if (range.days === null) {
      fromDate = allEpochs.length ? new Date(allEpochs[0] * 1000) : now;
    } else if (range.days === 0) {
      fromDate = startOfDay(now);
    } else {
      fromDate = startOfDay(now);
      fromDate.setDate(fromDate.getDate() - (range.days - 1));
    }

    const fromSec = Math.floor(fromDate.getTime() / 1000);
    const toSec = Math.floor(now.getTime() / 1000);
    const epochs = allEpochs.filter((ts) => ts >= fromSec && ts <= toSec);

    const buckets = new Map();
    for (let d = bucketStart(fromDate, range.granularity); d <= now; d = advanceBucket(d, range.granularity)) {
      buckets.set(bucketKey(d, range.granularity), 0);
    }
    for (const ts of epochs) {
      const key = bucketKey(new Date(ts * 1000), range.granularity);
      if (buckets.has(key)) buckets.set(key, buckets.get(key) + 1);
    }

    res.json({
      range: rangeKey,
      rangeLabel: range.label,
      granularity: range.granularity,
      from: fromDate.toISOString(),
      to: now.toISOString(),
      buckets: [...buckets.entries()].map(([label, count]) => ({ label, count })),
      stats: buildTimelineStats(epochs, fromDate, now),
      updatedAt: store.getStatus().updatedAt,
    });
  } catch (err) {
    next(err);
  }
});

// POST /api/hardware/lookup { barcodes: [...] } -> in-scope hardware rows for a pasted barcode list
router.post('/lookup', async (req, res, next) => {
  try {
    const list = Array.isArray(req.body?.barcodes) ? req.body.barcodes : [];
    const barcodes = [...new Set(list.map((b) => String(b ?? '').trim().toUpperCase()).filter(Boolean))].slice(0, 5000);
    if (!barcodes.length) return res.json({ data: [] });

    const [rows] = await pool.query(
      `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, STAT, LOCATION
       FROM hw_inventory
       WHERE ${BASE_WHERE} AND BARCODE IN (?)
       ORDER BY BARCODE`,
      [barcodes]
    );

    res.json({ data: rows.map((r) => ({ ...r, platform: platformOf(r.TESTER) })) });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/search?q=... -> quick lookup for the search-bar mode
router.get('/search', async (req, res, next) => {
  try {
    const q = (req.query.q || '').trim();
    if (!q) return res.json({ data: [] });

    const like = `%${q}%`;
    const [rows] = await pool.query(
      `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, STAT, WS_FT, SITE, LOCATION
       FROM hw_inventory
       WHERE ${BASE_WHERE} AND (BARCODE LIKE ? OR NAME LIKE ? OR HW_TYPE LIKE ? OR SYSTEM LIKE ?)
       ORDER BY BARCODE
       LIMIT 50`,
      [like, like, like, like]
    );

    const summaries = await fetchRetrievalSummaries(rows.map((r) => r.BARCODE));
    const data = rows.map((r) => ({
      ...r,
      retrievals: summaries[r.BARCODE.toUpperCase()] ?? retrievalSummary([]),
    }));

    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/:barcode -> full detail + retrieval transaction history
router.get('/:barcode', async (req, res, next) => {
  try {
    const { barcode } = req.params;

    const [[hw]] = await pool.query(
      `SELECT * FROM hw_inventory WHERE BARCODE = ? LIMIT 1`,
      [barcode]
    );
    if (!hw) return res.status(404).json({ error: 'Hardware not found' });

    const [histRows] = await pool.query(
      `SELECT BARCODE, HWNAME, OPER_NAME, LOCATION, LOG_TIMESTAMP
       FROM hist
       WHERE BARCODE = ?
       ORDER BY LOG_TIMESTAMP`,
      [barcode]
    );

    const transactions = computeRetrievalTransactions(histRows);

    // Emit real instants rather than the source server's bare wall-clock strings,
    // so the client renders these the same way as every other timestamp.
    const toIso = (value) => {
      const epoch = sourceTimestampToEpochSeconds(value);
      return Number.isFinite(epoch) ? new Date(epoch * 1000).toISOString() : null;
    };

    res.json({
      hardware: hw,
      retrievals: retrievalSummary(transactions),
      transactions: transactions.map((t) => ({
        ...t,
        retrieved_at: toIso(t.retrieved_at),
        returned_at: t.returned_at ? toIso(t.returned_at) : null,
      })),
      history: histRows.map((row) => ({ ...row, LOG_TIMESTAMP: toIso(row.LOG_TIMESTAMP) })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/transactions/all -> all transactions with optional filters (fast, using store cache)
router.get('/transactions/all', async (req, res, next) => {
  try {
    const { tester, startDate, endDate, type, platform, sortBy, sortDir, page = 1, pageSize = 25 } = req.query;

    // Ensure store is ready
    if (!store.isReady()) await store.sync();

    const hwMap = await getHardwareMap();

    // Get all transactions from the cached store (pre-computed, very fast)
    const allTransactions = store.getTransactionsData();
    const locationNames = store.getLocationNames();

    // Parse filters once rather than per transaction
    const testerSet = tester
      ? new Set(String(tester).split(',').map((t) => t.trim()).filter(Boolean))
      : null;
    const typeSet = type
      ? new Set(String(type).split(',').map((t) => t.trim()).filter(Boolean))
      : null;
    const platformSet = parsePlatformFilter(platform);
    const locationMask = store.locationMask(parseTxLocationFilter(req.query));
    const startEpoch = startDate ? new Date(startDate).getTime() / 1000 : null;
    const endEpoch = endDate ? new Date(endDate).getTime() / 1000 : null;

    // Collect matching store entries by reference; only the page is materialised below.
    const matches = [];
    for (const tx of allTransactions) {
      if (typeSet && !typeSet.has(tx.type)) continue;
      if (startEpoch !== null && tx.timestamp < startEpoch) continue;
      if (endEpoch !== null && tx.timestamp > endEpoch) continue;
      if (locationMask && !locationMask[tx.loc]) continue;

      const hw = hwMap.get(tx.barcode);
      if (!hw) continue;
      if (testerSet && !testerSet.has(hw.TESTER)) continue;
      if (platformSet && !platformSet.has(hw.PLATFORM)) continue;

      matches.push(tx);
    }

    // The store yields newest-first, so a timestamp/desc sort needs no work at all.
    const SORTABLE = { barcode: null, name: 'NAME', hwType: 'HW_TYPE', tester: 'TESTER' };
    if (sortBy === 'timestamp' || sortBy === 'type') {
      const dir = sortDir === 'asc' ? 1 : -1;
      if (sortBy === 'timestamp') {
        if (sortDir === 'asc') matches.reverse();
      } else {
        matches.sort((a, b) => (a.type < b.type ? -dir : a.type > b.type ? dir : 0));
      }
    } else if (sortBy === 'location') {
      const dir = sortDir === 'asc' ? 1 : -1;
      matches.sort((a, b) => {
        const av = locationNames[a.loc];
        const bv = locationNames[b.loc];
        return av < bv ? -dir : av > bv ? dir : 0;
      });
    } else if (sortBy in SORTABLE) {
      const dir = sortDir === 'asc' ? 1 : -1;
      const field = SORTABLE[sortBy];
      const keyOf = (tx) => (field ? hwMap.get(tx.barcode)[field] ?? '' : tx.barcode);
      matches.sort((a, b) => {
        const av = keyOf(a);
        const bv = keyOf(b);
        return av < bv ? -dir : av > bv ? dir : 0;
      });
    }

    // Apply pagination
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), 200);
    const start = (pageNum - 1) * size;
    const pageData = matches.slice(start, start + size).map((tx) => {
      const hw = hwMap.get(tx.barcode);
      return {
        barcode: hw.BARCODE,
        name: hw.NAME,
        hwType: hw.HW_TYPE,
        tester: hw.TESTER,
        platform: hw.PLATFORM,
        type: tx.type,
        location: locationNames[tx.loc] ?? '',
        timestamp: new Date(tx.timestamp * 1000).toISOString(),
      };
    });

    res.json({
      page: pageNum,
      pageSize: size,
      total: matches.length,
      transactions: pageData,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/transactions/locations?q=DESK&limit=50 -> transaction
// locations (busiest first) whose name contains `q`, for the location filter.
router.get('/transactions/locations', async (req, res, next) => {
  try {
    if (!store.isReady()) await store.sync();

    const q = String(req.query.q ?? '').trim().toUpperCase();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const all = store.getLocationStats();
    const matched = q ? all.filter((l) => l.name.includes(q)) : all;

    let retrieves = 0;
    let returns = 0;
    for (const l of matched) {
      retrieves += l.retrieves;
      returns += l.returns;
    }

    res.json({ total: matched.length, retrieves, returns, locations: matched.slice(0, limit) });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/export/data -> filterable data for export with multiple filters
router.get('/export/data', async (req, res, next) => {
  try {
    const {
      testers, minRetrievalCount = 0, startDate, endDate, specific, rankFrom = 0, rankTo, platform,
    } = req.query;

    // Ensure store is ready
    if (!store.isReady()) await store.sync();

    // Get all hardware
    const [allHardware] = await pool.query(
      `SELECT BARCODE, NAME, HW_TYPE, SYSTEM AS TESTER, STAT, LOCATION FROM hw_inventory WHERE ${BASE_WHERE}`
    );

    // Get summaries for all hardware; a location filter counts only retrievals
    // sent to a matching location and drops hardware without any.
    const locationFilter = parseTxLocationFilter(req.query);
    const summaries = store.getAllSummaries(store.locationMask(locationFilter));

    // Build result with retrieval counts
    let result = allHardware.map((hw) => ({
      ...hw,
      platform: platformOf(hw.TESTER),
      retrievals: summaries[hw.BARCODE.toUpperCase()] ?? retrievalSummary([]),
    }));

    if (locationFilter) {
      result = result.filter((hw) => hw.retrievals.all_time > 0);
    }

    const platformSet = parsePlatformFilter(platform);
    if (platformSet) {
      result = result.filter((hw) => platformSet.has(hw.platform));
    }

    // Filter by tester if specified
    if (testers) {
      const testerList = String(testers).split(',').map((t) => t.trim());
      result = result.filter((hw) => testerList.includes(hw.TESTER));
    }

    // Filter by specific hardware if specified
    if (specific) {
      const specificList = String(specific).split(',').map((s) => s.trim());
      result = result.filter((hw) => specificList.includes(hw.BARCODE.toUpperCase()));
    }

    // Filter by minimum retrieval count
    const minCount = parseInt(minRetrievalCount, 10) || 0;
    result = result.filter((hw) => hw.retrievals.all_time >= minCount);

    // Sort by retrieval count (descending)
    result.sort((a, b) => b.retrievals.all_time - a.retrievals.all_time);

    // Apply rank filter if specified
    if (rankFrom !== undefined) {
      const from = parseInt(rankFrom, 10) || 0;
      const to = rankTo !== undefined ? parseInt(rankTo, 10) : result.length;
      result = result.slice(from, to);
    }

    // Note: startDate and endDate would require filtering transactions per barcode
    // For now, we're providing all-time retrieval counts
    // If you need specific date ranges, we'd need to compute transactions for each barcode
    
    res.json({
      total: result.length,
      hardware: result,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/dashboard/overview -> dashboard statistics
router.get('/dashboard/overview', async (req, res, next) => {
  try {
    if (!store.isReady()) await store.sync();

    const allTransactions = store.getTransactionsData();
    const now = new Date();
    const todayStartEpoch = plantStartOfDayEpochSeconds(now);

    // Count transactions by type
    const todayRetrievals = allTransactions.filter(
      (tx) => tx.type === 'retrieve' && tx.timestamp >= todayStartEpoch
    ).length;

    const todayReturns = allTransactions.filter(
      (tx) => tx.type === 'return' && tx.timestamp >= todayStartEpoch
    ).length;

    // Averages are per active day (days with at least one transaction), not per calendar day
    const periods = {
      week: 7 * 24 * 60 * 60,
      month: 30 * 24 * 60 * 60,
      quarter: 92 * 24 * 60 * 60,
    };

    const averages = {};
    const activeDayCounts = {};
    for (const [period, seconds] of Object.entries(periods)) {
      const cutoff = (now.getTime() / 1000) - seconds;
      const activeDays = new Set();
      let txInPeriod = 0;
      for (const tx of allTransactions) {
        if (tx.timestamp < cutoff) break; // store is newest-first
        txInPeriod += 1;
        activeDays.add(plantDateKey(new Date(tx.timestamp * 1000)));
      }
      activeDayCounts[period] = activeDays.size;
      averages[period] = activeDays.size
        ? parseFloat((txInPeriod / activeDays.size).toFixed(2))
        : 0;
    }

    // Get last transaction (store returns newest-first)
    let lastTransaction = null;
    if (allTransactions.length > 0) {
      const last = allTransactions[0];
      lastTransaction = {
        timestamp: new Date(last.timestamp * 1000).toISOString(),
        type: last.type,
      };
    }

    res.json({
      today: {
        retrievals: todayRetrievals,
        returns: todayReturns,
        total: todayRetrievals + todayReturns,
      },
      averages,
      activeDays: activeDayCounts,
      lastTransaction,
      totalTransactions: allTransactions.length,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/dashboard/today -> today's events, using the same local-midnight
// boundary as the overview counts so the list always matches the stats.
router.get('/dashboard/today', async (req, res, next) => {
  try {
    if (!store.isReady()) await store.sync();

    const hwMap = await getHardwareMap();
    const now = new Date();
    const startEpoch = plantStartOfDayEpochSeconds(now);

    const events = [];
    let retrieveCount = 0;
    let returnCount = 0;

    for (const tx of store.getTransactionsData()) {
      if (tx.timestamp < startEpoch) break; // store is newest-first
      const hw = hwMap.get(tx.barcode);
      if (!hw) continue;

      if (tx.type === 'return') returnCount += 1;
      else retrieveCount += 1;

      events.push({
        barcode: hw.BARCODE,
        name: hw.NAME,
        hwType: hw.HW_TYPE,
        tester: hw.TESTER,
        platform: hw.PLATFORM,
        type: tx.type,
        timestamp: new Date(tx.timestamp * 1000).toISOString(),
      });
    }

    res.json({
      total: events.length,
      retrieve: retrieveCount,
      return: returnCount,
      events,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/dashboard/timeline -> daily transaction counts for past year
router.get('/dashboard/timeline', async (req, res, next) => {
  try {
    if (!store.isReady()) await store.sync();

    const allTransactions = store.getTransactionsData();
    const now = new Date();
    const yearAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);

    // Group by day
    const dailyData = {};
    for (const tx of allTransactions) {
      const txDate = new Date(tx.timestamp * 1000);
      if (txDate < yearAgo) continue;

      const dateKey = plantDateKey(txDate);
      if (!dailyData[dateKey]) {
        dailyData[dateKey] = { date: dateKey, retrievals: 0, returns: 0 };
      }
      if (tx.type === 'retrieve') {
        dailyData[dateKey].retrievals += 1;
      } else {
        dailyData[dateKey].returns += 1;
      }
    }

    // Convert to array and sort
    const data = Object.values(dailyData).sort((a, b) => new Date(a.date) - new Date(b.date));

    res.json({
      timeframe: '1 year',
      data,
    });
  } catch (err) {
    next(err);
  }
});

// GET /api/hardware/analytics/transaction-timeline -> transaction counts by hour of day
// ?period=today|week|month|quarter|year  (default today), ?platform=growth,legacy
router.get('/analytics/transaction-timeline', async (req, res, next) => {
  try {
    const { period = 'today', platform } = req.query;

    const PERIOD_DAYS = { today: 1, week: 7, month: 30, quarter: 92, year: 365 };
    const days = PERIOD_DAYS[period];
    if (!days) return res.status(400).json({ error: 'Unknown period' });

    if (!store.isReady()) await store.sync();

    const allTransactions = store.getTransactionsData();
    const platformSet = parsePlatformFilter(platform);
    const hwMap = platformSet ? await getHardwareMap() : null;

    const now = new Date();
    const cutoffEpoch = period === 'today'
      ? plantStartOfDayEpochSeconds(now)
      : (now.getTime() - days * 24 * 60 * 60 * 1000) / 1000;

    // hour -> { retrieve, return }
    const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, retrieve: 0, return: 0 }));
    const activeDays = new Set();

    for (const tx of allTransactions) {
      // store is newest-first, so we can stop once we pass the cutoff
      if (tx.timestamp < cutoffEpoch) break;
      const txDate = new Date(tx.timestamp * 1000);
      if (platformSet) {
        const hw = hwMap.get(tx.barcode);
        if (!hw || !platformSet.has(hw.PLATFORM)) continue;
      }
      const bucket = buckets[plantHour(txDate)];
      if (tx.type === 'return') bucket.return += 1;
      else bucket.retrieve += 1;
      activeDays.add(plantDateKey(txDate));
    }

    // Average over days that actually had activity, not every calendar day
    const divisor = period === 'today' ? 1 : Math.max(activeDays.size, 1);
    const timeline = buckets.map((b) => {
      const retrieve = b.retrieve / divisor;
      const ret = b.return / divisor;
      return {
        hour: b.hour,
        label: `${String(b.hour).padStart(2, '0')}:00`,
        retrieve: parseFloat(retrieve.toFixed(2)),
        return: parseFloat(ret.toFixed(2)),
        total: parseFloat((retrieve + ret).toFixed(2)),
        rawRetrieve: b.retrieve,
        rawReturn: b.return,
      };
    });

    const totalRaw = buckets.reduce((sum, b) => sum + b.retrieve + b.return, 0);
    const maxTotal = Math.max(...timeline.map((t) => t.total));
    const busiest = timeline.find((t) => t.total === maxTotal) ?? null;
    const quietest = timeline.reduce((min, t) => (t.total < min.total ? t : min), timeline[0]);
    const peakHours = timeline
      .filter((t) => maxTotal > 0 && t.total >= maxTotal * 0.8)
      .map((t) => t.hour);

    res.json({
      period,
      days,
      timeline,
      stats: {
        total: totalRaw,
        activeDays: activeDays.size,
        perDayAverage: parseFloat((totalRaw / divisor).toFixed(2)),
        busiestHour: busiest ? busiest.hour : null,
        quietestHour: quietest ? quietest.hour : null,
        peakHours,
        max: maxTotal,
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
