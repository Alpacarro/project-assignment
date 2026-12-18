// The standard comparison set: the same hardware for every room and algorithm, so their KPIs compare fairly.
// It is every barcode in the source cabinets below, whatever its status, whose box has a matched case type with
// measured dimensions — exactly the hardware the matched-case packing plans with "measured hardware only".
import { DEFAULTS, mergeConfig } from './config.js';
import { parseScope } from './scope.js';
import { buildMatchedModel } from './matched-pack.js';

export const STANDARD_SCOPE = 'WS1-74, J, K, L, O, NEW';

// Cabinet geometry does not decide whether a box is matched (only whether it fits); a standard cabinet is used.
const STANDARD_CFG = mergeConfig(DEFAULTS, { planning: { caseAware: true, matchedPack: true, measuredOnly: true }, statusExclude: [] });
STANDARD_CFG.cabinet = { widthMm: 1100, depthMm: 800, heightMm: 2450, shelfMm: 2, plinthMm: 100 };

const cache = new WeakMap();

/**
 * The standard set for a decoded dataset and case snapshot: { items (the dataset items, in dataset order), keys (Set
 * of their dataset indices), units (matched storage units), scope }. Memoized per dataset and case snapshot.
 */
export function standardSet(allItems, caseData) {
  if (!caseData) throw new Error('The standard comparison set needs the matched case data; refresh the case data first.');
  let byCases = cache.get(allItems);
  if (!byCases) cache.set(allItems, (byCases = new WeakMap()));
  if (byCases.has(caseData)) return byCases.get(caseData);
  const test = parseScope(STANDARD_SCOPE).test;
  const scoped = allItems.filter((it) => test(it.cab)).map((it, i) => ({ ...it, i, src: it }));
  const M = buildMatchedModel(scoped, STANDARD_CFG, caseData);
  const items = scoped.filter((it) => M.byItem[it.i]?.matched).map((it) => it.src);
  const result = { items, keys: new Set(items.map((it) => it.i)), units: M.units.filter((u) => u.matched).length, scope: STANDARD_SCOPE };
  byCases.set(caseData, result);
  return result;
}
