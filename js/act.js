// Family OS: does what understand() worked out. Used by the text box and by the
// assistant when no AI is connected.

import { store, uid } from './store.js';
import { extractWhen, startOfDay, addDays, atMinutes, endAt, personByWord } from './parser.js';
import { now, fmtIn, fmtTime, nameOf, whoLabel, eventWhen, eventsFor, createRelay } from './brain.js';
import { applyHome, tickOffShopping } from './home.js';
import { tryLift, liftAction } from './lifts.js';
import { tryRoutine } from './routines.js';
import { tryGift } from './gifts.js';
import { clashWith, isLinked } from './care.js';
import { REPEATS } from './shared/recur.js';

const DAY = 864e5;
export const ctxNow = () => ({ people: store.state.people, meId: store.state.meId, now: now() });

// Returns { said: [main, sub] } once it's done, { ask } with a question that has
// to be answered first, or { chat: true } when it's one for the assistant.
export function act({ text, r }, source = 'text') {
  if (r.type === 'question' || r.type === 'memory') return { chat: true };
  if (r.type === 'unsure') {
    // The school bag, renewals, presents and lifts have rules of their own.
    const own = tryGift(text) || tryRoutine(text) || tryLift(text);
    return own ? { said: own } : { ask: { ...r, text } };
  }
  if (r.type === 'shop-off') {
    const off = tickOffShopping(r.items);
    return { said: off.length ? [`Ticked off: ${off.join(', ')}`, ''] : ['That isn’t on the shopping list', r.items.join(', ')] };
  }
  if (['shop', 'meal', 'countdown'].includes(r.type)) return { said: applyHome(r) };
  const own = tryGift(text) || tryRoutine(text) || tryLift(text);
  if (own) return { said: own };
  if (r.type === 'change') return { ask: changeChoices(r) };
  if (r.type === 'event') return { said: addEvent(r, source) };
  if (r.type === 'relay') return { said: passOn(r) };
  return { chat: true };
}

function addEvent(r, source) {
  const s = store.state;
  const t = now();
  const dupe = s.events.find((e) => e.start === r.start && e.title.toLowerCase() === r.title.toLowerCase() && r.people.every((p) => e.people.includes(p) || e.people.includes('all')));
  if (dupe) return ['That’s already in the calendar', `${dupe.title} · ${whoLabel(dupe)} · ${eventWhen(dupe, t)}`];
  const ev = { id: uid(), title: r.title, people: r.people, start: r.start, end: r.end, allDay: r.allDay, source, createdBy: s.meId, repeat: r.repeat || null, repeatUntil: r.repeatUntil || null, skips: [], ...(r.notes && { notes: r.notes }) };
  s.events.push(ev, ...(r.more || []).map((x) => ({ ...ev, id: uid(), ...x })));
  store.save();
  return [`Added to the calendar: ${r.title}`, clashWith(ev) || `${whoLabel(ev)} · ${eventWhen(ev, t)}${ev.repeat ? ` · ${REPEATS[ev.repeat].toLowerCase()}` : ''}`];
}

function passOn(r) {
  const t = now();
  const made = createRelay({ from: store.state.meId, ...r, action: r.kind === 'ask' ? liftAction(r.text) : null });
  store.save();
  const first = made[0];
  if (r.self) return ['Added to your to-dos', first.status === 'queued' && r.notBefore ? `I’ll remind you ${fmtIn(first.deliverAt, t)}.` : 'I’ll nudge you at good moments until it’s done.'];
  const names = made.map((x) => nameOf(x.to)).join(' & ');
  if (first.status === 'queued') return [`Got it. I’ll ${r.kind} ${names} ${fmtIn(first.deliverAt, t)}.`, first.action ? 'If they say yes, the calendar updates itself.' : r.exact ? '' : 'That’s their next good moment, so it won’t interrupt.'];
  return [`Sent. ${names} ${made.length > 1 ? 'are' : 'is'} usually free about now.`, first.action ? 'If they say yes, the calendar updates itself.' : ''];
}

