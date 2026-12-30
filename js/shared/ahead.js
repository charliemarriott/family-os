// Spots what's about to go wrong, early enough to do something about it, and
// works out the best way to fix it. Used by Today, the rundown and the server's
// notifications, so they always agree. No side effects.
//
// Each problem is { key, kind, start, urgent, title, why, say, fixes, sorted }.
//   say    one short sentence for the rundown and notifications
//   fixes  what the buttons do, best first (carried out in js/ahead.js)
//   sorted whether this person may tick it off for everyone
// Ticked off problems are kept as { kind: 'sorted', id: sortedId(key), until }.

import { wall, dayStart, dayKey, occurrencesIn } from './recur.js';
import { clashes, clashText } from './clash.js';
import { liftFor, liftsToSort, liftsBy, freeParents, awayFor, isAway } from './lifts.js';
import { schoolOut, renewals } from './routines.js';
import { isYes } from './chase.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const join = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const goes = (e, id) => e.people.includes('all') || e.people.includes(id);
const linked = (e) => !!e.source?.startsWith('feed:');
const daysTo = (ms, now, tz) => Math.round((dayStart(ms, tz) - dayStart(now, tz)) / DAY);

export function clock(ms, tz) {
  const { h, mi } = wall(ms, tz);
  return `${h % 12 || 12}${mi ? `:${String(mi).padStart(2, '0')}` : ''}${h >= 12 ? 'pm' : 'am'}`;
}
// "today", "tomorrow", "on Friday", "on Fri 8 Jan"
export function dayWord(ms, now, tz) {
  const n = daysTo(ms, now, tz);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  return `on ${new Date(ms).toLocaleDateString('en-GB', { timeZone: tz, ...(n > 1 && n < 7 ? { weekday: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' }) }).replace(',', '')}`;
}

