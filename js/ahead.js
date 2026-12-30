// Family OS: the "Needs sorting" cards on Today and what their buttons do.
// Spotting the problems and choosing the fixes is in shared/ahead.js.

import { store, uid } from './store.js';
import { now, nameOf, whoLabel, eventsFor, fmtIn, fmtTime, fmtDay, eventWhen, setLift, askLift, askLifts, createRelay, problemsFor } from './brain.js';
import { sortedId, shareLifts } from './shared/ahead.js';
import { dayKey, dayStart } from './shared/recur.js';
import { addShopping, setMeal, mealOn, dinnerIdeas } from './home.js';
import { esc, I, avatar, openSheet, forceCloseSheet, toast, markUndo } from './ui.js';

const DAY = 864e5;
const SHOWN = 3;
const ICONS = { lift: 'car', lifts: 'car', clash: 'calendar', tight: 'clock', school: 'home', buy: 'cart', party: 'gift', passport: 'doc', dinner: 'meal' };

let rerender = () => {};
let openEvent = () => {};
let all = false; // showing the whole list
let idea = 0;
let plan = null; // the lifts being shared out
export function initAhead(o) { rerender = o.render; openEvent = o.openEvent; }

export function problems(t = now()) {
  const id = store.state.meId;
  const list = problemsFor(id, t);
  // From mid afternoon, a dinner nobody has thought about.
  if (store.person(id)?.role === 'parent' && new Date(t).getHours() >= 14 && new Date(t).getHours() < 20 && !mealOn(t)) {
    const ideas = dinnerIdeas(t);
    const title = ideas[idea % ideas.length];
    const key = `dinner|${dayKey(t)}`;
    if (!store.state.items.some((x) => x.kind === 'sorted' && x.id === sortedId(key))) {
      list.push({ key, kind: 'dinner', start: t, urgent: false, title: 'Nothing planned for dinner', why: `How about ${title.toLowerCase()}?`, sorted: true, fixes: [{ type: 'meal', label: 'Yes, that', title }, { type: 'idea', label: 'Another idea' }] });
    }
  }
  return list;
}

function card(p) {
  const id = sortedId(p.key);
  const btn = (action, label, n = '', cls = '') => `<button class="btn sm ${cls}" data-action="${action}" data-id="${id}" data-n="${n}">${esc(label)}</button>`;
  return `<div class="nudge has-row ${p.urgent ? 'todo' : 'soon'}">
    <span class="ic">${I[ICONS[p.kind]] || I.bell}</span>
    <span class="tx"><strong>${esc(p.title)}</strong><span>${esc(p.why)}</span></span>
    <div class="row lift-row">${p.fixes.map((f, n) => btn('fix', f.label, n, n ? '' : 'primary')).join('')}${p.sorted ? btn('sorted', 'Sorted', '', 'ghost') : ''}</div>
  </div>`;
}

