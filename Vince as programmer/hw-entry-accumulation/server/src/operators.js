const fs = require('fs');
const path = require('path');
const pool = require('./db');
const { sourceTimestampToEpochSeconds } = require('./sourceTime');

const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'operators.json');
// Names "deleted" in the UI; hist itself is never modified.
const HIDDEN_FILE = path.join(DATA_DIR, 'operators-hidden.json');
// Names added by hand to the WS hardware-control list regardless of their main location.
const INCLUDED_FILE = path.join(DATA_DIR, 'operators-included.json');
const CHUNK_SIZE = 2000;
const STALE_MS = 24 * 3600 * 1000;
// Bump when the stored shape changes so an old operators.json is rebuilt on startup.
const STORE_VERSION = 3;
const TOP_LOCATIONS = 5;

let state = { builtAt: null, hardware: 0, operators: [] };
let hidden = {};
let included = {};
let inFlight = null;
let progress = null;

const normalize = (name) => String(name ?? '').trim().replace(/\s+/g, ' ');

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`Could not read ${path.basename(file)}:`, err.message);
    return fallback;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value));
  fs.renameSync(`${file}.tmp`, file);
}

function load() {
  state = readJson(STORE_FILE, state);
  hidden = readJson(HIDDEN_FILE, {});
  included = readJson(INCLUDED_FILE, {});
  hcCache = null;
}

function emptyStats() {
  return { logs: 0, hardware: 0, first: null, last: null, locs: new Map() };
}

function addStats(m, s) {
  m.logs += s.logs;
  m.hardware += s.hardware;
  if (s.first !== null && (m.first === null || s.first < m.first)) m.first = s.first;
  if (s.last !== null && (m.last === null || s.last > m.last)) m.last = s.last;
  for (const [loc, n] of s.locs) m.locs.set(loc, (m.locs.get(loc) || 0) + n);
}

function finishStats({ locs, ...s }) {
  const ranked = [...locs].sort((a, b) => b[1] - a[1]);
  return {
    ...s,
    location: ranked[0]?.[0] ?? null,
    locationShare: ranked.length && s.logs ? Math.round((ranked[0][1] / s.logs) * 100) : null,
    locationCount: ranked.length,
    locations: ranked.slice(0, TOP_LOCATIONS).map(([name, logs]) => ({ name, logs })),
  };
}

// records: [{ barcode, wsFt }]. Barcodes are grouped by WS/FT type so every chunk holds a
// single type; chunks partition the barcodes, so distinct-hardware counts add up exactly.
async function build(records) {
  progress = { scanned: 0, total: records.length };
  const byType = new Map();
  for (const r of records) {
    const type = normalize(r.wsFt) || '(blank)';
    if (!byType.has(type)) byType.set(type, []);
    byType.get(type).push(r.barcode);
  }
  const merged = new Map(); // name -> Map(type -> stats)
  const statsFor = (name, type) => {
    if (!merged.has(name)) merged.set(name, new Map());
    const types = merged.get(name);
    if (!types.has(type)) types.set(type, emptyStats());
    return types.get(type);
  };
  let scanned = 0;
  for (const [type, barcodes] of byType) {
    for (let i = 0; i < barcodes.length; i += CHUNK_SIZE) {
      const chunk = barcodes.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');
      const [[rows], [locRows]] = await Promise.all([
        pool.query(
          `SELECT OPER_NAME, COUNT(*) AS LOGS, COUNT(DISTINCT BARCODE) AS HW,
                  MIN(CASE WHEN LOG_TIMESTAMP > '1000-01-01' THEN LOG_TIMESTAMP END) AS FIRST_TS,
                  MAX(LOG_TIMESTAMP) AS LAST_TS
           FROM hist WHERE BARCODE IN (${placeholders})
           GROUP BY OPER_NAME`,
          chunk
        ),
        pool.query(
          `SELECT OPER_NAME, LOCATION, COUNT(*) AS LOGS
           FROM hist WHERE BARCODE IN (${placeholders})
           GROUP BY OPER_NAME, LOCATION`,
          chunk
        ),
      ]);
      for (const r of rows) {
        const m = statsFor(normalize(r.OPER_NAME) || '(blank)', type);
        const first = sourceTimestampToEpochSeconds(r.FIRST_TS);
        const last = sourceTimestampToEpochSeconds(r.LAST_TS);
        m.logs += Number(r.LOGS);
        m.hardware += Number(r.HW);
        if (Number.isFinite(first) && (m.first === null || first < m.first)) m.first = first;
        if (Number.isFinite(last) && (m.last === null || last > m.last)) m.last = last;
      }
      for (const r of locRows) {
        const m = statsFor(normalize(r.OPER_NAME) || '(blank)', type);
        const loc = normalize(r.LOCATION) || '(blank)';
        m.locs.set(loc, (m.locs.get(loc) || 0) + Number(r.LOGS));
      }
      scanned += chunk.length;
      progress.scanned = scanned;
    }
  }
  const operators = [...merged].map(([name, types]) => {
    const all = emptyStats();
    const perType = {};
    for (const [type, s] of types) {
      addStats(all, s);
      perType[type] = finishStats(s);
    }
    return { name, ...finishStats(all), types: perType };
  });
  state = { version: STORE_VERSION, builtAt: Date.now(), hardware: records.length, operators };
  hcCache = null;
  writeJson(STORE_FILE, state);
  console.log(`Operator list built: ${state.operators.length} names from ${records.length} hardware`);
}

