const minRetrievalCountInput = document.getElementById('minRetrievalCount');
const rankFromInput = document.getElementById('rankFrom');
const rankToInput = document.getElementById('rankTo');
const previewBtn = document.getElementById('previewBtn');
const exportBtn = document.getElementById('exportBtn');
const previewContainer = document.getElementById('previewContainer');
const previewBody = document.getElementById('previewBody');
const previewCount = document.getElementById('previewCount');

// The FT site can switch the growth/legacy split off; the WS site always shows it.
const SHOW_PLATFORM = typeof PLATFORM_SPLIT_ENABLED === 'undefined' || PLATFORM_SPLIT_ENABLED;

let currentPreviewData = [];
// Location filter in force when the preview ran, written into the CSV.
let currentPreviewLocation = '';

const locationFilter = createTxLocationFilter(document.getElementById('txLocationFilter'));

async function apiPostJson(path, body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Request failed (${res.status})`);
  }
  return res.json();
}

function platformSuffix(tester) {
  if (!SHOW_PLATFORM) return '';
  return ` <span class="muted">— ${platformOf(tester) === 'growth' ? 'Growth' : 'Legacy'}</span>`;
}

/* ------------------------------------------------------------------ tester picker */

const testerBox = document.getElementById('testerBox');
const testerChips = document.getElementById('testerChips');
const testerInput = document.getElementById('testerInput');
const testerMenu = document.getElementById('testerMenu');
const testerClear = document.getElementById('testerClear');

let allTesters = [];
const selectedTesters = new Set();
let testerShown = [];
let testerActive = -1;

function renderTesterChips() {
  testerChips.innerHTML = [...selectedTesters]
    .map((t) => `<span class="chip">${testerTag(t)}<button type="button" class="chip-remove" data-tester="${escapeHtml(t)}" aria-label="Remove ${escapeHtml(t)}">×</button></span>`)
    .join('');
  testerInput.placeholder = selectedTesters.size ? 'Type to add another tester…' : 'All testers — type to search…';
  testerClear.hidden = selectedTesters.size === 0;
}

function renderTesterMenu() {
  const q = testerInput.value.trim().toUpperCase();
  testerShown = allTesters.filter((t) => t.toUpperCase().includes(q));
  if (testerActive >= testerShown.length) testerActive = testerShown.length - 1;
  const head = `<li class="combo-head">${testerShown.length} of ${allTesters.length} testers · ${selectedTesters.size} selected</li>`;
  const items = testerShown
    .map((t, i) => {
      const sel = selectedTesters.has(t);
      return `<li role="option" aria-selected="${sel}" class="combo-option${sel ? ' selected' : ''}${i === testerActive ? ' active' : ''}" data-index="${i}">
        <span class="combo-check">${sel ? '✓' : ''}</span><span>${testerTag(t)}${platformSuffix(t)}</span></li>`;
    })
    .join('');
  testerMenu.innerHTML = head + (items || '<li class="combo-empty">No tester matches.</li>');
  testerMenu.querySelector('.combo-option.active')?.scrollIntoView({ block: 'nearest' });
}

function openTesterMenu() {
  testerMenu.hidden = false;
  testerBox.setAttribute('aria-expanded', 'true');
  renderTesterMenu();
}

function closeTesterMenu() {
  testerMenu.hidden = true;
  testerBox.setAttribute('aria-expanded', 'false');
  testerActive = -1;
}

function toggleTester(t) {
  if (selectedTesters.has(t)) selectedTesters.delete(t);
  else selectedTesters.add(t);
  testerInput.value = '';
  testerActive = -1;
  renderTesterChips();
  renderTesterMenu();
}

async function loadTesters() {
  try {
    const filters = await apiGetCached('/filters');
    allTesters = filters.testers;
    if (!testerMenu.hidden) renderTesterMenu();
  } catch (err) {
    console.error('Failed to load testers', err);
  }
}

testerBox.addEventListener('click', (e) => {
  const remove = e.target.closest('.chip-remove');
  if (remove) {
    selectedTesters.delete(remove.dataset.tester);
    renderTesterChips();
    if (!testerMenu.hidden) renderTesterMenu();
    return;
  }
  testerInput.focus();
  openTesterMenu();
});
testerInput.addEventListener('focus', openTesterMenu);
testerInput.addEventListener('input', () => {
  testerActive = testerInput.value.trim() ? 0 : -1;
  openTesterMenu();
});
testerInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (testerMenu.hidden) openTesterMenu();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    testerActive = Math.max(0, Math.min(testerShown.length - 1, testerActive + step));
    renderTesterMenu();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (testerActive >= 0 && testerShown[testerActive]) toggleTester(testerShown[testerActive]);
  } else if (e.key === 'Escape') {
    closeTesterMenu();
  } else if (e.key === 'Backspace' && !testerInput.value && selectedTesters.size) {
    selectedTesters.delete([...selectedTesters].pop());
    renderTesterChips();
    renderTesterMenu();
  }
});
// mousedown (not click) so the input keeps focus and the list stays open for more picks.
testerMenu.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const opt = e.target.closest('.combo-option');
  if (opt) toggleTester(testerShown[Number(opt.dataset.index)]);
});
testerClear.addEventListener('click', () => {
  selectedTesters.clear();
  renderTesterChips();
  if (!testerMenu.hidden) renderTesterMenu();
});

/* ------------------------------------------------------------------ hardware picker */

const hwPicker = document.getElementById('hwPicker');
const hwInput = document.getElementById('hwInput');
const hwMenu = document.getElementById('hwMenu');
const hwMessage = document.getElementById('hwMessage');
const hwTableWrap = document.getElementById('hwTableWrap');
const hwTableBody = document.getElementById('hwTableBody');
const hwCount = document.getElementById('hwCount');
const hwClear = document.getElementById('hwClear');

const selectedHardware = new Map(); // BARCODE (upper case) -> hardware row
let hwResults = [];
let hwActive = -1;
let hwTimer = null;
let hwSearchSeq = 0;

const hwKey = (barcode) => String(barcode ?? '').trim().toUpperCase();

function setHwMessage(html, isError = false) {
  hwMessage.innerHTML = html;
  hwMessage.classList.toggle('error', isError);
  hwMessage.hidden = !html;
}

function renderHwTable() {
  const rows = [...selectedHardware.values()];
  hwCount.textContent = rows.length;
  hwTableWrap.hidden = rows.length === 0;
  hwClear.hidden = rows.length === 0;
  hwTableBody.innerHTML = rows
    .map(
      (hw, i) => `<tr>
        <td>${i + 1}</td>
        <td>${escapeHtml(hw.BARCODE)}</td>
        <td>${escapeHtml(hw.NAME)}</td>
        <td>${escapeHtml(hw.HW_TYPE)}</td>
        <td>${testerTag(hw.TESTER, hw.platform)}</td>
        <td>${escapeHtml(hw.STAT)}</td>
        <td>${escapeHtml(hw.LOCATION)}</td>
        <td><button type="button" class="row-remove" data-barcode="${escapeHtml(hwKey(hw.BARCODE))}" aria-label="Remove ${escapeHtml(hw.BARCODE)}">×</button></td>
      </tr>`,
    )
    .join('');
}

function addHardware(rows) {
  let added = 0;
  for (const hw of rows) {
    const key = hwKey(hw.BARCODE);
    if (!key || selectedHardware.has(key)) continue;
    selectedHardware.set(key, hw);
    added++;
  }
  renderHwTable();
  return added;
}

function closeHwMenu() {
  hwMenu.hidden = true;
  hwPicker.setAttribute('aria-expanded', 'false');
  hwActive = -1;
}

function renderHwMenu(content) {
  hwMenu.hidden = false;
  hwPicker.setAttribute('aria-expanded', 'true');
  if (content !== undefined) {
    hwMenu.innerHTML = content;
    return;
  }
  if (!hwResults.length) {
    hwMenu.innerHTML = '<li class="combo-empty">No hardware matches. Press Enter to look the text up as barcodes.</li>';
    return;
  }
  hwMenu.innerHTML =
    `<li class="combo-head">${hwResults.length}${hwResults.length === 50 ? '+' : ''} match(es) · click or press Enter to add</li>` +
    hwResults
      .map((hw, i) => {
        const added = selectedHardware.has(hwKey(hw.BARCODE));
        return `<li role="option" aria-selected="${added}" class="combo-option hw-option${added ? ' selected' : ''}${i === hwActive ? ' active' : ''}" data-index="${i}">
          <span class="combo-check">${added ? '✓' : ''}</span>
          <span class="hw-option-main"><strong>${escapeHtml(hw.BARCODE)}</strong> ${escapeHtml(hw.NAME)}
            <span class="muted hw-option-sub">${escapeHtml(hw.HW_TYPE)} · ${escapeHtml(hw.TESTER)} · ${escapeHtml(hw.STAT)}</span></span>
          ${added ? '<span class="muted">added</span>' : ''}</li>`;
      })
      .join('');
  hwMenu.querySelector('.combo-option.active')?.scrollIntoView({ block: 'nearest' });
}

// Barcode matches first (exact, then prefix, then contains), then name/type/tester matches.
function rankResults(rows, q) {
  const Q = q.toUpperCase();
  const score = (hw) => {
    const b = hwKey(hw.BARCODE);
    if (b === Q) return 0;
    if (b.startsWith(Q)) return 1;
    if (b.includes(Q)) return 2;
    return 3;
  };
  return rows
    .map((hw) => ({ hw, s: score(hw) }))
    .sort((a, b) => a.s - b.s || hwKey(a.hw.BARCODE).localeCompare(hwKey(b.hw.BARCODE)))
    .map((x) => x.hw);
}

async function searchHardware(q) {
  const seq = ++hwSearchSeq;
  renderHwMenu('<li class="combo-empty">Searching…</li>');
  try {
    const { data } = await apiGet(`/search?q=${encodeURIComponent(q)}`);
    if (seq !== hwSearchSeq) return;
    hwResults = rankResults(data, q);
    hwActive = hwResults.length ? 0 : -1;
    renderHwMenu();
  } catch (err) {
    if (seq === hwSearchSeq) renderHwMenu(`<li class="combo-empty">Search failed: ${escapeHtml(err.message)}</li>`);
  }
}

function pickHwResult(i) {
  const hw = hwResults[i];
  if (!hw) return;
  if (addHardware([hw])) setHwMessage('');
  else setHwMessage(`${escapeHtml(hw.BARCODE)} is already in the list.`);
  hwInput.value = '';
  hwSearchSeq++;
  closeHwMenu();
  hwInput.focus();
}

const splitBarcodes = (text) => [...new Set(String(text).split(/[\s,;]+/).map(hwKey).filter(Boolean))];

// Looks up a typed or pasted list of barcodes in one request and adds every match.
async function addBarcodeList(text) {
  const barcodes = splitBarcodes(text);
  if (!barcodes.length) return;
  clearTimeout(hwTimer);
  hwSearchSeq++;
  closeHwMenu();
  setHwMessage(`Looking up ${barcodes.length} barcode(s)…`);
  try {
    const { data } = await apiPostJson('/lookup', { barcodes });
    const found = new Set(data.map((hw) => hwKey(hw.BARCODE)));
    const already = barcodes.filter((b) => found.has(b) && selectedHardware.has(b)).length;
    const added = addHardware(data);
    const missing = barcodes.filter((b) => !found.has(b));
    const parts = [`Added ${added} hardware.`];
    if (already) parts.push(`${already} already in the list.`);
    if (missing.length) {
      const shown = missing.slice(0, 20).map(escapeHtml).join(', ');
      parts.push(`<strong>Not found (${missing.length}):</strong> ${shown}${missing.length > 20 ? ', …' : ''}`);
    }
    setHwMessage(parts.join(' '), missing.length > 0);
    hwInput.value = '';
  } catch (err) {
    setHwMessage(`Lookup failed: ${escapeHtml(err.message)}`, true);
  }
}

hwInput.addEventListener('input', () => {
  clearTimeout(hwTimer);
  const q = hwInput.value.trim();
  if (q.length < 2 || /[\s,;]/.test(q)) {
    hwSearchSeq++;
    closeHwMenu();
    return;
  }
  hwTimer = setTimeout(() => searchHardware(q), 250);
});
hwInput.addEventListener('keydown', (e) => {
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !hwMenu.hidden && hwResults.length) {
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    hwActive = Math.max(0, Math.min(hwResults.length - 1, hwActive + step));
    renderHwMenu();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (!hwMenu.hidden && hwActive >= 0 && hwResults[hwActive]) pickHwResult(hwActive);
    else addBarcodeList(hwInput.value);
  } else if (e.key === 'Escape') {
    closeHwMenu();
  }
});
hwInput.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text') ?? '';
  if (splitBarcodes(text).length > 1) {
    e.preventDefault();
    addBarcodeList(text);
  }
});
hwMenu.addEventListener('mousedown', (e) => {
  e.preventDefault();
  const opt = e.target.closest('.combo-option');
  if (opt) pickHwResult(Number(opt.dataset.index));
});
hwTableBody.addEventListener('click', (e) => {
  const btn = e.target.closest('.row-remove');
  if (!btn) return;
  selectedHardware.delete(btn.dataset.barcode);
  renderHwTable();
});
hwClear.addEventListener('click', () => {
  selectedHardware.clear();
  setHwMessage('');
  renderHwTable();
});

document.addEventListener('mousedown', (e) => {
  if (!testerBox.parentElement.contains(e.target)) closeTesterMenu();
  if (!hwPicker.contains(e.target)) closeHwMenu();
});

/* ------------------------------------------------------------------ preview / export */

function buildExportQuery() {
  const query = new URLSearchParams();

  const platforms = [
    document.getElementById('platformGrowth').checked ? 'growth' : null,
    document.getElementById('platformLegacy').checked ? 'legacy' : null,
  ].filter(Boolean);
  if (platforms.length > 0) {
    query.set('platform', platforms.join(','));
  }

  if (selectedTesters.size > 0) {
    query.set('testers', [...selectedTesters].join(','));
  }

  if (selectedHardware.size > 0) {
    query.set('specific', [...selectedHardware.keys()].join(','));
  }

  locationFilter.applyParams(query);

  const minCount = minRetrievalCountInput.value.trim();
  if (minCount && parseInt(minCount, 10) > 0) {
    query.set('minRetrievalCount', minCount);
  }

  const rankFrom = rankFromInput.value.trim();
  if (rankFrom && parseInt(rankFrom, 10) > 0) {
    query.set('rankFrom', rankFrom);
  }
  const rankTo = rankToInput.value.trim();
  if (rankTo) {
    query.set('rankTo', rankTo);
  }

  return query.toString();
}

async function previewData() {
  try {
    previewBtn.disabled = true;
    previewBtn.textContent = 'Loading...';

    const queryStr = buildExportQuery();
    const { hardware, total } = await apiGet(`/export/data?${queryStr}`);

    currentPreviewData = hardware;
    currentPreviewLocation = locationFilter.describe();
    previewCount.textContent = total;

    const rows = hardware.slice(0, 100).map((hw) => `
      <tr>
        <td>${escapeHtml(hw.BARCODE)}</td>
        <td>${escapeHtml(hw.NAME)}</td>
        <td>${escapeHtml(hw.HW_TYPE)}</td>
        <td>${testerTag(hw.TESTER, hw.platform)}</td>
        <td>${hw.retrievals.all_time}</td>
      </tr>
    `).join('');

    previewBody.innerHTML = rows || '<tr><td colspan="5">No results match your filters.</td></tr>';
    previewContainer.style.display = 'block';
  } catch (err) {
    alert('Preview failed: ' + err.message);
  } finally {
    previewBtn.disabled = false;
    previewBtn.textContent = 'Preview';
  }
}

function downloadCSV(data, filename) {
  const csv = convertToCSV(data);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function convertToCSV(data) {
  const withLocation = currentPreviewLocation !== '';
  const headers = [
    'Barcode',
    'Name',
    'Hardware Type',
    'Tester',
    ...(SHOW_PLATFORM ? ['Platform'] : []),
    'Status',
    'Location',
    'Retrievals (Last Month)',
    'Retrievals (Last Year)',
    'Retrievals (Last 3 Years)',
    'Retrievals (Last 5 Years)',
    'Retrievals (All Time)',
    ...(withLocation ? ['Retrievals Counted To Location'] : []),
  ];

  const rows = data.map((hw) => [
    hw.BARCODE,
    hw.NAME,
    hw.HW_TYPE,
    hw.TESTER,
    ...(SHOW_PLATFORM ? [(hw.platform || platformOf(hw.TESTER)) === 'growth' ? 'Growth' : 'Legacy'] : []),
    hw.STAT,
    hw.LOCATION,
    hw.retrievals.last_month,
    hw.retrievals.last_year,
    hw.retrievals.last_3_years,
    hw.retrievals.last_5_years,
    hw.retrievals.all_time,
    ...(withLocation ? [currentPreviewLocation] : []),
  ]);

  const escapedRows = rows.map((row) =>
    row.map((field) => {
      const str = String(field ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    }).join(',')
  );

  return [headers.join(','), ...escapedRows].join('\n');
}

async function exportData() {
  try {
    if (currentPreviewData.length === 0) {
      alert('No data to export. Run preview first.');
      return;
    }

    exportBtn.disabled = true;
    exportBtn.textContent = 'Exporting...';

    const timestamp = new Date().toISOString().slice(0, 10);
    downloadCSV(currentPreviewData, `hardware-retrieval-${timestamp}.csv`);
  } catch (err) {
    alert('Export failed: ' + err.message);
  } finally {
    exportBtn.disabled = false;
    exportBtn.textContent = '📥 Export to CSV';
  }
}

previewBtn.addEventListener('click', previewData);
exportBtn.addEventListener('click', exportData);

renderTesterChips();
renderHwTable();
loadTesters();
