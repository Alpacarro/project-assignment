const statsEl = document.getElementById('stats');
const chartEl = document.getElementById('chart');
const legendEl = document.getElementById('legend');
const tableEl = document.getElementById('yearTable');
const sizeBarsEl = document.getElementById('sizeBars');
const fromYearSelect = document.getElementById('fromYear');
const warningEl = document.getElementById('caseWarning');
let data = null;

const statCard = (label, value, note = '') =>
  `<div class="stat-card"><span class="stat-label">${label}</span><span class="stat-value">${value}</span><span class="stat-note">${note}</span></div>`;

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

function renderChart() {
  const from = Number(fromYearSelect.value) || data.years[0]?.year;
  const years = data.years.filter((y) => y.year >= from);
  const sizes = data.sizes.filter((s) => s !== 'unknown');
  const future = (data.forecast?.points || []).filter((p) => p.year > data.currentYear);
  const cols = [...years.map((y) => ({ ...y, kind: y.partial ? 'partial' : 'actual' })), ...future.map((p) => ({ ...p, kind: 'forecast' }))];
  if (!cols.length) {
    chartEl.innerHTML = '<p class="muted">No dated hardware for these filters.</p>';
    return;
  }
  const totalOf = (c) => (c.kind === 'forecast' ? c.cumulativeLitres : sizes.reduce((t, s) => t + c.cumulativeLitres[s], 0));
  const W = 1000, H = 360, L = 60, R = 15, T = 15, B = 40;
  const plotW = W - L - R, plotH = H - T - B;
  const max = niceMax(Math.max(...cols.map(totalOf)) / 1000) * 1000;
  const slot = plotW / cols.length;
  const barW = slot * 0.7;
  const y = (v) => T + plotH - (v / max) * plotH;

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Cumulative storage volume by case size">`;
  for (let k = 0; k <= 4; k++) {
    const gy = T + (plotH * k) / 4;
    svg += `<line x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}" stroke="#e2e8f0"/>`;
    svg += `<text x="${L - 6}" y="${gy + 4}" font-size="11" text-anchor="end" fill="#64748b">${fmtM3(max * (1 - k / 4))}</text>`;
  }
  cols.forEach((c, i) => {
    const x = L + slot * i + (slot - barW) / 2;
    if (c.kind === 'forecast') {
      svg += `<rect x="${x}" y="${y(c.cumulativeLitres)}" width="${barW}" height="${T + plotH - y(c.cumulativeLitres)}" fill="#c4b5fd" opacity="0.7"><title>${c.year} forecast: ${fmtM3(c.cumulativeLitres)} m³ total (+${fmtM3(c.addedLitres)} m³)</title></rect>`;
    } else {
      let acc = 0;
      for (const s of sizes) {
        const v = c.cumulativeLitres[s];
        if (!v) continue;
        svg += `<rect x="${x}" y="${y(acc + v)}" width="${barW}" height="${y(acc) - y(acc + v)}" fill="${SIZE_COLORS[s]}" ${c.partial ? 'opacity="0.6"' : ''}><title>${c.year} · ${SIZE_LABELS[s]}: ${fmtM3(v)} m³</title></rect>`;
        acc += v;
      }
    }
    svg += `<text x="${x + barW / 2}" y="${y(totalOf(c)) - 4}" font-size="10" text-anchor="middle" fill="#334155">${fmtM3(totalOf(c))}</text>`;
    svg += `<text x="${x + barW / 2}" y="${H - B + 16}" font-size="11" text-anchor="middle" fill="${c.kind === 'forecast' ? '#7c3aed' : '#64748b'}">${c.year}${c.partial ? '*' : ''}</text>`;
  });
  svg += `<line x1="${L}" x2="${W - R}" y1="${T + plotH}" y2="${T + plotH}" stroke="#94a3b8"/>`;
  svg += `<text x="${L}" y="${H - 6}" font-size="11" fill="#64748b">* ${data.currentYear} so far · purple = forecast total</text></svg>`;
  chartEl.innerHTML = svg;
  legendEl.innerHTML = sizes.map((s) => `<span><i style="background:${SIZE_COLORS[s]}"></i>${SIZE_LABELS[s]}</span>`).join('') +
    '<span><i style="background:#c4b5fd"></i>Forecast total</span>';
}

function renderSizeBars() {
  const max = Math.max(1, ...data.sizes.map((s) => data.bySize[s].count));
  sizeBarsEl.innerHTML = data.sizes.map((s) => {
    const b = data.bySize[s];
    return `<div class="bar-row" style="grid-template-columns: 160px 1fr 240px">
      <span class="bar-label">${sizeTag(s)}${SIZE_LABELS[s]}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${(b.count / max) * 100}%; background:${SIZE_COLORS[s]}"></div></div>
      <span class="bar-value">${fmtNum(b.count)} hardware${s === 'unknown' ? '' : ` · ${fmtM3(b.litres)} m³`}</span>
    </div>`;
  }).join('');
}

