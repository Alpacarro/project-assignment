const periodTabs = document.getElementById('periodTabs');
const todStats = document.getElementById('todStats');
const todInsights = document.getElementById('todInsights');

let todChart = null;
let currentPeriod = 'today';

const PERIOD_LABEL = {
  today: 'Today',
  week: 'Daily average (last 7 days)',
  month: 'Daily average (last 30 days)',
  quarter: 'Daily average (last 92 days)',
  year: 'Daily average (last 365 days)',
};

const PERIOD_RANGE = {
  today: 'today so far',
  week: 'over the last 7 days',
  month: 'over the last 30 days',
  quarter: 'over the last 92 days',
  year: 'over the last 365 days',
};

function fmtHour(hour) {
  if (hour === null || hour === undefined) return '—';
  return `${String(hour).padStart(2, '0')}:00`;
}

function hourRanges(hours) {
  if (!hours.length) return '—';
  const sorted = [...hours].sort((a, b) => a - b);
  const ranges = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (const h of sorted.slice(1)) {
    if (h === prev + 1) {
      prev = h;
      continue;
    }
    ranges.push([start, prev]);
    start = h;
    prev = h;
  }
  ranges.push([start, prev]);
  return ranges
    .map(([a, b]) => (a === b ? fmtHour(a) : `${fmtHour(a)}–${fmtHour(b + 1 > 23 ? 0 : b + 1)}`))
    .join(', ');
}

async function loadTimeOfDay() {
  showProgress(0, 'Loading time-of-day data...');
  try {
    const payload = await apiGetCached(`/analytics/transaction-timeline?period=${currentPeriod}`);
    showProgress(70, 'Rendering...');
    renderStats(payload);
    renderChart(payload);
    renderInsights(payload);
    showProgress(100, 'Done');
  } catch (err) {
    todStats.innerHTML = `<p style="color:#dc2626;">Error: ${escapeHtml(err.message)}</p>`;
    console.error('Time-of-day load failed', err);
  } finally {
    hideProgress();
  }
}

function renderStats({ stats, period }) {
  todStats.innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Transactions</div>
      <div class="stat-value">${stats.total.toLocaleString()}</div>
      <div class="stat-note">${escapeHtml(PERIOD_RANGE[period])}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Per active day</div>
      <div class="stat-value">${stats.perDayAverage.toLocaleString()}</div>
      <div class="stat-note">across ${stats.activeDays.toLocaleString()} day(s) with activity</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Busiest hour</div>
      <div class="stat-value">${fmtHour(stats.busiestHour)}</div>
      <div class="stat-note">${stats.max.toLocaleString()} ${period === 'today' ? 'transactions' : 'per day'}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Quietest hour</div>
      <div class="stat-value">${fmtHour(stats.quietestHour)}</div>
      <div class="stat-note">lowest activity</div>
    </div>
  `;
}

function renderChart({ timeline, period }) {
  const ctx = document.getElementById('todChart').getContext('2d');
  if (todChart) todChart.destroy();

  todChart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: timeline.map((t) => t.label),
      datasets: [
        {
          label: 'Retrievals',
          data: timeline.map((t) => t.retrieve),
          backgroundColor: '#16a34a',
          borderRadius: 4,
        },
        {
          label: 'Returns',
          data: timeline.map((t) => t.return),
          backgroundColor: '#dc2626',
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: 'top' },
        title: { display: true, text: PERIOD_LABEL[period] },
      },
      scales: {
        x: { stacked: true, title: { display: true, text: 'Hour of day' } },
        y: {
          stacked: true,
          beginAtZero: true,
          title: { display: true, text: period === 'today' ? 'Transactions' : 'Transactions per day' },
        },
      },
    },
  });
}

function renderInsights({ timeline, stats, period }) {
  const total = timeline.reduce((sum, t) => sum + t.total, 0);
  // Day shift 07:00-19:00, night shift the rest; the plant runs 24/7.
  const dayShift = timeline.filter((t) => t.hour >= 7 && t.hour < 19).reduce((sum, t) => sum + t.total, 0);
  const nightShift = total - dayShift;
  const pct = (value) => (total > 0 ? `${((value / total) * 100).toFixed(1)}%` : '—');

  const retrieveTotal = timeline.reduce((sum, t) => sum + t.retrieve, 0);
  const returnTotal = timeline.reduce((sum, t) => sum + t.return, 0);

  todInsights.innerHTML = `
    <li>Peak window: <strong>${escapeHtml(hourRanges(stats.peakHours))}</strong></li>
    <li>Day shift (07:00–19:00) accounts for <strong>${pct(dayShift)}</strong> of activity</li>
    <li>Night shift (19:00–07:00) accounts for <strong>${pct(nightShift)}</strong> of activity</li>
    <li>Retrieve vs return split: <strong>${pct(retrieveTotal)}</strong> / <strong>${pct(returnTotal)}</strong></li>
    <li>Based on <strong>${stats.activeDays.toLocaleString()}</strong> day(s) with recorded activity</li>
  `;
}

periodTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-period]');
  if (!btn) return;
  currentPeriod = btn.dataset.period;
  periodTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  loadTimeOfDay();
});

loadTimeOfDay();
