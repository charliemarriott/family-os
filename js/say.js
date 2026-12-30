// Family OS: everyday sentences about things it already knows. "Harry's done the
// dishwasher", "I can't take Monty swimming", "football finishes at 7 tomorrow"
// and "is anyone free Saturday morning?".
// Each returns null when it isn't about something in the family's lists, so the
// normal rules carry on.

import { store, uid } from './store.js';
import { extractWhen, startOfDay, addDays, atMinutes, personByWord } from './parser.js';
import { now, fmtTime, fmtDay, nameOf, whoLabel, eventWhen, eventsFor, answer, liftOf, wantsLift, findLiftEvent } from './brain.js';
import { choreDone, tickChore, mealOn, setMeal } from './home.js';
import { clashWith, isLinked } from './care.js';
import { away, isAway, freeParents, liftsBy } from './shared/lifts.js';
import { dayKey } from './shared/recur.js';
import { dayWord } from './shared/ahead.js';

const MIN = 60e3;
const DAY = 864e5;
const join = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const person = (w) => personByWord(w, store.state.people, store.state.meId);
const stem = (w) => { const x = w.toLowerCase().replace(/(?:['’]s|s)$/, ''); return x.length > 6 ? x.replace(/(?:ing|ed)$/, '') : x; };
const SMALL = /^(?:the|with|and|for|has|this|all|our|his|her|their|out|your|you|been|have|just|now|off|away|did|done|next|week|every|today|some|from|about|into)$/;
const things = (text) => (text.toLowerCase().match(/[\p{L}’']{3,}/gu) || []).filter((w) => !SMALL.test(w) && !person(w)).map(stem);

export function trySay(text, type) {
  const t = text.trim().replace(/[.!]+$/, '').replace(/^(?:hey|hi|ok|okay|oh|yes|sorry|just)[\s,]+/i, '');
  if (type === 'shop') return jobDone(t); // "I emptied the dishwasher", not "dishwasher tablets"
  return noMeal(t) || jobDone(t) || cantTake(t) || notGoing(t, text) || newTime(t) || lateMeal(t);
}

// "No dinner tonight", "dinner is cancelled"
function noMeal(t) {
  const m = t.match(/^(?:no|cancel|scrap|skip)\s+(?:the\s+)?(?:dinner|tea|supper)\b(.*)$/i) || t.match(/^(?:(?:tonight|tomorrow)['’]s\s+|the\s+)?(?:dinner|tea|supper)(?:['’]s|\s+is)\s+(?:cancelled|canceled|off)\b(.*)$/i);
  if (!m) return null;
  const ref = now();
  const w = extractWhen(/^tomorrow/i.test(t) ? 'tomorrow' : m[1], ref, { loose: true });
  if (w.minutes !== null && w.clock || things(w.rest).length) return null; // "cancel dinner with the Smiths"
  const day = w.date ?? startOfDay(ref);
  const when = day === startOfDay(ref) ? 'tonight' : dayWord(day, ref);
  const meal = mealOn(day);
  if (!meal) return eventsFor('all', day, addDays(day, 1)).some((e) => /\b(?:dinner|tea|supper)\b/i.test(e.title)) ? null : { said: [`Nothing was planned for dinner ${when}`, ''] };
  const { title } = meal;
  setMeal(day, '');
  store.save();
  return { said: [`Taken off the meal plan: ${title}`, `Nothing’s planned for dinner ${when} now.`] };
}

// "Dinner's an hour later tonight": news for everyone, not something to eat.
function lateMeal(t) {
  if (!/^(?:(?:tonight['’]s|the)\s+)?(?:dinner|tea|lunch|supper|breakfast)(?:['’]s|\s+(?:is|will be))\s+[^?]*\b(?:late|later|early|earlier|ready)\b[^?]*$/i.test(t)) return null;
  return { ask: { question: 'Shall I let everyone know?', text: t, options: [{ label: 'Tell everyone', text: `tell everyone ${t[0].toLowerCase()}${t.slice(1)}` }] } };
}

// ---------- "Harry's done the dishwasher" ----------
const DID = '(?:done|did|finished|completed|emptied|tidied|hoovered|vacuumed|fed|walked|washed|cleaned|loaded|unloaded|laid|cleared|watered|mowed|mown|folded|changed|swept|mopped|sorted|dusted|practised|practiced|ironed|packed|stacked|rung|rang|called|phoned|paid|booked|ordered|posted|returned|sent|signed|renewed|emailed|texted|cancelled|picked up|dropped off)';
const DID_WITH_HAS = '(?:put|taken|took|made|set|read|bought|got|filled|collected)';
const NOT_YET = /\?$|\b(?:not|never|hasn['’]?t|haven['’]?t|didn['’]?t|isn['’]?t|to|needs?|should|must|will|when|if|until|before|yesterday|tomorrow|yet|remind|ask|tell)\b/i;

function jobDone(t) {
  if (NOT_YET.test(t) || /^(?:did|do|does|has|have|is|are|was|who|what|which|why|how)\b/i.test(t)) return null; // a question, even with no question mark
  const s = store.state;
  const ref = now();
  // "Harry and Monty have done the dishwasher"
  const both = t.match(new RegExp(`^([\\p{L}]+)\\s+(?:and|&)\\s+([\\p{L}]+)\\s+(?:(?:have|['’]ve)\\s+)?(?:both\\s+|just\\s+)*(?:${DID}|${DID_WITH_HAS})\\s+(.+)$`, 'iu'));
  if (both && person(both[1]) && person(both[2])) {
    const pair = [person(both[1]).id, person(both[2]).id];
    const all = /\b(?:chores|jobs)\b/i.test(both[3]);
    const words2 = things(both[3]);
    const fits = (x) => all || things(x.title).some((w) => words2.includes(w));
    const chores = s.items.filter((x) => x.kind === 'chore' && fits(x));
    const theirs = chores.filter((x) => pair.includes(x.who) && !choreDone(x, ref));
    const list = theirs.length ? theirs : all ? [] : chores.filter((x) => !choreDone(x, ref)).slice(0, 1);
    if (!list.length) return chores.length ? { said: [all ? 'Those are all ticked off already' : `${chores[0].title} is ticked off already`, ''] } : null;
    list.forEach((x) => tickChore(x, ref));
    store.save();
    return { said: [`Ticked off: ${join([...new Set(list.map((x) => x.title))])}`, stars(list)] };
  }
  // "The dishwasher's done", "dog has been fed"
  let who = null; let what = null; let itself = false;
  let m = t.match(new RegExp(`^(?:([\\p{L}]+?)(?:['’](?:s|ve)|\\s+(?:has|have))\\s+(?:just\\s+|already\\s+|now\\s+)*(?:${DID}|${DID_WITH_HAS})|(?:([\\p{L}]+)\\s+)?(?:just\\s+)?${DID})\\s+(.+)$`, 'iu'));
  if (m && (!(m[1] || m[2]) || person(m[1] || m[2]))) { who = (m[1] || m[2]) ? person(m[1] || m[2]).id : null; what = m[3]; } else {
    m = t.match(new RegExp(`^(.+?)(?:['’]s| is| are| has been| have been)\\s+(?:all\\s+)?(?:been\\s+)?${DID}$`, 'i'));
    // "Football is cancelled" is about the calendar, never a job.
    if (!m || person(m[1]) || /\bcancelled$/i.test(t)) return null;
    what = m[1]; itself = true;
  }
  const jobs = s.items.filter((x) => x.kind === 'chore');
  const open = jobs.filter((x) => !choreDone(x, ref));
  if (/^(?:all\s+)?(?:(?:of\s+)?(?:his|her|their|my|the|our)\s+)?(?:chores|jobs)(?:\s+(?:today|now))?$/i.test(what)) {
    const mine = open.filter((x) => x.who === (who || s.meId));
    if (!mine.length) return jobs.some((x) => x.who === (who || s.meId)) ? { said: ['Those are all ticked off already', ''] } : null;
    mine.forEach((x) => tickChore(x, ref));
    store.save();
    return { said: [`Ticked off: ${join(mine.map((x) => x.title.toLowerCase()))}`, stars(mine)] };
  }
  const words = things(what);
  if (!words.length) return null;
  const hits = (title) => things(title).filter((w) => words.includes(w)).length;
  const best = (list, title) => { const top = Math.max(0, ...list.map((x) => hits(title(x)))); return top ? list.filter((x) => hits(title(x)) === top) : []; };
  // Theirs first, or anyone's if they did somebody else's job.
  let found = best(open.filter((x) => x.who === (who || s.meId)), (x) => x.title);
  if (!found.length) {
    found = best(open, (x) => x.title);
    // Their own is ticked already, so it isn't someone else's that they mean.
    const own = best(jobs.filter((x) => x.who === (who || s.meId) && !open.includes(x)), (x) => x.title);
    if (own.length && (!found.length || hits(own[0].title) >= hits(found[0].title))) return { said: [`${own[0].title} is ticked off already`, ''] };
  }
  if (found.length === 1) {
    tickChore(found[0], ref);
    store.save();
    return { said: [`Ticked off: ${found[0].title}`, stars(found)] };
  }
  if (found.length) return { ask: { question: 'Which one?', text: t, options: found.slice(0, 4).map((x) => ({ label: `${x.title}, ${nameOf(x.who)}`, text: `${nameOf(x.who)} has done ${x.title.toLowerCase()}` })) } };
  // "I've rung the school" ticks off your own to-do.
  if (!who || who === s.meId) {
    const todo = best(s.relays.filter((r) => r.self && r.to === s.meId && r.status !== 'done'), (r) => r.text);
    if (todo.length === 1) { answer(todo[0].id, 'Done'); return { said: [`Done: ${todo[0].text.replace(/^to\s+/i, '')}`, 'It’s off your to-dos.'] }; }
  }
  const again = best(jobs, (x) => x.title);
  if (again.length) return { said: [`${again[0].title} is ticked off already`, ''] };
  // "I've fed the cat", when nobody was waiting for it.
  const w = extractWhen(t, ref, { loose: true });
  if (itself && /\b(?:changed|booked|ordered)$/i.test(t)) return null;
  // "Football is finished"
  if (itself && matching({ about: what, date: startOfDay(ref), text: t }).length) return { said: ['Good. Nothing to change in the calendar', ''] };
  if (itself && matching({ about: what, date: null, text: t }).length) return /\b(?:done|finished|completed)$/i.test(t) ? { said: ['Good. Nothing to change in the calendar', ''] } : null;
  return (itself || /^i(?:['’]?ve| have)\s/i.test(t)) && w.date === null && w.minutes === null && !/\b(?:booked|bought|got|made|put|set)\b/i.test(t) ? { said: ['Good. That wasn’t on your lists, so there’s nothing to tick off', ''] } : null;
}

// "Has Harry done the dishwasher?"
export function doneAnswer(text) {
  // "Who fed the cat?"
  const by = text.trim().match(new RegExp(`^who(?:['’]s|\\s+has)?\\s+(?:${DID}|${DID_WITH_HAS})\\s+(.+?)\\??$`, 'i'));
  if (by) {
    const words = things(by[1]);
    const list = store.state.items.filter((x) => x.kind === 'chore' && things(x.title).some((w) => words.includes(w)));
    if (!list.length) return null;
    return list.slice(0, 4).map((x) => `${x.title} is ${nameOf(x.who)}’s job, and it ${choreDone(x, now()) ? 'has been ticked off' : 'hasn’t been ticked off yet'}.`).join(' ');
  }
  const m = text.trim().match(new RegExp(`^(?:has|have|did|is|are)\\s+(.+?)\\s+(?:been\\s+)?(?:${DID}|${DID_WITH_HAS}|do|empty|feed|put|take|make|walk|clean|tidy|hoover|load|wash|lay|set)\\b\\s*(.*?)\\??$`, 'i'));
  if (!m) return null;
  const who = person(m[1]);
  const t = now();
  const jobs = store.state.items.filter((x) => x.kind === 'chore' && (!who || x.who === who.id));
  const all = who && /\b(?:chores|jobs)\b/i.test(m[2]);
  const words = things(`${who ? '' : m[1]} ${m[2]}`);
  const list = all ? jobs : jobs.filter((x) => things(x.title).some((w) => words.includes(w)));
  if (!list.length) return null;
  const left = list.filter((x) => !choreDone(x, t));
  const each = (x) => `${x.title} (${nameOf(x.who)})`;
  return left.length ? `Not yet. Still to do: ${join(left.slice(0, 4).map(each))}.` : `Yes, ${list.length > 1 ? 'all done' : `it’s ticked off: ${each(list[0])}`}.`;
}

// "How long is swimming?", "what time does football finish?"
export function lengthAnswer(text) {
  const t = text.trim().replace(/\?+$/, '');
  const long = t.match(/^how long(?:['’]s|\s+(?:is|does|will))\s+(?!it\b|until\b|till\b)(.+?)(?:\s+(?:last|take|be|go on(?: for)?|for))?$/i);
  const m = long || t.match(/^(?:what time|when)(?:['’]s|\s+(?:does|do|is|will))\s+(.+?)\s+(?:finish(?:ing|ed)?|end(?:ing)?|over|done)\b(.*)$/i);
  if (!m) return null;
  const r = search(`${m[1]} ${long ? '' : m[2] || ''}`, t);
  if (!things(r.about).length) return null;
  const e = matching(r)[0];
  if (!e) return null;
  if (e.allDay) return `${e.title} is down as all day, ${eventWhen(e).replace(', all day', '')}.`;
  const mins = Math.round((e.end - e.start) / MIN);
  const h = Math.floor(mins / 60);
  const lasts = [h ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '', mins % 60 ? `${mins % 60} minutes` : ''].filter(Boolean).join(' ');
  return long ? `${e.title} is ${lasts}, ${fmtTime(e.start)} to ${fmtTime(e.end)} ${dayWord(e.start, now())}.` : `${e.title} finishes at ${fmtTime(e.end)} ${dayWord(e.start, now())}.`;
}

function stars(list) {
  const by = {};
  for (const c of list) by[c.who] = (by[c.who] || 0) + (c.stars || 1);
  return Object.entries(by).map(([id, n]) => `${n} star${n > 1 ? 's' : ''} for ${nameOf(id)}`).join(', ');
}

// ---------- "I can't take Monty swimming" ----------
function cantTake(t) {
  const m = t.match(/^([\p{L}]+)\s+(?:can['’]?t|cannot|can not|won['’]?t be able to|(?:is|am)(?: not|n['’]t) able to)\s+(?:do\s+the\s+)?(take|drive|drop|collect|pick|fetch|get|do|run)\b\s*(.+)$/iu);
  const who = m && person(m[1]);
  if (!who || who.role !== 'parent') return null;
  const day0 = extractWhen(m[3], now()).date;
  const e = findLiftEvent(m[3], day0);
  if (!e && day0 !== null && /\blifts?\b/i.test(t)) return allLifts(t, who, day0);
  if (!e) return null;
  const by = liftOf(e);
  if (by === 'none') return null;
  const s = store.state;
  const what = `${whoLabel(e)} to ${e.title}`;
  if (by && by !== who.id) return { said: [`${by === s.meId ? 'You’re' : `${nameOf(by)} is`} down for that one`, `${what}, ${eventWhen(e)}`] };
  const day = `${new Date(e.start).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')} at ${fmtTime(e.start)}`;
  const free = freeParents(e, s.people, s.events, s.items);
  const others = s.people.filter((p) => p.role === 'parent' && p.id !== who.id);
  const options = others.map((p) => (p.id === s.meId ? { label: 'I’ll do it', text: `I’ll take ${what} ${day}` } : { label: `Ask ${p.name}`, text: `ask ${p.name} to take ${what} ${day}` }));
  if (!options.length) return null;
  const known = others.length === 1 ? ` ${others[0].id === s.meId ? 'You’re' : `${others[0].name} is`} ${free.some((p) => p.id === others[0].id) ? 'free' : 'busy'} then.` : '';
  return { ask: { question: `Who can take ${what} at ${fmtTime(e.start)} ${dayWord(e.start, now())}?${known}`, text: t, options: [...options, { label: 'Tell everyone', text: `tell everyone ${t}` }] } };
}

// "I can't do the lifts tomorrow": each one that's theirs or nobody's.
function allLifts(t, who, day) {
  const s = store.state;
  const other = s.people.filter((p) => p.role === 'parent' && p.id !== who.id);
  const list = eventsFor('all', day, addDays(day, 1)).filter((e) => e.start > now() && wantsLift(e) && [null, who.id].includes(liftOf(e)));
  if (other.length !== 1 || other[0].id === s.meId || !list.length) return null;
  const date = new Date(day).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '');
  return { ask: { question: `Which one shall I ask ${other[0].name} to do?`, text: t, options: [...list.slice(0, 4).map((e) => ({ label: `${whoLabel(e)} to ${e.title}, ${fmtTime(e.start)}`, text: `ask ${other[0].name} to take ${whoLabel(e)} to ${e.title} ${date} at ${fmtTime(e.start)}` })), { label: 'Tell everyone', text: `tell everyone ${t}` }] } };
}

// ---------- Finding what they mean ----------
// The next few things in the calendar that fit. `r` is { about, date, text }.
export function matching(r) {
  const t = now();
  const words = (r.about.toLowerCase().match(/[\p{L}’']{3,}/gu) || []).filter((w) => !/^(?:the|with|and|for|has|this|next|week|all)$/.test(w));
  const names = words.map((w) => person(w)?.id).filter(Boolean);
  const about = words.filter((w) => !person(w)).map(stem);
  const week = r.date === null && r.text?.match(/\b(this|next)\s+week\b/i)?.[1].toLowerCase();
  const monday = addDays(startOfDay(t), -((new Date(t).getDay() + 6) % 7));
  const from = r.date ?? (week === 'next' ? addDays(monday, 7) : startOfDay(t));
  const to = r.date !== null ? addDays(from, 1) : week ? addDays(monday, week === 'next' ? 14 : 7) : addDays(from, 366);
  const list = eventsFor('all', from, to).filter((e) => e.end > t || r.date !== null)
    .filter((e) => (!names.length || e.people.includes('all') || names.some((n) => e.people.includes(n))) && (about.length ? about.some((w) => e.title.toLowerCase().split(/[^\p{L}’']+/u).map(stem).includes(w)) : names.length));
  const seen = new Set();
  return list.sort((a, b) => a.start - b.start).filter((e) => !seen.has(e.id) && seen.add(e.id)).slice(0, 4);
}
// They said which day, so a repeating one can change just that once.
export const oneDay = (r) => r.date !== null || /\b(?:this|next)\s+week\b/i.test(r.text || '');
const search = (about, text) => {
  const w = extractWhen(about, now(), { loose: true });
  return { about: w.rest, date: /week/i.test(w.dateSaid || '') ? null : w.date, text };
};

// ---------- "Harry isn't going to football" ----------
function notGoing(said, text) {
  // "Monty isn't well so no swimming tomorrow"
  const t = said.replace(/^([\p{L}]+?)(?:['’](?:s|m)|\s).*?\s*\bso\s+(?:there['’]s\s+)?no\s+(?=\S)/iu, (all, n) => (person(n) ? `${n} isn't going to ` : all));
  const m = t.match(/^([\p{L}]+?)(?:['’](?:s|m|re)\s+not|\s+(?:is|am|are)\s+not|\s+(?:isn|aren|won|can)['’]?t|\s+cannot|\s+will\s+not)\s+(?:be\s+)?(?:(?:going|able|coming|get|make|go|come)\b\s*(?:to\s+)?(?:(?:go|make|get)\s+(?:to\s+)?)?|at\s+|doing\s+)(.+)$/iu);
  const who = m && person(m[1]);
  if (!who) return null;
  const r = search(m[2], text);
  const list = matching(r).filter((e) => (e.people.includes(who.id) || e.people.includes('all')) && !(r.about && !things(r.about).length));
  if (!list.length && t !== said) return { ask: { question: 'I can’t find that in the calendar. Shall I let everyone know?', text, options: [{ label: 'Tell everyone', text: `tell everyone ${said}` }, { label: 'Just a to-do for me', text: `to-do: ${said}` }] } };
  if (!list.length) return null;
  const name = (e) => `${e.title}, ${eventWhen(e)}`;
  const once = (e) => e.repeat && oneDay(r);
  return { ask: {
    question: `Take ${who.id === store.state.meId ? 'you' : who.name} off this?`, text,
    options: [...list.slice(0, 3).map((e) => ({ label: name(e), event: e.id, at: e.start, ...(isLinked(e) || (e.repeat && !once(e)) ? { op: 'open' } : e.people.length > 1 || e.people.includes('all') ? { op: 'leave', who: who.id, once: !!e.repeat } : { op: 'delete', once: !!e.repeat }) })), { label: 'Tell everyone', text: `tell everyone ${said}` }],
  } };
}

// ---------- "Football finishes at 7 tomorrow", "swimming is an hour later this week" ----------
const NUMBER = { a: 1, an: 1, one: 1, two: 2, three: 3, half: 0.5 };
function newTime(said) {
  // "Football's at 6 instead of 5"
  const t = said.replace(/^(.+?)(?:['’]s|\s+(?:is|will be))\s+(?:now\s+)?at\s+(\S+(?:\s*[ap]m)?)\s+(?:instead of|not)\s+(?:at\s+)?\d\S*(?:\s*[ap]m)?/i, '$1 starts at $2').replace(/\bat (midnight|midday|noon)\b/i, (all, w) => (/^midn/i.test(w) ? 'at 12am' : 'at 12pm'));
  let m = t.match(/^(.+?)(?:['’]s|\s+(?:is|will be|starts?|finish(?:es)?|has moved|has been moved))?\s+(half an|an|one|two|three|\d{1,3})\s*(hours?|hrs?|min(?:ute)?s?)\s+(later|earlier)\b(.*)$/i);
  let change = null;
  if (m) {
    const n = (/^half/i.test(m[2]) ? 0.5 : NUMBER[m[2].toLowerCase()] ?? +m[2]) * (/^h/i.test(m[3]) ? 60 : 1) * (/later/i.test(m[4]) ? 1 : -1) * MIN;
    change = (e) => (/\bfinish(?:es)?\s+\S+(?:\s+an)?\s*(?:hours?|hrs?|min)/i.test(t) ? { start: e.start, end: e.end + n } : { start: e.start + n, end: e.end + n });
    m = [t, m[1], m[5]];
  } else {
    m = t.match(/^(.+?)\s+(?:now\s+|will\s+)?(starts?|starting|begins?|finish(?:es)?|finishing|ends?|ending)\s+(?:now\s+)?(?:at\s+)?(half(?: past)?\s+)?(\d{1,2})(?:[:.](\d\d))?\s*(am|pm)?(?=$|\s)(?!\s*(?:hours?|min))(.*)$/i);
    if (!m) return null;
    const h = +m[4]; const mi = m[3] ? 30 : +(m[5] || 0);
    if (h > 23 || mi > 59) {
      const about = search(`${m[1]} ${m[7] || ''}`, t);
      return things(about.about).length && matching(about).length ? { ask: { question: 'What time is that?', text: said, options: [], ask: 'when', rest: `${m[1]} ${m[2]}` } } : null;
    }
    const ends = /^(?:fin|end)/i.test(m[2]);
    const pm = m[6]?.toLowerCase();
    change = (e) => {
      const day = startOfDay(e.start);
      const hours = pm ? [(h % 12) + (pm === 'pm' ? 12 : 0)] : h > 12 ? [h] : [h % 12, (h % 12) + 12];
      const times = (ends ? [...hours, ...hours.map((x) => x + 24)] : hours).map((x) => atMinutes(day, x * 60 + mi)) // it may run past midnight
       .filter((x) => !ends || x > e.start);
      const old = ends ? e.end : e.start;
      const at = times.sort((a, b) => Math.abs(a - old) - Math.abs(b - old))[0];
      if (!at) return null;
      return ends ? { start: e.start, end: at } : { start: at, end: at + (e.end - e.start) };
    };
    m = [t, m[1], m[7]];
  }
  const r = search(`${m[1]} ${m[2] || ''}`, t);
  if (!things(r.about).length) return null;
  const list = matching(r).filter((e) => !e.allDay);
  const opts = list.map((e) => ({ e, to: change(e) })).filter((x) => x.to && x.to.end > x.to.start);
  if (!opts.length) return null;
  const option = ({ e, to }) => (isLinked(e) || (e.repeat && !oneDay(r)) ? { label: `${e.title}, ${whoLabel(e)}, ${eventWhen(e)}${e.repeat ? ' (repeats)' : ''}`, event: e.id, at: e.start, op: 'open' }
    : { label: `${e.title} ${eventWhen(to)} to ${fmtTime(to.end)}`, event: e.id, at: e.start, op: 'move', ...to, allDay: false, once: !!e.repeat });
  const options = opts.map(option);
  // Only one thing it could be, so there's nothing to ask.
  if (options.length === 1 && options[0].op === 'move') return { said: applyChange(options[0]) };
  return { ask: { question: 'Change this one?', text: t, options } };
}

// Carries out a tapped "take this out" or "move this one".
export function applyChange(o) {
  const s = store.state;
  const e = s.events.find((x) => x.id === o.event);
  if (!e) return ['That’s not in the calendar any more', ''];
  let now2 = e;
  if (o.once && e.repeat) {
    // Only this one. The rest stay as they are.
    const shown = eventsFor('all', o.at, o.at + 1).find((x) => x.id === e.id && x.start === o.at);
    if (!shown) return ['That’s not in the calendar any more', ''];
    e.skips = [...(e.skips || []), shown.occ || dayKey(shown.start)];
    if (o.op !== 'delete') {
      const { occ, ...rest } = shown;
      now2 = { ...rest, id: uid(), repeat: null, repeatUntil: null, skips: [] };
      s.events.push(now2);
    }
  }
  if (o.op === 'delete') { if (!o.once) s.events = s.events.filter((x) => x.id !== e.id); } else if (o.op === 'leave') now2.people = (now2.people.includes('all') ? s.people.map((p) => p.id) : now2.people).filter((p) => p !== o.who);
  else Object.assign(now2, { start: o.start, end: o.end, allDay: o.allDay });
  store.save();
  if (o.op === 'delete') return [`Taken out: ${e.title}`, o.once ? `Just ${fmtDay(o.at).replace(/^To/, 'to')}. The others are still there.` : ''];
  if (o.op === 'move' && o.start === o.at && !o.allDay) return [`${e.title} now finishes at ${fmtTime(o.end)}`, clashWith(now2) || `${whoLabel(now2)}, ${eventWhen(now2)}`];
  if (o.op === 'leave') return [`${nameOf(o.who)} is off ${e.title}`, `Still ${whoLabel(now2)}, ${eventWhen(now2)}`];
  return [`Moved: ${e.title}`, clashWith(now2) || `${eventWhen(now2, now())}${now2.allDay ? '' : ` to ${fmtTime(now2.end)}`}${o.once ? '. Just this once.' : ''}`];
}

// ---------- "Is anyone free Saturday morning?" ----------
const PARTS = [['morning', 8, 12], ['afternoon', 12, 17], ['evening', 17, 22]];

// What someone has on between two times: their own things, lifts, and being away.
function busyWith(id, from, to) {
  const s = store.state;
  const own = eventsFor(id, from, to).filter((e) => (e.allDay ? away(e, from) : e.start < to && e.end > from));
  const lifts = liftsBy(id, s.people, s.events, s.items, from - 6 * 36e5, to).filter((e) => e.end > from && !own.some((x) => x.id === e.id && x.start === e.start));
  return [...own, ...lifts.map((e) => ({ ...e, title: `${e.title} with ${whoLabel(e)}` }))].sort((a, b) => a.start - b.start);
}

export function freeAnswer(text) {
  const s = store.state;
  const t = now();
  const low = text.toLowerCase().trim();
  if (!/^(?:so\s+)?(?:is|are|am|who|when|what|which|any|do|does|will)\b.*\bfree\b/.test(low) || /\bfree (?:school|meals?|trial|from|of|gift|entry|parking|delivery)\b/.test(low)) return null;
  const named = s.people.filter((p) => new RegExp(`(?<![\\p{L}])${p.name.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '.')}(?![\\p{L}])`, 'u').test(low));
  const me = /\b(?:i|me)\b/.test(low) && !named.some((p) => p.id === s.meId) ? s.people.filter((p) => p.id === s.meId) : [];
  const any = !named.length && !me.length && /\b(?:who|who['’]s|anyone|anybody|someone|somebody)\b/.test(low);
  const group = named.length || me.length ? [...me, ...named] : s.people;
  const label = (list) => (list.length === s.people.length && list.length > 2 ? 'Everyone' : join(list.map((p) => (p.id === s.meId ? 'you' : p.name))));
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  const isAre = (list) => (list.length > 1 || list[0].id === s.meId) && !(list.length === s.people.length && list.length > 2) ? 'are' : 'is';
  const w = extractWhen(text.replace(/\bfree\b/i, ' '), t, { loose: true });
  const clock = w.minutes !== null && w.clock;
  const today = startOfDay(t);
  const on = (d) => (d === today ? 'today' : d === addDays(today, 1) ? 'tomorrow' : `on ${fmtDay(d)}`);
  const part = PARTS.find(([p]) => low.includes(p)) || (/\bto?night\b/.test(low) ? PARTS[2] : /\blunch(?:time)?\b/.test(low) ? ['lunchtime', 12, 14] : null);
  const spread = /\bweekend\b|\b(?:this|next)\s+week\b/.test(low);

  if (!spread && (w.date !== null || clock || part) && !/^(?:so\s+)?when\b/.test(low)) {
    const day = w.date ?? today;
    // "At 3" in a question about being free is the afternoon.
    const mins = !clock ? null : !part && w.minutes < 7 * 60 && !/\bam\b/.test(low) ? w.minutes + 720 : w.minutes;
    const from = Math.max(mins !== null ? atMinutes(day, mins) : atMinutes(day, (part?.[1] ?? 8) * 60), day === today && mins === null ? Math.min(t, atMinutes(day, (part?.[2] ?? 22) * 60) - MIN) : 0);
    const to = mins !== null ? atMinutes(day, w.endMinutes ?? mins + 60) : atMinutes(day, (part?.[2] ?? 22) * 60);
    const when = `${part?.[0] === 'evening' && day === today ? 'tonight' : `${on(day)}${part && mins === null ? ` ${part[0]}` : ''}`}${mins !== null ? ` at ${fmtTime(from)}` : ''}`.replace('today morning', 'this morning').replace('today afternoon', 'this afternoon').replace('today lunchtime', 'at lunchtime');
    const each = group.map((p) => ({ p, on: busyWith(p.id, from, to) }));
    const free = each.filter((x) => !x.on.length).map((x) => x.p);
    const has = ({ p, on }) => { const me2 = p.id === s.meId; return `${me2 ? 'You' : p.name} ${on[0].allDay ? isAway(on[0], me2) : `${me2 ? 'have' : 'has'} ${join(on.slice(0, 3).map((e) => `${e.title} at ${fmtTime(e.start)}`))}`}.`; };
    return [free.length ? `${cap(label(free))} ${isAre(free)} free ${when}.` : any ? `Nobody is free for all of ${when.replace(/^on /, '')}.` : '', ...each.filter((x) => x.on.length).map(has)].filter(Boolean).join(' ');
  }
  // "When are we all free?"
  let from = today; let days = 7;
  const wd = new Date(t).getDay();
  if (/\bweekend\b/.test(low)) { from = addDays(today, wd === 0 ? 0 : 6 - wd); days = wd === 0 ? 1 : 2; if (/\bnext\s+weekend\b/.test(low)) { from = addDays(from, 7 - (wd === 0 ? 1 : 0)); days = 2; } }
  else if (/\bnext\s+week\b/.test(low)) from = addDays(today, ((8 - wd) % 7) || 7);
  else if (!spread && w.date !== null) { from = w.date; days = 1; }
  const slots = [];
  for (let i = 0; i < days; i++) {
    const d = addDays(from, i);
    const weekend = [0, 6].includes(new Date(d).getDay());
    const look = part && PARTS.includes(part) ? [part] : weekend || days === 1 ? PARTS : [PARTS[2]]; // school and work fill the week
    const open = look.filter(([, a, b]) => atMinutes(d, b * 60) > t + 60 * MIN && group.every((p) => !busyWith(p.id, Math.max(t, atMinutes(d, a * 60)), atMinutes(d, b * 60)).length)).map(([p]) => p);
    const name = d === today ? 'today' : d === addDays(today, 1) ? 'tomorrow' : fmtDay(d);
    if (open.length === 3) slots.push(`all day ${name}`);
    else if (open.length) slots.push(`${name === 'today' ? 'this' : name} ${join(open)}`.replace('this evening', 'tonight'));
  }
  const who = group.length === s.people.length && s.people.length > 2 ? 'Everyone' : cap(label(group));
  return slots.length ? `${who} ${isAre(group)} free ${join(slots)}. That’s going by the calendar.` : `I can’t see a time when ${who === 'Everyone' ? 'everyone' : label(group)} ${isAre(group)} free${days === 1 ? '' : ' that week'}.`;
}
