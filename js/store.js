const KEY = 'basketball-live.v1';
const EMPTY = { settings: {}, log: [], bestStreak: 0, bestDunk: 0, dunks: {} };

export function load() {
  try { return { ...structuredClone(EMPTY), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return structuredClone(EMPTY); }
}
export function save(data) {
  try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* private mode: play on without records */ }
}
