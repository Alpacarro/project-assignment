// Drives an analysis bar chart. The page sets window.ANALYSIS_GROUP_KEY to pick
// which grouping (tester / hwType) to load.
const chart = document.getElementById('chart');
const metaInfo = document.getElementById('metaInfo');
const refreshBtn = document.getElementById('refreshBtn');
const periodTabs = document.getElementById('periodTabs');

const GROUP_KEY = window.ANALYSIS_GROUP_KEY;

const PERIOD_LABELS = {
  last_month: 'last month',
  last_year: 'last year',
  last_3_years: 'last 3 years',
  last_5_years: 'last 5 years',
  all_time: 'since the earliest date',
};

let analysisData = null; // { totals, data, cachedAt }
let currentPeriod = 'all_time';
let currentPlatform = 'all';

const platformTabs = document.getElementById('platformTabs');
const platformSplit = document.getElementById('platformSplit');
// Only the tester page has this section; testers with no retrievals in the window move here.
const zeroSection = document.getElementById('zeroTesters');

function renderZeroTesters(list) {
  if (!zeroSection) return;
  zeroSection.hidden = list.length === 0;
  if (!list.length) return;
  zeroSection.querySelector('.zero-title').textContent =
    `${list.length} tester${list.length === 1 ? '' : 's'} with no retrievals ${PERIOD_LABELS[currentPeriod]}`;
  zeroSection.querySelector('.zero-list').innerHTML = list
    .map((d) => `<li><span class="zero-name" title="${escapeHtml(d.label)}"><span class="platform-tab platform-${d.platform}"></span>${escapeHtml(d.label)}</span><span class="muted">0</span></li>`)
    .join('');
}

// Share of the period's retrievals on each platform, before any platform filter.
function renderPlatformSplit() {
  if (!platformSplit || !analysisData) return;

  const totals = { growth: 0, legacy: 0 };
  for (const d of analysisData.data) {
    const p = d.platform || platformOf(d.label);
    totals[p] += d.counts[currentPeriod];
  }

  const sum = totals.growth + totals.legacy;
  const pct = (v) => (sum ? ((v / sum) * 100).toFixed(1) : '0.0');

  platformSplit.innerHTML = `
    <div class="stat-card">
      <div class="stat-label"><span class="platform-tab platform-growth"></span>Growth platform</div>
      <div class="stat-value">${pct(totals.growth)}%</div>
      <div class="stat-note">${totals.growth.toLocaleString()} retrievals</div>
    </div>
    <div class="stat-card">
      <div class="stat-label"><span class="platform-tab platform-legacy"></span>Legacy platform</div>
      <div class="stat-value">${pct(totals.legacy)}%</div>
      <div class="stat-note">${totals.legacy.toLocaleString()} retrievals</div>
    </div>
  `;
}

function renderChart() {
  if (!analysisData) return;

  renderPlatformSplit();

  const isTester = GROUP_KEY === 'tester';
  const rows = analysisData.data
    .filter((d) => {
      if (!isTester || currentPlatform === 'all') return true;
      return (d.platform || platformOf(d.label)) === currentPlatform;
    })
    .map((d) => ({
      label: d.label,
      platform: d.platform || platformOf(d.label),
      hardwareCount: d.hardwareCount,
      count: d.counts[currentPeriod],
      percentage: d.percentages[currentPeriod],
    }))
    .sort((a, b) => b.count - a.count);

  const hideZero = isTester && !!zeroSection;
  const chartRows = hideZero ? rows.filter((d) => d.count > 0) : rows;
  const zeroRows = hideZero
    ? rows.filter((d) => d.count === 0).sort((a, b) => a.label.localeCompare(b.label))
    : [];
  renderZeroTesters(zeroRows);

  const max = Math.max(...chartRows.map((d) => d.count), 1);

  if (!chartRows.length || (GROUP_KEY !== 'hwType' && chartRows.every((d) => d.count === 0))) {
    chart.innerHTML = `<p class="muted">No retrievals recorded ${PERIOD_LABELS[currentPeriod]}.</p>`;
  } else {
    chart.innerHTML = chartRows.map((d) => `
      <div class="bar-row">
        <div class="bar-label" title="${escapeHtml(d.label)}">${isTester ? `<span class="platform-tab platform-${d.platform}"></span>` : ''}${escapeHtml(d.label)}</div>
        <div class="bar-track">
          <div class="bar-fill" style="width: ${(d.count / max) * 100}%"></div>
        </div>
        <div class="bar-value">
          ${d.count.toLocaleString()} <span class="muted">(${d.percentage.toFixed(1)}%)</span>
          ${GROUP_KEY === 'hwType' ? `<span class="muted bar-case-count">${d.hardwareCount.toLocaleString()} inventory cases</span>` : ''}
        </div>
      </div>
    `).join('');
  }

  const total = analysisData.totals[currentPeriod];
  const shown = rows.reduce((sum, d) => sum + d.count, 0);
  const scope = currentPlatform === 'all'
    ? `Total retrievals ${PERIOD_LABELS[currentPeriod]}: ${total.toLocaleString()}.`
    : `${currentPlatform === 'growth' ? 'Growth' : 'Legacy'} retrievals ${PERIOD_LABELS[currentPeriod]}: ${shown.toLocaleString()} of ${total.toLocaleString()}.`;
  metaInfo.textContent = `${scope} Data last updated: ${analysisData.updatedAt ? fmtDate(new Date(analysisData.updatedAt).toISOString()) : '-'}`;
}

async function loadAnalysis(refresh = false) {
  chart.innerHTML = refresh ? '' : '<p class="muted">Loading...</p>';
  metaInfo.textContent = '';
  refreshBtn.disabled = true;
  try {
    // Only pull in history added since the last sync, then re-read the totals.
    if (refresh) {
      const syncing = apiPost('/store/sync');
      await trackSyncProgress(syncing);
    }
    analysisData = await apiGetCached(`/analysis/retrievals-by/${GROUP_KEY}`);
    renderChart();
  } catch (err) {
    chart.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
  } finally {
    hideProgress();
    refreshBtn.disabled = false;
  }
}

periodTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-period]');
  if (!btn) return;
  currentPeriod = btn.dataset.period;
  periodTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  renderChart();
});

if (platformTabs) {
  platformTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-platform]');
    if (!btn) return;
    currentPlatform = btn.dataset.platform;
    platformTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
    renderChart();
  });
}

refreshBtn.addEventListener('click', () => loadAnalysis(true));
loadAnalysis();
