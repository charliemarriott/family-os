// Family OS: school kit and renewals on screen. The rules are in shared/routines.js.

import { store, uid } from './store.js';
import { startOfDay, addDays, extractWhen, personByWord } from './parser.js';
import { now, nameOf } from './brain.js';
import { dayKey } from './shared/recur.js';
import { kitOn, isPacked, renewals, renewalsDue, runsOut, nextDate, schoolOut } from './shared/routines.js';
import { esc, I, avatar, openSheet, forceCloseSheet, toast, markUndo, onlyTouched } from './ui.js';

const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const items = (kind) => store.state.items.filter((x) => x.kind === kind);
const find = (id) => store.state.items.find((x) => x.id === id);
const showDate = (key) => new Date(`${key}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
export const everyText = (days) => {
  const d = [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (d.length === 7) return 'Every day';
  if (d.length === 5 && !d.includes(0) && !d.includes(6)) return 'Every weekday';
  return `${list(d.map((x) => `${LONG[x]}s`))}`;
};

const kidName = () => (store.state.people.find((p) => p.role !== 'parent' && !p.independent) || store.state.people.at(-1)).name;

let rerender = () => {};
export const initRoutines = ({ render }) => { rerender = render; };
const save = (main, sub = '', undo = true) => { store.save(); rerender(); toast(main, sub, { undo }); };

// Whose bags this person looks after: their own, and for parents the younger ones'.
const minds = (personId, who) => who === personId || (store.person(personId)?.role === 'parent' && store.person(who)?.role !== 'parent' && !store.person(who)?.independent);
const kitFor = (personId, ms) => kitOn(ms, store.state.items, store.state.events, store.state.people).filter((x) => minds(personId, x.who));

// ---------- Today ----------
export function routineNudges(personId, ref = now()) {
  const out = [];
  const h = new Date(ref).getHours();
  // From mid afternoon it's tomorrow's bag. Before nine it's today's.
  const day = h >= 15 ? addDays(startOfDay(ref), 1) : h < 9 ? startOfDay(ref) : null;
  if (day !== null) {
    const by = new Map();
    for (const x of kitFor(personId, day)) if (!isPacked(x, day)) by.set(x.who, [...(by.get(x.who) || []), x]);
    for (const [who, kit] of by) {
      out.push({ id: `kit-${who}-${dayKey(day)}`, icon: 'bag', tone: 'now', title: `${who === personId ? 'Pack' : `${nameOf(who)} needs`}: ${list(kit.map((x) => x.title))}`, detail: h >= 15 ? 'For tomorrow' : 'For today', at: day, act: { action: 'kit-packed', id: who, day, label: 'Packed' } });
    }
  }
  for (const x of renewalsDue(store.state.items, ref)) {
    if (x.who !== personId) continue;
    out.push({ id: `renew-${x.id}-${x.date}`, icon: 'doc', tone: x.days <= 7 ? 'now' : 'soon', title: `${x.title} ${runsOut(x)}`, detail: showDate(x.date), at: ref, act: { action: 'renewal-done', id: x.id, label: 'Sorted' } });
  }
  return out;
}

export function routineLines(personId, ref = now()) {
  const kit = kitOn(ref, store.state.items, store.state.events, store.state.people).filter((x) => x.who === personId && !isPacked(x, ref));
  return kit.length && new Date(ref).getHours() < 12 ? [`Take today: ${list(kit.map((x) => x.title))}.`] : [];
}

export function routineContext() {
  const kit = items('kit').map((x) => `${nameOf(x.who)} ${x.title} (${everyText(x.days)})`);
  const due = renewals(store.state.items, now()).slice(0, 15).map((x) => `${x.title} ${runsOut(x)} (${x.date}, ${nameOf(x.who)} deals with it)`);
  return [kit.length ? `To take to school: ${kit.join('; ')}` : '', due.length ? `Renewals: ${due.join('; ')}` : ''].filter(Boolean).join('\n');
}

// ---------- Home, Kit ----------
export function renderKit() {
  const s = store.state;
  const all = items('kit');
  const t = now();
  const off = s.people.filter((p) => all.some((x) => x.who === p.id) && schoolOut(p.id, t, s.events));
  return `
    ${off.length ? `<div class="banner">No school today for ${esc(list(off.map((p) => p.name)))}, so no kit reminders.</div>` : ''}
    ${all.length ? s.people.filter((p) => all.some((x) => x.who === p.id)).map((p) => `
      <div class="section"><h2>${esc(p.name)}</h2></div>
      <div class="card list">${all.filter((x) => x.who === p.id).map((x) => `
        <button class="list-item" data-action="kit-edit" data-id="${esc(x.id)}"><span class="tx"><b>${esc(x.title)}</b><span>${esc(everyText(x.days))}${x.holidays ? ', holidays too' : ''}</span></span><span class="chev">${I.right}</span></button>`).join('')}</div>`).join('')
    : '<div class="card empty">PE kit, library books, instruments. Say what’s needed on which days, and you’ll be reminded the night before.</div>'}
    <div class="row" style="margin-top:12px">
      <button class="btn sm primary" data-action="kit-add">${I.plus}Add something</button>
      <button class="btn sm" data-action="hols-add">${I.calendar}Add a school holiday</button>
    </div>
    <p class="hint">Reminders stop by themselves on days with “half term”, “holiday” or “INSET” in the calendar. You can also type <code>${esc(kidName())} needs PE kit every Tuesday</code>.</p>`;
}

const people = (picked) => `<select id="rtWho" name="who">${store.state.people.map((p) => `<option value="${esc(p.id)}" ${p.id === picked ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`;
const buttons = (x, del) => `<div class="row end">
    ${x ? `<button type="button" class="btn danger" data-action="${del}" data-id="${esc(x.id)}">Delete</button>` : ''}
    <button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Save</button></div>`;

function kitSheet(x) {
  const kid = store.state.people.find((p) => p.role !== 'parent' && !p.independent)?.id || store.state.meId;
  openSheet(`<h2>${x ? 'Edit' : 'What do they need?'}</h2>
    <form data-form="kit" data-id="${esc(x?.id || '')}">
      <div class="field"><label for="rtTitle">Thing to take</label><input id="rtTitle" name="title" value="${esc(x?.title || '')}" placeholder="e.g. PE kit" maxlength="80" required></div>
      <div class="field"><label for="rtWho">Who for?</label>${people(x?.who || kid)}</div>
      <div class="field"><span class="label">Which days?</span><div class="chips wrap">${DAYS.map(([n, l]) => `<label class="chip day"><input type="checkbox" name="day" value="${n}" ${x?.days.includes(n) ? 'checked' : ''}>${l}</label>`).join('')}</div></div>
      <label class="check"><input type="checkbox" name="holidays" ${x?.holidays ? 'checked' : ''}> In school holidays too</label>
      ${buttons(x, 'kit-delete')}
    </form>`);
}

function holidaySheet() {
  const kids = store.state.people.filter((p) => p.role !== 'parent' && !p.independent);
  openSheet(`<h2>Add a school holiday</h2><p class="sub">It goes in the calendar, and kit reminders stop until they’re back.</p>
    <form data-form="hols">
      <div class="field"><label for="hTitle">Name</label><input id="hTitle" name="title" value="School holiday" maxlength="80" required></div>
      <div class="field"><label for="hFrom">First day off</label><input id="hFrom" name="from" type="date" value="${dayKey(now())}" required></div>
      <div class="field"><label for="hTo">Last day off</label><input id="hTo" name="to" type="date" required></div>
      <div class="field"><span class="label">Who’s off?</span>${(kids.length ? kids : store.state.people).map((p) => `<label class="check"><input type="checkbox" name="who" value="${esc(p.id)}" checked> ${esc(p.name)}</label>`).join('')}</div>
      ${buttons(null)}
    </form>`);
}

// ---------- Home, Dates ----------
export function renderRenewals() {
  const rows = renewals(store.state.items, now());
  return `<div class="section"><h2>Renewals</h2></div>
    ${rows.length ? `<div class="card list">${rows.map((x) => `
      <button class="list-item" data-action="renewal-edit" data-id="${esc(x.id)}">${avatar(x.who, 'sm')}<span class="tx"><b>${esc(x.title)}</b><span${x.days <= 7 ? ' class="late"' : ''}>${esc(capital(runsOut(x)))}, ${esc(showDate(x.date))}</span></span><span class="chev">${I.right}</span></button>`).join('')}</div>`
    : '<div class="card empty">MOT, passports, insurance. Add when they run out and the right person gets told in good time.</div>'}
    <div class="row" style="margin-top:12px"><button class="btn sm primary" data-action="renewal-add">${I.plus}Add a renewal</button></div>
    <p class="hint">Or type <code>car MOT due 14 March</code> or <code>${esc(kidName())}’s passport expires 3/6/${new Date(now()).getFullYear() + 2}</code>.</p>`;
}

function renewalSheet(x) {
  openSheet(`<h2>${x ? 'Edit renewal' : 'Add a renewal'}</h2>
    <form data-form="renewal" data-id="${esc(x?.id || '')}">
      <div class="field"><label for="rtTitle">What runs out?</label><input id="rtTitle" name="title" value="${esc(x?.title || '')}" placeholder="e.g. Car insurance" maxlength="80" required></div>
      <div class="field"><label for="rtDate">When?</label><input id="rtDate" name="date" type="date" value="${esc(x?.date || '')}" required></div>
      <div class="field"><label for="rtWho">Who deals with it?</label>${people(x?.who || store.state.meId)}</div>
      <div class="field"><label for="rtMonths">After that</label><select id="rtMonths" name="months">${[[0, 'Just this once'], [1, 'Every month'], [6, 'Every six months'], [12, 'Every year']].map(([n, l]) => `<option value="${n}" ${(x?.months ?? 12) === n ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="rtAhead">Start reminding</label><select id="rtAhead" name="ahead">${[[7, 'A week before'], [14, 'Two weeks before'], [28, 'Four weeks before'], [90, 'Three months before']].map(([n, l]) => `<option value="${n}" ${(x?.ahead ?? 28) === n ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      ${x ? `<button type="button" class="btn sm" data-action="renewal-done" data-id="${esc(x.id)}">${I.check}It’s sorted</button>` : ''}
      ${buttons(x, 'renewal-delete')}
    </form>`);
}

// ---------- Clicks and forms ----------
export function routineClick(a, el, id) {
  const s = store.state;
  const drop = (what) => { markUndo(store.snapshot()); s.items = s.items.filter((x) => x.id !== id); forceCloseSheet(); save(what); };
  switch (a) {
    case 'kit-add': kitSheet(null); return true;
    case 'kit-edit': if (find(id)) kitSheet(find(id)); return true;
    case 'kit-delete': drop('Removed'); return true;
    case 'hols-add': holidaySheet(); return true;
    case 'kit-packed': {
      const day = +el.dataset.day; const key = dayKey(day);
      markUndo(store.snapshot());
      for (const x of kitFor(s.meId, day).filter((y) => y.who === id && !isPacked(y, day))) x.log = [...(x.log || []), key].slice(-10);
      save(id === s.meId ? 'Packed' : `${nameOf(id)}’s bag is packed`);
      return true;
    }
    case 'renewal-add': renewalSheet(null); return true;
    case 'renewal-edit': if (find(id)) renewalSheet(find(id)); return true;
    case 'renewal-delete': drop('Removed'); return true;
    case 'renewal-done': {
      const x = find(id);
      if (!x) return true;
      if (!x.months) { drop(`${x.title}: sorted`); return true; }
      markUndo(store.snapshot());
      x.date = nextDate(x, now());
      forceCloseSheet(); save(`${x.title}: sorted`, `Next one ${showDate(x.date)}`);
      return true;
    }
    default: return false;
  }
}

export function routineSubmit(form, kind) {
  const s = store.state;
  const put = (data) => {
    markUndo(store.snapshot());
    const old = form.dataset.id && find(form.dataset.id);
    if (old) Object.assign(old, onlyTouched(form, data, { days: 'day' })); else s.items.push({ id: uid(), kind, ...data });
    forceCloseSheet();
  };
  if (kind === 'kit') {
    const days = [...form.querySelectorAll('[name=day]:checked')].map((x) => +x.value);
    if (!form.elements.title.value.trim()) return true;
    if (!days.length) { toast('Pick at least one day'); return true; }
    put({ title: capital(form.elements.title.value.trim()), who: form.who.value, days, holidays: form.holidays.checked });
    save('Saved', 'Reminders come the night before.');
    return true;
  }
  if (kind === 'renewal') {
    if (!form.elements.title.value.trim() || !form.date.value) return true;
    put({ title: capital(form.elements.title.value.trim()), date: form.date.value, who: form.who.value, months: +form.months.value, ahead: +form.ahead.value });
    save('Saved', `${nameOf(form.who.value)} will be reminded in good time.`);
    return true;
  }
  if (kind === 'hols') {
    const start = new Date(`${form.from.value}T00:00`).getTime(); const last = new Date(`${form.to.value}T00:00`).getTime();
    const who = [...form.querySelectorAll('[name=who]:checked')].map((x) => x.value);
    if (!(last >= start)) { toast('The last day is before the first'); return true; }
    if (!who.length) { toast('Pick who’s off'); return true; }
    let title = form.elements.title.value.trim();
    if (!/holiday|half[- ]?term|inset|no school|break/i.test(title)) title += ' (no school)';
    markUndo(store.snapshot());
    s.events.push({ id: uid(), title, people: who, start, end: addDays(last, 1), allDay: true, location: '', notes: '', source: 'text', createdBy: s.meId, repeat: null, repeatUntil: null, skips: [] });
    forceCloseSheet(); save(`Added: ${title}`, 'No kit reminders until it’s over.');
    return true;
  }
  return false;
}

// ---------- Typed in the box ----------
const DAY_WORD = '(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?s?';
const PAPERS = /\b(mot|passports?|insurance|car tax|road tax|licen[cs]e|railcard|bus pass|boiler service|car service|warranty|subscription|membership|visa|tenancy|contract|breakdown cover|jabs?|vaccinations?|permit)\b/i;

// "Monty needs his PE kit every Tuesday and Thursday", "car MOT due 14 March".
// Does it and returns what to say, or null if it isn't one of these.
export function tryRoutine(text) {
  const s = store.state;
  const t = text.trim().replace(/[.!]+$/, '');
  if (/\?$/.test(t)) return null;
  let m = t.match(new RegExp(`^([a-z]+)\\s+(?:needs?|has to (?:take|bring)|have to (?:take|bring)|brings?)\\s+(?:to (?:take|bring|pack)\\s+)?(?:(?:his|her|their|my|a|an|the|some)\\s+)?(.+?)\\s+(?:for school\\s+)?(?:on\\s+)?(every\\s+)?(${DAY_WORD}(?:(?:\\s*,\\s*|\\s+and\\s+|\\s*&\\s*)(?:every\\s+)?${DAY_WORD})*|weekdays?|school days?|day)$`, 'i'));
  if (m && (m[3] || /s$/i.test(m[4])) && !(/^day$/i.test(m[4]) && !m[3])) {
    const who = personByWord(m[1], s.people, s.meId);
    const days = /^(weekday|school day|day)/i.test(m[4]) ? [1, 2, 3, 4, 5] : [...new Set((m[4].toLowerCase().match(/mon|tue|wed|thu|fri|sat|sun/g) || []).map((d) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(d)))];
    if (who && days.length && !/\b(lift|taking|picking|collecting|to be|to go|bus|train|taxi)\b|^\w+ing(?: up)?$|\d(?:am|pm)\b/i.test(m[2])) {
      markUndo(store.snapshot());
      const title = capital(m[2].slice(0, 80));
      const old = items('kit').find((x) => x.who === who.id && x.title.toLowerCase() === title.toLowerCase());
      if (old) old.days = [...new Set([...old.days, ...days])]; else s.items.push({ id: uid(), kind: 'kit', title, who: who.id, days, holidays: false });
      store.save(); rerender();
      return [`${title} for ${who.id === s.meId ? 'you' : who.name}: ${everyText((old || { days }).days).toLowerCase().replace(/\b(mon|tues|wednes|thurs|fri|satur|sun)days/g, capital)}`, 'I’ll remind you the night before.'];
    }
  }
  m = t.match(/^(?:the\s+|our\s+|my\s+)?(.+?)\s+(?:is\s+due(?:\s+for renewal)?|due|expires?|runs?\s+out|needs?\s+(?:renewing|doing|to be renewed)|renews?)\s+(?:on\s+|by\s+|before\s+)?(.+)$/i);
  if (m && PAPERS.test(m[1])) {
    const w = extractWhen(m[2], now());
    if (w.date === null) return null;
    markUndo(store.snapshot());
    const title = capital(m[1].slice(0, 80)); const date = dayKey(w.date);
    const once = /passport|visa|warranty|contract|tenancy/i.test(title);
    const old = items('renewal').find((x) => x.title.toLowerCase() === title.toLowerCase());
    if (old) old.date = date; else s.items.push({ id: uid(), kind: 'renewal', title, date, who: s.meId, months: once ? 0 : 12, ahead: /passport|visa/i.test(title) ? 90 : 28 });
    store.save(); rerender();
    return [`${title}: ${showDate(date)}`, old ? 'Date changed.' : `I’ll start reminding you ${/passport|visa/i.test(title) ? 'three months' : 'four weeks'} before.`];
  }
  return null;
}
