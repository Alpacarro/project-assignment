const tbody = document.querySelector('#nhTable tbody');
const search = document.getElementById('nhSearch');
let data = null;
let kind = 'all';
const open = new Set();

const KIND_LABELS = {
  outside_list: 'Operator not in list',
  no_hc_log: 'No HARDWARE CONTROL log',
};

function card(label, value, note = '') {
  return `<div class="stat-card"><span class="stat-label">${label}</span><span class="stat-value">${value}</span><span class="stat-note">${note}</span></div>`;
}

function yearsText(years) {
  const top = Object.entries(years).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const rest = Object.keys(years).length - top.length;
  return top.map(([y, n]) => `${y === 'none' ? 'no date' : y}: ${fmtNum(n)}`).join(' · ') + (rest > 0 ? ` · +${rest} more` : '');
}

function detailCell(g) {
  if (g.kind === 'no_hc_log') return '<span class="muted">Never logged at any HARDWARE CONTROL location</span>';
  const o = g.operator;
  if (!o?.known) return '<span class="muted">Name not in the operator list</span>';
  const loc = o.wsLocation ? `${escapeHtml(o.wsLocation)}${o.wsShare !== null ? ` (${o.wsShare}%)` : ''}` : 'none';
  return `${o.hidden ? '<b>Deleted</b> on the Operators tab · ' : ''}WS main location ${loc}`;
}

function actionCell(g) {
  if (g.kind !== 'outside_list') return '';
  return `<button type="button" class="action-btn" data-include="${escapeHtml(g.key)}"
    title="Add this name to the WS hardware-control list so its HARDWARE CONTROL logs count">Add to list</button>`;
}

function hardwareRows(g) {
  return `
    <tr class="af-detail"><td></td><td colspan="6">
      <table class="log-table">
        <thead><tr><th>Barcode</th><th>Name</th><th>Hardware Type</th><th>Tester</th><th>Current location</th>
          <th>First seen (old rule)</th>${g.kind === 'outside_list' ? '<th>Operators at HARDWARE CONTROL</th>' : ''}</tr></thead>
        <tbody>${g.hardware.map((h) => `
          <tr class="hw-row" data-barcode="${escapeHtml(h.barcode)}">
            <td class="nowrap">${h.flagged ? '🚩 ' : ''}${escapeHtml(h.barcode)}</td>
            <td>${escapeHtml(h.name)}</td>
            <td>${escapeHtml(h.hwType)}</td>
            <td><span class="platform-tab platform-${h.platform}"></span>${escapeHtml(h.tester)}</td>
            <td>${escapeHtml(h.location)}</td>
            <td class="nowrap">${fmtEpoch(h.firstSeen)}</td>
            ${g.kind === 'outside_list' ? `<td>${escapeHtml((h.hcOperators || []).join(', '))}</td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table>
    </td></tr>`;
}

function render() {
  if (!data) return;
  const q = search.value.trim().toUpperCase();
  const groups = data.groups.filter((g) => (kind === 'all' || g.kind === kind) &&
    (!q || String(g.key).toUpperCase().includes(q) || g.hardware.some((h) => h.barcode.includes(q))));

  const byKind = (k) => data.groups.filter((g) => g.kind === k);
  const sum = (gs) => gs.reduce((n, g) => n + g.count, 0);
  const outside = byKind('outside_list');
  const noHc = byKind('no_hc_log');
  document.getElementById('nhStats').innerHTML = [
    card('Never entered HWC (WS/CSP)', fmtNum(sum(data.groups)), 'not counted as entered'),
    card('Operator not in list', fmtNum(sum(outside)), `${fmtNum(outside.length)} operators`),
    card('No HARDWARE CONTROL log', fmtNum(sum(noHc)), `${fmtNum(noHc.length)} first-log locations`),
    card('WS hardware-control names', fmtNum(data.hcNameCount), 'currently counted'),
  ].join('');
  document.getElementById('nhSummary').textContent = `${fmtNum(groups.length)} groups · ${fmtNum(sum(groups))} hardware`;

  tbody.innerHTML = groups.length ? groups.map((g) => `
    <tr class="af-group" data-id="${escapeHtml(g.id)}">
      <td class="af-toggle">${open.has(g.id) ? '▾' : '▸'}</td>
      <td class="nowrap"><span class="af-kind af-${g.kind}">${KIND_LABELS[g.kind]}</span></td>
      <td><b>${escapeHtml(g.key)}</b></td>
      <td>${detailCell(g)}</td>
      <td class="num">${fmtNum(g.count)}</td>
      <td class="muted">${yearsText(g.years)}</td>
      <td>${actionCell(g)}</td>
    </tr>${open.has(g.id) ? hardwareRows(g) : ''}`).join('')
    : `<tr><td colspan="7" class="muted">${data.groups.length ? 'No groups match.' : 'Every WS/CSP hardware has an entry log.'}</td></tr>`;
}

async function load() {
  try {
    data = await api('/never-hwc');
    render();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

let searchTimer = null;
search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(render, 150); });
document.querySelectorAll('#nhKinds button').forEach((btn) => btn.addEventListener('click', () => {
  kind = btn.dataset.kind;
  document.querySelectorAll('#nhKinds button').forEach((b) => b.classList.toggle('active', b === btn));
  render();
}));

tbody.addEventListener('click', async (e) => {
  const include = e.target.closest('button[data-include]');
  if (include) {
    const name = include.dataset.include;
    if (!confirm(`Add "${name}" to the WS hardware-control list?\nTheir HARDWARE CONTROL logs will then count as HWC entry.`)) return;
    include.disabled = true;
    try {
      await apiSend('POST', '/operators/include', { names: [name], include: true });
      await load();
      api('/filters').then((f) => setFlagCount(f.flagCount, f.neverHwcCount)).catch(() => {});
    } catch (err) {
      alert(`Could not add: ${err.message}`);
      include.disabled = false;
    }
    return;
  }
  const hw = e.target.closest('tr.hw-row');
  if (hw) return historyDialog.open(hw.dataset.barcode, load);
  const group = e.target.closest('tr.af-group');
  if (group) {
    const id = group.dataset.id;
    open.has(id) ? open.delete(id) : open.add(id);
    render();
  }
});

watchStore(load);
