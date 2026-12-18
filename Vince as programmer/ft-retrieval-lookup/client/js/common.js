const API_BASE = '/api/hardware';

async function apiGet(path) {
  const res = await fetch(`${API_BASE}${path}`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

async function apiPost(path) {
  const res = await fetch(`${API_BASE}${path}`, { method: 'POST' });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  // Every POST is a store sync, so anything cached is now potentially stale.
  clearApiCache();
  return res.json();
}

// Each page is a separate document, so navigating away and back re-runs every
// fetch. Responses are parked in sessionStorage so a return visit renders from
// memory instead of re-querying. Cleared explicitly whenever a sync changes the
// underlying data.
const CACHE_PREFIX = 'hw-cache:';
const CACHE_TTL_MS = 5 * 60 * 1000;

function readCache(path) {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + path);
    if (!raw) return undefined;
    const entry = JSON.parse(raw);
    if (Date.now() - entry.t > CACHE_TTL_MS) {
      sessionStorage.removeItem(CACHE_PREFIX + path);
      return undefined;
    }
    return entry.v;
  } catch {
    return undefined;
  }
}

function writeCache(path, value) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + path, JSON.stringify({ t: Date.now(), v: value }));
  } catch {
    clearApiCache(); // Most likely the storage quota; start over rather than fail the page.
  }
}

function clearApiCache() {
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(CACHE_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable (private mode); nothing was cached anyway.
  }
}

async function apiGetCached(path) {
  const hit = readCache(path);
  if (hit !== undefined) return hit;

  const value = await apiGet(path);
  writeCache(path, value);
  return value;
}

// Everything is shown in Thailand time regardless of where the viewer is, since
// that's the plant's local time.
const DISPLAY_TIME_ZONE = 'Asia/Bangkok';

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function fmtDate(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';

  const p = {};
  for (const part of dateTimeFormatter.formatToParts(date)) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function fmtTime(value) {
  return new Date(value).toLocaleTimeString('en-GB', {
    timeZone: DISPLAY_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  });
}

// Growth/legacy platform split. Turned off for FT until its tester list is confirmed;
// set to true to bring back the platform filters, tabs, colour tags and export column.
const PLATFORM_SPLIT_ENABLED = false;
if (!PLATFORM_SPLIT_ENABLED) document.documentElement.classList.add('no-platform-split');

// Mirrors server/src/platforms.js — keep the two lists in sync.
const GROWTH_TESTERS = new Set([
  'EAGLE ETS88', 'EAGLE88', 'EAGLE ETS364',
  'TER UFLEX', 'TER FLEX', 'TER FLEX MQ', 'MICROFLEX', 'ULTRAFLEX',
  'SPEA DOT400', 'SPEA C430X', 'SPEA SVM400',
  'LTX', 'LTX MX', 'LTX MX SSIP', 'LTX TS88', 'LTX CX',
  'NIGP3',
]);

const PLATFORM_LABELS = { growth: 'Growth', legacy: 'Legacy' };

function platformOf(tester) {
  const key = String(tester ?? '').trim().toUpperCase().replace(/\s+/g, ' ');
  return GROWTH_TESTERS.has(key) ? 'growth' : 'legacy';
}

// Tester name prefixed with its platform colour tab.
function testerTag(tester, platform) {
  if (!PLATFORM_SPLIT_ENABLED) return escapeHtml(tester);
  const p = platform || platformOf(tester);
  return `<span class="platform-tab platform-${p}" title="${PLATFORM_LABELS[p]} platform"></span>${escapeHtml(tester)}`;
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

// Transaction-location filter shared by the table, transactions and export
// pages: a "contains" box plus a checklist of the busiest matching locations.
// Ticked locations filter on exactly those; with none ticked, every location
// containing the typed text matches (e.g. "DESK" covers all the desk variants).
function createTxLocationFilter(root, { onChange = () => {}, limit = 50 } = {}) {
  root.classList.add('loc-filter');
  root.innerHTML = `
    <input type="text" class="loc-filter-search" placeholder="Location contains… e.g. DESK" autocomplete="off" />
    <p class="loc-filter-summary muted"></p>
    <div class="loc-filter-list"></div>
    <button type="button" class="link-btn loc-filter-clear" hidden>Clear location filter</button>
  `;
  const input = root.querySelector('.loc-filter-search');
  const summary = root.querySelector('.loc-filter-summary');
  const list = root.querySelector('.loc-filter-list');
  const clearBtn = root.querySelector('.loc-filter-clear');

  const selected = new Map(); // location name -> { retrieves, returns }
  let lastData = null;
  let shown = [];
  let seq = 0;
  let timer = null;

  const like = () => input.value.trim();
  const isActive = () => selected.size > 0 || like() !== '';

  function describe() {
    if (selected.size) return [...selected.keys()].join('; ');
    return like() ? `contains "${like().toUpperCase()}"` : '';
  }

  function renderSummary() {
    if (selected.size) {
      summary.textContent = `Filtering on ${selected.size} selected location${selected.size === 1 ? '' : 's'}.`;
    } else if (like() && lastData) {
      summary.textContent = `Filtering on all ${lastData.total.toLocaleString()} location(s) containing "${like().toUpperCase()}" `
        + `(${lastData.retrieves.toLocaleString()} retrieves). Tick to narrow down.`;
    } else if (lastData) {
      summary.textContent = `${lastData.total.toLocaleString()} locations. Type to search, tick to filter.`;
    } else {
      summary.textContent = '';
    }
    clearBtn.hidden = !isActive();
  }

  function render() {
    const pinned = [...selected].map(([name, counts]) => ({ name, ...counts }));
    const rest = (lastData?.locations ?? []).filter((l) => !selected.has(l.name));
    shown = [...pinned, ...rest];

    const more = lastData && lastData.total > lastData.locations.length
      ? `<span class="muted loc-filter-more">Showing the busiest ${lastData.locations.length} — type to narrow.</span>`
      : '';
    list.innerHTML = shown.length
      ? shown.map((l, i) => `
          <label title="${escapeHtml(l.name)} — ${l.retrieves.toLocaleString()} retrieves, ${l.returns.toLocaleString()} returns">
            <input type="checkbox" data-index="${i}" ${selected.has(l.name) ? 'checked' : ''} />
            <span class="loc-name">${escapeHtml(l.name)}</span>
            <span class="loc-count">${l.retrieves.toLocaleString()}</span>
          </label>`).join('') + more
      : '<span class="muted">No location matches.</span>';
    renderSummary();
  }

  async function refresh() {
    const mySeq = ++seq;
    list.innerHTML = '<span class="muted">Loading locations…</span>';
    try {
      const data = await apiGetCached(
        `/transactions/locations?q=${encodeURIComponent(like())}&limit=${limit}`
      );
      if (mySeq !== seq) return;
      lastData = data;
      render();
    } catch (err) {
      if (mySeq === seq) list.innerHTML = `<span class="muted">Could not load locations: ${escapeHtml(err.message)}</span>`;
    }
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      refresh();
      // The typed text only filters while nothing is ticked.
      if (!selected.size) onChange();
      renderSummary();
    }, 350);
  });

  list.addEventListener('change', (e) => {
    const box = e.target.closest('input[type="checkbox"]');
    if (!box) return;
    const loc = shown[Number(box.dataset.index)];
    if (!loc) return;
    if (box.checked) selected.set(loc.name, { retrieves: loc.retrieves, returns: loc.returns });
    else selected.delete(loc.name);
    render();
    onChange();
  });

  clearBtn.addEventListener('click', () => {
    clear();
    onChange();
  });

  function clear() {
    clearTimeout(timer);
    selected.clear();
    input.value = '';
    refresh();
  }

  // Adds this filter's query parameters (see parseTxLocationFilter on the server).
  function applyParams(params) {
    if (selected.size) params.set('txLocation', [...selected.keys()].join(','));
    else if (like()) params.set('txLocationLike', like());
  }

  refresh();
  return { applyParams, clear, isActive, describe, refresh };
}

