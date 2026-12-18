const tbody = document.querySelector('#opTable tbody');
const search = document.getElementById('opSearch');
const locFilter = document.getElementById('locFilter');
const typeFilter = document.getElementById('typeFilter');
const editBtn = document.getElementById('editBtn');
const editBar = document.getElementById('editBar');
const bulkBtn = document.getElementById('bulkBtn');
const selPage = document.getElementById('selPage');

let data = null;
let view = 'active';
let editing = false;
let sort = 'last';
let dir = 'desc';
const selected = new Set();
let lastRows = [];

function locationCell(o) {
  if (!o.location) return '<td class="muted">—</td>';
  const tip = (o.locations || []).map((l) => `${l.name}: ${fmtNum(l.logs)}`).join('\n')
    + (o.locationCount > (o.locations || []).length ? `\n… ${fmtNum(o.locationCount - o.locations.length)} more` : '');
  const extra = o.locationCount > 1 ? ` <span class="muted">${o.locationShare}% · +${fmtNum(o.locationCount - 1)}</span>` : '';
  return `<td class="nowrap" title="${escapeHtml(tip)}">${escapeHtml(o.location)}${extra}</td>`;
}

// Cheap selection refresh: touches only counters, not the table body.
function updateSelectionUi() {
  document.getElementById('selCount').textContent = `${selected.size} selected`;
  bulkBtn.disabled = !selected.size;
  document.getElementById('includeBtn').disabled = !selected.size;
  document.getElementById('excludeBtn').disabled = !selected.size;
  selPage.checked = lastRows.length > 0 && selected.size >= lastRows.length && lastRows.every((r) => selected.has(r.name));
}

function syncRowChecks() {
  for (const tr of tbody.rows) {
    const on = selected.has(tr.dataset.name);
    tr.classList.toggle('selected-row', on);
    const cb = tr.querySelector('.row-sel');
    if (cb) cb.checked = on;
  }
  updateSelectionUi();
}

function setOptions(select, counts, allLabel, blankLabel) {
  const current = select.value;
  const opts = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const html = `<option value="*">${allLabel}</option>` + opts
    .map(([v, n]) => `<option value="${escapeHtml(v)}">${escapeHtml(v || blankLabel)} (${fmtNum(n)})</option>`).join('');
  if (html !== select.dataset.html) {
    select.innerHTML = html;
    select.dataset.html = html;
    select.value = current === '*' || counts.has(current) ? current : '*';
  }
}

// Operators in the current tab; with a WS/FT type chosen, each row carries that type's own stats.
function viewOps() {
  const inView = data.operators.filter((o) => (view === 'hidden') === o.hidden);
  const typeCounts = new Map();
  for (const o of inView) for (const t of Object.keys(o.types || {})) typeCounts.set(t, (typeCounts.get(t) || 0) + 1);
  setOptions(typeFilter, typeCounts, 'All WS/FT', '(blank)');
  const type = typeFilter.value;
  if (type === '*') return inView;
  return inView.filter((o) => o.types?.[type]).map((o) => ({ ...o.types[type], name: o.name, hidden: o.hidden, inHcList: o.inHcList, included: o.included }));
}

function shownRows() {
  if (!data) return [];
  const ops = viewOps();
  const locCounts = new Map();
  for (const o of ops) locCounts.set(o.location ?? '', (locCounts.get(o.location ?? '') || 0) + 1);
  setOptions(locFilter, locCounts, 'All locations', '(none)');
  const q = search.value.trim().toUpperCase();
  const loc = locFilter.value;
  const rows = ops.filter((o) => (!q || o.name.toUpperCase().includes(q))
    && (loc === '*' || (o.location ?? '') === loc));
  const k = dir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => {
    const av = a[sort];
    const bv = b[sort];
    if (av == null) return bv == null ? 0 : 1;
    if (bv == null) return -1;
    return (typeof av === 'string' ? av.localeCompare(bv) : av - bv) * k;
  });
}

