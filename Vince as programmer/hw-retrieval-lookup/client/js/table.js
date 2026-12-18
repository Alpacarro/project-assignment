const tableBody = document.querySelector('#hwTable tbody');
const quickSearch = document.getElementById('quickSearch');
const facetHwType = document.getElementById('facetHwType');
const facetTester = document.getElementById('facetTester');
const facetStat = document.getElementById('facetStat');
const clearFiltersBtn = document.getElementById('clearFilters');
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('sidebarToggle');
const prevPage = document.getElementById('prevPage');
const nextPage = document.getElementById('nextPage');
const pageInfo = document.getElementById('pageInfo');
const detailModal = document.getElementById('detailModal');
const detailTitle = document.getElementById('detailTitle');
const detailGrid = document.getElementById('detailGrid');
const txCount = document.getElementById('txCount');
const txList = document.getElementById('txList');
const closeDetailModal = document.getElementById('closeDetailModal');
const popover = document.getElementById('colPopover');
const refreshBtn = document.getElementById('refreshBtn');

const PAGE_SIZE = 25;
let currentPage = 1;
let totalRows = 0;
let debounceTimer = null;

let filterOptions = { hwTypes: [], testers: [], stats: [], locations: [] };
const FACET_SOURCE = { hwType: 'hwTypes', tester: 'testers', stat: 'stats', location: 'locations' };
const SIDEBAR_CONTAINERS = { hwType: facetHwType, tester: facetTester, stat: facetStat };

// Checked facet values, keyed by column name.
const selectedFacets = { hwType: new Set(), tester: new Set(), stat: new Set(), location: new Set(), platform: new Set() };
// Free-text "contains" filters for the high-cardinality columns.
const textFilters = { barcode: '', name: '' };
// Active sort: `by` is either a SORT_COLUMNS key or a retrieval metric key.
let currentSort = { by: 'barcode', dir: 'asc' };

const locationFilter = createTxLocationFilter(document.getElementById('txLocationFilter'), {
  onChange: () => {
    currentPage = 1;
    loadTable();
  },
});

function renderSidebarFacet(facetKey) {
  const container = SIDEBAR_CONTAINERS[facetKey];
  if (!container) return;
  const values = filterOptions[FACET_SOURCE[facetKey]] || [];
  const selected = selectedFacets[facetKey];

  container.innerHTML = values.map((v) => `
    <label>
      <input type="checkbox" value="${escapeHtml(v)}" ${selected.has(v) ? 'checked' : ''} />
      ${facetKey === 'tester' ? `<span class="platform-tab platform-${platformOf(v)}"></span>` : ''}${escapeHtml(v)}
    </label>
  `).join('');

  container.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedFacets[facetKey].add(checkbox.value);
      else selectedFacets[facetKey].delete(checkbox.value);
      currentPage = 1;
      updateHeaderIndicators();
      loadTable();
    });
  });
}

async function loadFilters() {
  try {
    filterOptions = await apiGetCached('/filters');
    renderSidebarFacet('hwType');
    renderSidebarFacet('tester');
    renderSidebarFacet('stat');
  } catch (err) {
    console.error('Failed to load filters', err);
  }
}

function buildQuery() {
  const params = new URLSearchParams();
  params.set('page', currentPage);
  params.set('pageSize', PAGE_SIZE);

  if (quickSearch.value.trim()) params.set('search', quickSearch.value.trim());

  if (selectedFacets.hwType.size) params.set('hwType', [...selectedFacets.hwType].join(','));
  if (selectedFacets.tester.size) params.set('tester', [...selectedFacets.tester].join(','));
  if (selectedFacets.platform.size) params.set('platform', [...selectedFacets.platform].join(','));
  if (selectedFacets.stat.size) params.set('stat', [...selectedFacets.stat].join(','));
  if (selectedFacets.location.size) params.set('location', [...selectedFacets.location].join(','));

  if (textFilters.barcode) params.set('barcodeLike', textFilters.barcode);
  if (textFilters.name) params.set('nameLike', textFilters.name);
  locationFilter.applyParams(params);

  params.set('sortBy', currentSort.by);
  params.set('sortDir', currentSort.dir);

  return params.toString();
}

function updateHeaderIndicators() {
  document.querySelectorAll('.col-btn').forEach((btn) => {
    const col = btn.dataset.col;
    const kind = btn.dataset.kind;
    const active = kind === 'text' ? !!textFilters[col] : selectedFacets[col].size > 0;
    btn.classList.toggle('filter-active', active);
    btn.textContent = currentSort.by === col ? (currentSort.dir === 'asc' ? '▲' : '▼') : '▾';
  });

  document.querySelectorAll('.sort-btn').forEach((btn) => {
    const metric = btn.dataset.metric;
    const active = currentSort.by === metric;
    btn.classList.toggle('sort-active', active);
    btn.textContent = active ? (currentSort.dir === 'asc' ? '▲' : '▼') : '⇅';
  });
}

