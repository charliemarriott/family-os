// Family OS: who's taking the kids, on screen. The rules are in shared/lifts.js.

import { store } from './store.js';
import { now, nameOf, eventsFor, eventWhen, whoLabel, liftOf, wantsLift, setLift, askLift, liftAsked, findLiftEvent, fmtIn } from './brain.js';
import { esc, I, avatar, toast, markUndo, forceCloseSheet } from './ui.js';
import { extractWhen, personByWord } from './parser.js';

let rerender = () => {};
export const initLifts = (render) => { rerender = render; };

const parents = () => store.state.people.filter((p) => p.role === 'parent');
const find = (id, at) => eventsFor('all', at, at + 1).find((e) => e.id === id && e.start === at);

// Buttons on a "Coming up" card.
export function liftButtons({ event, start, asked }) {
  const b = (what, label, extra = '') => `<button class="btn sm" data-action="${what}" data-id="${esc(event)}" data-at="${start}" ${extra}>${label}</button>`;
  return `<div class="row lift-row">
    ${b('lift-set', 'I’ll take them', `data-by="${store.state.meId}"`)}
    ${asked ? '' : parents().filter((p) => p.id !== store.state.meId).map((p) => b('lift-ask', `Ask ${esc(p.name)}`, `data-to="${p.id}"`)).join('')}
    ${b('lift-set', 'No lift needed', 'data-by="none"')}
  </div>`;
}

// The line under an event in a list.
export function liftLabel(e) {
  const by = liftOf(e);
  if (by === 'none' || e.end < now()) return '';
  if (by) return `${by === store.state.meId ? 'you’re' : `${esc(nameOf(by))} is`} taking them`;
  return wantsLift(e) && store.person(store.state.meId)?.role === 'parent' ? 'lift not sorted' : '';
}

// Part of the event's own panel.
export function liftSection(e) {
  const by = liftOf(e);
  if (!by && !wantsLift(e)) return '';
  const chip = (id, label, pic = '') => `<button type="button" class="chip" data-action="lift-pick" data-id="${esc(e.id)}" data-at="${e.start}" data-by="${id}" aria-pressed="${by === id}">${pic}${esc(label)}</button>`;
  return `<div class="field lift-pick"><span class="label">Who’s taking them?</span>
    <div class="chips wrap">${parents().map((p) => chip(p.id, p.name, avatar(p.id, 'sm'))).join('')}${chip('none', 'No lift needed')}</div>
    ${e.repeat || e.source?.startsWith('feed:') ? '<label class="check"><input type="checkbox" id="liftAlways"> Same every time</label>' : ''}</div>`;
}

function chosen(e, by, always) {
  const names = whoLabel(e);
  if (!by) return ['Back to undecided', ''];
  if (by === 'none') return [`${names} won’t need a lift`, always ? 'I won’t ask about this one again.' : ''];
  return [`${by === store.state.meId ? 'You’re' : `${nameOf(by)} is`} taking ${names}${always ? ' every time' : ''}`, `${e.title}, ${eventWhen(e)}`];
}

function set(e, by, always) {
  markUndo(store.snapshot());
  setLift(e, by, always);
  // Nobody needs to answer a question that's already settled.
  store.state.relays = store.state.relays.filter((r) => !(r.status === 'queued' && r.from === store.state.meId && r.action?.type === 'lift' && r.action.event === e.id && r.action.start === e.start));
  store.save(); rerender();
  toast(...chosen(e, by, always), { undo: true });
}

function askFor(e, to) {
  if (liftAsked(e)) { toast('You’ve already asked', 'I’ll tell you when they answer.'); return; }
  markUndo(store.snapshot());
  const r = askLift(e, to);
  store.save(); rerender();
  toast(r.status === 'queued' ? `I’ll ask ${nameOf(to)} ${fmtIn(r.deliverAt)}` : `Asked ${nameOf(to)}`, 'If they say yes, it’s sorted.', { undo: true });
}

export function liftClick(action, el, id) {
  if (!action.startsWith('lift-')) return false;
  const e = find(id, +el.dataset.at);
  if (!e) { toast('That’s not in the calendar any more'); return true; }
  if (action === 'lift-set') set(e, el.dataset.by, false);
  if (action === 'lift-ask') askFor(e, el.dataset.to);
  if (action === 'lift-pick') {
    const always = !!document.getElementById('liftAlways')?.checked;
    const again = el.getAttribute('aria-pressed') === 'true' && !always;
    set(e, again ? null : el.dataset.by, always);
    forceCloseSheet();
  }
  return true;
}

// "I'll take Harry to football Thursday", "Dad's picking Monty up from swimming".
// Returns what was done, or null if it wasn't about a lift we know of.
export function tryLift(text) {
  const m = text.trim().match(/^([a-z]+)(?:['’](?:ll|s|m|re))?\s+(?:(?:will|is|am|can|be)\s+)*(?:take|taking|drive|driving|drop|dropping|collect|collecting|pick|picking|fetch|fetching|run|running)\s+(.+)$/i);
  if (!m) return null;
  const who = personByWord(m[1], store.state.people, store.state.meId);
  if (!who) return null;
  const e = findLiftEvent(m[2], extractWhen(m[2], now()).date);
  if (!e || e.people.includes(who.id)) return null;
  setLift(e, who.id);
  return chosen(e, who.id, false);
}

// "ask Dad to take Harry to football" is about an event we know, so a yes settles it.
export function liftAction(text) {
  if (!/\b(take|drive|drop|collect|pick|fetch|run|bring)\b/i.test(text)) return null;
  const e = findLiftEvent(text, extractWhen(text, now()).date);
  return e ? { type: 'lift', event: e.id, start: e.start } : null;
}