function render() {
  if (!data) return;
  const rows = shownRows();
  lastRows = rows;
  const hiddenTotal = data.operators.filter((o) => o.hidden).length;
  document.getElementById('hiddenCount').textContent = hiddenTotal ? `(${hiddenTotal})` : '';
  document.getElementById('opSummary').textContent = data.builtAt
    ? `${fmtNum(rows.length)} ${rows.length === 1 ? 'name' : 'names'}`
    : 'Not built yet';

  const showSel = editing;
  const showAct = editing || view === 'hidden';
  document.querySelector('th.sel-col').hidden = !showSel;
  document.querySelector('th.act-col').hidden = !showAct;
  editBar.hidden = !editing;
  document.getElementById('opTable').classList.toggle('editing', editing);
  editBtn.textContent = editing ? '✔ Done' : '✏️ Edit';
  bulkBtn.textContent = view === 'hidden' ? `Restore selected` : 'Delete selected';
  bulkBtn.className = view === 'hidden' ? 'action-btn' : 'danger-btn';
  const shownNames = new Set(rows.map((r) => r.name));
  for (const name of [...selected]) if (!shownNames.has(name)) selected.delete(name);
  updateSelectionUi();

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="muted">${view === 'hidden' ? 'No deleted names.' : data.builtAt ? 'No names match.' : 'The list is being built...'}</td></tr>`;
    return;
  }
  tbody.innerHTML = rows.map((o) => `
    <tr data-name="${escapeHtml(o.name)}" class="${selected.has(o.name) ? 'selected-row' : ''}">
      ${showSel ? `<td><input type="checkbox" class="row-sel" ${selected.has(o.name) ? 'checked' : ''} aria-label="Select ${escapeHtml(o.name)}" /></td>` : ''}
      <td>${escapeHtml(o.name)}${o.inHcList ? `<span class="hc-tag" title="In the WS hardware-control list: their HARDWARE CONTROL logs count as WS HWC entry${o.included ? ' (added by hand)' : ''}">HC list${o.included ? ' · added' : ''}</span>` : ''}</td>
      ${locationCell(o)}
      <td class="num">${fmtNum(o.logs)}</td>
      <td class="num">${fmtNum(o.hardware)}</td>
      <td class="nowrap">${fmtEpoch(o.first)}</td>
      <td class="nowrap">${fmtEpoch(o.last)}</td>
      ${showAct ? `<td>${view === 'hidden'
        ? '<button type="button" class="secondary-btn" data-act="restore">Restore</button>'
        : '<button type="button" class="row-del" data-act="delete" title="Delete this name" aria-label="Delete">🗑</button>'}</td>` : ''}
    </tr>`).join('');
}

async function setIncluded(names, include) {
  try {
    await apiSend('POST', '/operators/include', { names, include });
    await load();
    api('/filters').then((f) => setFlagCount(f.flagCount, f.neverHwcCount)).catch(() => {});
  } catch (err) {
    alert(`Could not update: ${err.message}`);
  }
}

async function setHidden(names, hide) {
  if (hide && !confirm(names.length === 1 ? `Delete "${names[0]}" from the list?` : `Delete ${names.length} names from the list?`)) return;
  try {
    await apiSend('POST', '/operators/hide', { names, hide });
    names.forEach((n) => selected.delete(n));
    await load();
  } catch (err) {
    alert(`Could not update: ${err.message}`);
  }
}

let pollTimer = null;
async function load() {
  try {
    data = await api('/operators');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="8" class="muted">Error: ${escapeHtml(err.message)}</td></tr>`;
    return;
  }
  const bar = document.getElementById('opProgress');
  bar.hidden = !data.building;
  if (data.building && data.progress) {
    document.getElementById('opProgressFill').style.width = `${data.progress.percent}%`;
    document.getElementById('opProgressText').textContent =
      `Reading operator names from history: ${fmtNum(data.progress.scanned)} of ${fmtNum(data.progress.total)} hardware (${data.progress.percent}%)`;
  }
  render();
  clearTimeout(pollTimer);
  if (data.building || !data.builtAt) pollTimer = setTimeout(load, 2000);
}

let searchTimer = null;
search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(render, 150); });
locFilter.addEventListener('change', render);
typeFilter.addEventListener('change', render);
editBtn.addEventListener('click', () => { editing = !editing; selected.clear(); render(); });
document.querySelectorAll('#viewTabs button').forEach((btn) => btn.addEventListener('click', () => {
  view = btn.dataset.view;
  document.querySelectorAll('#viewTabs button').forEach((b) => b.classList.toggle('active', b === btn));
  selected.clear();
  render();
}));
document.querySelectorAll('#opTable th[data-sort]').forEach((th) => th.addEventListener('click', () => {
  const key = th.dataset.sort;
  dir = sort === key ? (dir === 'asc' ? 'desc' : 'asc') : key === 'name' || key === 'location' ? 'asc' : 'desc';
  sort = key;
  document.querySelectorAll('#opTable th[data-sort]').forEach((h) => h.removeAttribute('data-dir'));
  th.dataset.dir = dir;
  render();
}));
selPage.addEventListener('change', () => {
  for (const r of lastRows) selPage.checked ? selected.add(r.name) : selected.delete(r.name);
  syncRowChecks();
});
document.getElementById('selAllBtn').addEventListener('click', () => { lastRows.forEach((r) => selected.add(r.name)); syncRowChecks(); });
document.getElementById('selNoneBtn').addEventListener('click', () => { selected.clear(); syncRowChecks(); });
bulkBtn.addEventListener('click', () => setHidden([...selected], view !== 'hidden'));
document.getElementById('includeBtn').addEventListener('click', () => setIncluded([...selected], true));
document.getElementById('excludeBtn').addEventListener('click', () => setIncluded([...selected], false));
tbody.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-name]');
  const name = tr?.dataset.name;
  if (!name) return;
  const act = e.target.closest('button[data-act]')?.dataset.act;
  if (act) return setHidden([name], act === 'delete');
  if (!editing) return;
  const cb = tr.querySelector('.row-sel');
  if (!cb) return;
  // Clicking the row (not the checkbox itself) toggles the checkbox; skip if the user was selecting text.
  if (e.target !== cb) {
    if (window.getSelection().toString()) return;
    cb.checked = !cb.checked;
  }
  cb.checked ? selected.add(name) : selected.delete(name);
  tr.classList.toggle('selected-row', cb.checked);
  updateSelectionUi();
});
load();
api('/filters').then((f) => setFlagCount(f.flagCount, f.neverHwcCount)).catch(() => {});
