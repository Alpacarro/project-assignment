const statGrid = document.getElementById('statGrid');
const weekdayChart = document.getElementById('weekdayChart');
const metaInfo = document.getElementById('metaInfo');
const refreshBtn = document.getElementById('refreshBtn');
const rangeTabs = document.getElementById('rangeTabs');

let currentRange = 'all_time';

function fmtNumber(value, decimals = 0) {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function renderStats(payload) {
  const s = payload.stats;

  const trend = s.trendPercent === null
    ? ['-', '(not enough history)']
    : [
      `${s.trendPercent >= 0 ? '+' : ''}${fmtNumber(s.trendPercent, 1)}%`,
      '(vs previous 30 days)',
    ];

  // [label, emphasised value, optional smaller note]
  const cards = [
    ['Total retrievals', fmtNumber(s.total)],
    ['Average per day', fmtNumber(s.averagePerDay, 1)],
    ['Average per active day', fmtNumber(s.averagePerActiveDay, 1)],
    ['Median per day', fmtNumber(s.medianPerDay, 1)],
    ['Busiest day', fmtNumber(s.maxPerDay), s.busiestDate ? `(on ${s.busiestDate})` : ''],
    ['Days with activity', fmtNumber(s.activeDays), `(of ${fmtNumber(s.calendarDays)} days)`],
    ['Last 30 days', fmtNumber(s.recent30)],
    ['Trend', trend[0], trend[1]],
  ];

  statGrid.innerHTML = cards.map(([label, value, note]) => `
    <div class="stat-card">
      <span class="stat-label">${escapeHtml(label)}</span>
      <span class="stat-value">${escapeHtml(value)}</span>
      ${note ? `<span class="stat-note">${escapeHtml(note)}</span>` : ''}
    </div>
  `).join('');

  const max = Math.max(...s.byWeekday.map((w) => w.average), 1);
  weekdayChart.innerHTML = s.byWeekday.map((w) => `
    <div class="bar-row">
      <div class="bar-label">${escapeHtml(w.weekday)}</div>
      <div class="bar-track"><div class="bar-fill" style="width: ${(w.average / max) * 100}%"></div></div>
      <div class="bar-value">${fmtNumber(w.average, 1)} <span class="muted">/ day</span></div>
    </div>
  `).join('');

  metaInfo.textContent = `${payload.rangeLabel}: ${payload.from.slice(0, 10)} to ${payload.to.slice(0, 10)}. Data last updated: ${payload.updatedAt ? fmtDate(new Date(payload.updatedAt).toISOString()) : '-'}`;
}

async function load(refresh = false) {
  statGrid.innerHTML = refresh ? '' : '<p class="muted">Loading...</p>';
  weekdayChart.innerHTML = '';
  metaInfo.textContent = '';
  refreshBtn.disabled = true;
  try {
    if (refresh) await trackSyncProgress(apiPost('/store/sync'));
    renderStats(await apiGetCached(`/analysis/retrievals-timeline?range=${currentRange}`));
  } catch (err) {
    statGrid.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
  } finally {
    hideProgress();
    refreshBtn.disabled = false;
  }
}

rangeTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-range]');
  if (!btn) return;
  currentRange = btn.dataset.range;
  rangeTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  load();
});

refreshBtn.addEventListener('click', () => load(true));
load();