// A short, safe name for a problem, the same on every phone.
export function sortedId(key) {
  let a = 0x811c9dc5; let b = 0x1000193;
  for (let i = 0; i < key.length; i++) {
    a = Math.imul(a ^ key.charCodeAt(i), 0x01000193);
    b = Math.imul(b ^ key.charCodeAt(i), 0x5bd1e995) + i;
  }
  return `s-${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
}

// ---------- Lifts ----------
const covers = (r, e) => (r.action?.type === 'lift' ? [r.action] : r.action?.type === 'lifts' ? r.action.list || [] : [])
  .some((x) => x.event === e.id && x.start === e.start);
export const openAsk = (relays, e, from) => (relays || []).find((r) => r.status !== 'done' && r.from === from && covers(r, e));
const SAID_NO = /^(no|nope|sorry|can['’]?t|cannot|not)\b/i;
const saidNo = (relays, e) => (relays || []).filter((r) => r.status === 'done' && covers(r, e) && SAID_NO.test((r.reply || '').trim())).map((r) => r.to);

// Who took them the last couple of times, if it's always the same person.
export function usualDriver(e, items, now, tz) {
  const past = (items || []).filter((x) => x.kind === 'lift' && x.day && x.day < dayKey(now, tz) && x.by !== 'none' && (x.event === e.id || (linked(e) && x.source === e.source && x.title === e.title)));
  return past.length >= 2 && past.every((x) => x.by === past[0].by) ? past[0].by : null;
}

const liftCounts = ({ people, events, items }, now, tz) => Object.fromEntries(people.filter((p) => p.role === 'parent')
  .map((p) => [p.id, liftsBy(p.id, people, events, items, now - 7 * DAY, now + 7 * DAY, tz).length]));

// The fairest parent to ask: whoever usually does it, or has done fewest lately.
function bestDriver(e, family, counts, now, tz, first) {
  const { people, events, items, relays } = family;
  const no = saidNo(relays, e);
  const all = freeParents(e, people, events, items, tz);
  const free = all.filter((p) => !no.includes(p.id));
  const usual = usualDriver(e, items, now, tz);
  if (free.some((p) => p.id === usual)) return { by: usual, reason: 'usual', free, no };
  const order = [...free].sort((a, b) => counts[a.id] - counts[b.id] || (b.id === first) - (a.id === first));
  const reason = free.length === 1 ? 'only' : free.length && counts[order[0].id] < counts[order[1].id] ? 'fewer' : free.length ? 'either' : all.length ? 'refused' : 'nobody';
  return { by: order[0]?.id ?? null, reason, free, no };
}

// Shares out every unsettled lift between the parents who are free, evenly.
// Returns [{ e, by }], where `by` is null if nobody is free.
export function shareLifts(family, personId, now, tz) {
  const { people, events, relays } = family;
  let items = [...family.items];
  const counts = liftCounts(family, now, tz);
  return liftsToSort(people, events, items, now, now + 7 * DAY, tz)
    .filter((e) => !(relays || []).some((r) => r.status !== 'done' && covers(r, e)))
    .map((e) => {
      const { by } = bestDriver(e, { ...family, items }, counts, now, tz, personId);
      if (by) {
        counts[by] += 1;
        items = [...items, { kind: 'lift', event: e.id, day: dayKey(e.start, tz), by }]; // so they aren't given two at once
      }
      return { e, by };
    });
}

// ---------- Moving things ----------
// Things people do in their own time. Anything booked with someone else can't
// be moved with a tap, so those open instead.
const OWN_TIME = /\b(gym|run|jog|walk|bike ride|coffee|shopping|errands?|call|catch[- ]?up|study|studying|revision|revise|homework|tidy|clean|cleaning|ironing|diy|gardening|reading)\b/i;
const BOOKED = /\b(school|club|class|lesson|race|parkrun|training|session|dry clean\w*)\b/i;
const canMove = (e) => !e.allDay && !linked(e) && !e.people.includes('all') && OWN_TIME.test(e.title) && !BOOKED.test(e.title);

// The nearest time that day when everyone going is free, half an hour clear of `avoid`.
function newTime(e, avoid, { people, events, items }, now, tz) {
  const d0 = dayStart(e.start, tz);
  const long = e.end - e.start;
  const busy = occurrencesIn(events, d0, d0 + DAY, tz).filter((x) => !x.allDay && !(x.id === e.id && x.start === e.start)
    && e.people.some((p) => goes(x, p) || liftFor(x, items, people, tz) === p));
  const ok = (t) => {
    const from = wall(t, tz); const to = wall(t + long, tz);
    return t > now + HOUR && from.h >= 8 && (to.h < 21 || (to.h === 21 && !to.mi)) && to.d === from.d
      && !busy.some((x) => t < x.end && x.start < t + long) && !(t < avoid.end + 30 * MIN && avoid.start - 30 * MIN < t + long);
  };
  for (let n = 1; n <= 24; n++) for (const t of [e.start + n * 30 * MIN, e.start - n * 30 * MIN]) if (ok(t)) return t;
  return null;
}
function moveFix(e, avoid, family, now, tz) {
  const t = canMove(e) ? newTime(e, avoid, family, now, tz) : null;
  return t ? { type: 'move', label: `Move ${e.title} to ${clock(t, tz)}`, event: e.id, at: e.start, start: t, end: t + e.end - e.start } : null;
}
const openFix = (e) => ({ type: 'open', label: `Change ${e.title}`, event: e.id, at: e.start });

// ---------- Trips and parties ----------
const PARTY = /\bparty\b/i;
const NO_PRESENT = /\b(work|office|staff|leaving|christmas|xmas|new year|halloween|school|class|search|dinner|watch|wrap|hen|stag)\b/i;
const TRIP = /\b(holiday|abroad|flights?|fly|flying|ski|skiing|airport|eurostar|trip to)\b/i;
const NOT_TRIP = /\b(school holidays?|(?:christmas|easter|summer) holidays|bank holiday|holiday club|half[- ]?term|dry ski|ski lesson)\b/i;

const same = (a, b) => { const p = (x) => x.toLowerCase().replace(/(?:es|s)$/, '').trim(); return p(a) === p(b); };
// What tonight's dinner needs that's still on the shopping list.
export function stillToBuy(items, now, tz) {
  const meal = (items || []).find((x) => x.kind === 'meal' && x.date === dayKey(now, tz));
  const need = (items || []).filter((x) => x.kind === 'shop' && !x.done && (meal?.ingredients || []).some((i) => same(i, x.text)));
  return { meal, need };
}

// ---------- Everything ----------
// `group: false` lists every lift by itself instead of "4 lifts to sort".
const BRING = [
  [/\bworld book day\b|\b(?:fancy dress|dress(?:ing)?[- ]up)\b/i, 'a costume'],
  [/\b(?:cake|bake) sale\b/i, 'cakes'],
  [/\bchristmas jumper day\b/i, 'a Christmas jumper'],
];

export function spot(family, personId, now, tz, { group = true } = {}) {
  const { people, events, relays = [] } = family;
  const items = family.items || [];
  const f = { people, events, relays, items };
  const me = people.find((p) => p.id === personId);
  if (!me) return [];
  const parent = me.role === 'parent';
  const parents = people.filter((p) => p.role === 'parent');
  const name = (id) => people.find((p) => p.id === id)?.name ?? 'Someone';
  const you = (id) => (id === personId ? 'you' : name(id));
  const who = (e) => (e.people.includes('all') ? 'Everyone' : join(e.people.map(name)));
  const when = (ms) => `${clock(ms, tz)} ${dayWord(ms, now, tz)}`;
  const out = [];
  const add = (p) => out.push({ urgent: false, fixes: [], sorted: parent, ...p, fixes: (p.fixes || []).filter(Boolean) });
  const waiting = (e) => openAsk(relays, e, personId);
  // How a question sent by one of these buttons is going.
  const asked = (text, since = 0) => {
    const all = relays.filter((r) => r.text === text && (r.created ?? r.deliveredAt ?? now) >= since);
    const yes = all.find((r) => r.status === 'done' && isYes(r.reply));
    const open = all.find((r) => r.status !== 'done');
    const no = all.filter((r) => r.status === 'done' && SAID_NO.test((r.reply || '').trim())).map((r) => r.to);
    const said = open?.from === personId ? ` You’ve asked ${name(open.to)}.` : open ? ` ${name(open.from)} has asked ${name(open.to)}.` : no.length ? ` ${join(no.map((x) => (x === personId ? 'You' : name(x))))} can’t.` : '';
    return { yes, open, no, said, ask: parents.find((p) => p.id !== personId && !open && !no.includes(p.id)) };
  };

  // ----- Lifts nobody has said yes to -----
  const counts = liftCounts(f, now, tz);
  const liftProblem = (e) => {
    const asked = waiting(e);
    const best = bestDriver(e, f, counts, now, tz, personId);
    const others = parents.filter((p) => p.id !== personId && !best.no.includes(p.id));
    const mine = { type: 'lift', label: 'I’ll take them', event: e.id, at: e.start, by: personId };
    const ask = (id) => ({ type: 'ask-lift', label: `Ask ${name(id)}`, event: e.id, at: e.start, to: id });
    const none = { type: 'lift', label: 'No lift needed', event: e.id, at: e.start, by: 'none' };
    const cant = best.no.length ? `${join(best.no.map((x) => (x === personId ? 'You' : name(x))))} can’t do it. ` : '';
    let why = {
      usual: `${best.by === personId ? 'You' : name(best.by)} usually ${best.by === personId ? 'do' : 'does'} this one.`,
      only: `Only ${best.by === personId ? 'you are' : `${name(best.by)} is`} free then.`,
      fewer: `${best.by === personId ? 'You have' : `${name(best.by)} has`} fewer lifts this week.`,
      either: best.free.length === 2 ? 'You’re both free then.' : 'More than one of you is free.',
      refused: 'Is there anyone else who could help?', nobody: 'No parent is free then.',
    }[best.reason];
    let fixes = best.by === personId ? [mine, ...others.map((p) => ask(p.id))] : best.by ? [ask(best.by), mine] : [];
    if (best.by === personId && best.reason === 'usual' && e.repeat) fixes = [{ ...mine, label: 'I’ll do it every time', always: true }, mine];
    if (!best.by) {
      const near = occurrencesIn(events, e.start - HOUR, e.end + HOUR, tz).filter((x) => !x.allDay && !(x.id === e.id && x.start === e.start));
      const freeAt = (p, t) => !awayFor(p, t, t + 1, events, tz) && !near.some((x) => (goes(x, p) || liftFor(x, items, people, tz) === p) && t > x.start - 15 * MIN && t < x.end + 15 * MIN);
      if (best.reason === 'nobody') {
        // Someone may still manage one end of it.
        const there = parents.find((p) => freeAt(p.id, e.start)); const back = parents.find((p) => freeAt(p.id, e.end));
        if (there && back) why = `Nobody’s free for all of it, but ${you(there.id)} could drop off and ${there === back ? 'pick up' : `${you(back.id)} could pick up`}.`;
        else if (there || back) why = `Nobody’s free for all of it, but ${you((there || back).id)} could ${there ? 'drop off' : 'pick up'}.`;
        const gone = parents.filter((p) => awayFor(p.id, e.start, e.end, events, tz));
        if (gone.length && !there && !back) why = `${join(gone.map((p) => you(p.id))).replace(/^y/, 'Y')} ${gone.length > 1 || gone[0].id === personId ? 'are' : 'is'} away${gone.length < parents.length ? ' and nobody else is free' : ''}.`;
        const blocks = near.filter((x) => x.start < e.end && e.start < x.end && parents.some((p) => goes(x, p.id)));
        const move = blocks.filter((x) => goes(x, personId)).map((x) => moveFix(x, e, f, now, tz)).find(Boolean);
        if (move) fixes.push(move);
      }
      const helper = people.find((p) => p.role !== 'parent' && p.independent && !best.no.includes(p.id) && !e.people.includes(p.id) && p.id !== personId
        && !near.some((x) => goes(x, p.id) && x.start < e.end && e.start < x.end));
      if (helper) fixes.push(ask(helper.id));
      fixes.push(mine);
    }
    if (asked) { why = `You’ve asked ${name(asked.to)}. No answer yet.`; fixes = [mine]; }
    else why = cant + why;
    const tip = asked ? ` ${name(asked.to)} hasn’t answered.` : ['only', 'usual'].includes(best.reason) && best.by !== personId ? ` ${name(best.by)} ${best.reason === 'only' ? 'is free' : 'usually does it'}.` : best.reason === 'nobody' ? ' No parent is free.' : '';
    add({
      key: `lift|${e.id}|${e.start}`, kind: 'lift', start: e.start, urgent: e.start - now < 36 * HOUR, nobody: best.reason === 'nobody', sorted: false,
      title: `Nobody’s taking ${who(e)} to ${e.title}`, why: `${when(e.start)[0].toUpperCase()}${when(e.start).slice(1)}. ${why}`,
      say: `Nobody’s taking ${who(e)} to ${e.title} at ${when(e.start)}.${tip}`, fixes: [...fixes, none],
    });
  };
  if (parent) {
    // One they've been asked about is already at the top of their screen.
    // One they've asked about can wait for the answer, until it's close or it's gone quiet.
    const patient = (e) => { const r = waiting(e); return r && e.start - now > DAY && now - (r.deliveredAt ?? now) < 20 * HOUR; };
    const open = liftsToSort(people, events, items, now, now + 7 * DAY, tz).filter((e) => !patient(e) && !relays.some((r) => r.to === personId && r.status !== 'done' && covers(r, e)));
    const nobody = (e) => !freeParents(e, people, events, items, tz).length;
    // Three or more would push everything else off the screen, so they share a card.
    const easy = open.filter((e) => !nobody(e) && !waiting(e));
    const together = group && easy.length >= 3;
    for (const e of open) {
      if (easy.includes(e) ? !together && (e.start - now < 3 * DAY || !group) : nobody(e) || e.start - now < 3 * DAY) liftProblem(e);
    }
    if (together) {
      const first = `${who(easy[0])} to ${easy[0].title}`;
      add({
        key: `lifts|${easy.map((e) => `${e.id}${e.start}`).join('|')}`, kind: 'lifts', start: easy[0].start, urgent: easy[0].start - now < 36 * HOUR, sorted: false,
        title: `${easy.length} lifts to sort this week`, why: `First is ${first}, ${when(easy[0].start)}.`,
        say: `${easy.length} lifts need sorting, starting with ${first} at ${when(easy[0].start)}.`, fixes: [{ type: 'share', label: 'Share them out' }],
      });
    }
  }

  // ----- In two places at once -----
  const driving = (e, id) => !goes(e, id) && liftFor(e, items, people, tz) === id;
  // Hands a lift to another parent who's free.
  const swap = (e, from) => {
    if (openAsk(relays, e, personId)) return null;
    const to = freeParents(e, people, events, items, tz).filter((p) => p.id !== from && !saidNo(relays, e).includes(p.id)).sort((a, b) => (b.id === personId) - (a.id === personId))[0];
    if (!to || !parent) return null;
    if (to.id === personId) return { type: 'lift', label: `I’ll take ${who(e)}`, event: e.id, at: e.start, by: to.id };
    // Only the person giving a lift can hand it on.
    return from === personId ? { type: 'ask-lift', label: `Ask ${to.name} to take ${who(e)}`, event: e.id, at: e.start, to: to.id } : null;
  };
  const clashKey = (kind, a, b) => `${kind}|${a.id}|${b.id}|${a.repeat && b.repeat ? [a, b].map((x) => clock(x.start, tz)).join('|') : `${a.start}|${b.start}`}`;
  const maySort = (ids) => parent || (!!me.independent && ids.every((x) => x === personId));
  for (const c of clashes(people, events, now, now + 7 * DAY, tz, items)) {
    if (c.kind !== 'double' || (!parent && !c.who.includes(personId))) continue;
    const [a, b] = c.events;
    const drives = [a, b].find((e) => c.who.every((id) => driving(e, id)));
    const asked = drives && openAsk(relays, drives, personId);
    const mine = [a, b].filter((e) => !linked(e) && (parent || goes(e, personId)));
    const text = clashText(c, name).replace(/^(\S+) has /, (m, n) => (c.who.length === 1 && c.who[0] === personId ? 'You have ' : `${n} has `));
    add({
      key: clashKey('clash', a, b), kind: 'clash', start: c.start, urgent: c.start - now < 36 * HOUR, forever: !!(a.repeat && b.repeat), sorted: maySort(c.who),
      title: drives && c.who.length === 1 ? `${c.who[0] === personId ? 'You’re' : `${name(c.who[0])} is`} taking ${who(drives)} to ${drives.title}, but ${c.who[0] === personId ? 'you have' : 'has'} ${(drives === a ? b : a).title}` : text,
      why: `${a.title} is ${clock(a.start, tz)} to ${clock(a.end, tz)} ${dayWord(a.start, now, tz)}, ${b.title} starts at ${clock(b.start, tz)}.${asked ? ` You’ve asked ${name(asked.to)}.` : ''}`,
      say: `${text.replace(' at the same time', ` at the same time ${dayWord(c.start, now, tz)}`)}.`,
      fixes: [drives && c.who.length === 1 ? swap(drives, c.who[0]) : null, moveFix(a, b, f, now, tz) || moveFix(b, a, f, now, tz), ...mine.slice(-2).reverse().map(openFix)].filter(Boolean).slice(0, 2),
    });
  }

  // ----- Down to drive on a day they're away -----
  if (parent) {
    for (const p of parents) {
      for (const e of liftsBy(p.id, people, events, items, now, now + 7 * DAY, tz)) {
        const gone = awayFor(p.id, e.start, e.end, events, tz);
        if (!gone) continue;
        const mine = p.id === personId;
        const text = `${mine ? 'You’re' : `${p.name} is`} down to take ${who(e)} to ${e.title}, but ${isAway(gone, mine)}`;
        add({
          key: `gone|${gone.id}|${e.id}|${e.start}`, kind: 'clash', start: e.start, urgent: e.start - now < 36 * HOUR, title: text,
          why: `${when(e.start)[0].toUpperCase()}${when(e.start).slice(1)}.${openAsk(relays, e, personId) ? ` You’ve asked ${name(openAsk(relays, e, personId).to)}.` : ''}`,
          say: `${text} ${dayWord(e.start, now, tz)}.`, fixes: [swap(e, p.id), linked(gone) ? null : openFix(gone)],
        });
      }
    }
  }

  // ----- Not enough time to get from one to the next -----
  const near = occurrencesIn(events, now, now + 3 * DAY, tz).filter((e) => !e.allDay && e.start > now);
  for (const id of parent ? people.map((p) => p.id) : [personId]) {
    const list = near.filter((e) => e.location && (goes(e, id) || driving(e, id)));
    for (const a of list) {
      const b = list.find((x) => x.start >= a.end && x.start - a.end < 15 * MIN && x.location.trim().toLowerCase() !== a.location.trim().toLowerCase());
      if (!b || out.some((p) => p.key === clashKey('tight', a, b))) continue;
      const gap = Math.round((b.start - a.end) / MIN);
      const text = `${id === personId ? 'You have' : `${name(id)} has`} ${gap ? `${gap} minutes` : 'no time'} to get from ${a.title} to ${b.title}`;
      add({
        key: clashKey('tight', a, b), kind: 'tight', start: b.start, urgent: b.start - now < 36 * HOUR, forever: !!(a.repeat && b.repeat), sorted: maySort([id]),
        title: text, why: `${a.location} to ${b.location}, ${dayWord(b.start, now, tz)} at ${clock(a.end, tz)}.`, say: `${text} ${dayWord(b.start, now, tz)}.`,
        fixes: [driving(b, id) ? swap(b, id) : driving(a, id) ? swap(a, id) : null],
      });
    }
  }

  if (parent) {
    // ----- No school, and nobody home -----
    const kids = people.filter((p) => p.role !== 'parent' && !p.independent);
    for (let n = 0; n < 14; n++) {
      const d0 = dayStart(now, tz, n);
      if ([0, 6].includes(wall(d0, tz).wd)) continue;
      const off = kids.filter((p) => schoolOut(p.id, d0, events, tz));
      if (!off.length) continue;
      const list = occurrencesIn(events, d0 + 9 * HOUR, d0 + 15 * HOUR, tz).filter((e) => !e.allDay && e.end > now);
      // If the children are going along too, they aren't home alone.
      const alone = (e, p) => (goes(e, p.id) || liftFor(e, items, people, tz) === p.id) && !off.some((k) => goes(e, k.id));
      const at = list.map((e) => Math.max(e.start, d0 + 9 * HOUR)).find((t) => parents.every((p) => list.some((e) => alone(e, p) && e.start <= t && t < e.end)));
      if (at === undefined) continue;
      const busy = parents.map((p) => [p, list.find((e) => alone(e, p) && e.start <= at && at < e.end)]);
      const date = new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: tz }).replace(',', '');
      const names = join(off.map((p) => p.name));
      const text = `if you can be with ${names} on ${date} at ${clock(at, tz)}, because there’s no school`;
      const q = asked(text);
      if (q.yes || q.open?.to === personId) continue;
      const mine = busy.find(([p]) => p.id === personId)?.[1];
      add({
        key: `school|${dayKey(at, tz)}|${off.map((p) => p.id).join()}`, kind: 'school', start: at, urgent: at - now < 36 * HOUR,
        title: `No school for ${names} ${dayWord(at, now, tz)}, and nobody’s free at ${clock(at, tz)}`,
        why: `${join(busy.map(([p, e]) => `${p.id === personId ? 'you have' : `${p.name} has`} ${e.title}`)).replace(/^y/, 'Y')}.${q.said}`,
        say: `No school for ${names} ${dayWord(at, now, tz)}, and nobody’s free at ${clock(at, tz)}.`,
        fixes: [q.ask ? { type: 'ask', label: `Ask ${q.ask.name}`, to: q.ask.id, text } : null, mine && !linked(mine) ? openFix(mine) : null],
      });
    }

    // ----- Tonight's dinner isn't bought yet -----
    const { meal, need } = stillToBuy(items, now, tz);
    if (need.length && wall(now, tz).h < 19) {
      const what = join(need.map((x) => x.text.toLowerCase()));
      const text = `if you can pick up ${what} for tonight`;
      const q = asked(text, dayStart(now, tz)); // the same words may have been used last week
      // Whoever said yes keeps the list. Everyone else can stop thinking about it.
      if ((q.yes ? q.yes.to === personId : q.open?.to !== personId)) {
        add({
          key: `buy|${meal.date}|${need.map((x) => x.id).sort().join()}`, kind: 'buy', start: dayStart(now, tz) + 17 * HOUR, urgent: true,
          title: `Still to buy for tonight: ${what}`, why: `For ${meal.title.toLowerCase()}.${q.yes ? ' You said you’d get it.' : q.said}`, say: `Still to buy for tonight: ${what}.`, sorted: false,
          fixes: [{ type: 'bought', label: need.length > 1 ? 'Got them' : 'Got it', ids: need.map((x) => x.id) }, q.ask && !q.yes ? { type: 'ask', label: `Ask ${q.ask.name}`, to: q.ask.id, text, urgent: true } : null],
        });
      }
    }

    // ----- A party needs a present -----
    for (const e of occurrencesIn(events, now, now + 8 * DAY, tz)) {
      if (e.start < now || !PARTY.test(e.title) || NO_PRESENT.test(e.title) || /no (?:presents?|gifts?)/i.test(e.notes || '')) continue;
      // Grown-ups' parties are their own business.
      if (!e.people.some((id) => kids.some((k) => k.id === id))) continue;
      // Their own party: "Monty's party", but not "Monty's friend's party".
      if (people.some((p) => new RegExp(`^${p.name.replace(/[^\p{L}\p{N} ]/gu, '.')}['’]?s?(?: \\w+)?(?: birthday)? party$`, 'iu').test(e.title) && goes(e, p.id))) continue;
      const item = `Present for ${e.title}`;
      if (items.some((x) => x.kind === 'shop' && x.text === item)) continue;
      add({
        key: `party|${e.id}|${e.start}`, kind: 'party', start: e.start, title: `${e.title} is ${dayWord(e.start, now, tz)}`, why: `${who(e)} may need a present and a card.`,
        say: `${e.title} is ${dayWord(e.start, now, tz)}, so a present may be needed.`, fixes: [{ type: 'shop', label: 'Add one to the shopping list', items: [item], done: true }],
      });
    }
  }

  // ----- School days that need something bought or made -----
  if (parent) {
    const kids = people.filter((p) => p.role !== 'parent' && !p.independent);
    for (const e of occurrencesIn(events, dayStart(now, tz, 1), now + 8 * DAY, tz)) {
      const need = BRING.find(([re]) => re.test(e.title))?.[1];
      const off = kids.filter((k) => goes(e, k.id));
      if (!need || !off.length || /^(?:no|cancelled)\b|\bcancelled\b/i.test(e.title)) continue;
      const item = `${need[0].toUpperCase()}${need.slice(1)} for ${e.title}`;
      if (items.some((x) => x.kind === 'shop' && x.text === item)) continue;
      add({
        key: `bring|${e.id}|${e.start}`, kind: 'party', start: e.start, title: `${e.title} is ${dayWord(e.start, now, tz)}`, why: `${join(off.map((k) => k.name))} may need ${need}.`,
        say: `${e.title} is ${dayWord(e.start, now, tz)}, so ${join(off.map((k) => k.name))} may need ${need}.`, fixes: [{ type: 'shop', label: 'Add it to the shopping list', items: [item], done: true }],
      });
    }
  }

  // ----- A passport that won't last the trip -----
  const trips = [
    ...items.filter((x) => x.kind === 'countdown').map((x) => ({ title: x.title, start: x.date, end: x.date })),
    ...occurrencesIn(events, now, now + 180 * DAY, tz),
  ].filter((x) => x.start > now && x.start < now + 180 * DAY && TRIP.test(x.title) && !NOT_TRIP.test(x.title)).sort((a, b) => a.start - b.start);
  for (const x of renewals(items, now, tz).filter((y) => y.who === personId && /\bpassport/i.test(y.title))) {
    const until = dayStart(now, tz, x.days);
    const trip = trips.find((y) => until < y.end + 92 * DAY);
    if (!trip) continue;
    const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: tz });
    const before = until < trip.end;
    add({
      key: `passport|${x.id}|${x.date}|${trip.start}`, kind: 'passport', start: trip.start, sorted: true,
      title: before ? `${x.title} runs out before ${trip.title}` : `${x.title} runs out soon after ${trip.title}`,
      why: `It runs out on ${day(until)} and you’re away from ${day(trip.start)}.${before ? '' : ' Much of Europe wants three months left on it.'}`,
      say: `${x.title} runs out ${before ? 'before' : 'soon after'} ${trip.title}.`, fixes: [{ type: 'todo', label: 'Remind me to renew it', text: `to renew ${x.title} before ${trip.title}`, done: true }],
    });
  }

  const done = new Set(items.filter((x) => x.kind === 'sorted' && !(x.until < now)).map((x) => x.id));
  return out.filter((p) => !done.has(sortedId(p.key))).sort((a, b) => b.urgent - a.urgent || a.start - b.start);
}

// Mornings when a problem is worth a mention: today, tomorrow, three days off
// and a week off. The app shows it the whole time.
export const worthSaying = (p, now, tz) => [0, 1, 3, 7].includes(daysTo(p.start, now, tz)) || (p.kind === 'passport' && [28, 56, 90].includes(daysTo(p.start, now, tz)));

// Puts the most useful sentences first and stops before a phone would cut it off.
export function fit(parts, max = 178) {
  let out = '';
  for (const p of parts.filter(Boolean)) {
    if (!out) out = p;
    else if (out.length + 1 + p.length <= max) out += ` ${p}`;
  }
  return out;
}
