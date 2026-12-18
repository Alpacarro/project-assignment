const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const resultsCard = document.getElementById('resultsCard');
const resultsBody = document.querySelector('#resultsTable tbody');
const detailPanel = document.getElementById('detailPanel');
const detailTitle = document.getElementById('detailTitle');
const detailGrid = document.getElementById('detailGrid');
const txCount = document.getElementById('txCount');
const txList = document.getElementById('txList');

async function runSearch() {
  const q = searchInput.value.trim();
  if (!q) return;

  detailPanel.style.display = 'none';
  resultsBody.innerHTML = '<tr><td colspan="10">Searching...</td></tr>';
  resultsCard.style.display = 'block';

  try {
    const { data } = await apiGet(`/search?q=${encodeURIComponent(q)}`);
    if (data.length === 0) {
      resultsBody.innerHTML = '<tr><td colspan="10">No matching hardware found.</td></tr>';
      return;
    }
    resultsBody.innerHTML = data.map((hw) => `
      <tr class="hw-row" data-barcode="${escapeHtml(hw.BARCODE)}">
        <td>${escapeHtml(hw.BARCODE)}</td>
        <td>${escapeHtml(hw.NAME)}</td>
        <td>${escapeHtml(hw.HW_TYPE)}</td>
        <td>${testerTag(hw.TESTER)}</td>
        <td>${escapeHtml(hw.STAT)}</td>
        <td>${escapeHtml(hw.LOCATION)}</td>
        <td><span class="badge">${hw.retrievals.last_month}</span></td>
        <td><span class="badge">${hw.retrievals.last_year}</span></td>
        <td><span class="badge">${hw.retrievals.last_3_years}</span></td>
        <td><span class="badge">${hw.retrievals.last_5_years}</span></td>
      </tr>
    `).join('');

    resultsBody.querySelectorAll('.hw-row').forEach((row) => {
      row.addEventListener('click', () => showDetail(row.dataset.barcode));
    });
  } catch (err) {
    resultsBody.innerHTML = `<tr><td colspan="10">Error: ${escapeHtml(err.message)}</td></tr>`;
  }
}

async function showDetail(barcode) {
  detailPanel.style.display = 'block';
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

searchBtn.addEventListener('click', runSearch);
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runSearch(); });
