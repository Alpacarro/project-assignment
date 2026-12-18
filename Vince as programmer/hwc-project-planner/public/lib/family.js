// Device family codes look like "CL65", "MS62", "RT40-1" — two letters + two digits as a whole token.
const CODE_RE = /(?:^|[/\s_\-(])([A-Z]{2}\d{2})(?=$|[/\s_\-)])/;

/**
 * Family key of a hardware name. Dedicated hardware carries the device code (CL65, MS62…), even inside
 * standard probe-card names such as "YKW/WLP/110/A/CL65-T5-…". Otherwise fall back to the name prefix.
 */
export function familyKey(name) {
  const n = String(name ?? '').toUpperCase().replace(/#.*$/, '').trim();
  const m = n.match(CODE_RE);
  if (m) return m[1];
  const head = n.split(/\s+/)[0] ?? '';
  const toks = head.split('/').filter(Boolean);
  if (!toks.length) return '(unnamed)';
  // Short vendor/type prefixes ("AP/SY", "YKW/WLP") need the second token to be meaningful.
  if (toks[0].length <= 3 && toks[1] && /^[A-Z]{2,}$/.test(toks[1])) return `${toks[0]}/${toks[1]}`;
  return toks[0];
}

/** Tester platform used to cluster related families (TMT M310 → TMT, TER uFLEX → TER …). */
export function platformOf(system) {
  const w = String(system ?? '').trim().toUpperCase().split(/\s+/)[0] ?? '';
  if (!w || w === 'INVALID') return 'OTHER';
  if (w.startsWith('EAGLE')) return 'EAGLE';
  if (w === 'ULTRAFLEX' || w === 'MICROFLEX') return 'TER';
  if (w.startsWith('LCT')) return 'LCT';
  if (w.startsWith('KVD')) return 'KVD';
  return w;
}