// ---------- Changing what's already in the calendar ----------
const stem = (w) => w.replace(/(?:['’]s|s)$/, '');
function matching(r) {
  const t = now();
  const words = (r.about.toLowerCase().match(/[\p{L}’']{3,}/gu) || []).filter((w) => !/^(?:the|with|and|for|has|this|all)$/.test(w));
  const names = words.map((w) => personByWord(w, store.state.people, store.state.meId)?.id).filter(Boolean);
  const things = words.filter((w) => !personByWord(w, store.state.people, store.state.meId)).map(stem);
  const from = r.date ?? startOfDay(t);
  const list = eventsFor('all', from, r.date === null ? addDays(from, 366) : addDays(from, 1)).filter((e) => e.end > t || r.date !== null)
    .filter((e) => (!names.length || e.people.includes('all') || names.some((n) => e.people.includes(n))) && (things.length ? things.some((w) => e.title.toLowerCase().split(/[^\p{L}’']+/u).map(stem).includes(w)) : names.length));
  const seen = new Set();
  return list.sort((a, b) => a.start - b.start).filter((e) => !seen.has(e.id) && seen.add(e.id)).slice(0, 4);
}

function changeChoices(r) {
  const t = now();
  const list = matching(r);
  const base = { type: 'unsure', text: r.text, options: [] };
  if (!list.length) {
    return { ...base, question: `I can’t find “${r.about}” in the calendar${r.date === null ? '' : ' that day'}.`, options: [{ label: 'Make it a to-do', text: `to-do: ${r.text}` }] };
  }
  const name = (e) => `${e.title}, ${whoLabel(e)}, ${eventWhen(e, t)}`;
  // A repeating one opens, because it could mean just that day or all of them.
  // So does one from a linked calendar, which can only be changed where it came from.
  const open = (e) => !!e.repeat || isLinked(e);
  if (r.op === 'cancel') return { ...base, question: 'Take this out of the calendar?', options: list.map((e) => ({ label: e.repeat ? `${name(e)} (repeats)` : name(e), event: e.id, at: e.start, op: open(e) ? 'open' : 'delete' })) };
  const w = extractWhen(r.to, t);
  const d = w.doubts[0];
  if (d && r.text.includes(d.said)) return { ...base, question: d.q, options: d.options.map((o) => ({ label: o.label, text: r.text.replace(d.said, o.swap) })) };
  return {
    ...base, question: 'Move this one?', options: list.map((e) => {
      const day = w.date ?? startOfDay(e.start);
      const was = new Date(e.start);
      const allDay = e.allDay && w.minutes === null;
      const start = allDay ? day : atMinutes(day, w.minutes ?? was.getHours() * 60 + was.getMinutes());
      const long = e.allDay ? (allDay ? Math.round((e.end - e.start) / DAY) : 0) : e.end - e.start;
      const end = allDay ? addDays(day, long) : w.endMinutes !== null ? endAt(day, w.minutes, w.endMinutes) : start + (long || 3600e3);
      return open(e) ? { label: `${name(e)}${e.repeat ? ' (repeats)' : ''}`, event: e.id, at: e.start, op: 'open' }
        : { label: `${e.title} to ${eventWhen({ start, allDay }, t)}`, event: e.id, at: e.start, op: 'move', start, end, allDay };
    }),
  };
}

// Carries out a tapped "take this out" or "move this one".
export function applyChange(o) {
  const s = store.state;
  const e = s.events.find((x) => x.id === o.event);
  if (!e) return ['That’s not in the calendar any more', ''];
  if (o.op === 'delete') s.events = s.events.filter((x) => x.id !== e.id);
  else Object.assign(e, { start: o.start, end: o.end, allDay: o.allDay });
  store.save();
  return o.op === 'delete' ? [`Taken out: ${e.title}`, ''] : [`Moved: ${e.title}`, clashWith(e) || `${eventWhen(e, now())}${e.allDay ? '' : ` to ${fmtTime(e.end)}`}`];
}
