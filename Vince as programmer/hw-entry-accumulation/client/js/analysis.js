const PALETTE = ['#0284c7', '#f97316', '#16a34a', '#a855f7', '#e11d48', '#0d9488', '#ca8a04', '#4f46e5',
  '#db2777', '#65a30d', '#0891b2', '#9333ea', '#ea580c', '#059669', '#2563eb', '#be123c', '#84cc16', '#7c3aed',
  '#d97706', '#14b8a6', '#6366f1', '#f43f5e', '#22c55e', '#8b5cf6', '#f59e0b', '#06b6d4', '#ec4899', '#10b981',
  '#3b82f6', '#ef4444', '#a3e635', '#c026d3', '#fb923c', '#34d399', '#60a5fa', '#f87171', '#facc15', '#2dd4bf',
  '#818cf8', '#fb7185'];
const OTHER_COLOR = '#94a3b8';
const GROUP_TITLES = {
  hwType: 'hardware type', tester: 'tester', platform: 'platform', wsFt: 'WS / FT',
  caseName: 'case type', sizeCategory: 'size', caseBasis: 'case data source',
};
const BASIS_COLORS = { measured: '#16a34a', estimated: '#f59e0b', unknown: '#cbd5e1' };

const chartEl = document.getElementById('chart');
const legendEl = document.getElementById('legend');
const tableEl = document.getElementById('heatTable');
const moversEl = document.getElementById('movers');
const volumeNote = document.getElementById('volumeNote');
let by = 'hwType';
let measure = 'count';

const fmtV = (v) => (measure === 'volume' ? fmtM3(v) : fmtNum(v));
const fmtVd = (v) => (measure === 'volume' ? fmtM3(v) : v.toFixed(1));
const colorOf = (g, i) => (g.other ? OTHER_COLOR
  : by === 'sizeCategory' ? SIZE_COLORS[g.label] || OTHER_COLOR
    : by === 'caseBasis' ? BASIS_COLORS[g.label] || OTHER_COLOR
      : PALETTE[i % PALETTE.length]);
const labelOf = (g) => {
  if (g.other) return g.label;
  if (by === 'platform') return g.label[0].toUpperCase() + g.label.slice(1);
  if (by === 'sizeCategory') return SIZE_LABELS[g.label] || g.label;
  if (by === 'caseBasis') return BASIS_LABELS[g.label] || g.label;
  if (by === 'caseName' && g.label === 'unknown') return 'No case data';
  return g.label;
};

function trendCell(slope) {
  const tol = measure === 'volume' ? 500 : 0.5;
  const cls = slope > tol ? 'trend-up' : slope < -tol ? 'trend-down' : 'trend-flat';
  const arrow = slope > tol ? '▲' : slope < -tol ? '▼' : '•';
  return `<span class="${cls}">${arrow} ${slope >= 0 ? '+' : ''}${fmtVd(slope)}</span>`;
}

function renderChart(d) {
  const W = 1000, H = 360, L = 55, R = 15, T = 15, B = 40;
  const plotW = W - L - R, plotH = H - T - B;
  const totals = d.totals.counts;
  const max = Math.max(1, ...totals);
  const slot = plotW / d.years.length;
  const barW = slot * 0.7;
  const y = (v) => T + plotH - (v / max) * plotH;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Stacked hardware additions per year">`;
  for (let k = 0; k <= 4; k++) {
    const gy = T + (plotH * k) / 4;
    svg += `<line x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}" stroke="#e2e8f0"/>`;
    svg += `<text x="${L - 6}" y="${gy + 4}" font-size="11" text-anchor="end" fill="#64748b">${fmtV(max * (1 - k / 4))}</text>`;
  }
  d.years.forEach((year, yi) => {
    const x = L + slot * yi + (slot - barW) / 2;
    let acc = 0;
    d.groups.forEach((g, gi) => {
      const v = g.counts[yi];
      if (!v) return;
      const top = y(acc + v);
      svg += `<rect x="${x}" y="${top}" width="${barW}" height="${y(acc) - top}" fill="${colorOf(g, gi)}" ${year === d.currentYear ? 'opacity="0.55"' : ''}><title>${year} · ${escapeHtml(labelOf(g))}: ${fmtV(v)}${measure === 'volume' ? ' m³' : ''}</title></rect>`;
      acc += v;
    });
    svg += `<text x="${x + barW / 2}" y="${y(totals[yi]) - 4}" font-size="10" text-anchor="middle" fill="#334155">${fmtV(totals[yi])}</text>`;
    svg += `<text x="${x + barW / 2}" y="${H - B + 16}" font-size="11" text-anchor="middle" fill="#64748b">${year}${year === d.currentYear ? '*' : ''}</text>`;
  });
  svg += `<line x1="${L}" x2="${W - R}" y1="${T + plotH}" y2="${T + plotH}" stroke="#94a3b8"/>`;
  svg += `<text x="${L}" y="${H - 6}" font-size="11" fill="#64748b">* ${d.currentYear} is the year so far</text></svg>`;
  chartEl.innerHTML = svg;
  legendEl.innerHTML = d.groups.map((g, i) => `<span><i style="background:${colorOf(g, i)}"></i>${escapeHtml(labelOf(g))}</span>`).join('');
}

