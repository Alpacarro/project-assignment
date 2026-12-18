const tableBody = document.querySelector('#txTable tbody');
const txInfo = document.getElementById('txInfo');
const facetTester = document.getElementById('facetTester');
const clearFiltersBtn = document.getElementById('clearFilters');
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('sidebarToggle');
const prevPage = document.getElementById('prevPage');
const nextPage = document.getElementById('nextPage');
const pageInfo = document.getElementById('pageInfo');
const refreshBtn = document.getElementById('refreshBtn');
const startDateInput = document.getElementById('startDate');
const endDateInput = document.getElementById('endDate');
const typeRetrieveCheckbox = document.getElementById('typeRetrieve');
const typeReturnCheckbox = document.getElementById('typeReturn');
const platformGrowthCheckbox = document.getElementById('platformGrowth');
const platformLegacyCheckbox = document.getElementById('platformLegacy');

const PAGE_SIZE = 25;
let currentPage = 1;
let totalRows = 0;
let testers = [];
// Filter changes can fire faster than requests resolve; only the newest may render.
let loadToken = 0;

const selectedFacets = { tester: new Set(), type: new Set(), platform: new Set() };
let currentSort = { by: 'timestamp', dir: 'desc' };

const locationFilter = createTxLocationFilter(document.getElementById('txLocationFilter'), {
  onChange: () => {
    currentPage = 1;
    loadTransactions();
  },
});

async function loadTransactions() {
  const token = ++loadToken;
  tableBody.innerHTML = '<tr><td colspan="7">Loading...</td></tr>';
  txInfo.textContent = 'Loading transactions...';

  try {
    const params = new URLSearchParams();
    params.set('page', currentPage);
    params.set('pageSize', PAGE_SIZE);

    if (selectedFacets.tester.size) {
      params.set('tester', [...selectedFacets.tester].join(','));
    }
    if (selectedFacets.type.size) {
      params.set('type', [...selectedFacets.type].join(','));
    }
    if (selectedFacets.platform.size) {
      params.set('platform', [...selectedFacets.platform].join(','));
    }
    locationFilter.applyParams(params);
    if (startDateInput.value) {
      params.set('startDate', startDateInput.value);
    }
    if (endDateInput.value) {
      params.set('endDate', endDateInput.value);
    }
    params.set('sortBy', currentSort.by);
    params.set('sortDir', currentSort.dir);

    const { transactions, total } = await apiGetCached(`/transactions/all?${params.toString()}`);
    if (token !== loadToken) return;

    totalRows = total;

    if (transactions.length === 0) {
      tableBody.innerHTML = '<tr><td colspan="7">No transactions match these filters.</td></tr>';
    } else {
      tableBody.innerHTML = transactions.map((tx) => {
        const typeBadge = tx.type === 'retrieve'
          ? '<span class="tx-type tx-type-retrieve">Retrieve</span>'
          : '<span class="tx-type tx-type-return">Return</span>';
        return `
          <tr class="tx-row" data-barcode="${escapeHtml(tx.barcode)}">
            <td>${escapeHtml(tx.barcode)}</td>
            <td>${escapeHtml(tx.name)}</td>
            <td>${escapeHtml(tx.hwType)}</td>
            <td>${testerTag(tx.tester, tx.platform)}</td>
            <td>${typeBadge}</td>
            <td>${escapeHtml(tx.location)}</td>
            <td>${fmtDate(tx.timestamp)}</td>
          </tr>
        `;
      }).join('');

      tableBody.querySelectorAll('.tx-row').forEach((row) => {
        row.addEventListener('click', () => showDetail(row.dataset.barcode));
      });
    }

    const totalPages = Math.max(Math.ceil(totalRows / PAGE_SIZE), 1);
    pageInfo.textContent = `Page ${currentPage} of ${totalPages}`;
    txInfo.textContent = `${totalRows.toLocaleString()} events`;
    prevPage.disabled = currentPage <= 1;
    nextPage.disabled = currentPage >= totalPages;
  } catch (err) {
    if (token !== loadToken) return;
    tableBody.innerHTML = `<tr><td colspan="7">Error: ${escapeHtml(err.message)}</td></tr>`;
    txInfo.textContent = 'Failed to load';
    console.error('Load failed:', err);
  }
}

async function loadTesters() {
  try {
    const filters = await apiGetCached('/filters');
    testers = filters.testers;
    renderTesterFacet();
  } catch (err) {
    console.error('Failed to load testers', err);
  }
}