function rebuild(records) {
  if (inFlight) return inFlight;
  inFlight = build(records).finally(() => {
    inFlight = null;
    progress = null;
  });
  return inFlight;
}

const isStale = () => !state.builtAt || state.version !== STORE_VERSION || Date.now() - state.builtAt > STALE_MS;

const HC_PATTERN = 'HARDWARE CONTROL';
let hcCache = null;
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

// The WS hardware-control list: names whose WS main location contains HARDWARE CONTROL, plus
// names added by hand, minus deleted names. A WS hardware's incoming date is its first
// HARDWARE CONTROL log by one of these names.
function hcNames() {
  if (hcCache) return hcCache;
  const names = new Set();
  for (const o of state.operators) {
    if (has(hidden, o.name)) continue;
    if (has(included, o.name) || o.types?.WS?.location?.toUpperCase().includes(HC_PATTERN)) names.add(o.name);
  }
  hcCache = { set: names, key: `${state.builtAt}:${names.size}:${Date.now()}` };
  return hcCache;
}

function list() {
  const hc = hcNames().set;
  return {
    builtAt: state.builtAt,
    hardware: state.hardware,
    building: inFlight !== null,
    progress: progress && { ...progress, percent: progress.total ? Math.round((progress.scanned / progress.total) * 100) : 0 },
    operators: state.operators.map((o) => ({
      ...o,
      hidden: has(hidden, o.name),
      hiddenAt: hidden[o.name] ?? null,
      included: has(included, o.name),
      inHcList: hc.has(o.name),
    })),
  };
}

function setHidden(names, hide) {
  const now = new Date().toISOString();
  let changed = 0;
  let unincluded = false;
  for (const raw of names) {
    const name = normalize(raw);
    if (!name) continue;
    const isHidden = has(hidden, name);
    if (hide && !isHidden) { hidden[name] = now; changed += 1; }
    if (!hide && isHidden) { delete hidden[name]; changed += 1; }
    // Deleting a hand-added name also takes it off the hand-added list.
    if (hide && has(included, name)) { delete included[name]; unincluded = true; }
  }
  if (changed) writeJson(HIDDEN_FILE, hidden);
  if (unincluded) writeJson(INCLUDED_FILE, included);
  if (changed || unincluded) hcCache = null;
  return changed;
}

// Adds names to the WS hardware-control list by hand (restoring them if deleted), or removes them.
function setIncluded(names, include) {
  const now = new Date().toISOString();
  let changed = 0;
  let unhidden = false;
  for (const raw of names) {
    const name = normalize(raw);
    if (!name) continue;
    if (include && !has(included, name)) { included[name] = now; changed += 1; }
    if (!include && has(included, name)) { delete included[name]; changed += 1; }
    if (include && has(hidden, name)) { delete hidden[name]; unhidden = true; }
  }
  if (changed) writeJson(INCLUDED_FILE, included);
  if (unhidden) writeJson(HIDDEN_FILE, hidden);
  if (changed || unhidden) hcCache = null;
  return changed;
}

// Why a name is (not) in the WS hardware-control list.
function wsInfo(name) {
  const o = state.operators.find((x) => x.name === name);
  if (!o) return { known: false, hidden: false, included: false, wsLocation: null, wsShare: null, wsLogs: 0 };
  const ws = o.types?.WS;
  return {
    known: true,
    hidden: has(hidden, name),
    included: has(included, name),
    wsLocation: ws?.location ?? null,
    wsShare: ws?.locationShare ?? null,
    wsLogs: ws?.logs ?? 0,
  };
}

module.exports = { load, rebuild, isStale, list, setHidden, setIncluded, hcNames, wsInfo, normalize, HC_PATTERN };
