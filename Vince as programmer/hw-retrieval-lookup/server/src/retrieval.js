const HARDWARE_CONTROL = 'HARDWARE CONTROL';

// Turns a barcode's raw hist rows (any location, any order) into retrieval
// transactions, oldest first. A row NOT at HARDWARE CONTROL (TO TEST FLOOR,
// HARDWARE LAB, TO DESK, etc. - it varies) opens a retrieval. The next
// HARDWARE CONTROL row after it closes that retrieval as a return. If the
// hardware hasn't come back to HARDWARE CONTROL yet, returned_at is null
// (still checked out / "not returned yet"). A checkout can move between
// locations before it comes back; last_location is where it was right before
// the return.
function computeRetrievalTransactions(histRows) {
  const rows = [...histRows].sort(
    (a, b) => new Date(a.LOG_TIMESTAMP) - new Date(b.LOG_TIMESTAMP)
  );

  const transactions = [];
  let open = null; // { retrieved_at, retrieved_location, last_location, returned_at: null }

  for (const row of rows) {
    const location = (row.LOCATION || '').trim().toUpperCase();

    if (location === HARDWARE_CONTROL) {
      if (open) {
        open.returned_at = row.LOG_TIMESTAMP;
        transactions.push(open);
        open = null;
      }
    } else if (!open) {
      open = {
        retrieved_at: row.LOG_TIMESTAMP,
        retrieved_location: row.LOCATION,
        last_location: row.LOCATION,
        returned_at: null,
      };
    } else {
      open.last_location = row.LOCATION;
    }
  }

  if (open) transactions.push(open); // still checked out, no return yet

  return transactions;
}

// Counts how many retrievals happened at/after `since` (a Date).
function countSince(transactions, since) {
  return transactions.filter((t) => new Date(t.retrieved_at) >= since).length;
}

function retrievalSummary(transactions, now = new Date()) {
  const monthAgo = new Date(now); monthAgo.setMonth(monthAgo.getMonth() - 1);
  const yearAgo = new Date(now); yearAgo.setFullYear(yearAgo.getFullYear() - 1);
  const threeYearsAgo = new Date(now); threeYearsAgo.setFullYear(threeYearsAgo.getFullYear() - 3);
  const fiveYearsAgo = new Date(now); fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5);

  return {
    last_month: countSince(transactions, monthAgo),
    last_year: countSince(transactions, yearAgo),
    last_3_years: countSince(transactions, threeYearsAgo),
    last_5_years: countSince(transactions, fiveYearsAgo),
    all_time: transactions.length,
  };
}

// Canonical form of a hist LOCATION, so filters match regardless of case or padding.
function normalizeLocation(location) {
  return String(location ?? '').trim().toUpperCase() || '(BLANK)';
}

module.exports = { computeRetrievalTransactions, retrievalSummary, normalizeLocation };
