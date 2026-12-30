// How changes travel between phones without anyone's getting lost.
//
// Each phone remembers what the database looked like last time ("base"). Saving
// sends only what this phone changed since then, column by column. Fetching
// merges what others changed with anything not sent yet. No outside code and no
// network in here, so it can be tested on its own.

// The same data always gives the same text, whatever order the parts are in.
export function canon(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canon(x ?? null)).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}
export const same = (a, b) => canon(a) === canon(b);
export const byId = (rows) => new Map(rows.map((r) => [r.id, r]));

// What this phone changed. `base` and `local` are Maps of id to database row.
export function diff(base, local) {
  const inserts = []; const updates = []; const removes = [];
  for (const [id, row] of local) {
    const old = base.get(id);
    if (!old) { inserts.push(row); continue; }
    const patch = {};
    for (const k of Object.keys(row)) if (!same(row[k], old[k])) patch[k] = row[k];
    if (Object.keys(patch).length) updates.push({ id, patch, old });
  }
  for (const id of base.keys()) if (!local.has(id)) removes.push(id);
  return { inserts, updates, removes };
}

// The same, as the server wants it. `was` and `from` say what it was changed from.
export function changeList(base, local) {
  const { inserts, updates, removes } = diff(base, local);
  return [
    ...inserts.map(({ id, ...row }) => ({ op: 'insert', id, row })),
    ...updates.map(({ id, patch, old }) => ({ op: 'update', id, patch, was: old.status, from: Object.fromEntries(Object.keys(patch).filter((k) => PARTS[k]).map((k) => [k, old[k]])) })),
    ...removes.map((id) => ({ op: 'remove', id })),
  ];
}

// Some columns hold several things at once, so they're mixed part by part:
// ticking a chore on one phone and renaming it on another keeps both.
// `old` is what the change was made from.
function mergeList(old, ours, theirs) {
  const has = (list, x) => (list || []).some((y) => same(x, y));
  return [...(theirs || []).filter((x) => has(ours, x) || !has(old, x)), ...(ours || []).filter((x) => !has(old, x) && !has(theirs, x))];
}
const plain = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
function mergeData(old, ours, theirs) {
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(old || {}), ...Object.keys(ours)])) {
    if (same(ours[k], old?.[k])) continue;
    if (k === 'log') out[k] = mergeList(old?.[k], ours[k], theirs[k]);
    else if (ours[k] === undefined) delete out[k];
    else if (plain(old?.[k]) && plain(ours[k]) && plain(theirs[k])) out[k] = mergeData(old[k], ours[k], theirs[k]);
    else out[k] = ours[k];
  }
  return out;
}
export const PARTS = { data: mergeData, skips: mergeList };

// What to show after fetching: their changes, plus ours that haven't been sent.
export function merge(base, local, remote) {
  const out = new Map();
  for (const [id, theirs] of remote) {
    const old = base.get(id); const ours = local.get(id);
    if (!ours) { if (!old) out.set(id, theirs); continue; } // we deleted it, and that's still to send
    if (!old || same(ours, old)) { out.set(id, theirs); continue; }
    // Once a message has been answered, a phone that was offline can't reopen it.
    if (theirs.status === 'done' && 'chases' in theirs && old.status !== 'done') { out.set(id, theirs); continue; }
    const row = { ...theirs };
    for (const k of Object.keys(ours)) if (!same(ours[k], old[k])) row[k] = PARTS[k] ? PARTS[k](old[k], ours[k], theirs[k]) : ours[k];
    out.set(id, row);
  }
  // New here and not sent yet. If it was in `base`, someone else deleted it.
  for (const [id, ours] of local) if (!remote.has(id) && !base.has(id)) out.set(id, ours);
  return out;
}
