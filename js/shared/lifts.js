// Who's taking the kids. Used by the app and by the server's notifications.
//
// A lift is kept apart from its event, because events from linked calendars
// can't be changed here: { kind: 'lift', event, day, by, title, source, at }.
// `by` is a person or 'none' (no lift needed). `day` is null for "every time".

import { occurrencesIn, dayKey } from './recur.js';

export const liftId = (e, day) => `l-${e.id.slice(0, 45)}${day ? `-${day}` : ''}`;

// Only the kids are going, and they can't get there by themselves.
export function needsLift(e, people) {
  if (e.allDay || e.title === 'Busy' || e.people.includes('all') || !people.some((p) => p.role === 'parent')) return false;
  const going = e.people.map((id) => people.find((p) => p.id === id)).filter(Boolean);
  return going.length > 0 && going.every((p) => p.role !== 'parent' && !p.independent);
}

// A person's id, 'none', or null when nobody has said.
export function liftFor(e, items, people, tz) {
  const day = dayKey(e.start, tz);
  const known = (items || []).filter((x) => x.kind === 'lift' && (x.by === 'none' || people.some((p) => p.id === x.by)));
  const always = (x) => !x.day && (x.event === e.id || (x.source && x.source === e.source && x.title === e.title));
  const hit = known.find((x) => x.event === e.id && x.day === day) || known.filter(always).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
  return hit ? hit.by : null;
}

export const liftsToSort = (people, events, items, from, to, tz) => occurrencesIn(events, from, to, tz)
  .filter((e) => e.start >= from && needsLift(e, people) && !liftFor(e, items, people, tz));

export const liftsBy = (personId, people, events, items, from, to, tz) => occurrencesIn(events, from, to, tz)
  .filter((e) => e.start >= from && !e.people.includes('all') && !e.people.includes(personId) && liftFor(e, items, people, tz) === personId);

// Parents with nothing else on, counting lifts they've already said yes to.
// "Dad in Leeds", "Work trip": all day, and it takes them away. A birthday or bin day doesn't.
const AWAY = /\b(?:away(?! (?:game|match|day kit))|trip|conference|travell?ing|abroad|holiday|out of town|overnight|offsite)\b/i;
const IN_PLACE = /\b(?:in|to) (?!School|Year|Class|Assembly|Reception|Costume|PJ|Half|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)\p{Lu}\p{L}{2,}/u;
const NOT_AWAY = /\b(?:bank holiday|school|half[- ]?term|book|pay for|deposit|holiday club)\b/i;
export function awayFor(personId, from, to, events, tz) {
  return occurrencesIn(events.filter((x) => x.allDay && x.people.includes(personId) && !NOT_AWAY.test(x.title) && (AWAY.test(x.title) || IN_PLACE.test(x.title))), from, to, tz)[0] || null;
}

export function freeParents(e, people, events, items, tz) {
  const around = occurrencesIn(events, e.start, e.end, tz).filter((x) => !x.allDay && !(x.id === e.id && x.start === e.start));
  return people.filter((p) => p.role === 'parent' && !awayFor(p.id, e.start, e.end, events, tz) && !around.some((x) => x.people.includes('all') || x.people.includes(p.id) || liftFor(x, items, people, tz) === p.id));
}

// "Bring a packed lunch", if the notes say so.
export function bringNote(e) {
  const m = (e.notes || '').match(/(?:^|[\n.;]\s*|\bplease\s+)((?:bring|wear|pack)\s[^.\n;]{3,100})/i);
  return m ? m[1][0].toUpperCase() + m[1].slice(1).trim() : '';
}
