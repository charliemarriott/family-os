// Family OS: the "brain" for version one.
//
// It decides when a relayed message reaches someone (a sensible moment, not
// straight away), chases reminders until they're done, works out each person's
// nudges and writes their morning rundown. All of it runs on this device with
// simple rules, so it costs nothing.

import { store, uid } from './store.js';
import { startOfDay, addDays, atMinutes } from './parser.js';
import { occurrencesIn, dayKey } from './shared/recur.js';
import { needsLift, liftFor, liftsToSort, liftsBy, freeParents, liftId, bringNote } from './shared/lifts.js';
import { canChase, chaseGap, isYes, tooLate, asQuestion } from './shared/chase.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------- Clock ----------
// The settings let you "pretend it's" another time to try the prototype out.
export function now() {
  return Date.now() + (store.state?.settings?.clockOffset || 0);
}

// ---------- Formatting ----------
export function fmtTime(ms) {
  const d = new Date(ms);
  let h = d.getHours();
  const m = d.getMinutes();
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')}${ap}` : `${h}${ap}`;
}

export function fmtDay(ms, ref = now(), { long = false } = {}) {
  const diff = Math.round((startOfDay(ms) - startOfDay(ref)) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  const d = new Date(ms);
  if (diff > 1 && diff < 7 && !long) return d.toLocaleDateString('en-GB', { weekday: 'long' });
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function fmtDate(ms) {
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

export function fmtAgo(ms, ref = now()) {
  const diff = ref - ms;
  if (diff < 2 * MIN) return 'just now';
  if (diff < HOUR) return `${Math.round(diff / MIN)} min ago`;
  if (diff < DAY && startOfDay(ms) === startOfDay(ref)) return `${fmtTime(ms)} today`;
  return `${fmtDay(ms, ref).toLowerCase() === 'yesterday' ? 'yesterday' : fmtDay(ms, ref)} at ${fmtTime(ms)}`;
}

export function fmtIn(ms, ref = now()) {
  const diff = ms - ref;
  if (diff <= MIN) return 'now';
  if (diff < HOUR) return `in ${Math.round(diff / MIN)} min`;
  if (diff < 1.5 * HOUR) return 'in about an hour';
  if (diff < 12 * HOUR) return `in ${Math.round(diff / HOUR)} hours`;
  return `${fmtDay(ms, ref).replace(/^To/, 'to')} at ${fmtTime(ms)}`;
}

export function eventWhen(e, ref = now()) {
  const day = fmtDay(e.start, ref);
  if (e.allDay) return `${day}, all day`;
  return `${day}, ${fmtTime(e.start)}`;
}

// ---------- People and events ----------
export function nameOf(id) {
  return store.person(id)?.name ?? 'Someone';
}

export function isFor(e, personId) {
  return e.people.includes('all') || e.people.includes(personId);
}

export function eventsFor(personId, from, to) {
  // Repeating events come back once for each time they happen.
  return occurrencesIn(store.state.events.filter((e) => personId === 'all' || isFor(e, personId)), from, to);
}

export function whoLabel(e) {
  if (e.people.includes('all')) return 'Everyone';
  return e.people.map(nameOf).join(' & ');
}

// ---------- Sensible moments ----------
// The next time after `after` that sits inside one of this person's good
// times and doesn't clash with anything in their calendar.
export function nextGoodMoment(personId, after) {
  const person = store.person(personId);
  const windows = person?.goodTimes?.length ? person.goodTimes : [[8 * 60, 20 * 60]];
  const t0 = Math.ceil(after / (5 * MIN)) * 5 * MIN;
  const busy = eventsFor(personId, t0 - DAY, t0 + 9 * DAY).filter((e) => !e.allDay);

  for (let d = 0; d < 8; d++) {
    const day = addDays(startOfDay(t0), d);
    const sorted = [...windows].sort((a, b) => a[0] - b[0]);
    for (const [ws, we] of sorted) {
      let t = Math.max(t0, atMinutes(day, ws));
      const end = atMinutes(day, we);
      let guard = 0;
      while (t < end && guard++ < 50) {
        const clash = busy.find((e) => t >= e.start - 10 * MIN && t < e.end + 10 * MIN);
        if (!clash) return t;
        t = clash.end + 10 * MIN;
      }
    }
  }
  return t0;
}

export function whyThisMoment(personId, at) {
  const before = eventsFor(personId, at - DAY, at + MIN)
    .filter((e) => !e.allDay && e.end <= at && at - e.end <= 45 * MIN)
    .sort((a, b) => b.end - a.end)[0];
  if (before) return `after ${before.title}`;
  return 'at a time that’s usually free';
}

// ---------- Relays ----------
// `plan` is what a yes would put in the calendar, `action` a lift it would settle.
// `exact` means they gave a time ("at 5"), so it doesn't wait for a good moment.
export function createRelay({ from, to, kind, text, notBefore, urgent, self, plan, action, exact }) {
  const t = now();
  const created = [];
  for (const target of to) {
    const relay = {
      id: uid(), from, to: target, kind, text, created: t, notBefore: notBefore || null,
      deliverAt: null, deliveredAt: null, status: 'queued', reply: null, chases: 0, lastNudgedAt: null,
      urgent: !!urgent, self: !!self,
      action: action || (plan ? { type: 'event', title: plan.title, start: plan.start, end: plan.end, allDay: plan.allDay, people: [...new Set([...plan.people, ...(plan.them ? [target] : [])])] } : null),
    };
    relay.deliverAt = urgent ? t : exact && notBefore > t ? notBefore : nextGoodMoment(target, Math.max(t, notBefore || 0));
    // If the good moment is in the next few minutes anyway, just send it now.
    if (relay.deliverAt - t <= 5 * MIN) relay.deliverAt = t;
    store.state.relays.push(relay);
    created.push(relay);
  }
  tick();
  return created;
}

// Moves the world forward: delivers relays whose moment has come and chases
// reminders that haven't been done. Safe to call as often as you like.
export function tick() {
  const t = now();
  let changed = false;
  for (const r of store.state.relays) {
    if (r.status === 'queued') {
      if (r.deliverAt == null) {
        r.deliverAt = nextGoodMoment(r.to, Math.max(r.created, r.notBefore || 0));
        changed = true;
      }
      if (t >= r.deliverAt) {
        r.status = 'delivered';
        r.deliveredAt = r.deliverAt;
        r.lastNudgedAt = r.deliverAt;
        changed = true;
      }
    }
    if (r.status === 'delivered') {
      let guard = 0;
      while (guard++ < 10 && canChase(r, t)) {
        const next = nextGoodMoment(r.to, (r.lastNudgedAt || r.deliveredAt) + chaseGap(r));
        if (t < next) break;
        r.chases += 1;
        r.lastNudgedAt = next;
        changed = true;
      }
    }
  }
  if (changed) store.save();
  return changed;
}

export function sendNow(id) {
  const r = store.state.relays.find((x) => x.id === id);
  if (!r || r.status !== 'queued') return;
  r.deliverAt = now();
  tick();
}

export function answer(id, reply) {
  const r = store.state.relays.find((x) => x.id === id);
  if (!r) return;
  r.status = 'done';
  r.reply = reply || null;
  r.repliedAt = now();
  const did = r.action && isYes(reply) ? carryOut(r) : '';
  store.save();
  return did;
}

// Does what was agreed, and says what that was.
function carryOut(r) {
  const a = r.action;
  const s = store.state;
  if (tooLate(r, now())) return '';
  if (a.type === 'lift') {
    const e = eventsFor('all', a.start, a.start + 1).find((x) => x.id === a.event && x.start === a.start);
    if (!e) return 'That’s not in the calendar any more.';
    const by = liftFor(e, s.items, s.people);
    if (by && by !== r.to) return by === 'none' ? 'They don’t need a lift any more.' : `${nameOf(by)} has already said they’ll do it.`;
    setLift(e, r.to);
    return `You’re down to take ${whoLabel(e)} to ${e.title}.`;
  }
  if (a.type === 'event' && a.start && a.title) {
    // Named after the message, so two phones can't add it twice.
    if (s.events.some((e) => e.id === `r-${r.id}` || (e.start === a.start && e.title === a.title))) return '';
    const people = (a.people || []).filter((p) => store.person(p));
    s.events.push({ id: `r-${r.id}`, title: a.title, people: people.length ? people : [r.from], start: a.start, end: a.end, allDay: !!a.allDay, source: 'text', createdBy: r.from, repeat: null, repeatUntil: null, skips: [] });
    return `It’s in the calendar: ${a.title}, ${eventWhen(a)}.`;
  }
  return '';
}

// What a yes will do, shown before they answer.
export function ifYes(r) {
  if (!r.action || r.status === 'done') return '';
  if (tooLate(r, now())) return `That was ${fmtDay(r.action.start).replace(/^(To|Y)/, (x) => x.toLowerCase())}, so it’s too late to change the calendar.`;
  if (r.action.type === 'lift') return 'Say yes and you’ll be down as taking them.';
  return `Say yes and it goes in the calendar: ${r.action.title}, ${eventWhen(r.action)}.`;
}

// ---------- Lifts ----------
export const liftOf = (e) => liftFor(e, store.state.items, store.state.people);
export const wantsLift = (e) => needsLift(e, store.state.people);

// `by` is a person, 'none', or null to go back to undecided.
export function setLift(e, by, always = false) {
  const s = store.state;
  const day = dayKey(e.start);
  const id = liftId(e, always ? null : day);
  const same = (x) => x.kind === 'lift' && !x.day && x.source && x.source === e.source && x.title === e.title;
  if (!by || always) s.items = s.items.filter((x) => !(x.kind === 'lift' && ((x.event === e.id && (always || x.day === day || !x.day)) || same(x)) && x.id !== id));
  const old = s.items.find((x) => x.id === id);
  if (!by) s.items = s.items.filter((x) => x.id !== id);
  else if (old) Object.assign(old, { by, at: now() });
  else {
    const linked = e.source?.startsWith('feed:');
    s.items.push({ id, kind: 'lift', event: e.id, day: always ? null : day, by, title: e.title, source: linked ? e.source : null, at: now() });
  }
  // Ones long gone aren't needed.
  const old30 = dayKey(now() - 30 * DAY);
  s.items = s.items.filter((x) => x.kind !== 'lift' || !x.day || x.day >= old30);
  store.save();
}

// The question already out there about this lift, if there is one.
export const liftAsked = (e) => store.state.relays.find((r) => r.status !== 'done' && r.action?.type === 'lift' && r.action.event === e.id && r.action.start === e.start && r.from === store.state.meId);

export function askLift(e, to) {
  return createRelay({
    from: store.state.meId, to: [to], kind: 'ask', text: `if you can take ${whoLabel(e)} to ${e.title} on ${fmtDate(e.start)} at ${fmtTime(e.start)}`,
    action: { type: 'lift', event: e.id, start: e.start }, urgent: e.start - now() < 3 * HOUR,
  })[0];
}

// The kids' event someone means by "take Harry to football on Thursday".
export function findLiftEvent(text, date = null) {
  const words = (text.toLowerCase().match(/[a-z]{3,}/g) || []);
  const names = store.state.people.filter((p) => words.includes(p.name.toLowerCase()) || (p.aliases || []).some((a) => words.includes(a.toLowerCase()))).map((p) => p.id);
  const from = date === null ? now() : Math.max(date, now());
  const list = eventsFor('all', from, date === null ? now() + 14 * DAY : addDays(date, 1)).filter((e) => e.start >= from && wantsLift(e));
  const mine = list.filter((e) => e.people.some((p) => names.includes(p)));
  const about = (e) => (e.title.toLowerCase().match(/[a-z]{3,}/g) || []).some((w) => words.includes(w));
  return list.find((e) => about(e) && (!names.length || e.people.some((p) => names.includes(p))))
    // "I'll take Harry on Thursday", when that's his only thing.
    || (names.length && date !== null && mine.length === 1 ? mine[0] : null);
}

export function snooze(id) {
  const r = store.state.relays.find((x) => x.id === id);
  if (!r) return null;
  // Push it back to their next good moment at least an hour away.
  const at = nextGoodMoment(r.to, now() + HOUR);
  r.status = 'queued';
  r.deliverAt = at;
  store.save();
  return at;
}

// Turns "my", "I" and "me" in the sender's words into the sender's name,
// so "ask mum about my black tie" reads properly when Mum sees it.
function fromTheirSide(text, fromName) {
  return text
    .replace(/\bI['’]m\b/g, `${fromName} is`)
    .replace(/\bI['’]ve\b/g, `${fromName} has`)
    .replace(/\bmy\b/gi, `${fromName}’s`)
    .replace(/\bmine\b/gi, `${fromName}’s`)
    .replace(/\bI\b/g, fromName)
    .replace(/\bme\b/gi, fromName);
}

export function relayForRecipient(r) {
  const from = nameOf(r.from);
  let text = r.text.trim();
  if (r.self) {
    return { lead: 'Your to-do', body: capitalise(text.replace(/^to\s+/i, '')) };
  }
  if (r.kind === 'ask') {
    // Their own words, so "my black tie" reads naturally as Charlie's.
    return { lead: `${from} wants to ask you`, body: `“${asQuestion(text, nameOf(r.to))}”`, quoted: true };
  }
  if (r.kind === 'tell') {
    return { lead: `${from} says`, body: `“${capitalise(text.replace(/^that\s+/i, ''))}”`, quoted: true };
  }
  text = fromTheirSide(text, from);
  if (r.kind === 'remind') {
    if (!/^(to|about|that)\b/i.test(text)) text = 'to ' + text;
    return { lead: `${from} asked me to remind you`, body: text };
  }
  return { lead: `${from} says`, body: text };
}

export function relayForSender(r) {
  const to = nameOf(r.to);
  if (r.self) return `Remind me ${r.text}`;
  const verb = r.kind === 'ask' ? 'Ask' : r.kind === 'remind' ? 'Remind' : 'Tell';
  return `${verb} ${to} ${r.text}`;
}

export function relayStatus(r, ref = now()) {
  const to = nameOf(r.to);
  if (r.status === 'queued') {
    return { tone: 'waiting', text: `Waiting for a good moment. Reaches ${to} ${fmtIn(r.deliverAt, ref)}, ${whyThisMoment(r.to, r.deliverAt)}.` };
  }
  if (r.status === 'delivered') {
    const chased = r.chases ? ` ${r.kind === 'ask' ? 'Asked again' : 'Reminded again'} ${r.chases === 1 ? 'once' : r.chases + ' times'} since.` : '';
    return { tone: 'delivered', text: `${to} got it ${fmtAgo(r.deliveredAt, ref)}.${chased}` };
  }
  if (r.reply) return { tone: 'done', text: `${to} replied: “${r.reply}”${r.action && isYes(r.reply) && !tooLate(r, r.repliedAt || 0) ? ' and it’s sorted.' : ''}` };
  return { tone: 'done', text: r.kind === 'remind' ? `${to} has done it.` : `${to} has seen it.` };
}

// ---------- Nudges ----------
// What this person should know about right now, without asking.
export function nudgesFor(personId, ref = now()) {
  const me = store.person(personId);
  const out = [];
  const soon = eventsFor(personId, ref, ref + 5 * DAY);

  for (const e of soon) {
    const until = e.start - ref;
    const others = e.people.includes('all') ? '' : e.people.filter((p) => p !== personId).map(nameOf);
    const withWho = others.length ? ` with ${others.join(' & ')}` : '';
    if (e.allDay) {
      const diff = Math.round((startOfDay(e.start) - startOfDay(ref)) / DAY);
      if (diff <= 1) out.push({ id: `ev-${e.id}-${e.start}-${diff}`, icon: 'calendar', title: `${fmtDay(e.start, ref)}: ${e.title}`, detail: whoLabel(e), at: e.start, tone: diff === 0 ? 'now' : 'soon' });
      continue;
    }
    if (e.start <= ref && e.end > ref) {
      out.push({ id: `ev-${e.id}-${e.start}-now`, icon: 'clock', title: `Now: ${e.title}`, detail: `Until ${fmtTime(e.end)}${withWho}`, at: e.start, tone: 'now' });
    } else if (until <= 3 * HOUR) {
      out.push({ id: `ev-${e.id}-${e.start}-3h`, icon: 'clock', title: `${e.title} ${fmtIn(e.start, ref)}`, detail: `${fmtTime(e.start)}${withWho}`, at: e.start, tone: 'now' });
    } else if (startOfDay(e.start) === startOfDay(ref)) {
      out.push({ id: `ev-${e.id}-${e.start}-today`, icon: 'calendar', title: `Later today: ${e.title}`, detail: `${fmtTime(e.start)}${withWho}`, at: e.start, tone: 'soon' });
    } else {
      out.push({ id: `ev-${e.id}-${startOfDay(e.start)}`, icon: 'calendar', title: `${fmtDay(e.start, ref)}: ${e.title}`, detail: `${fmtTime(e.start)}${withWho}`, at: e.start, tone: 'later' });
    }
  }

  // Parents get a heads-up about the kids' appointments so nobody has to chase.
  // Anything nobody is taking them to can be settled right there.
  if (me?.role === 'parent') {
    const { people, events, items } = store.state;
    for (const e of liftsToSort(people, events, items, ref, ref + 3 * DAY)) {
      const asked = liftAsked(e);
      const free = freeParents(e, people, events, items);
      const hint = asked ? `You’ve asked ${nameOf(asked.to)}. No answer yet.` : free.length === 1 ? `Only ${free[0].id === personId ? 'you are' : `${free[0].name} is`} free then.` : free.length ? 'Who’s taking them?' : 'No parent is free then.';
      out.push({ id: `lift-${e.id}-${e.start}`, icon: 'car', title: `${whoLabel(e)}: ${e.title}, ${eventWhen(e, ref)}`, detail: hint, at: e.start, tone: e.start - ref < DAY ? 'todo' : 'soon', lift: { event: e.id, start: e.start, asked: !!asked } });
    }
  }
  for (const e of liftsBy(personId, store.state.people, store.state.events, store.state.items, ref, ref + 3 * DAY)) {
    out.push({ id: `take-${e.id}-${e.start}`, icon: 'car', title: `Take ${whoLabel(e)} to ${e.title}`, detail: `${eventWhen(e, ref)}${e.location ? ` · ${e.location}` : ''}`, at: e.start, tone: e.start - ref < 3 * HOUR ? 'now' : 'later', link: `calendar&${dayKey(e.start)}` });
  }

  // Things people asked this person to do that aren't done yet.
  for (const r of store.state.relays.filter((x) => x.to === personId && x.status === 'delivered' && x.kind === 'remind')) {
    const { lead, body } = relayForRecipient(r);
    out.push({ id: `rem-${r.id}-${r.chases}`, icon: 'bell', title: r.self ? `Still to do: ${lowerFirst(body)}` : `Still to do: ${body.replace(/^to\s+/i, '')}`, detail: r.self ? `Added ${fmtAgo(r.created, ref)}` : `${lead.replace(' asked me to remind you', ' asked')} ${fmtAgo(r.created, ref)}`, at: r.lastNudgedAt || r.deliveredAt, tone: 'todo', relay: r.id });
  }

  // Answers to things this person asked.
  for (const r of store.state.relays.filter((x) => x.from === personId && x.status === 'done' && x.reply && ref - (x.repliedAt || 0) < 2 * DAY)) {
    out.push({ id: `rep-${r.id}`, icon: 'reply', title: `${nameOf(r.to)} replied`, detail: `“${r.reply}” · You asked “${asQuestion(r.text, nameOf(r.to))}”`, at: r.repliedAt, tone: 'info', link: 'messages' });
  }

  // Questions that have gone quiet.
  for (const r of store.state.relays.filter((x) => x.from === personId && !x.self && x.kind === 'ask' && x.status === 'delivered' && ref - x.deliveredAt > 20 * HOUR && ref - x.deliveredAt < 5 * DAY)) {
    out.push({ id: `quiet-${r.id}`, icon: 'clock', title: `No answer from ${nameOf(r.to)} yet`, detail: `You asked “${asQuestion(r.text, nameOf(r.to))}”`, at: r.deliveredAt, tone: 'info', link: 'messages' });
  }

  const order = { now: 0, todo: 1, soon: 2, info: 3, later: 4 };
  return out.sort((a, b) => order[a.tone] - order[b.tone] || a.at - b.at);
}

// ---------- Morning rundown ----------
export function rundownFor(personId, ref = now()) {
  const me = store.person(personId);
  const hour = new Date(ref).getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const day0 = startOfDay(ref);
  const day1 = addDays(day0, 1);
  const day2 = addDays(day0, 2);
  const lines = [];

  const mine = eventsFor(personId, day0, day1);
  const timed = mine.filter((e) => !e.allDay);
  const allDays = mine.filter((e) => e.allDay);

  if (allDays.length) lines.push(`${allDays.map((e) => e.title).join(' and ')} today.`);
  if (timed.length === 0) {
    lines.push('Nothing in the calendar for you today.');
  } else {
    const list = timed.map((e) => `${e.title} at ${fmtTime(e.start)}`);
    lines.push(`You’ve got ${timed.length === 1 ? 'one thing' : timed.length + ' things'} on: ${joinList(list)}.`);
  }

  const { people, events, items } = store.state;
  const lift = (e) => `${whoLabel(e)} to ${e.title} at ${fmtTime(e.start)}`;
  const driving = liftsBy(personId, people, events, items, day0, day1);
  if (driving.length) lines.push(`You’re taking ${joinList(driving.map(lift))}.`);
  const open = me?.role === 'parent' ? liftsToSort(people, events, items, ref, day2) : [];
  for (const [when, list] of [['today', open.filter((e) => e.start < day1)], ['tomorrow', open.filter((e) => e.start >= day1)]]) {
    if (list.length) lines.push(`Nobody’s down to take ${joinList(list.slice(0, 3).map(lift))} ${when}.`);
  }
  for (const e of mine.filter(bringNote).slice(0, 2)) lines.push(`For ${e.title}: ${lowerFirst(bringNote(e))}.`);

  // What the rest of the family is up to today, briefly.
  const others = eventsFor('all', day0, day1)
    .filter((e) => !e.allDay && !isFor(e, personId) && !driving.some((x) => x.id === e.id && x.start === e.start))
    .slice(0, 3)
    .map((e) => `${whoLabel(e)}: ${e.title} at ${fmtTime(e.start)}`);
  if (others.length) lines.push(`Around the family: ${joinList(others)}.`);

  // Messages waiting for them.
  const waiting = store.state.relays.filter((r) => r.to === personId && r.status === 'delivered');
  for (const r of waiting.slice(0, 3)) {
    const { lead, body } = relayForRecipient(r);
    lines.push(r.self ? `Don’t forget ${lowerFirst(body)}.` : r.kind === 'remind' ? `${lead} ${body}.` : `${lead}: ${body}`);
  }

  // Looking ahead.
  const tomorrow = eventsFor(personId, day1, day2).filter((e) => !e.allDay);
  if (tomorrow.length) lines.push(`Tomorrow: ${joinList(tomorrow.map((e) => `${e.title} at ${fmtTime(e.start)}`))}.`);

  return { greeting: `${greeting}, ${me?.name ?? 'there'}.`, date: fmtDate(ref), lines };
}

function joinList(items) {
  if (items.length <= 1) return items.join('');
  return items.slice(0, -1).join(', ') + ' and ' + items[items.length - 1];
}

const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);

function capitalise(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
