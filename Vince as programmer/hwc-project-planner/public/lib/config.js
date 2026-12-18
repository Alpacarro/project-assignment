// Defaults for a new project; each project stores only the values it changes.
// Cabinet dimensions, the parked aisle and the room geometry come from the project's layout file.
export const DEFAULTS = {
  planning: { caseAware: false, volumeOnly: false, frontRowTrial: false, matchedPack: false, allowBehind: false, stackInTray: true,
    cylinderStack: false, cylinderRows: false, measuredOnly: false, asStored: false,
    // Matched-case packing: adds algorithm “3 · Space-saving” (least wasted shelf space; retrieval scores ignored).
    spaceFirst: false,
    // Plan the standard comparison set (lib/standard-set.js) instead of the source cabinets and status filter.
    standardSet: false },
  // Matched-case packing: limits for stacking identical cylindrical cases. These are planning assumptions
  // to be confirmed against case strength, loaded weights and site safety rules, not verified safe limits.
  stacking: { maxLayers: 3, maxHeightMm: 300, maxKg: 15 },
  // Matched-case packing: boxes that may only stand on the lowest shelf levels of a cabinet (`levels`, 2 = first two).
  // caseNames: case types; classes: planning classes (L = Large); nioshFail: boxes that fail reach/NIOSH at
  // every shelf height. With nioshFail on, lift-assist shelves are only allowed on those levels.
  // A second-level shelf is only used when there are more such shelves than cabinets.
  floorOnly: { caseNames: ['Blue Box'], classes: ['L'], nioshFail: true, levels: 2 },
  // Matched-case packing, D-class cases (D-Box, D-Tiny, Micro-D, DDX, Jamal-D, Preedee (D)): `stand` turns each one onto
  // its narrow side (narrow side to the aisle, longest side into the depth), whatever orientation was recorded;
  // `intoTrays` puts those that then fit a tray box (Mike, Slimjim, Cargo) into trays; `twoRows` lets the others stand
  // in front and back rows on their own shelves, like the 1F / 1B shelves of the current room.
  dCases: { stand: true, intoTrays: true, twoRows: true },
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
  // walkSpeedMps: walking speed; carriageMoveSec: per mobile carriage moved to open an aisle;
  // pickSec: time at the cabinet to find, take and scan one item once the operator is in the aisle.
  // returnSec: time at the cabinet to put an item back and scan it (null = same as pickSec);
  // blockerSec: time to take out and put back one case that is in the way (above or in front of the target).
  access: { walkSpeedMps: 1.2, carriageMoveSec: 6, pickSec: 10, verticalSecPerCm: 0.04, returnSec: null, blockerSec: 8 },
  // Staircase / step for shelves above normal reach: they are filled up to the cabinet top for the
  // listed classes (lifting is checked from the step) and each such retrieval takes penaltySec longer.
  stair: { enabled: true, stepCm: 50, penaltySec: 45, classes: ['M', 'T'] },
  // Matched-case packing: tray boxes (Mike, Slimjim, Cargo), both the trays recorded on small-hardware shelves and the
  // trays the planner packs small cases into, use this reach class. The current room's guideline lets trays stand
  // above eye level, so the default is Tiny: floor to overhead reach, then from the step.
  trays: { reachClass: 'T' },
  // Algorithm 3 (fit-all): houses every active item. Shelves that fail the lifting rules are allowed as
  // "lift assist" shelves (second person / lift aid), as few as possible, holding the least-retrieved items.
  // largeClearMm: tighter Large shelf opening used by this layout (Large cases are 515-570 mm tall).
  fitAll: { enabled: true, largeClearMm: 580, assistSec: 60, nioshRangeOnly: false },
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
