const fs = require('fs');
const path = require('path');
const pool = require('./db');
const { BASE_WHERE } = require('./constants');
const { computeRetrievalTransactions, normalizeLocation } = require('./retrieval');
const { sourceTimestampToEpochSeconds } = require('./sourceTime');

// Persisted results of scanning `hist`, so the expensive full scan only has to
// happen once. Afterwards we only re-scan barcodes whose history changed since
// the stored watermark.
//
// Only the retrieval/return timestamps and their locations are stored (not the
// full transaction rows): that's all the counts and filters need, and it keeps
// the file small. The per-hardware detail view still reads straight from the DB.
//
// Locations are stored as indexes into `state.locations`. A retrieval is tagged
// with where the hardware was sent; a return with where the hardware was right
// before it came back.
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'retrieval-store.json');
// v3 adds the retrieval/return locations; older files are rebuilt with a full scan.
const STORE_VERSION = 3;
// Small enough to report progress at a reasonable granularity, large enough to
// keep the number of round trips (and total scan time) down.
const HIST_FETCH_CHUNK_SIZE = 2000;

const emptyState = () => ({ version: STORE_VERSION, watermark: null, updatedAt: null, locations: [], retrievals: {} });

let state = emptyState();
let locationIds = new Map(); // location name -> index into state.locations
let inFlightSync = null;
let progress = null; // { phase, scanned, total, mode, startedAt }

function load() {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    if (parsed.version === STORE_VERSION && parsed.retrievals && Array.isArray(parsed.locations)) {
      state = parsed;
      locationIds = new Map(state.locations.map((name, id) => [name, id]));
      console.log(
        `Retrieval store loaded: ${Object.keys(state.retrievals).length} hardware, watermark ${state.watermark}`
      );
      return;
    }
    console.warn('Retrieval store version mismatch - a full rebuild is needed.');
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn('Could not read retrieval store:', err.message);
  }
}

function locationId(location) {
  const name = normalizeLocation(location);
  let id = locationIds.get(name);
  if (id === undefined) {
    id = state.locations.length;
    state.locations.push(name);
    locationIds.set(name, id);
  }
  return id;
}

function save() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, STORE_FILE);
}

function toEpochSeconds(timestamp) {
  return sourceTimestampToEpochSeconds(timestamp);
}