async function loadTable() {
  tableBody.innerHTML = '<tr><td colspan="10">Loading...</td></tr>';
  try {
    const { data, total } = await apiGetCached(`?${buildQuery()}`);
    totalRows = total;

    if (data.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="10">No hardware matches these filters.</td></tr>';
    } else {
      tableBody.innerHTML = data.map((hw) => `
        <tr class="hw-row" data-barcode="${escapeHtml(hw.BARCODE)}">
          <td>${escapeHtml(hw.BARCODE)}</td>
          <td>${escapeHtml(hw.NAME)}</td>
          <td>${escapeHtml(hw.HW_TYPE)}</td>
          <td>${testerTag(hw.TESTER, hw.platform)}</td>
          <td>${escapeHtml(hw.STAT)}</td>
          <td>${escapeHtml(hw.LOCATION)}</td>
          <td><span class="badge">${hw.retrievals.last_month}</span></td>
          <td><span class="badge">${hw.retrievals.last_year}</span></td>
          <td><span class="badge">${hw.retrievals.last_3_years}</span></td>
          <td><span class="badge">${hw.retrievals.last_5_years}</span></td>
        </tr>
      `).join('');

      tableBody.querySelectorAll('.hw-row').forEach((row) => {
        row.addEventListener('click', () => showDetail(row.dataset.barcode));
      });
    }

    const totalPages = Math.max(Math.ceil(totalRows / PAGE_SIZE), 1);
    const scope = locationFilter.isActive() ? ' · retrieval counts filtered by location' : '';
    pageInfo.textContent = `Page ${currentPage} of ${totalPages} (${totalRows} hardware${scope})`;
    prevPage.disabled = currentPage <= 1;
    nextPage.disabled = currentPage >= totalPages;
  } catch (err) {
    tableBody.innerHTML = `<tr><td colspan="10">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function showDetail(barcode) {
  detailModal.hidden = false;
  detailTitle.textContent = `Loading ${barcode}...`;
  detailGrid.innerHTML = '';
  txList.innerHTML = '';

  try {
    const { hardware, retrievals, transactions } = await apiGet(`/${encodeURIComponent(barcode)}`);
    detailTitle.textContent = `${hardware.BARCODE} — ${hardware.NAME}`;
    detailGrid.innerHTML = [
      ['Hardware Type', hardware.HW_TYPE],
      ['Tester', hardware.SYSTEM],
      ['Status', hardware.STAT],
      ['Current Location', hardware.LOCATION],
      ['Site', hardware.SITE],
      ['WS / FT', hardware.WS_FT],
      ['Retrievals (Last Month)', retrievals.last_month],
      ['Retrievals (Last Year)', retrievals.last_year],
      ['Retrievals (Last 3 Years)', retrievals.last_3_years],
      ['Retrievals (Last 5 Years)', retrievals.last_5_years],
    ].map(([label, value]) => `<div><span>${label}</span>${escapeHtml(value) || '-'}</div>`).join('');

    txCount.textContent = transactions.length;
    txList.innerHTML = transactions.length
      ? [...transactions].reverse().map((t) => `
          <li>
            <span>Retrieved: ${fmtDate(t.retrieved_at)} (${escapeHtml(t.retrieved_location)})</span>
            <span>Returned: ${t.returned_at ? fmtDate(t.returned_at) : 'Not returned yet'}</span>
          </li>
        `).join('')
      : '<li>No retrieval transactions found.</li>';
  } catch (err) {
    detailTitle.textContent = `Error: ${err.message}`;
  }
}

function debouncedReload() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => { currentPage = 1; loadTable(); }, 350);
}

// --- Excel-style column popover (sort + filter) -----------------------------

function closePopover() {
  popover.hidden = true;
  popover.innerHTML = '';
  delete popover.dataset.openCol;
}

function applySort(col, dir) {
  currentSort = { by: col, dir };
  currentPage = 1;
  closePopover();
  updateHeaderIndicators();
  loadTable();
}

function openPopover(btn) {
  const col = btn.dataset.col;
  const kind = btn.dataset.kind;

  if (popover.dataset.openCol === col) {
    closePopover();
    return;
  }

  let html = `
    <button class="popover-action" data-action="sort-asc">▲ Sort Ascending</button>
    <button class="popover-action" data-action="sort-desc">▼ Sort Descending</button>
    <hr class="popover-divider" />
  `;

  if (kind === 'text') {
    html += `
      <input type="text" class="popover-search" data-role="text-filter" placeholder="Contains..." value="${escapeHtml(textFilters[col])}" />
      <div class="popover-actions">
        <button data-action="apply">Apply</button>
        <button data-action="clear">Clear</button>
      </div>
    `;
  } else {
    const values = filterOptions[FACET_SOURCE[col]] || [];
    const selected = selectedFacets[col];
    html += `
      <input type="text" class="popover-search" data-role="search" placeholder="Search..." />
      <div class="popover-list">
        ${values.map((v) => `
          <label>
            <input type="checkbox" value="${escapeHtml(v)}" ${selected.has(v) ? 'checked' : ''} />
            ${escapeHtml(v)}
          </label>
        `).join('')}
      </div>
      <div class="popover-actions">
        <button data-action="clear">Clear</button>
      </div>
    `;
  }

  popover.innerHTML = html;
  popover.dataset.openCol = col;
  popover.hidden = false;

  const rect = btn.getBoundingClientRect();
  popover.style.top = `${rect.bottom + 4}px`;
  popover.style.left = `${Math.min(rect.left, window.innerWidth - 260)}px`;

  popover.querySelector('[data-action="sort-asc"]').addEventListener('click', () => applySort(col, 'asc'));
  popover.querySelector('[data-action="sort-desc"]').addEventListener('click', () => applySort(col, 'desc'));

  if (kind === 'text') {
    const input = popover.querySelector('[data-role="text-filter"]');
    const applyBtn = popover.querySelector('[data-action="apply"]');
    applyBtn.addEventListener('click', () => {
      textFilters[col] = input.value.trim();
      currentPage = 1;
      closePopover();
      updateHeaderIndicators();
      loadTable();
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyBtn.click(); });
    popover.querySelector('[data-action="clear"]').addEventListener('click', () => {
      textFilters[col] = '';
      currentPage = 1;
      closePopover();
      updateHeaderIndicators();
      loadTable();
    });
  } else {
    const searchInput = popover.querySelector('[data-role="search"]');
    searchInput.addEventListener('input', () => {
      const term = searchInput.value.toLowerCase();
      popover.querySelectorAll('.popover-list label').forEach((label) => {
        label.style.display = label.textContent.toLowerCase().includes(term) ? 'flex' : 'none';
      });
    });

    popover.querySelectorAll('.popover-list input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        if (cb.checked) selectedFacets[col].add(cb.value);
        else selectedFacets[col].delete(cb.value);
        currentPage = 1;
        updateHeaderIndicators();
        renderSidebarFacet(col);
        loadTable();
      });
    });

    popover.querySelector('[data-action="clear"]').addEventListener('click', () => {
      selectedFacets[col].clear();
      popover.querySelectorAll('.popover-list input[type="checkbox"]').forEach((cb) => { cb.checked = false; });
      currentPage = 1;
      updateHeaderIndicators();
      renderSidebarFacet(col);
      loadTable();
    });
  }
}

document.querySelectorAll('.col-btn').forEach((btn) => {
  btn.addEventListener('click', (e) => { e.stopPropagation(); openPopover(btn); });
});

document.querySelectorAll('.sort-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const metric = btn.dataset.metric;
    const dir = currentSort.by === metric && currentSort.dir === 'desc' ? 'asc' : 'desc';
    applySort(metric, dir);
  });
});

document.addEventListener('click', (e) => {
  if (popover.hidden) return;
  if (popover.contains(e.target) || e.target.closest('.col-btn')) return;
  closePopover();
});

quickSearch.addEventListener('input', debouncedReload);

const platformCheckboxes = [
  [document.getElementById('platformGrowth'), 'growth'],
  [document.getElementById('platformLegacy'), 'legacy'],
];
platformCheckboxes.forEach(([box, value]) => {
  box.addEventListener('change', () => {
    if (box.checked) selectedFacets.platform.add(value);
    else selectedFacets.platform.delete(value);
    currentPage = 1;
    loadTable();
  });
});

clearFiltersBtn.addEventListener('click', () => {
  quickSearch.value = '';
  textFilters.barcode = '';
  textFilters.name = '';
  Object.values(selectedFacets).forEach((set) => set.clear());
  platformCheckboxes.forEach(([box]) => { box.checked = false; });
  locationFilter.clear();
  currentSort = { by: 'barcode', dir: 'asc' };
  renderSidebarFacet('hwType');
  renderSidebarFacet('tester');
  renderSidebarFacet('stat');
  closePopover();
  updateHeaderIndicators();
  currentPage = 1;
  loadTable();
});
prevPage.addEventListener('click', () => { if (currentPage > 1) { currentPage--; loadTable(); } });
nextPage.addEventListener('click', () => { currentPage++; loadTable(); });

refreshBtn.addEventListener('click', async () => {
  refreshBtn.disabled = true;
  refreshBtn.textContent = '⏳ Syncing...';
  try {
    const syncPromise = apiPost('/store/sync');
    await trackSyncProgress(syncPromise);
    await loadFilters();
    locationFilter.refresh();
    currentPage = 1;
    await loadTable();
  } catch (err) {
    console.error('Refresh failed:', err);
    alert('Failed to refresh: ' + err.message);
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.textContent = '🔄 Refresh';
    hideProgress();
  }
});

// Modal close handlers
closeDetailModal.addEventListener('click', () => {
  detailModal.hidden = true;
});

detailModal.addEventListener('click', (e) => {
  if (e.target === detailModal) {
    detailModal.hidden = true;
  }
});

if (localStorage.getItem('hw-sidebar-collapsed') === 'true') {
  sidebar.classList.add('collapsed');
}
sidebarToggle.addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
  localStorage.setItem('hw-sidebar-collapsed', sidebar.classList.contains('collapsed'));
});

updateHeaderIndicators();
loadFilters();
loadTable();
