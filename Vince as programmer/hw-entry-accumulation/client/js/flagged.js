const tbody = document.querySelector('#flagTable tbody');
const summary = document.getElementById('flagSummary');
const search = document.getElementById('flagSearch');
let flagList = [];

function render() {
  const q = search.value.trim().toUpperCase();
  const rows = flagList.filter((f) => !q || f.barcode.includes(q) ||
    (f.record?.name ?? '').toUpperCase().includes(q) || f.note.toUpperCase().includes(q));
  const changed = flagList.filter((f) => f.changed).length;
  summary.textContent = `${flagList.length} flagged${changed ? ` · ${changed} changed since flagged` : ''}`;
  setFlagCount(flagList.length);

  tbody.innerHTML = rows.length ? rows.map((f) => {
    const r = f.record;
    const snap = f.snapshot;
    const changedNote = f.changed && snap
      ? `<div class="changed-note" title="Was ${fmtEpoch(snap.entry)} (${METHOD_LABELS[snap.method] || snap.method}) when flagged">Changed</div>` : '';
    return `
      <tr class="hw-row" data-barcode="${escapeHtml(f.barcode)}">
        <td class="nowrap">${escapeHtml(f.barcode)}</td>
        <td>${r ? escapeHtml(r.name) : '<span class="muted">No longer in Thailand inventory</span>'}</td>
        <td>${escapeHtml(r?.hwType)}</td>
        <td>${r ? `<span class="platform-tab platform-${r.platform}"></span>${escapeHtml(r.tester)}` : ''}</td>
        <td class="nowrap">${r ? caseCell(r) : ''}</td>
        <td class="nowrap">${r ? fmtEpoch(r.entry) : '-'}${changedNote}</td>
        <td>${r ? methodTag(r.method) : ''}</td>
        <td class="note-cell">${f.note ? escapeHtml(f.note) : '<span class="muted">-</span>'}</td>
        <td class="nowrap">${fmtEpoch(Date.parse(f.flaggedAt) / 1000)}</td>
        <td><button type="button" class="secondary-btn" data-unflag="${escapeHtml(f.barcode)}">Remove</button></td>
      </tr>`;
  }).join('') : `<tr><td colspan="10" class="muted">${flagList.length ? 'No flagged hardware matches the search.' : 'Nothing flagged yet. Use the 🏳 button on the Hardware tab or in a hardware\'s history dialog.'}</td></tr>`;
}

async function load() {
  try {
    flagList = await api('/flags');
    render();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="10" class="muted">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

search.addEventListener('input', render);
tbody.addEventListener('click', async (e) => {
  const unflag = e.target.closest('button[data-unflag]');
  if (unflag) {
    const barcode = unflag.dataset.unflag;
    if (!confirm(`Remove the flag (and its note) from ${barcode}?`)) return;
    try {
      await apiSend('DELETE', `/flags/${encodeURIComponent(barcode)}`);
      load();
    } catch (err) {
      alert(`Could not remove flag: ${err.message}`);
    }
    return;
  }
  const row = e.target.closest('tr.hw-row');
  if (row) historyDialog.open(row.dataset.barcode, load);
});

watchStore(load);
