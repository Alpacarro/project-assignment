// All tunable assumptions live here; the UI can override any of them.
export const DEFAULTS = {
  statusExclude: ['OBSOLETE', 'SCRAP'],
  classify: {
    largeBelow: 20, // user rule: < 20 items on one shelf => Large
    minShelfItems: 3, // shelves with fewer items are too sparse to judge item size
    fallbackBreak: 60, // used only if the natural break cannot be computed
    minGroupVotes: 3,
  },
  frequency: { window: 'blend' },
  operator: {
    statureCm: 165,
    // Body landmarks as a fraction of stature (Drillis & Contini anthropometric proportions).
    ratios: { knee: 0.285, knuckle: 0.44, elbow: 0.63, shoulder: 0.818, eye: 0.936, reach: 1.22 },
  },
  cabinet: { count: 80, heightMm: 2450, widthMm: 1100, depthMm: 800, shelfMm: 2, plinthMm: 100 },
  classes: {
    // clearMm = shelf opening height; gripMm = hand height above the shelf surface when lifting.
    // Large defaults come from packaging data in the Hardware Map (cases 515-570 mm tall, 7.7-8.8 kg).
    L: { label: 'Large', minKg: 8, maxKg: 14, clearMm: 600, gripMm: 520, hCm: 30, capacity: null },
    M: { label: 'Mid-size', minKg: 2, maxKg: 7, clearMm: 450, gripMm: 380, hCm: 30, capacity: null },
    T: { label: 'Tiny', minKg: 0, maxKg: 2, clearMm: 320, gripMm: 250, hCm: 25, capacity: null },
  },
  // Allowed hand-height band per class, expressed with body landmarks.
  zones: { L: ['knee', 'shoulder'], M: ['halfKnee', 'eye'], T: ['floor', 'reach'] },
  niosh: { lcKg: 23, destinationCm: 75, asymmetryDeg: 0, fm: 1, coupling: 'fair', maxLI: 1 },
  access: { walkSpeedMps: 1.2, carriageMoveSec: 6, parkedGap: 4, verticalSecPerCm: 0.04 },
};

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export function mergeConfig(base, over) {
  if (!isObj(over)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? mergeConfig(out[k], v) : structuredClone(v);
  }
  return out;
}
