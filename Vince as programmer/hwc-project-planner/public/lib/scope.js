// Source-cabinet scope of a project, written as a list such as "WS1-74, J, K, L, O".
// Tokens (comma, semicolon or whitespace separated, case-insensitive):
//   WS12        one cabinet
//   WS1-74      a numbered range (also WS1-WS74)
//   KGU*        every cabinet starting with KGU
//   *           every cabinet

export const DEFAULT_SCOPE = 'WS1-74, J, K, L, O';

export const normCabinet = (c) => String(c ?? '').trim().toUpperCase();
export const normDrawer = (d) => String(d ?? '').trim().toUpperCase();

export function parseScope(expr) {
  const tokens = String(expr ?? '')
    .split(/[\s,;]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const exact = new Set();
  const ranges = [];
  const prefixes = [];
  const errors = [];
  for (const t of tokens) {
    if (t === '*') {
      prefixes.push('');
      continue;
    }
    if (t.endsWith('*')) {
      prefixes.push(t.slice(0, -1));
      continue;
    }
    const m = t.match(/^([A-Z]*)(\d+)-(?:([A-Z]*))?(\d+)$/);
    if (m) {
      const [, p, a, p2, b] = m;
      if (p2 && p2 !== p) {
        errors.push(`"${t}": both ends of a range need the same prefix.`);
        continue;
      }
      const lo = Number(a);
      const hi = Number(b);
      if (hi < lo) {
        errors.push(`"${t}": the range end is smaller than its start.`);
        continue;
      }
      ranges.push({ prefix: p, lo, hi });
      continue;
    }
    if (t.includes('-') && /\d-/.test(t)) {
      errors.push(`"${t}" is not a valid range (use e.g. WS1-74).`);
      continue;
    }
    exact.add(t);
  }
  const test = (cabinet) => {
    const c = normCabinet(cabinet);
    if (!c) return false;
    if (exact.has(c)) return true;
    if (prefixes.some((p) => c.startsWith(p))) return true;
    const m = c.match(/^([A-Z]*)(\d+)$/);
    if (m) {
      const n = Number(m[2]);
      if (ranges.some((r) => r.prefix === m[1] && n >= r.lo && n <= r.hi)) return true;
    }
    return false;
  };
  return { test, tokens, errors, empty: tokens.length === 0 };
}
