const chart = document.getElementById('chart');
const metaInfo = document.getElementById('metaInfo');
const refreshBtn = document.getElementById('refreshBtn');
const rangeTabs = document.getElementById('rangeTabs');

let currentRange = 'last_30_days';

const GRANULARITY_NOUN = {
  hour: 'hour',
  day: 'day',
  week: 'week',
  month: 'month',
};

// Only every Nth bucket gets a visible label, otherwise long ranges overlap.
function labelStep(count) {
  return Math.max(1, Math.ceil(count / 12));
}

function renderChart(payload) {
  const { buckets, granularity } = payload;

  if (buckets.length === 0 || buckets.every((b) => b.count === 0)) {
    chart.innerHTML = `<p class="muted">No retrievals recorded in this range.</p>`;
    return;
  }

  const max = Math.max(...buckets.map((b) => b.count), 1);
  const step = labelStep(buckets.length);

  chart.innerHTML = `
    <div class="column-chart-plot">
      ${buckets.map((b, i) => `
        <div class="column" title="${escapeHtml(b.label)}: ${b.count.toLocaleString()} retrievals">
          <div class="column-fill" style="height: ${(b.count / max) * 100}%"></div>
          <div class="column-label">${i % step === 0 ? escapeHtml(b.label) : ''}</div>
        </div>
      `).join('')}
    </div>
    <p class="muted column-chart-axis">Peak: ${max.toLocaleString()} retrievals in a single ${GRANULARITY_NOUN[granularity]}.</p>
  `;
}

function renderMeta(payload) {
  const total = payload.stats.total;
  metaInfo.textContent = `${payload.rangeLabel}: ${total.toLocaleString()} retrievals, grouped by ${GRANULARITY_NOUN[payload.granularity]}. Data last updated: ${payload.updatedAt ? fmtDate(new Date(payload.updatedAt).toISOString()) : '-'}`;
}

async function load(refresh = false) {
  chart.innerHTML = refresh ? '' : '<p class="muted">Loading...</p>';
  metaInfo.textContent = '';
  refreshBtn.disabled = true;
  try {
    if (refresh) await trackSyncProgress(apiPost('/store/sync'));
    const payload = await apiGetCached(`/analysis/retrievals-timeline?range=${currentRange}`);
    renderChart(payload);
    renderMeta(payload);
  } catch (err) {
    chart.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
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
