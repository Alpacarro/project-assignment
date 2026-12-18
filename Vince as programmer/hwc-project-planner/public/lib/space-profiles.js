import { CLASSES } from './classify.js';
import { landmarks } from './ergonomics.js';

/** Dimension-only maximal count vectors; class bands ordered L/M/T, no lifting claim. */
export function enumerateSpaceProfiles(cfg) {
  const { heightMm, plinthMm, shelfMm } = cfg.cabinet;
  const step = Object.fromEntries(CLASSES.map((c) => [c, cfg.classes[c].clearMm + shelfMm]));
  if (Object.values(step).some((n) => !Number.isFinite(n) || n < 20)) {
    throw new Error('Space-only shelf openings must be finite and at least 20 mm including the board.');
  }
  const room = heightMm - plinthMm + shelfMm;
  const candidates = [];
  for (let l = 0; l * step.L <= room; l++) for (let m = 0; l * step.L + m * step.M <= room; m++) {
    const t = Math.floor((room - l * step.L - m * step.M) / step.T);
    if (l + m + t) candidates.push({ L: l, M: m, T: t });
  }
  const maximal = candidates.filter((p) => !candidates.some((q) => q !== p &&
    CLASSES.every((c) => q[c] >= p[c]) && CLASSES.some((c) => q[c] > p[c])));
  const profiles = maximal.map((counts, i) => {
    let surfaceMm = plinthMm;
    const shelves = [];
    for (const cls of CLASSES) for (let n = 0; n < counts[cls]; n++) {
      const clearMm = cfg.classes[cls].clearMm;
      shelves.push({ cls, surfaceMm, clearMm, V: (surfaceMm + cfg.classes[cls].gripMm) / 10,
        li: null, rwl: null, stair: false, assist: false, unvalidated: true });
      surfaceMm += clearMm + shelfMm;
    }
    return { id: `S-${i}`, code: `${counts.L}L/${counts.M}M/${counts.T}T`, counts, shelves,
      usedTopMm: surfaceMm - shelfMm, unusedTopMm: heightMm - surfaceMm + shelfMm,
      maxLi: null, extensions: [] };
  });
  return { profiles, stacksEnumerated: candidates.length, countVectors: profiles.length, landmarks: landmarks(cfg.operator) };
}
