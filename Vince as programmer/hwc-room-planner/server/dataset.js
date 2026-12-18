import { inScopeCabinet, normCabinet, normDrawer } from '../public/lib/scope.js';

export const FIELDS = [
  'barcode', 'name', 'type', 'system', 'cabinet', 'drawer', 'status', 'location',
  'lastMonth', 'lastYear', 'last3Years', 'last5Years', 'allTime', 'slot',
];

const key = (b) => String(b ?? '').trim().toUpperCase();

/** Joins the Hardware Map inventory with Retrieval Lookup counts, keeping only in-scope cabinets. */
export function joinSources(inventory, retrieval) {
  const retByBarcode = new Map((retrieval?.hardware ?? []).map((r) => [key(r.BARCODE), r]));
  const items = [];
  let matched = 0;
  for (const h of inventory?.hardware ?? []) {
    const cab = normCabinet(h.cabinet);
    if (!inScopeCabinet(cab)) continue;
    const r = retByBarcode.get(key(h.barcode));
    if (r) matched++;
    const rv = r?.retrievals ?? {};
    items.push([
      String(h.barcode ?? '').trim(),
      h.name ?? '',
      (h.type ?? '').trim(),
      (h.system ?? '').trim(),
      cab,
      normDrawer(h.drawer),
      String(r?.STAT ?? 'UNKNOWN').trim() || 'UNKNOWN',
      h.location ?? '',
      rv.last_month ?? 0,
      rv.last_year ?? 0,
      rv.last_3_years ?? 0,
      rv.last_5_years ?? 0,
      rv.all_time ?? 0,
      String(h.slot ?? '').trim(),
    ]);
  }
  return {
    fields: FIELDS,
    items,
    stats: { inScope: items.length, matchedRetrieval: matched },
    inventoryUpdatedAt: inventory?.updatedAt ?? null,
  };
}

async function getJson(url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

export async function fetchDataset({ hwMapUrl, retrievalUrl }) {
  const [inventory, retrieval] = await Promise.all([
    getJson(`${hwMapUrl}/api/inventory`, 120_000),
    // The export endpoint scans every transaction and can take ~1 minute.
    getJson(`${retrievalUrl}/api/hardware/export/data`, 300_000),
  ]);
  return {
    ...joinSources(inventory, retrieval),
    generatedAt: new Date().toISOString(),
    sources: { hwMapUrl, retrievalUrl },
  };
}
