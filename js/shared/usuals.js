// What the family tends to buy, and how often, so the list can suggest it.
//
// Kept as one thing in the household list: { things: { milk: { text, n, last, gap, was } } }
// n: times bought. last: when. gap: usual days between. was: how it looked before
// the last tick, in case that was a slip.

const DAY = 864e5;
const MOST = 120;
const keyOf = (text) => text.trim().toLowerCase().replace(/\s+/g, ' ').replace(/(?<=[a-z]{3})s$/, '');

export function bought(things, text, now) {
  const key = keyOf(text);
  if (!key) return things;
  const old = things[key];
  // Twice in one day is one shop.
  if (old && now - old.last < DAY / 2) return things;
  const days = old ? (now - old.last) / DAY : null;
  const { was, ...before } = old || {};
  const gap = days === null ? null : old.gap === null ? days : old.gap * 0.6 + days * 0.4;
  const out = { ...things, [key]: { text, n: (old?.n || 0) + 1, last: now, gap: gap && Math.round(gap * 10) / 10, was: old ? before : null } };
  const keys = Object.keys(out);
  if (keys.length > MOST) delete out[keys.sort((a, b) => out[a].last - out[b].last)[0]];
  return out;
}

export function notBought(things, text, now) {
  const key = keyOf(text); const old = things[key];
  if (!old || now - old.last > DAY / 2) return things;
  const { [key]: gone, ...rest } = things;
  return old.was ? { ...rest, [key]: { ...old.was, was: null } } : rest;
}

// Things that are probably running out, most overdue first. `have` is what's on the list already.
export function runningLow(things, have, now, most = 6) {
  const listed = new Set(have.map(keyOf));
  return Object.entries(things || {})
    .map(([key, x]) => ({ key, text: x.text, late: x.gap ? (now - x.last) / DAY / Math.max(x.gap, 2) : 0, n: x.n }))
    // Ready a little early. Something not bought for ages has probably been given up on.
    .filter((x) => x.n >= 2 && x.late >= 0.85 && x.late < 5 && !listed.has(x.key))
    .sort((a, b) => b.n * Math.min(b.late, 2) - a.n * Math.min(a.late, 2)).slice(0, most);
}