function renderTable(d) {
  const max = Math.max(1, ...d.groups.filter((g) => !g.other).flatMap((g) => g.counts.filter((_, i) => d.years[i] > d.historyStartYear)));
  const heat = (v) => (v ? `background: rgba(2, 132, 199, ${Math.min(0.68, 0.08 + 0.6 * (v / max)).toFixed(2)})` : '');
  const yearHead = d.years.map((yr) => `<th class="${yr === d.currentYear ? 'current-year' : ''}">${yr}${yr === d.currentYear ? '*' : yr <= d.historyStartYear ? '†' : ''}</th>`).join('');
  const row = (g, i, cls = '') => `
    <tr class="${cls}">
      <td class="label-cell" title="${escapeHtml(labelOf(g))}">${i >= 0 ? `<span class="platform-tab" style="background:${colorOf(g, i)}"></span>` : ''}${escapeHtml(labelOf(g))}</td>
      ${g.counts.map((c, ci) => `<td class="heat ${d.years[ci] === d.currentYear ? 'current-year' : ''}" style="${cls ? '' : heat(c)}">${c ? fmtV(c) : ''}</td>`).join('')}
      <td>${fmtV(g.windowTotal)}</td>
      <td>${fmtVd(g.avg3)}</td>
      <td>${trendCell(g.slope)}</td>
      <td>${g.nextYear === null ? '-' : fmtV(g.nextYear)}</td>
      <td>${fmtV(g.inThailand)}</td>
    </tr>`;
  const unit = measure === 'volume' ? ' (m³)' : '';
  tableEl.innerHTML = `
    <thead><tr><th>${escapeHtml(GROUP_TITLES[d.by])}${unit}</th>${yearHead}<th>In window</th><th>Avg last 3 yrs</th><th>Trend / yr</th><th>Next yr</th><th>In Thailand</th></tr></thead>
    <tbody>
      ${d.groups.map((g, i) => row(g, i, g.other ? 'other-row' : '')).join('')}
      ${row(d.totals, -1, 'total-row')}
    </tbody>`;
}

function renderMovers(d) {
  const named = d.groups.filter((g) => !g.other);
  const card = (title, list, fmt) => `
    <div class="stat-card">
      <h3>${title}</h3>
      ${list.length ? list.map((g) => `<div class="bar-row" style="grid-template-columns: 1fr auto"><span class="bar-label" title="${escapeHtml(labelOf(g))}">${escapeHtml(labelOf(g))}</span><span class="bar-value">${fmt(g)}</span></div>`).join('') : '<span class="muted">None</span>'}
    </div>`;
  const lastYear = d.currentYear - 1;
  moversEl.innerHTML = [
    card(`Fastest growing ${GROUP_TITLES[d.by]}`, [...named].filter((g) => g.slope > 0).sort((a, b) => b.slope - a.slope).slice(0, 5), (g) => trendCell(g.slope) + '<span class="muted"> /yr</span>'),
    card(`Most added in ${lastYear}`, [...named].sort((a, b) => b.lastYear - a.lastYear).slice(0, 5), (g) => fmtV(g.lastYear)),
    card(`Forecast ${d.currentYear + 1} additions`, [...named].filter((g) => g.nextYear).sort((a, b) => b.nextYear - a.nextYear).slice(0, 5), (g) => fmtV(g.nextYear)),
  ].join('');
}

async function load() {
  try {
    const query = filterQuery({ by, measure, span: document.getElementById('span').value, top: document.getElementById('top').value });
    const d = await api(`/analysis${query}`);
    document.getElementById('chartTitle').textContent =
      `${measure === 'volume' ? 'Storage volume (m³)' : 'Hardware'} added per year by ${GROUP_TITLES[d.by]} (${d.groupCount} ${d.groupCount === 1 ? 'group' : 'groups'})`;
    volumeNote.hidden = measure !== 'volume';
    volumeNote.innerHTML = `Volume = case envelope of each storage package (counted once even when it holds several hardware), measured or
      estimated from the same type/tester. <b>${fmtNum(d.unknownVolume)} of ${fmtNum(d.records)}</b> hardware in this selection have no
      case data and add nothing. See the <a href="casesize.html">Case &amp; Size</a> tab for coverage and method.`;
    if (!d.groups.length) {
      chartEl.innerHTML = '<p class="muted">No hardware for these filters.</p>';
      legendEl.innerHTML = '';
      tableEl.innerHTML = '';
      moversEl.innerHTML = '';
      return;
    }
    renderMovers(d);
    renderChart(d);
    renderTable(d);
  } catch (err) {
    chartEl.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
  }
}

document.querySelectorAll('#groupTabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    by = btn.dataset.by;
    document.querySelectorAll('#groupTabs button').forEach((b) => b.classList.toggle('active', b === btn));
    load();
  });
});
document.querySelectorAll('#measureTabs button').forEach((btn) => {
  btn.addEventListener('click', () => {
    measure = btn.dataset.measure;
    document.querySelectorAll('#measureTabs button').forEach((b) => b.classList.toggle('active', b === btn));
    load();
  });
});
document.querySelectorAll('[data-filter], #span, #top').forEach((el) => el.addEventListener('change', load));
initRefreshButton();
watchStore(load);
