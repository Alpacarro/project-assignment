import { normCabinet, normDrawer } from '../public/lib/scope.js';

export const FIELDS = [
  'barcode', 'name', 'type', 'system', 'cabinet', 'drawer', 'status', 'location',
  'lastMonth', 'lastYear', 'last3Years', 'last5Years', 'allTime', 'slot',
];

const key = (b) => String(b ?? '').trim().toUpperCase();

/**
 * Joins the Hardware Map inventory with Retrieval Lookup counts. Every cabinet is kept;
 * each project picks its own source cabinets in the browser.
 * ADI-only hardware (ADI HMS, not in Maxim HWCDB) with a shelf location is added too. Items without an ADI barcode
 * use their ADI hardware ID, as in the Hardware Map. Without a Retrieval Lookup status they get "ADI <HMS status>",
 * so the default status exclusions (UNKNOWN etc.) do not silently drop them.
 */
export function joinSources(inventory, retrieval) {
  const retByBarcode = new Map((retrieval?.hardware ?? []).map((r) => [key(r.BARCODE), r]));
  const items = [];
  const seen = new Set();
  let matched = 0, adi = 0;
  const add = (h, barcode, fallbackStatus, skipSeen) => {
    const cab = normCabinet(h.cabinet);
    if (!cab || (skipSeen && (!barcode || seen.has(key(barcode))))) return false;
    seen.add(key(barcode));
    const r = retByBarcode.get(key(barcode));
    if (r) matched++;
    const rv = r?.retrievals ?? {};
    items.push([
      barcode,
      h.name ?? '',
      (h.type ?? '').trim(),
      (h.system ?? '').trim(),
      cab,
      normDrawer(h.drawer),
      String(r?.STAT ?? fallbackStatus).trim() || fallbackStatus,
      h.location ?? '',
      rv.last_month ?? 0,
      rv.last_year ?? 0,
      rv.last_3_years ?? 0,
      rv.last_5_years ?? 0,
      rv.all_time ?? 0,
      String(h.slot ?? '').trim(),
    ]);
    return true;
  };
  for (const h of inventory?.hardware ?? []) add(h, String(h.barcode ?? '').trim(), 'UNKNOWN', false);
  for (const h of inventory?.adiHardware ?? []) {
    const id = String(h.barcode ?? '').trim() || String(h.adiHardwareId ?? '').trim();
    if (add(h, id, `ADI ${String(h.location ?? '').trim() || 'HMS'}`, true)) adi++;
  }
  return {
    fields: FIELDS,
    items,
    stats: { items: items.length, matchedRetrieval: matched, adiItems: adi },
    inventoryUpdatedAt: inventory?.updatedAt ?? null,
    adiUpdatedAt: inventory?.adiUpdatedAt ?? null,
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
