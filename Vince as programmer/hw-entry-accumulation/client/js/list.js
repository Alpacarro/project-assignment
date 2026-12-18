const tbody = document.querySelector('#hwTable tbody');
const resultInfo = document.getElementById('resultInfo');
const pageInfo = document.getElementById('pageInfo');
const quickSearch = document.getElementById('quickSearch');
const pageSizeSelect = document.getElementById('pageSize');
const flaggedOnly = document.getElementById('flaggedOnly');

let page = 1;
let pages = 1;
let sort = 'entry';
let dir = 'desc';
let requestId = 0;

async function loadTable() {
  const id = ++requestId;
  const query = filterQuery({
    q: quickSearch.value.trim(), sort, dir, page, pageSize: pageSizeSelect.value, flagged: flaggedOnly.checked ? '1' : '',
  });
  try {
    const data = await api(`/hardware${query}`);
    if (id !== requestId) return; // a newer request superseded this one
    page = data.page;
    pages = data.pages;
    resultInfo.textContent = `${fmtNum(data.total)} hardware`;
    pageInfo.textContent = `Page ${page} of ${pages}`;
    tbody.innerHTML = data.rows.length
      ? data.rows.map((r) => `
        <tr class="hw-row${r.flagged ? ' flagged-row' : ''}" data-barcode="${escapeHtml(r.barcode)}">
          <td><button type="button" class="flag-btn${r.flagged ? ' on' : ''}" data-flag="${escapeHtml(r.barcode)}"
            title="${r.flagged ? `Flagged${r.flagNote ? `: ${escapeHtml(r.flagNote)}` : ''} - click to unflag` : 'Flag: entry date logic looks wrong'}"
            aria-label="${r.flagged ? 'Remove flag' : 'Flag hardware'}">${r.flagged ? '🚩' : '🏳'}</button></td>
          <td class="nowrap">${escapeHtml(r.barcode)}</td>
          <td>${escapeHtml(r.name)}</td>
          <td>${escapeHtml(r.hwType)}</td>
          <td><span class="platform-tab platform-${r.platform}"></span>${escapeHtml(r.tester)}</td>
          <td>${escapeHtml(r.wsFt)}</td>
          <td>${escapeHtml(r.stat)}</td>
          <td>${escapeHtml(r.location)}</td>
          <td class="nowrap">${caseCell(r)}</td>
          <td class="nowrap">${fmtEpoch(r.entry)}</td>
          <td title="${escapeHtml(r.hwcReason ?? '')}">${methodTag(r.method)}</td>
          <td>${r.logCount}</td>
        </tr>`).join('')
      : '<tr><td colspan="12" class="muted">No hardware matches these filters.</td></tr>';
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="12" class="muted">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function refreshFlagCount() {
  try {
    const f = await api('/filters');
    setFlagCount(f.flagCount, f.neverHwcCount);
  } catch {
    // The count badge is cosmetic; the table already reflects the change.
  }
}

function afterFlagChange() {
  loadTable();
  refreshFlagCount();
}

function reload() {
  page = 1;
  loadTable();
}

let searchTimer;
quickSearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(reload, 250);
});
document.querySelectorAll('[data-filter]').forEach((el) => el.addEventListener('change', reload));
flaggedOnly.addEventListener('change', reload);
pageSizeSelect.addEventListener('change', reload);
document.getElementById('clearBtn').addEventListener('click', () => {
  quickSearch.value = '';
  flaggedOnly.checked = false;
  document.querySelectorAll('[data-filter]').forEach((el) => { el.value = ''; });
  reload();
});
document.getElementById('prevBtn').addEventListener('click', () => { if (page > 1) { page -= 1; loadTable(); } });
document.getElementById('nextBtn').addEventListener('click', () => { if (page < pages) { page += 1; loadTable(); } });

document.querySelectorAll('#hwTable th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    dir = sort === key && dir === 'asc' ? 'desc' : sort === key ? 'asc' : (key === 'entry' || key === 'logCount' ? 'desc' : 'asc');
    sort = key;
    document.querySelectorAll('#hwTable th[data-sort]').forEach((h) => h.removeAttribute('data-dir'));
    th.dataset.dir = dir;
    reload();
  });
});

tbody.addEventListener('click', async (e) => {
  const flagBtn = e.target.closest('button[data-flag]');
  if (flagBtn) {
    const barcode = flagBtn.dataset.flag;
    const on = flagBtn.classList.contains('on');
    if (on && !confirm(`Remove the flag (and its note) from ${barcode}?`)) return;
    flagBtn.disabled = true;
    try {
      await apiSend(on ? 'DELETE' : 'PUT', `/flags/${encodeURIComponent(barcode)}`, on ? undefined : { note: '' });
      afterFlagChange();
    } catch (err) {
      alert(`Could not update flag: ${err.message}`);
      flagBtn.disabled = false;
    }
    return;
  }
  const row = e.target.closest('tr.hw-row');
  if (row) historyDialog.open(row.dataset.barcode, afterFlagChange);
});

initRefreshButton();
watchStore(loadTable);
