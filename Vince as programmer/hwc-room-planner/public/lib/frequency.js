/** Retrieval score windows. r = { m, y, y3, y5, all } counts from the Retrieval Lookup. */
export const WINDOWS = {
  blend: { label: 'Blend: 0.7 × last year + 0.3 × 3-year average', fn: (r) => 0.7 * r.y + 0.3 * (r.y3 / 3) },
  last_year: { label: 'Last year', fn: (r) => r.y },
  last_month: { label: 'Last month × 12', fn: (r) => r.m * 12 },
  avg3: { label: '3-year average', fn: (r) => r.y3 / 3 },
  avg5: { label: '5-year average', fn: (r) => r.y5 / 5 },
  all_time: { label: 'All time (raw count)', fn: (r) => r.all },
};

export function freqScore(r, window = 'blend') {
  return (WINDOWS[window] ?? WINDOWS.blend).fn(r);
}
