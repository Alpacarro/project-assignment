export function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Two-class Jenks natural break on ln(values): the split that minimises the within-class
 * squared deviation. Densities are multiplicative, so the log scale treats 20→40 like 80→160.
 */
export function naturalBreak2Log(values) {
  const v = values.filter((x) => x > 0).sort((a, b) => a - b);
  const n = v.length;
  if (n < 4) return null;
  const s = new Float64Array(n + 1);
  const s2 = new Float64Array(n + 1);
  v.forEach((x, i) => {
    const l = Math.log(x);
    s[i + 1] = s[i] + l;
    s2[i + 1] = s2[i] + l * l;
  });
  const sse = (a, b) => s2[b] - s2[a] - (s[b] - s[a]) ** 2 / (b - a);
  let best = null;
  for (let i = 1; i < n; i++) {
    if (v[i] === v[i - 1]) continue;
    const e = sse(0, i) + sse(i, n);
    if (!best || e < best.sse) best = { i, sse: e };
  }
  if (!best) return null;
  const lower = v[best.i - 1];
  const upper = v[best.i];
  const threshold = Math.min(upper, Math.max(lower + 1, Math.ceil(Math.sqrt(lower * upper))));
  const total = sse(0, n);
  return { threshold, lower, upper, gvf: total > 0 ? 1 - best.sse / total : 1, n, lowN: best.i, highN: n - best.i };
}