function renderTable() {
  const sizes = data.sizes;
  const future = (data.forecast?.points || []).filter((p) => p.year > data.currentYear).reverse();
  const rows = [...data.years].reverse().map((y) => `
    <tr class="${y.partial || y.baseline ? 'partial-row' : ''}">
      <td>${y.year}${y.partial ? ' (so far)' : ''}${y.baseline ? ' (history start)' : ''}</td>
      ${sizes.map((s) => `<td>${y.added[s].count ? fmtNum(y.added[s].count) : ''}</td>`).join('')}
      <td>${fmtM3(y.addedLitres)}</td>
      <td>${fmtM3(sizes.reduce((t, s) => t + y.cumulativeLitres[s], 0))}</td>
    </tr>`);
  const fc = future.map((p) => `
    <tr class="forecast-row"><td>${p.year} (forecast)</td>${sizes.map(() => '<td></td>').join('')}<td>${fmtM3(p.addedLitres)}</td><td>${fmtM3(p.cumulativeLitres)}</td></tr>`);
  tableEl.innerHTML = `
    <thead><tr><th>Year</th>${sizes.map((s) => `<th>${sizeTag(s)}${SIZE_LABELS[s]}</th>`).join('')}<th>Added m³</th><th>Cumulative m³</th></tr></thead>
    <tbody>${fc.join('')}${rows.join('')}</tbody>`;
}

function render() {
  const d = data;
  const info = d.info;
  warningEl.hidden = !info.error;
  warningEl.textContent = info.error ? `${info.error}. ${info.available ? 'Showing the last saved case data.' : 'No case data available yet.'}` : '';

  const totalLitres = d.sizes.reduce((t, s) => t + d.bySize[s].litres, 0);
  const next = d.forecast?.points.find((p) => p.year === d.currentYear + 1);
  const end = d.forecast?.points[d.forecast.points.length - 1];
  statsEl.innerHTML = [
    statCard('Measured case', fmtNum(d.coverage.measured), 'linked to a case / package in WS Hardware Map'),
    statCard('Estimated case', fmtNum(d.coverage.estimated), `from ≥${d.minEvidence} measured packages of the same type`),
    statCard('No case data', fmtNum(d.coverage.unknown), `${d.total ? Math.round((d.coverage.unknown / d.total) * 100) : 0}% of filtered hardware`),
    statCard('Storage volume', `${fmtM3(totalLitres)} m³`, 'case envelopes, measured + estimated'),
    statCard(`Forecast added ${d.currentYear + 1}`, next ? `+${fmtM3(next.addedLitres)} m³` : '-', d.forecast ? `trend fit ${d.forecast.fitFrom}-${d.forecast.fitTo}, R² ${d.forecast.r2.toFixed(2)}` : 'not enough complete years'),
    statCard(end ? `Forecast total end of ${end.year}` : 'Forecast total', end ? `${fmtM3(end.cumulativeLitres)} m³` : '-', 'excludes hardware with no case data'),
  ].join('');

  document.getElementById('methodNote').innerHTML = `
    Case data comes from WS Hardware Map (${fmtNum(info.caseTypes)} case types, ${fmtNum(info.packages)} storage packages${info.generatedAt ? `, loaded ${fmtEpoch(Date.parse(info.generatedAt) / 1000, true)}` : ''}).
    Measured hardware uses its storage package's dimensions; a package shared by several hardware is counted once.
    Other hardware is <b>estimated</b> from the median volume and most common case of at least ${d.minEvidence} measured packages with the same
    WS/FT, hardware type and tester (or WS/FT and type), otherwise it has no case data and adds nothing to volume.
    Size categories match HWC Planner: D-series by name, cylinders, then Small &lt; ${info.model ? info.model.smallMaxL : 2} L,
    Extra-large ≥ ${info.model ? info.model.xlFromL.toFixed(1) : '?'} L (${escapeHtml(info.model?.source ?? '')}), Large in between.
    Because only a small share of hardware is measured, volume figures are indicative. Per case type breakdowns are on the
    <a href="analysis.html">Analysis</a> tab (By Case Type / By Size).`;

  renderSizeBars();
  if (!d.years.length) {
    chartEl.innerHTML = '<p class="muted">No dated hardware for these filters.</p>';
    tableEl.innerHTML = '';
    return;
  }
  renderChart();
  renderTable();
}

async function load() {
  try {
    data = await api(`/case-summary${filterQuery({ fitYears: document.getElementById('fitYears').value, horizon: document.getElementById('horizon').value })}`);
    const years = data.years.map((y) => y.year);
    const keep = fromYearSelect.value;
    fromYearSelect.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    fromYearSelect.value = keep && years.includes(Number(keep)) ? keep : String(Math.max(years[0] ?? 0, data.historyStartYear + 1));
    render();
  } catch (err) {
    chartEl.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
  }
}

document.querySelectorAll('[data-filter], #fitYears, #horizon').forEach((el) => el.addEventListener('change', load));
fromYearSelect.addEventListener('change', renderChart);
initRefreshButton();
watchStore(load);
