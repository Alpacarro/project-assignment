const statsEl = document.getElementById('stats');
const chartEl = document.getElementById('chart');
const tableEl = document.getElementById('yearTable');
const fromYearSelect = document.getElementById('fromYear');

let lastData = null;

function statCard(label, value, note = '') {
  return `<div class="stat-card"><span class="stat-label">${label}</span><span class="stat-value">${value}</span><span class="stat-note">${note}</span></div>`;
}

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}

function renderChart(years, forecast) {
  const fromYear = Number(fromYearSelect.value) || years[0]?.year;
  const actual = years.filter((y) => y.year >= fromYear);
  const future = (forecast?.points || []).filter((p) => p.year > (actual[actual.length - 1]?.year ?? 0));
  const current = actual.find((y) => y.partial);
  const columns = [...actual.map((y) => ({ ...y, kind: y.partial ? 'partial' : 'actual' })), ...future.map((p) => ({ ...p, kind: 'forecast' }))];
  if (!columns.length) {
    chartEl.innerHTML = '<p class="muted">No dated hardware for these filters.</p>';
    return;
  }

  const currentForecast = forecast?.points.find((p) => p.year === current?.year);
  const W = 1000, H = 380, L = 60, R = 70, T = 20, B = 50;
  const plotW = W - L - R, plotH = H - T - B;
  const maxAdded = niceMax(Math.max(...columns.map((c) => c.added), currentForecast?.added || 0));
  const maxCum = niceMax(Math.max(...columns.map((c) => c.cumulative)));
  const slot = plotW / columns.length;
  const barW = Math.max(2, slot * 0.65);
  const x = (i) => L + slot * i + slot / 2;
  const yA = (v) => T + plotH - (v / maxAdded) * plotH;
  const yC = (v) => T + plotH - (v / maxCum) * plotH;
  const labelEvery = Math.ceil(columns.length / 25);

  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hardware added per year">`;
  for (let k = 0; k <= 5; k++) {
    const gy = T + (plotH * k) / 5;
    svg += `<line x1="${L}" x2="${W - R}" y1="${gy}" y2="${gy}" stroke="#e2e8f0"/>`;
    svg += `<text x="${L - 6}" y="${gy + 4}" font-size="11" text-anchor="end" fill="#64748b">${fmtNum(maxAdded * (1 - k / 5))}</text>`;
    svg += `<text x="${W - R + 6}" y="${gy + 4}" font-size="11" fill="#f97316">${fmtNum(maxCum * (1 - k / 5))}</text>`;
  }

  columns.forEach((c, i) => {
    const cx = x(i);
    if (c.kind === 'partial' && currentForecast) {
      svg += `<rect x="${cx - barW / 2}" y="${yA(currentForecast.added)}" width="${barW}" height="${T + plotH - yA(currentForecast.added)}" fill="#c4b5fd" opacity="0.6"><title>${c.year} forecast full year: ${fmtNum(currentForecast.added)}</title></rect>`;
    }
    const fill = c.kind === 'forecast' ? '#c4b5fd' : c.kind === 'partial' ? '#7dd3fc' : c.baseline ? '#94a3b8' : '#0284c7';
    const title = c.kind === 'forecast' ? `${c.year} forecast: ${fmtNum(c.added)} added, ${fmtNum(c.cumulative)} cumulative`
      : `${c.year}${c.partial ? ' (so far)' : ''}${c.baseline ? ' (history start: includes hardware already in the HWC)' : ''}: ${fmtNum(c.added)} added, ${fmtNum(c.cumulative)} cumulative`;
    svg += `<rect x="${cx - barW / 2}" y="${yA(c.added)}" width="${barW}" height="${T + plotH - yA(c.added)}" fill="${fill}"><title>${title}</title></rect>`;
    if (i % labelEvery === 0 || c.kind !== 'actual') {
      svg += `<text x="${cx}" y="${H - B + 16}" font-size="11" text-anchor="middle" fill="${c.kind === 'forecast' ? '#7c3aed' : '#64748b'}">${c.year}</text>`;
    }
  });

  const actualPts = columns.filter((c) => c.kind !== 'forecast').map((c) => `${x(columns.indexOf(c))},${yC(c.cumulative)}`);
  svg += `<polyline points="${actualPts.join(' ')}" fill="none" stroke="#f97316" stroke-width="2.5"/>`;
  if (future.length && current) {
    const startIdx = columns.indexOf(columns.find((c) => c.kind === 'partial'));
    const pts = [`${x(startIdx)},${yC(currentForecast?.cumulative ?? current.cumulative)}`,
      ...columns.map((c, i) => (c.kind === 'forecast' ? `${x(i)},${yC(c.cumulative)}` : null)).filter(Boolean)];
    svg += `<polyline points="${pts.join(' ')}" fill="none" stroke="#a855f7" stroke-width="2.5" stroke-dasharray="6 4"/>`;
  }
  svg += `<line x1="${L}" x2="${W - R}" y1="${T + plotH}" y2="${T + plotH}" stroke="#94a3b8"/>`;
  svg += `<text x="${L}" y="${H - 8}" font-size="11" fill="#64748b">Hardware added per year (left) · cumulative hardware in Thailand (right)</text>`;
  svg += '</svg>';
  chartEl.innerHTML = svg;
}

