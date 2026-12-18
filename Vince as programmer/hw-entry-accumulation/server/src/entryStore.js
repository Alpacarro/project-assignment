const fs = require('fs');
const path = require('path');
const pool = require('./db');
const { sourceTimestampToEpochSeconds } = require('./sourceTime');
const { platformOf } = require('./platforms');
const operators = require('./operators');

// Scanning all of `hist` takes minutes, so per-hardware entry results are
// persisted and only barcodes with new history since the watermark are rescanned.
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'entry-store.json');
const STORE_VERSION = 1;
const AGGREGATE_CHUNK_SIZE = 2000;
const NEXT_LOG_CHUNK_SIZE = 1000;
const SITE_WHERE = "SITE = 'THAILAND'";
// Excludes MySQL '0000-00-00' zero dates.
const VALID_TS = "LOG_TIMESTAMP > '1000-01-01'";
const TRANSIT_SQL = "LOCATION LIKE 'IN TRANSIT TO THAILAND%'";
const BANGKOK_OFFSET_S = 7 * 3600; // Thailand has no daylight saving.

const METHODS = ['hc_log', 'transit', 'earliest', 'never_hwc', 'in_transit', 'no_history'];
const HC_LIKE = `LOCATION LIKE '%${operators.HC_PATTERN}%'`;
// WS_FT types dated by the HARDWARE CONTROL rule.
const HC_RULE_TYPES = new Set(['WS', 'CSP']);
const usesHcRule = (wsFt) => HC_RULE_TYPES.has(String(wsFt ?? '').trim().toUpperCase());

// Also matches the '- CORRELATION' and '- RELEASED' variants.
function isThailandTransit(location) {
  return String(location ?? '').trim().toUpperCase().startsWith('IN TRANSIT TO THAILAND');
}

// `logs` must be ordered oldest first and contain only valid timestamps.
// WS hardware (hcNames given): the first HARDWARE CONTROL log by a listed operator, if it comes before
// the first Thailand transit log (or there is no transit log); otherwise the transit rule; with
// neither, it never entered the HWC. Other hardware: the first non-transit log timestamped strictly
// after the first Thailand transit log, else the earliest log. Must match recomputeBarcodes/getRecords.
function locateEntry(logs, hcNames = null) {
  if (!logs.length) return { method: 'no_history', entryIdx: -1, transitIdx: -1 };
  const transitIdx = logs.findIndex((l) => isThailandTransit(l.location));
  if (hcNames) {
    const hcIdx = logs.findIndex((l) => String(l.location ?? '').toUpperCase().includes(operators.HC_PATTERN)
      && hcNames.has(operators.normalize(l.OPER_NAME)));
    if (hcIdx !== -1 && (transitIdx === -1 || logs[hcIdx].epoch < logs[transitIdx].epoch)) {
      return { method: 'hc_log', entryIdx: hcIdx, transitIdx };
    }
    if (transitIdx === -1) return { method: 'never_hwc', entryIdx: -1, transitIdx: -1 };
  }
  if (transitIdx === -1) return { method: 'earliest', entryIdx: 0, transitIdx: -1 };
  for (let i = transitIdx + 1; i < logs.length; i++) {
    if (logs[i].epoch > logs[transitIdx].epoch && !isThailandTransit(logs[i].location)) {
      return { method: 'transit', entryIdx: i, transitIdx };
    }
  }
  return { method: 'in_transit', entryIdx: -1, transitIdx };
}

function yearOf(epochSeconds) {
  return new Date((epochSeconds + BANGKOK_OFFSET_S) * 1000).getUTCFullYear();
}

const EMPTY_STATE = { version: STORE_VERSION, watermark: null, updatedAt: null, inventory: [], entries: {}, hcLogs: {}, firstLoc: {} };

// inventory: [barcode, name, hwType, tester, wsFt, stat, location]
// entries[barcode]: [entryEpoch|null, method, transitEpoch|null, logCount]
// hcLogs[barcode] (WS only): [[operatorName, firstEpochAtHardwareControl], ...]
// firstLoc[barcode] (WS only): location of the earliest log
let state = { ...EMPTY_STATE };
let inFlightSync = null;
let progress = null;

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (parsed.version === STORE_VERSION && parsed.entries) {
      state = parsed;
      state.hcLogs ||= {};
      state.firstLoc ||= {};
      console.log(`Entry store loaded: ${state.inventory.length} hardware, watermark ${state.watermark}`);
      return;
    }
    console.warn('Entry store version mismatch - a full rebuild is needed.');
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read entry store:', err.message);
  }
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, STORE_FILE);
}

