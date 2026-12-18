export function validateCaseData(data) {
  if (!data || !Array.isArray(data.cases) || !Array.isArray(data.packages) ||
      typeof data.generatedAt !== 'string' || !Number.isFinite(Date.parse(data.generatedAt))) {
    throw new Error('Hardware Map returned an invalid case/package snapshot.');
  }
  const unique = (rows, label) => {
    const ids = new Set();
    for (const row of rows) {
      if (!row || !Number.isSafeInteger(row.id) || row.id <= 0 || ids.has(row.id)) throw new Error(`Invalid or duplicate ${label} ID.`);
      ids.add(row.id);
    }
  };
  unique(data.cases, 'case');
  unique(data.packages, 'package');
  const barcodes = new Set();
  for (const c of data.cases) {
    if (!['rectangle', 'cylinder'].includes(c.shape) || typeof c.name !== 'string' || typeof c.boxCode !== 'string') {
      throw new Error('Invalid case shape, name or code.');
    }
  }
  for (const p of data.packages) {
    if (!Array.isArray(p.members)) throw new Error('Invalid package members.');
    for (const m of p.members) {
      const key = typeof m?.barcode === 'string' ? m.barcode.trim().toUpperCase() : '';
      if (!key || barcodes.has(key)) throw new Error('Invalid or multiply assigned package barcode.');
      barcodes.add(key);
    }
  }
  return data;
}

export async function fetchCaseData(hwMapUrl) {
  const response = await fetch(`${hwMapUrl}/api/planner/case-data`, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Hardware Map case data: HTTP ${response.status}.`);
  return validateCaseData(await response.json());
}
