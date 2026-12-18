async function api(path, options) {
  const res = await fetch(`/api${path}`, options);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return res.json();
}

function apiSend(method, path, body) {
  return api(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
}

const NAV_ITEMS = [
  ['index.html', 'Hardware'],
  ['summary.html', 'Yearly Summary'],
  ['analysis.html', 'Analysis'],
  ['casesize.html', 'Case &amp; Size'],
  ['operators.html', 'Operators'],
  ['flagged.html', 'Flagged <span id="flagCount" class="nav-count" hidden></span>'],
  ['never-hwc.html', 'Never in HWC <span id="neverHwcCount" class="nav-count muted-count" hidden></span>'],
];

function renderNav() {
  const nav = document.getElementById('mainNav');
  if (!nav) return;
  const current = location.pathname.split('/').pop() || 'index.html';
  nav.innerHTML = NAV_ITEMS.map(([href, label]) => `<a href="${href}"${href === current ? ' class="active"' : ''}>${label}</a>`).join('');
}

function setFlagCount(n, neverHwc) {
  const el = document.getElementById('flagCount');
  if (!el) return;
  el.hidden = !n;
  el.textContent = n;
  const g = document.getElementById('neverHwcCount');
  if (g && neverHwc !== undefined) {
    g.hidden = !neverHwc;
    g.textContent = fmtNum(neverHwc);
  }
}

const SIZE_LABELS = { S: 'Small', D: 'D-series', C: 'Cylinder', L: 'Large', XL: 'Extra-large', unknown: 'Unknown size' };
const SIZE_COLORS = { S: '#22c55e', D: '#0ea5e9', C: '#a855f7', L: '#f97316', XL: '#dc2626', unknown: '#cbd5e1' };
const BASIS_LABELS = { measured: 'Measured', estimated: 'Estimated', unknown: 'No case data' };

function sizeTag(size) {
  const s = size || 'unknown';
  return `<span class="size-tag" style="background:${SIZE_COLORS[s]}" title="${SIZE_LABELS[s]}">${s === 'unknown' ? '?' : s}</span>`;
}

function caseCell(r) {
  if (r.caseBasis === 'unknown') return '<span class="muted">-</span>';
  const est = r.caseBasis === 'estimated' ? ` <span class="est-mark" title="Estimated: ${escapeHtml(r.caseEvidence)}">est.</span>` : '';
  return `${sizeTag(r.sizeCategory)}${escapeHtml(r.caseName)}${est}`;
}

const fmtM3 = (litres) => (litres / 1000).toLocaleString(undefined, { maximumFractionDigits: litres >= 100000 ? 0 : 1 });

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok',
  hour12: false,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

function fmtEpoch(epochSeconds, withTime = false) {
  if (epochSeconds === null || epochSeconds === undefined) return '-';
  const p = {};
  for (const part of dateFormatter.formatToParts(new Date(epochSeconds * 1000))) p[part.type] = part.value;
  return withTime ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` : `${p.year}-${p.month}-${p.day}`;
}

const fmtNum = (n) => Math.round(n).toLocaleString();

const METHOD_LABELS = {
  hc_log: 'First HWC log (WS/CSP)',
  transit: 'After transit to Thailand',
  earliest: 'Earliest log',
  never_hwc: 'Never entered HWC',
  in_transit: 'Still in transit',
  no_history: 'No history',
};

function methodTag(method) {
  return `<span class="method-tag method-${method}">${METHOD_LABELS[method] || method}</span>`;
}

function fillSelect(select, values, allLabel, labelOf = (v) => v || '(blank)') {
  const current = select.value;
  select.innerHTML = `<option value="">${allLabel}</option>` +
    values.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(labelOf(v))}</option>`).join('');
  select.value = values.map(String).includes(current) ? current : '';
}

// Builds a query string from the values of every [data-filter] control on the page.
function filterQuery(extra = {}) {
  const params = new URLSearchParams();
  document.querySelectorAll('[data-filter]').forEach((el) => {
    if (el.value) params.set(el.dataset.filter, el.value);
  });
  for (const [k, v] of Object.entries(extra)) if (v !== '' && v !== null && v !== undefined) params.set(k, v);
  const s = params.toString();
  return s ? `?${s}` : '';
}

async function loadFilterOptions() {
  const f = await api('/filters');
  const set = (id, values, label, labelOf) => {
    const el = document.getElementById(id);
    if (el) fillSelect(el, values, label, labelOf);
  };
  set('fWsFt', f.wsFts, 'All WS/FT');
  set('fHwType', f.hwTypes, 'All hardware types');
  set('fTester', f.testers, 'All testers');
  set('fYear', [...f.years.map(String), 'none'], 'All entry years', (v) => (v === 'none' ? 'No entry date' : v));
  set('fMethod', f.methods, 'All entry methods', (v) => METHOD_LABELS[v]);
  set('fPlatform', f.platforms, 'All platforms', (v) => v[0].toUpperCase() + v.slice(1));
  set('fSize', f.sizeCategories, 'All sizes', (v) => SIZE_LABELS[v] || v);
  set('fCase', f.caseNames, 'All case types', (v) => (v === 'unknown' ? 'No case type' : v));
  set('fBasis', ['measured', 'estimated', 'unknown'], 'Measured + estimated + none', (v) => BASIS_LABELS[v]);
  setFlagCount(f.flagCount, f.neverHwcCount);
}

// Shows sync progress and calls onReady once data exists (and again after each sync).
async function watchStore(onReady) {
  const bar = document.getElementById('syncProgress');
  const fill = document.getElementById('syncProgressFill');
  const text = document.getElementById('syncProgressText');
  const info = document.getElementById('storeInfo');
  let loadedFor = null;

  for (;;) {
    let status;
    try {
      status = await api('/status');
    } catch (err) {
      text.textContent = `Server unavailable: ${err.message}`;
      bar.hidden = false;
      await new Promise((r) => setTimeout(r, 5000));
      continue;
    }

    if (status.syncing && status.progress) {
      bar.hidden = false;
      fill.style.width = `${status.progress.percent}%`;
      const p = status.progress;
      const counted = `${fmtNum(p.scanned)} of ${fmtNum(p.total)} (${p.percent}%)`;
      text.textContent = (p.phase === 'scanning'
        ? `Reading hardware history: ${counted}`
        : p.phase === 'resolving'
          ? `Finding arrival logs after "In transit to Thailand": ${counted}`
          : p.phase === 'hardware control logs'
            ? `Reading WS HARDWARE CONTROL logs: ${counted}`
            : 'Checking for new history...') + (status.ready ? ' - showing previous data meanwhile' : '');
    } else {
      bar.hidden = true;
    }

    if (info && status.updatedAt) {
      info.textContent = `${fmtNum(status.tracked)} hardware in Thailand · data updated ${fmtEpoch(status.updatedAt / 1000, true)}`;
    }

    if (status.ready && status.updatedAt !== loadedFor) {
      loadedFor = status.updatedAt;
      await loadFilterOptions();
      await onReady();
    }
    await new Promise((r) => setTimeout(r, status.syncing ? 1500 : 30000));
  }
}

function initRefreshButton() {
  const btn = document.getElementById('refreshBtn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await api('/sync', { method: 'POST' });
    } catch (err) {
      alert(`Refresh failed: ${err.message}`);
    } finally {
      btn.disabled = false;
    }
  });
}

renderNav();