function toLogs(rows) {
  const logs = [];
  rows.forEach((row, idx) => {
    const epoch = sourceTimestampToEpochSeconds(row.LOG_TIMESTAMP);
    if (Number.isFinite(epoch)) logs.push({ ...row, idx, epoch, location: row.LOCATION });
  });
  return logs;
}

// Pulling every log row is too slow (tens of millions of rows), so the database
// aggregates instead: earliest log, first transit log, and log count per
// barcode, then the first non-transit log after each transit is resolved in
// rounds, stepping past timestamps that hold only transit logs.
async function recomputeBarcodes(barcodes) {
  const pending = [];
  for (let i = 0; i < barcodes.length; i += AGGREGATE_CHUNK_SIZE) {
    const chunk = barcodes.slice(i, i + AGGREGATE_CHUNK_SIZE);
    const [rows] = await pool.query(
      `SELECT UPPER(BARCODE) AS BARCODE,
              MIN(CASE WHEN ${VALID_TS} THEN LOG_TIMESTAMP END) AS FIRST_TS,
              MIN(CASE WHEN ${VALID_TS} AND ${TRANSIT_SQL} THEN LOG_TIMESTAMP END) AS TRANSIT_TS,
              SUM(${VALID_TS}) AS LOGS
       FROM hist
       WHERE BARCODE IN (${chunk.map(() => '?').join(',')})
       GROUP BY UPPER(BARCODE)`,
      chunk
    );
    const byBarcode = new Map(rows.map((r) => [r.BARCODE, r]));

    for (const barcode of chunk) {
      const r = byBarcode.get(barcode);
      const logs = Number(r?.LOGS || 0);
      if (!r?.FIRST_TS) {
        state.entries[barcode] = [null, 'no_history', null, logs];
      } else if (!r.TRANSIT_TS) {
        state.entries[barcode] = [sourceTimestampToEpochSeconds(r.FIRST_TS), 'earliest', null, logs];
      } else {
        state.entries[barcode] = [null, 'in_transit', sourceTimestampToEpochSeconds(r.TRANSIT_TS), logs];
        pending.push({ barcode, after: r.TRANSIT_TS });
      }
    }
    if (progress) progress.scanned = Math.min(i + chunk.length, barcodes.length);
  }

  if (progress) Object.assign(progress, { phase: 'resolving', scanned: 0, total: pending.length });
  let round = pending;
  while (round.length) {
    const nextRound = [];
    for (let i = 0; i < round.length; i += NEXT_LOG_CHUNK_SIZE) {
      const chunk = round.slice(i, i + NEXT_LOG_CHUNK_SIZE);
      // hist is latin1, so parameters are converted to avoid a collation mismatch.
      const derived = chunk.map(() => 'SELECT CONVERT(? USING latin1) AS B, CAST(? AS DATETIME) AS T').join(' UNION ALL ');
      const [rows] = await pool.query(
        `SELECT n.B AS BARCODE, n.N AS TS, h.LOCATION
         FROM (SELECT x.B, MIN(h1.LOG_TIMESTAMP) AS N
               FROM (${derived}) x
               JOIN hist h1 ON h1.BARCODE = x.B AND h1.LOG_TIMESTAMP > x.T
               GROUP BY x.B) n
         JOIN hist h ON h.BARCODE = n.B AND h.LOG_TIMESTAMP = n.N`,
        chunk.flatMap((p) => [p.barcode, p.after])
      );

      const atNext = new Map();
      for (const r of rows) {
        const key = String(r.BARCODE).toUpperCase();
        const seen = atNext.get(key) || { ts: r.TS, arrived: false };
        if (!isThailandTransit(r.LOCATION)) seen.arrived = true;
        atNext.set(key, seen);
      }
      for (const p of chunk) {
        const next = atNext.get(p.barcode);
        if (!next) continue; // no later log: still in transit
        if (next.arrived) {
          state.entries[p.barcode][0] = sourceTimestampToEpochSeconds(next.ts);
          state.entries[p.barcode][1] = 'transit';
          if (progress) progress.scanned += 1;
        } else {
          nextRound.push({ barcode: p.barcode, after: next.ts });
        }
      }
    }
    round = nextRound;
  }
  if (progress) progress.scanned = progress.total;
}