// Shared progress bar for pages that can trigger a retrieval store sync.
function showProgress(percent, text) {
  const bar = document.getElementById('syncProgress');
  if (!bar) return;
  bar.hidden = false;
  document.getElementById('syncProgressFill').style.width = `${percent}%`;
  document.getElementById('syncProgressText').textContent = text;
}

function hideProgress() {
  const bar = document.getElementById('syncProgress');
  if (!bar) return;
  bar.hidden = true;
  document.getElementById('syncProgressFill').style.width = '0';
  document.getElementById('syncProgressText').textContent = '';
}

// Polls the store's progress while a sync request is in flight.
async function trackSyncProgress(syncPromise) {
  let done = false;
  syncPromise.finally(() => { done = true; });

  showProgress(0, 'Checking for new history...');

  while (!done) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (done) break;
    try {
      const { progress } = await apiGet('/store/status');
      if (!progress) continue;
      if (progress.phase === 'scanning' && progress.total) {
        showProgress(
          progress.percent,
          `Scanned ${progress.scanned.toLocaleString()} of ${progress.total.toLocaleString()} hardware (${progress.percent}%)`
        );
      } else if (progress.phase === 'saving') {
        showProgress(100, 'Saving updated data...');
      }
    } catch {
      // Keep waiting for the sync itself to report the real outcome.
    }
  }

  const result = await syncPromise;
  showProgress(100, `Updated ${result.scanned.toLocaleString()} hardware (${result.mode} scan).`);
  return result;
}

// Thailand clock, injected into every page's header from here so the markup
// doesn't have to be repeated across each HTML file.
const clockDateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  weekday: 'short',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

const clockTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: DISPLAY_TIME_ZONE,
  hour12: false,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function initThaiClock() {
  const header = document.querySelector('header');
  if (!header || document.getElementById('thaiClock')) return;

  const clock = document.createElement('div');
  clock.id = 'thaiClock';
  clock.className = 'thai-clock';
  clock.innerHTML = `
    <span class="thai-clock-time"></span>
    <span class="thai-clock-date"></span>
  `;
  header.appendChild(clock);

  const timeEl = clock.querySelector('.thai-clock-time');
  const dateEl = clock.querySelector('.thai-clock-date');

  const tick = () => {
    const now = new Date();
    timeEl.textContent = clockTimeFormatter.format(now);
    dateEl.textContent = `${clockDateFormatter.format(now)} · ICT`;
  };

  tick();
  setInterval(tick, 1000);
}

document.addEventListener('DOMContentLoaded', initThaiClock);
