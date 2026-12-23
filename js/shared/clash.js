// Spots when someone is meant to be in two places at once, or when the kids
// have something on and no parent is free to take them.

import { occurrencesIn } from './recur.js';
import { needsLift, liftFor } from './lifts.js';

const overlap = (a, b) => a.start < b.end && b.start < a.end;

// Returns [{ key, who: [person ids], events: [a, b], kind: 'double' | 'nobody-free', start }]
// Whoever is giving a lift counts as being there too.
export function clashes(people, events, from, to, tz, items = []) {
  const list = occurrencesIn(events, from, to, tz).filter((e) => !e.allDay);
  const driver = new Map(list.map((e) => [e, liftFor(e, items, people, tz)]));
  const goes = (e, id) => e.people.includes('all') || e.people.includes(id) || driver.get(e) === id;
  const parents = people.filter((p) => p.role === 'parent').map((p) => p.id);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length && list[j].start < a.end; j++) {
      const b = list[j];
      const who = people.map((p) => p.id).filter((id) => goes(a, id) && goes(b, id));
      // The same thing entered twice isn't a clash worth shouting about.
      if (who.length && a.title.toLowerCase() !== b.title.toLowerCase()) out.push({ key: `${a.id}-${b.id}-${a.start}`, kind: 'double', who, events: [a, b], start: b.start });
    }
    if (needsLift(a, people) && !driver.get(a)) {
      const busy = parents.map((p) => list.find((b) => b !== a && goes(b, p) && overlap(a, b)));
      if (busy.every(Boolean)) out.push({ key: `free-${a.id}-${a.start}`, kind: 'nobody-free', who: a.people, events: [a, ...new Set(busy)], start: a.start });
    }
  }
  return out;
}

const join = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
export function clashText(c, name) {
  if (c.kind === 'nobody-free') return `${join(c.who.map(name))} ${c.who.length > 1 ? 'have' : 'has'} ${c.events[0].title}, but no parent is free then`;
  return `${join(c.who.map(name))} ${c.who.length > 1 ? 'have' : 'has'} ${c.events[0].title} and ${c.events[1].title} at the same time`;
}
