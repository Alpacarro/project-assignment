// Which existing cabinets feed the new room.
export const SCOPE_LABEL = 'WS1–WS74 + J, K, L, O';

export const normCabinet = (c) => String(c ?? '').trim().toUpperCase();
export const normDrawer = (d) => String(d ?? '').trim().toUpperCase();

export function inScopeCabinet(cab) {
  return /^WS([1-9]|[1-6][0-9]|7[0-4])$/.test(cab) || ['J', 'K', 'L', 'O'].includes(cab);
}