export function renderAhead(t = now()) {
  const list = problems(t);
  if (!list.length) return '';
  const more = list.length - SHOWN;
  return `<div class="section"><h2>Needs sorting</h2>${more > 0 ? `<button class="link" data-action="ahead-all" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}</div>
    <div class="nudges ahead">${list.slice(0, all ? undefined : SHOWN).map(card).join('')}</div>`;
}

// ---------- What the buttons do ----------
const find = (f) => eventsFor('all', f.at, f.at + 1).find((e) => e.id === f.event && e.start === f.at);

function tickOff(p) {
  const s = store.state;
  const t = now();
  const id = sortedId(p.key);
  // Old ones go, so the list never grows.
  s.items = s.items.filter((x) => x.kind !== 'sorted' || (x.until >= t && x.id !== id));
  s.items.push({ id, kind: 'sorted', by: s.meId, title: p.title.slice(0, 120), until: p.forever ? t + 180 * DAY : p.start + 2 * DAY });
}

function asked(r, to, sub) {
  return [r.status === 'queued' ? `I’ll ask ${nameOf(to)} ${fmtIn(r.deliverAt)}` : `Asked ${nameOf(to)}`, sub];
}

function apply(p, f) {
  const s = store.state;
  if (['lift', 'ask-lift', 'move'].includes(f.type)) {
    const e = find(f);
    if (!e) return ['That’s not in the calendar any more', ''];
    if (f.type === 'lift') {
      setLift(e, f.by, !!f.always);
      // Nobody needs to answer a question that's already settled.
      s.relays = s.relays.filter((r) => !(r.status === 'queued' && r.from === s.meId && r.action?.type === 'lift' && r.action.event === e.id && r.action.start === e.start));
      return f.by === 'none' ? [`${whoLabel(e)} won’t need a lift`, ''] : [`You’re taking ${whoLabel(e)}${f.always ? ' every time' : ''}`, `${e.title}, ${eventWhen(e)}`];
    }
    if (f.type === 'ask-lift') return asked(askLift(e, f.to), f.to, 'If they say yes, it’s sorted.');
    const real = s.events.find((x) => x.id === e.id);
    if (e.repeat) {
      // Only this one moves. The rest stay as they are.
      real.skips = [...(real.skips || []), e.occ || dayKey(e.start)];
      const { occ, ...rest } = e;
      s.events.push({ ...rest, id: uid(), start: f.start, end: f.end, repeat: null, repeatUntil: null, skips: [] });
    } else Object.assign(real, { start: f.start, end: f.end });
    return [`Moved: ${e.title}`, `${fmtDay(f.start)}, ${fmtTime(f.start)} to ${fmtTime(f.end)}`];
  }
  if (f.type === 'ask') return asked(createRelay({ from: s.meId, to: [f.to], kind: 'ask', text: f.text, urgent: f.urgent })[0], f.to, 'I’ll tell you what they say.');
  if (f.type === 'shop') { addShopping(f.items); return ['Added to the shopping list', f.items.join(', ')]; }
  if (f.type === 'bought') { for (const x of s.items) if (f.ids.includes(x.id)) x.done = true; return ['Ticked off the shopping list', '']; }
  if (f.type === 'meal') { const m = setMeal(dayStart(now()), f.title); return [`Dinner tonight: ${m.title}`, 'It’s on the meal plan.']; }
  if (f.type === 'todo') { createRelay({ from: s.meId, to: [s.meId], kind: 'remind', text: f.text, self: true }); return ['Added to your to-dos', 'I’ll nudge you at good moments until it’s done.']; }
  return ['Done', ''];
}

function shareSheet() {
  const s = store.state;
  plan = shareLifts(s, s.meId, now());
  if (!plan.length) { toast('No lifts left to sort'); rerender(); return; }
  drawShare();
}
function drawShare() {
  const s = store.state;
  const parents = s.people.filter((p) => p.role === 'parent');
  const others = [...new Set(plan.map((x) => x.by).filter((x) => x && x !== 'none' && x !== s.meId))];
  openSheet(`<h2>Share out the lifts</h2>
    <p class="hint">Split evenly between whoever’s free. Tap to change one, or None if they don’t need a lift.</p>
    <div class="card list">${plan.map(({ e, by }, n) => `<div class="list-item share-row"><span class="tx"><b>${esc(whoLabel(e))} to ${esc(e.title)}</b><span>${esc(eventWhen(e))}${by ? '' : '. No parent is free'}</span></span>
      <span class="share-who">${parents.map((p) => `<button type="button" data-action="share-pick" data-id="${esc(p.id)}" data-n="${n}" aria-pressed="${by === p.id}" aria-label="${esc(p.name)} takes ${esc(whoLabel(e))} to ${esc(e.title)}">${avatar(p.id, 'sm')}</button>`).join('')}<button type="button" class="none" data-action="share-pick" data-id="none" data-n="${n}" aria-pressed="${by === 'none'}" aria-label="${esc(whoLabel(e))} doesn’t need a lift to ${esc(e.title)}">None</button></span></div>`).join('')}</div>
    <div class="row end"><button type="button" class="btn ghost" data-action="close">Not now</button>
      <button class="btn primary" data-action="share-go">${others.length ? `Agree mine and ask ${esc(others.map(nameOf).join(' and '))}` : 'Agree these'}</button></div>`);
}
function shareGo() {
  const s = store.state;
  const picked = plan.filter(({ e }) => find({ event: e.id, at: e.start }));
  plan = null;
  markUndo(store.snapshot());
  const mine = picked.filter((x) => x.by === s.meId);
  for (const { e, by } of picked) if (by === s.meId || by === 'none') setLift(e, by);
  const others = [...new Set(picked.map((x) => x.by).filter((x) => x && x !== 'none' && x !== s.meId))];
  const sent = others.map((to) => askLifts(picked.filter((x) => x.by === to).map((x) => x.e), to));
  store.save(); forceCloseSheet(); rerender();
  const said = [mine.length ? `You’re taking ${mine.length}` : '', ...sent.map((r) => (r.status === 'queued' ? `I’ll ask ${nameOf(r.to)} ${fmtIn(r.deliverAt)}` : `I’ve asked ${nameOf(r.to)}`))].filter(Boolean);
  toast(said.join('. ') || (picked.some((x) => x.by) ? 'Sorted' : 'Nothing changed'), sent.length ? 'One yes covers all of theirs.' : '', { undo: true });
}

export function aheadClick(action, el, id) {
  if (action === 'ahead-all') { all = !all; rerender(); return true; }
  if (action === 'share-pick') { const row = plan?.[+el.dataset.n]; if (row) { row.by = row.by === id ? null : id; drawShare(); } return true; }
  if (action === 'share-go') { if (plan) shareGo(); return true; }
  if (action !== 'fix' && action !== 'sorted') return false;
  const p = problems().find((x) => sortedId(x.key) === id);
  const f = p?.fixes[+el.dataset.n];
  // Someone may have changed it since the card was drawn.
  if (!p || (action === 'fix' && f?.label !== el.textContent)) { rerender(); toast('That’s just changed', 'Have another look.'); return true; }
  if (f && action === 'fix') {
    if (f.type === 'open') { openEvent(f.event, f.at); return true; }
    if (f.type === 'share') { shareSheet(); return true; }
    if (f.type === 'idea') { idea += 1; rerender(); return true; }
  }
  markUndo(store.snapshot());
  let said;
  if (action === 'sorted') { tickOff(p); said = ['Sorted', 'Nobody else will be asked about it.']; } else {
    said = apply(p, f);
    if (f.done) tickOff(p);
  }
  store.save(); rerender();
  toast(...said, { undo: true });
  return true;
}