function renderTable(years, forecast) {
  const forecastByYear = new Map((forecast?.points || []).map((p) => [p.year, p]));
  let prev = null;
  const rows = years.map((y) => {
    const growth = prev && prev.added ? `${(((y.added - prev.added) / prev.added) * 100).toFixed(0)}%` : '-';
    const f = y.partial ? forecastByYear.get(y.year) : null;
    prev = y;
    return `<tr class="${y.partial || y.baseline ? 'partial-row' : ''}">
      <td>${y.year}${y.partial ? ' (so far)' : ''}${y.baseline ? ' (history start)' : ''}</td>
      <td>${fmtNum(y.added)}</td>
      <td>${fmtNum(y.viaHc)}</td>
      <td>${fmtNum(y.viaTransit)}</td>
      <td>${fmtNum(y.added - y.viaTransit - y.viaHc)}</td>
      <td>${y.partial ? '-' : growth}</td>
      <td>${fmtNum(y.cumulative)}</td>
      <td>${f ? `${fmtNum(f.added)} full-year forecast` : ''}</td>
    </tr>`;
  }).reverse();
  const future = (forecast?.points || []).filter((p) => p.year > years[years.length - 1].year).reverse().map((p) => `
    <tr class="forecast-row"><td>${p.year} (forecast)</td><td>${fmtNum(p.added)}</td><td>-</td><td>-</td><td>-</td><td>-</td><td>${fmtNum(p.cumulative)}</td><td></td></tr>`);
  tableEl.innerHTML = `
    <thead><tr><th>Year</th><th>Added</th><th>Via first HWC log (WS/CSP)</th><th>Via transit to TH</th><th>Via earliest log</th><th>Change vs prev. year</th><th>Cumulative</th><th></th></tr></thead>
    <tbody>${future.join('')}${rows.join('')}</tbody>`;
}

function render() {
  const d = lastData;
  if (!d) return;
  const { years, forecast } = d;
  const current = years.find((y) => y.partial);
  const next = forecast?.points.find((p) => p.year === d.currentYear + 1);
  const end = forecast?.points[forecast.points.length - 1];
  const dated = d.byMethod.hc_log + d.byMethod.transit + d.byMethod.earliest;

  statsEl.innerHTML = [
    statCard('Hardware in Thailand', fmtNum(d.total), `${fmtNum(dated)} with an entry date`),
    statCard('Entry via first HWC log (WS/CSP)', fmtNum(d.byMethod.hc_log), 'first HARDWARE CONTROL log by an HC operator'),
    statCard('Entry via transit log', fmtNum(d.byMethod.transit), 'first log after IN TRANSIT TO THAILAND'),
    statCard('Entry via earliest log', fmtNum(d.byMethod.earliest), 'no transit-to-Thailand log found'),
    statCard('Still in transit / no history', `${fmtNum(d.byMethod.in_transit)} / ${fmtNum(d.byMethod.no_history)}`, 'not counted in any year'),
    statCard('Never entered HWC (WS/CSP)', fmtNum(d.byMethod.never_hwc), 'no HARDWARE CONTROL log by a listed operator - not counted'),
    statCard(`${d.currentYear} so far`, fmtNum(current?.added || 0), d.currentYearPace !== null ? `on pace for about ${fmtNum(d.currentYearPace)} (${Math.round(d.yearElapsed * 100)}% of year elapsed)` : ''),
    statCard(`Forecast ${d.currentYear + 1}`, next ? `+${fmtNum(next.added)}` : '-', forecast ? `trend ${forecast.slope >= 0 ? '+' : ''}${fmtNum(forecast.slope)}/yr, fit ${forecast.fitFrom}-${forecast.fitTo}, R² ${forecast.r2.toFixed(2)}` : 'not enough complete years'),
    statCard(end ? `Forecast total end of ${end.year}` : 'Forecast total', end ? fmtNum(end.cumulative) : '-', end ? `from ${fmtNum(current?.cumulative || 0)} today` : ''),
  ].join('');

  if (!years.length) {
    chartEl.innerHTML = '<p class="muted">No dated hardware for these filters.</p>';
    tableEl.innerHTML = '';
    return;
  }
  renderChart(years, forecast);
  renderTable(years, forecast);
}

async function load() {
  try {
    lastData = await api(`/summary${filterQuery({ fitYears: document.getElementById('fitYears').value, horizon: document.getElementById('horizon').value })}`);
    const years = lastData.years.map((y) => y.year);
    const keep = fromYearSelect.value;
    fromYearSelect.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    const defaultFrom = Math.max(years[0] ?? 0, lastData.historyStartYear + 1);
    fromYearSelect.value = keep && years.includes(Number(keep)) ? keep : String(defaultFrom);
    render();
  } catch (err) {
    chartEl.innerHTML = `<p class="muted">Error: ${escapeHtml(err.message)}</p>`;
  }
}

document.querySelectorAll('[data-filter], #fitYears, #horizon').forEach((el) => el.addEventListener('change', load));
fromYearSelect.addEventListener('change', render);
initRefreshButton();
watchStore(load);
