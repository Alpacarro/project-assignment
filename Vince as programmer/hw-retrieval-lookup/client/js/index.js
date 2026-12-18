const statsContainer = document.getElementById('statsContainer');
const chartContainer = document.getElementById('chartContainer');
const dashboardLoading = document.getElementById('dashboardLoading');
const todayContainer = document.getElementById('todayContainer');
const todayCount = document.getElementById('todayCount');
const todayViewTabs = document.getElementById('todayViewTabs');
const todayBody = document.querySelector('#todayTable tbody');
let trendChart = null;

let todayData = { total: 0, retrieve: 0, return: 0, events: [] };
let todayView = 'all';

function renderTodayList() {
  const { events, total, retrieve } = todayData;
  const returns = todayData.return;

  todayCount.textContent = `${total.toLocaleString()} total · ${retrieve.toLocaleString()} retrieve · ${returns.toLocaleString()} return`;

  const visible = todayView === 'all' ? events : events.filter((ev) => ev.type === todayView);

  if (visible.length === 0) {
    const what = todayView === 'all' ? 'transactions' : `${todayView} events`;
    todayBody.innerHTML = `<tr><td colspan="7" class="muted">No ${escapeHtml(what)} yet today.</td></tr>`;
    return;
  }

  todayBody.innerHTML = visible.map((ev, i) => {
    const badge = ev.type === 'retrieve'
      ? '<span class="tx-type tx-type-retrieve">Retrieve</span>'
      : '<span class="tx-type tx-type-return">Return</span>';
    const time = new Date(ev.timestamp).toLocaleTimeString('en-GB', {
      timeZone: DISPLAY_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
    });
    return `
      <tr>
        <td class="row-num">${i + 1}</td>
        <td>${escapeHtml(time)}</td>
        <td>${escapeHtml(ev.barcode)}</td>
        <td>${escapeHtml(ev.name)}</td>
        <td>${escapeHtml(ev.hwType)}</td>
        <td>${testerTag(ev.tester, ev.platform)}</td>
        <td>${badge}</td>
      </tr>
    `;
  }).join('');
}

todayViewTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (!btn) return;
  todayView = btn.dataset.view;
  todayViewTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
  renderTodayList();
});

async function loadDashboard() {
  try {
    const [overview, today, timeline] = await Promise.all([
      apiGetCached('/dashboard/overview'),
      apiGetCached('/dashboard/today'),
      apiGetCached('/dashboard/timeline'),
    ]);

    document.getElementById('todayRetrievals').textContent = overview.today.retrievals.toLocaleString();
    document.getElementById('todayReturns').textContent = overview.today.returns.toLocaleString();
    document.getElementById('todayTotal').textContent = overview.today.total.toLocaleString();

    document.getElementById('avgWeek').textContent = overview.averages.week.toLocaleString();
    document.getElementById('avgMonth').textContent = overview.averages.month.toLocaleString();
    document.getElementById('avgQuarter').textContent = overview.averages.quarter.toLocaleString();

    const lastActivityEl = document.getElementById('lastActivity');
    if (overview.lastTransaction) {
      const typeStr = overview.lastTransaction.type === 'retrieve' ? 'Retrieve' : 'Return';
      lastActivityEl.innerHTML = `<div class="stat-value">${escapeHtml(typeStr)}</div><div class="stat-note">${escapeHtml(fmtDate(overview.lastTransaction.timestamp))}</div>`;
    } else {
      lastActivityEl.textContent = 'No transactions';
    }
    statsContainer.style.display = 'block';

    todayData = today;
    renderTodayList();
    todayContainer.style.display = 'block';
    renderTrendChart(timeline.data);
    chartContainer.style.display = 'block';
  } catch (err) {
    console.error('Dashboard error:', err);
    statsContainer.innerHTML = `<p style="color: #dc2626;">Error loading dashboard: ${escapeHtml(err.message)}</p>`;
    statsContainer.style.display = 'block';
  } finally {
    dashboardLoading.hidden = true;
  }
}

// A year of daily points is too noisy to read, so roll the trend up into weeks.
// Partial weeks at either end are dropped so they don't look like a real dip.
function toWeeklyBuckets(data) {
  const weeks = new Map();
  for (const day of data) {
    const date = new Date(`${day.date}T00:00:00`);
    const monday = new Date(date);
    monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    const key = monday.toISOString().split('T')[0];

    const bucket = weeks.get(key) ?? { date: key, retrievals: 0, returns: 0, days: 0 };
    bucket.retrievals += day.retrievals;
    bucket.returns += day.returns;
    bucket.days += 1;
    weeks.set(key, bucket);
  }

  const ordered = [...weeks.values()].sort((a, b) => new Date(a.date) - new Date(b.date));
  while (ordered.length && ordered[0].days < 7) ordered.shift();
  while (ordered.length && ordered[ordered.length - 1].days < 7) ordered.pop();
  return ordered;
}

function renderTrendChart(data) {
  const ctx = document.getElementById('trendChart').getContext('2d');

  if (trendChart) {
    trendChart.destroy();
  }

  const weekly = toWeeklyBuckets(data);
  const labels = weekly.map((d) => d.date);
  const retrievalData = weekly.map((d) => d.retrievals);
  const returnData = weekly.map((d) => d.returns);

  trendChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Retrievals',
          data: retrievalData,
          borderColor: '#16a34a',
          backgroundColor: 'rgba(22, 163, 74, 0.1)',
          tension: 0.3,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
        },
        {
          label: 'Returns',
          data: returnData,
          borderColor: '#dc2626',
          backgroundColor: 'rgba(220, 38, 38, 0.08)',
          tension: 0.3,
          fill: true,
          pointRadius: 0,
          pointHoverRadius: 4,
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          display: true,
          position: 'top',
        },
        tooltip: {
          callbacks: {
            title: (items) => `Week of ${items[0].label}`,
          },
        },
      },
      scales: {
        y: {
          beginAtZero: true,
          title: {
            display: true,
            text: 'Transactions per week',
          },
        },
        x: {
          display: true,
          ticks: {
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: 12,
          },
        },
      },
    },
  });
}

// Load on page load
loadDashboard();