async function recomputeBarcodes(barcodes) {
  for (let i = 0; i < barcodes.length; i += HIST_FETCH_CHUNK_SIZE) {
    const chunk = barcodes.slice(i, i + HIST_FETCH_CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const [histRows] = await pool.query(
      `SELECT UPPER(BARCODE) AS BARCODE, LOCATION, LOG_TIMESTAMP
       FROM hist
       WHERE BARCODE IN (${placeholders})
       ORDER BY BARCODE, LOG_TIMESTAMP`,
      chunk
    );

    const byBarcode = {};
    for (const row of histRows) {
      if (!byBarcode[row.BARCODE]) byBarcode[row.BARCODE] = [];
      byBarcode[row.BARCODE].push(row);
    }

    for (const barcode of chunk) {
      const key = barcode.toUpperCase();
      const transactions = computeRetrievalTransactions(byBarcode[key] || []);

      const retrievals = [];
      const retrievalLocs = [];
      const returns = [];
      const returnLocs = [];
      for (const tx of transactions) {
        // `hist` contains some '0000-00-00' zero dates, which have no instant.
        const retrievedAt = toEpochSeconds(tx.retrieved_at);
        if (Number.isFinite(retrievedAt)) {
          retrievals.push(retrievedAt);
          retrievalLocs.push(locationId(tx.retrieved_location));
        }

        if (tx.returned_at) {
          const returnedAt = toEpochSeconds(tx.returned_at);
          if (Number.isFinite(returnedAt)) {
            returns.push(returnedAt);
            returnLocs.push(locationId(tx.last_location));
          }
        }
      }

      state.retrievals[key] = { retrievals, retrievalLocs, returns, returnLocs };
    }

    if (progress) progress.scanned = Math.min(i + chunk.length, barcodes.length);
  }
}

async function runSync({ full }) {
  const startedAt = Date.now();
  progress = { phase: 'checking', scanned: 0, total: 0, mode: full ? 'full' : 'incremental', startedAt };

  // Read the watermark before scanning so rows written mid-scan are picked up
  // by the next sync rather than being skipped.
  const [[{ maxTs }]] = await pool.query('SELECT MAX(LOG_TIMESTAMP) AS maxTs FROM hist');

  const [invRows] = await pool.query(`SELECT BARCODE FROM hw_inventory WHERE ${BASE_WHERE}`);
  const scope = invRows.map((r) => r.BARCODE);
  const scopeKeys = new Set(scope.map((b) => b.toUpperCase()));

  const isFullRebuild = full || !state.watermark;
  let targets;

  if (isFullRebuild) {
    targets = scope;
  } else {
    const [changedRows] = await pool.query(
      'SELECT DISTINCT UPPER(BARCODE) AS BARCODE FROM hist WHERE LOG_TIMESTAMP > ?',
      [state.watermark]
    );
    const changed = new Set(changedRows.map((r) => r.BARCODE));
    // Hardware new to the inventory has no stored entry yet, so scan it too.
    targets = scope.filter((b) => changed.has(b.toUpperCase()) || !(b.toUpperCase() in state.retrievals));
  }

  progress = { phase: 'scanning', scanned: 0, total: targets.length, mode: isFullRebuild ? 'full' : 'incremental', startedAt };
  await recomputeBarcodes(targets);
  progress.phase = 'saving';

  for (const key of Object.keys(state.retrievals)) {
    if (!scopeKeys.has(key)) delete state.retrievals[key];
  }

  state.watermark = maxTs || state.watermark;
  state.updatedAt = Date.now();
  save();

  const result = {
    mode: isFullRebuild ? 'full' : 'incremental',
    scanned: targets.length,
    tracked: scope.length,
    durationMs: Date.now() - startedAt,
    watermark: state.watermark,
    updatedAt: state.updatedAt,
  };
  console.log(
    `Retrieval store sync (${result.mode}): scanned ${result.scanned}/${result.tracked} in ${result.durationMs}ms`
  );
  return result;
}

// Concurrent callers share one sync rather than each starting their own scan.
function sync({ full = false } = {}) {
  if (inFlightSync) return inFlightSync;
  inFlightSync = runSync({ full }).finally(() => {
    inFlightSync = null;
    progress = null;
  });
  return inFlightSync;
}

function isReady() {
  return state.updatedAt !== null;
}

function getStatus() {
  return {
    ready: isReady(),
    tracked: Object.keys(state.retrievals).length,
    watermark: state.watermark,
    updatedAt: state.updatedAt,
    syncing: inFlightSync !== null,
    progress: progress
      ? {
          phase: progress.phase,
          mode: progress.mode,
          scanned: progress.scanned,
          total: progress.total,
          percent: progress.total ? Math.round((progress.scanned / progress.total) * 100) : 0,
          elapsedMs: Date.now() - progress.startedAt,
        }
      : null,
  };
}

function periodCutoffs(now = new Date()) {
  const cutoff = (mutate) => {
    const d = new Date(now);
    mutate(d);
    return Math.floor(d.getTime() / 1000);
  };
  return {
    last_month: cutoff((d) => d.setMonth(d.getMonth() - 1)),
    last_year: cutoff((d) => d.setFullYear(d.getFullYear() - 1)),
    last_3_years: cutoff((d) => d.setFullYear(d.getFullYear() - 3)),
    last_5_years: cutoff((d) => d.setFullYear(d.getFullYear() - 5)),
  };
}

// Counts are derived at read time so the rolling windows stay correct without
// re-scanning history. With a location mask, only retrievals sent to a
// matching location are counted.
function summarize(data, cutoffs, mask = null) {
  const epochs = data?.retrievals || [];
  const locs = data?.retrievalLocs || [];

  const summary = {
    last_month: 0,
    last_year: 0,
    last_3_years: 0,
    last_5_years: 0,
    all_time: 0,
  };
  for (let i = 0; i < epochs.length; i++) {
    if (mask && !mask[locs[i]]) continue;
    const ts = epochs[i];
    summary.all_time += 1;
    if (ts >= cutoffs.last_month) summary.last_month += 1;
    if (ts >= cutoffs.last_year) summary.last_year += 1;
    if (ts >= cutoffs.last_3_years) summary.last_3_years += 1;
    if (ts >= cutoffs.last_5_years) summary.last_5_years += 1;
  }
  return summary;
}

function getSummaries(barcodes, mask = null) {
  const cutoffs = periodCutoffs();
  const result = {};
  for (const barcode of barcodes) {
    const key = barcode.toUpperCase();
    result[key] = summarize(state.retrievals[key], cutoffs, mask);
  }
  return result;
}

function getAllSummaries(mask = null) {
  const cutoffs = periodCutoffs();
  const result = {};
  for (const [key, data] of Object.entries(state.retrievals)) {
    result[key] = summarize(data, cutoffs, mask);
  }
  return result;
}

// filter: { names: Set<normalized name> | null, like: upper-case substring | null }.
// Returns a lookup by location index (truthy = matches), or null for "no filter".
function locationMask(filter) {
  if (!filter) return null;
  const mask = new Uint8Array(state.locations.length);
  state.locations.forEach((name, id) => {
    if (filter.names && !filter.names.has(name)) return;
    if (filter.like && !name.includes(filter.like)) return;
    mask[id] = 1;
  });
  return mask;
}

function getLocationNames() {
  return state.locations;
}

// Retrieve/return counts per location over the tracked hardware, busiest first.
let locationStatsCache = { builtFor: null, stats: [] };

function getLocationStats() {
  if (locationStatsCache.builtFor === state.updatedAt) return locationStatsCache.stats;

  const retrieves = new Array(state.locations.length).fill(0);
  const returns = new Array(state.locations.length).fill(0);
  for (const data of Object.values(state.retrievals)) {
    for (const id of data.retrievalLocs || []) retrieves[id] += 1;
    for (const id of data.returnLocs || []) returns[id] += 1;
  }
  const stats = state.locations
    .map((name, id) => ({ name, retrieves: retrieves[id], returns: returns[id] }))
    .filter((s) => s.retrieves || s.returns)
    .sort((a, b) => b.retrieves + b.returns - (a.retrieves + a.returns) || a.name.localeCompare(b.name));
  locationStatsCache = { builtFor: state.updatedAt, stats };
  return stats;
}

// Every retrieval timestamp across all hardware, sorted, so time-series views
// can slice a range without walking each hardware again. Rebuilt after a sync.
let flatEpochsCache = { builtFor: null, epochs: [] };

// Cache for all transactions in a flat list for fast export
let transactionsCache = { builtFor: null, data: [] };

function getFlatEpochs() {
  if (flatEpochsCache.builtFor === state.updatedAt) return flatEpochsCache.epochs;

  const epochs = [];
  for (const data of Object.values(state.retrievals)) {
    for (const ts of data.retrievals || []) epochs.push(ts);
  }
  epochs.sort((a, b) => a - b);
  flatEpochsCache = { builtFor: state.updatedAt, epochs };
  return epochs;
}

// All transactions as a flat list; `loc` indexes getLocationNames().
function getTransactionsData() {
  if (transactionsCache.builtFor === state.updatedAt) return transactionsCache.data;

  const transactions = [];
  for (const [barcode, data] of Object.entries(state.retrievals)) {
    const { retrievals = [], retrievalLocs = [], returns = [], returnLocs = [] } = data;
    retrievals.forEach((epoch, i) => {
      transactions.push({ barcode, timestamp: epoch, type: 'retrieve', loc: retrievalLocs[i] });
    });
    returns.forEach((epoch, i) => {
      transactions.push({ barcode, timestamp: epoch, type: 'return', loc: returnLocs[i] });
    });
  }
  // Sort by timestamp descending (newest first)
  transactions.sort((a, b) => b.timestamp - a.timestamp);
  transactionsCache = { builtFor: state.updatedAt, data: transactions };
  return transactions;
}

module.exports = {
  load,
  sync,
  isReady,
  getStatus,
  getSummaries,
  getAllSummaries,
  getFlatEpochs,
  getTransactionsData,
  locationMask,
  getLocationNames,
  getLocationStats,
};