// For WS hardware, the earliest log per operator at a HARDWARE CONTROL location. Which
// operators count is decided later in getRecords, so the operator list can change freely.
async function recomputeHcLogs(barcodes) {
  if (progress) Object.assign(progress, { phase: 'hardware control logs', scanned: 0, total: barcodes.length });
  for (let i = 0; i < barcodes.length; i += AGGREGATE_CHUNK_SIZE) {
    const chunk = barcodes.slice(i, i + AGGREGATE_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const [[rows], [firstRows]] = await Promise.all([
      pool.query(
        `SELECT UPPER(BARCODE) AS BARCODE, OPER_NAME, MIN(LOG_TIMESTAMP) AS TS
         FROM hist
         WHERE BARCODE IN (${placeholders}) AND ${VALID_TS} AND ${HC_LIKE}
         GROUP BY UPPER(BARCODE), OPER_NAME`,
        chunk
      ),
      // Location of the earliest log, used to group WS hardware that never reached HARDWARE CONTROL.
      pool.query(
        `SELECT UPPER(h.BARCODE) AS BARCODE, h.LOCATION, h.histID
         FROM hist h
         JOIN (SELECT BARCODE, MIN(LOG_TIMESTAMP) AS T FROM hist
               WHERE BARCODE IN (${placeholders}) AND ${VALID_TS} GROUP BY BARCODE) f
           ON f.BARCODE = h.BARCODE AND f.T = h.LOG_TIMESTAMP`,
        chunk
      ),
    ]);
    const firstBy = new Map();
    for (const r of firstRows) {
      const prev = firstBy.get(r.BARCODE);
      if (!prev || r.histID < prev.histID) firstBy.set(r.BARCODE, r);
    }
    const found = new Map(chunk.map((b) => [b, new Map()]));
    for (const r of rows) {
      const byName = found.get(r.BARCODE);
      const epoch = sourceTimestampToEpochSeconds(r.TS);
      if (!byName || !Number.isFinite(epoch)) continue;
      const name = operators.normalize(r.OPER_NAME) || '(blank)';
      if (!byName.has(name) || epoch < byName.get(name)) byName.set(name, epoch);
    }
    for (const [barcode, byName] of found) {
      state.hcLogs[barcode] = [...byName].sort((a, b) => a[1] - b[1]);
      state.firstLoc[barcode] = operators.normalize(firstBy.get(barcode)?.LOCATION) || null;
    }
    if (progress) progress.scanned = Math.min(i + chunk.length, barcodes.length);
  }
}

async function runSync({ full }) {
  const startedAt = Date.now();
  progress = { phase: 'checking', scanned: 0, total: 0, startedAt };

  // Read before scanning so rows written mid-scan are picked up next time.
  const [[{ maxTs }]] = await pool.query('SELECT MAX(LOG_TIMESTAMP) AS maxTs FROM hist');

  const [invRows] = await pool.query(
    `SELECT UPPER(TRIM(BARCODE)) AS BARCODE, NAME, HW_TYPE, SYSTEM, WS_FT, STAT, LOCATION
     FROM hw_inventory WHERE ${SITE_WHERE}`
  );
  const seen = new Set();
  const inventory = [];
  for (const r of invRows) {
    if (!r.BARCODE || seen.has(r.BARCODE)) continue;
    seen.add(r.BARCODE);
    inventory.push([r.BARCODE, r.NAME, r.HW_TYPE, r.SYSTEM, r.WS_FT, r.STAT, r.LOCATION]);
  }

  const isFullRebuild = full || !state.watermark;
  let targets;
  if (isFullRebuild) {
    targets = [...seen];
  } else {
    const [changedRows] = await pool.query(
      'SELECT DISTINCT UPPER(BARCODE) AS BARCODE FROM hist WHERE LOG_TIMESTAMP > ?',
      [state.watermark]
    );
    const changed = new Set(changedRows.map((r) => r.BARCODE));
    targets = [...seen].filter((b) => changed.has(b) || !(b in state.entries));
  }

  progress = { phase: 'scanning', scanned: 0, total: targets.length, startedAt };
  await recomputeBarcodes(targets);
  const targetSet = new Set(targets);
  const wsBarcodes = inventory.filter((r) => usesHcRule(r[4])).map((r) => r[0]);
  await recomputeHcLogs(wsBarcodes.filter((b) => targetSet.has(b) || !(b in state.hcLogs) || !(b in state.firstLoc)));
  progress.phase = 'saving';

  const wsSet = new Set(wsBarcodes);
  for (const key of Object.keys(state.entries)) {
    if (!seen.has(key)) delete state.entries[key];
  }
  for (const key of Object.keys(state.hcLogs)) {
    if (!wsSet.has(key)) delete state.hcLogs[key];
  }
  for (const key of Object.keys(state.firstLoc)) {
    if (!wsSet.has(key)) delete state.firstLoc[key];
  }
  state.inventory = inventory;
  state.watermark = maxTs || state.watermark;
  state.updatedAt = Date.now();
  save();

  const result = {
    mode: isFullRebuild ? 'full' : 'incremental',
    scanned: targets.length,
    tracked: inventory.length,
    durationMs: Date.now() - startedAt,
    updatedAt: state.updatedAt,
  };
  console.log(`Entry store sync (${result.mode}): scanned ${result.scanned}/${result.tracked} in ${result.durationMs}ms`);
  return result;
}

function sync({ full = false } = {}) {
  if (inFlightSync) return inFlightSync;
  inFlightSync = runSync({ full }).finally(() => {
    inFlightSync = null;
    progress = null;
  });
  return inFlightSync;
}

function getStatus() {
  return {
    ready: state.updatedAt !== null,
    tracked: state.inventory.length,
    watermark: state.watermark,
    updatedAt: state.updatedAt,
    syncing: inFlightSync !== null,
    progress: progress && {
      phase: progress.phase,
      scanned: progress.scanned,
      total: progress.total,
      percent: progress.total ? Math.round((progress.scanned / progress.total) * 100) : 0,
    },
  };
}

let recordsCache = { builtFor: null, records: [] };

function getRecords() {
  const hc = operators.hcNames();
  if (recordsCache.builtFor === state.updatedAt && recordsCache.hcKey === hc.key) return recordsCache.records;
  const text = (v) => String(v ?? '').trim();
  const records = state.inventory.map(([barcode, name, hwType, tester, wsFt, stat, location]) => {
    let [entry, method, transit, logCount] = state.entries[barcode] || [null, 'no_history', null, 0];
    let hwcReason = null;
    let hwcReasonKind = null;
    let hwcReasonKey = null;
    let oldRuleEntry = null;
    const hcLogs = usesHcRule(wsFt) ? state.hcLogs[barcode] : undefined;
    if (hcLogs) {
      const first = hcLogs.find(([n]) => hc.set.has(n)); // sorted oldest first
      const hasTransit = method === 'transit' || method === 'in_transit'; // `transit` = first transit-log epoch
      if (first && (!hasTransit || first[1] < transit)) {
        entry = first[1];
        method = 'hc_log';
      } else if (method === 'earliest') {
        // No transit log and no HARDWARE CONTROL log by a listed (Thai) operator: never stored in the HWC.
        const others = hcLogs.map(([n]) => n);
        oldRuleEntry = entry;
        entry = null;
        method = 'never_hwc';
        if (others.length) {
          hwcReasonKind = 'outside_list';
          hwcReasonKey = others[0]; // earliest operator at HARDWARE CONTROL: adding them to the list would date this hardware
          hwcReason = `Logged at HARDWARE CONTROL only by operators outside the WS hardware-control list (${others.slice(0, 3).join(', ')}${others.length > 3 ? `, +${others.length - 3} more` : ''}).`;
        } else {
          hwcReasonKind = 'no_hc_log';
          hwcReasonKey = state.firstLoc[barcode] ?? '(unknown)';
          hwcReason = `Never logged at a HARDWARE CONTROL location (first logged at ${hwcReasonKey}).`;
        }
      }
    }
    return {
      barcode,
      name: text(name),
      hwType: text(hwType),
      tester: text(tester),
      platform: platformOf(tester),
      wsFt: text(wsFt),
      stat: text(stat),
      location: text(location),
      entry,
      year: entry === null ? null : yearOf(entry),
      method,
      transit,
      logCount,
      hwcReason,
      hwcReasonKind,
      hwcReasonKey,
      oldRuleEntry, // reference only (never_hwc): date the transit/earliest rule would give
      hcOperators: hwcReasonKind === 'outside_list' ? hcLogs.map(([n]) => n) : undefined,
    };
  });
  recordsCache = { builtFor: state.updatedAt, hcKey: hc.key, records };
  return records;
}

module.exports = { load, sync, getStatus, getRecords, locateEntry, toLogs, yearOf, usesHcRule, METHODS };