function renderTesterFacet() {
  const selected = selectedFacets.tester;
  facetTester.innerHTML = testers.map((t) => `
    <label>
      <input type="checkbox" value="${escapeHtml(t)}" ${selected.has(t) ? 'checked' : ''} />
      <span class="platform-tab platform-${platformOf(t)}"></span>${escapeHtml(t)}
    </label>
  `).join('');

  facetTester.querySelectorAll('input[type="checkbox"]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) selectedFacets.tester.add(checkbox.value);
      else selectedFacets.tester.delete(checkbox.value);
      currentPage = 1;
      loadTransactions();
    });
  });
}

async function showDetail(barcode) {
  try {
    const { hardware, retrievals, transactions } = await apiGet(`/${encodeURIComponent(barcode)}`);
    alert(`${hardware.BARCODE} — ${hardware.NAME}\n\nRetrievals: ${retrievals.all_time}\nTransactions: ${transactions.length}`);
  } catch (err) {
    alert('Error loading details: ' + err.message);
  }
}

function updateHeaderIndicators() {
  document.querySelectorAll('#txTable th.sortable').forEach((th) => {
    const active = currentSort.by === th.dataset.col;
    th.classList.toggle('sort-active', active);
    th.dataset.sortDir = active ? currentSort.dir : '';
  });
}

document.querySelectorAll('#txTable th.sortable').forEach((th) => {
  th.addEventListener('click', () => {
    const col = th.dataset.col;
    currentSort = {
      by: col,
      dir: currentSort.by === col && currentSort.dir === 'desc' ? 'asc' : 'desc',
    };
    currentPage = 1;
    updateHeaderIndicators();
    loadTransactions();
  });
});

startDateInput.addEventListener('change', () => {
  currentPage = 1;
  loadTransactions();
});

endDateInput.addEventListener('change', () => {
  currentPage = 1;
  loadTransactions();
});

typeRetrieveCheckbox.addEventListener('change', () => {
  if (typeRetrieveCheckbox.checked) {
    selectedFacets.type.add('retrieve');
  } else {
    selectedFacets.type.delete('retrieve');
  }
  currentPage = 1;
  loadTransactions();
});

typeReturnCheckbox.addEventListener('change', () => {
  if (typeReturnCheckbox.checked) {
    selectedFacets.type.add('return');
  } else {
    selectedFacets.type.delete('return');
  }
  currentPage = 1;
  loadTransactions();
});

[[platformGrowthCheckbox, 'growth'], [platformLegacyCheckbox, 'legacy']].forEach(([box, value]) => {
  box.addEventListener('change', () => {
    if (box.checked) selectedFacets.platform.add(value);
    else selectedFacets.platform.delete(value);
    currentPage = 1;
    loadTransactions();
  });
});

clearFiltersBtn.addEventListener('click', () => {
  selectedFacets.tester.clear();
  selectedFacets.type.clear();
  selectedFacets.platform.clear();
  typeRetrieveCheckbox.checked = false;
  typeReturnCheckbox.checked = false;
  platformGrowthCheckbox.checked = false;
  platformLegacyCheckbox.checked = false;
  startDateInput.value = '';
  endDateInput.value = '';
  locationFilter.clear();
  currentSort = { by: 'timestamp', dir: 'desc' };
  renderTesterFacet();
  updateHeaderIndicators();
  currentPage = 1;
  loadTransactions();
});

prevPage.addEventListener('click', () => {
  if (currentPage > 1) {
    currentPage--;
    loadTransactions();
  }
});

nextPage.addEventListener('click', () => {
  currentPage++;
  loadTransactions();
});

refreshBtn.addEventListener('click', async () => {
  refreshBtn.disabled = true;
  refreshBtn.textContent = '⏳ Syncing...';
  try {
    await trackSyncProgress(apiPost('/store/sync'));
    await loadTesters();
    locationFilter.refresh();
    currentPage = 1;
    await loadTransactions();
  } catch (err) {
    console.error('Refresh failed:', err);
    alert('Failed to refresh: ' + err.message);
  } finally {
    refreshBtn.disabled = false;
    refreshBtn.textContent = '🔄 Refresh';
    hideProgress();
  }
});

if (localStorage.getItem('tx-sidebar-collapsed') === 'true') {
  sidebar.classList.add('collapsed');
}
sidebarToggle.addEventListener('click', () => {
  sidebar.classList.toggle('collapsed');
  localStorage.setItem('tx-sidebar-collapsed', sidebar.classList.contains('collapsed'));
});

updateHeaderIndicators();
loadTesters();
loadTransactions();
