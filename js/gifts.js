// Family OS: present ideas, kept secret from the person they're for. The server
// never sends them to that person's phone (SEE in server/family.js).
//
//   { kind: 'gift', title, for: person id, by, bought, at }

import { store, uid } from './store.js';
import { personByWord } from './parser.js';
import { now, nameOf } from './brain.js';
import { esc, I, avatar, openSheet, forceCloseSheet, toast, markUndo } from './ui.js';

let rerender = () => {};
export const initGifts = ({ render }) => { rerender = render; };
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const gifts = (personId) => store.state.items.filter((x) => x.kind === 'gift' && x.for !== store.state.meId && (!personId || x.for === personId));
const others = () => store.state.people.filter((p) => p.id !== store.state.meId);

export function renderGifts() {
  const mine = gifts();
  return `<div class="section"><h2>Presents</h2></div>
    ${mine.length ? others().filter((p) => mine.some((x) => x.for === p.id)).map((p) => `<div class="card list gifts">
      <div class="gift-head">${avatar(p.id, 'sm')}<b>For ${esc(p.name)}</b></div>
      ${mine.filter((x) => x.for === p.id).map((x) => `<label class="check-row ${x.bought ? 'done' : ''}">
        <input type="checkbox" data-action="gift-toggle" data-id="${esc(x.id)}" ${x.bought ? 'checked' : ''}>
        <span class="tx"><b>${esc(x.title)}</b><span>${x.bought ? `Bought by ${x.boughtBy === store.state.meId ? 'you' : esc(nameOf(x.boughtBy))}` : `${x.by === store.state.meId ? 'Your' : `${esc(nameOf(x.by))}’s`} idea`}</span></span>
        <button type="button" class="icon-btn sm" data-action="gift-delete" data-id="${esc(x.id)}" aria-label="Remove ${esc(x.title)}">×</button></label>`).join('')}</div>`).join('')
    : '<div class="card empty">Save present ideas as you think of them, and tick them when they’re bought so nobody buys the same thing.</div>'}
    <div class="row" style="margin-top:12px"><button class="btn sm primary" data-action="gift-add">${I.gift}Add a present idea</button></div>
    <p class="hint">Whoever it’s for can’t see it. Everyone else can. Or type <code>present idea for ${esc(others()[0]?.name || 'Dad')}: a head torch</code>, but not while they’re looking.</p>`;
}

function giftSheet() {
  openSheet(`<h2>A present idea</h2><p class="sub">Hidden from the person it’s for.</p>
    <form data-form="gift">
      <div class="field"><label for="gFor">Who’s it for?</label><select id="gFor" name="who">${others().map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label for="gTitle">What?</label><input id="gTitle" name="title" maxlength="120" placeholder="e.g. Head torch" required></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>`);
}

function add(title, who) {
  markUndo(store.snapshot());
  store.state.items.push({ id: uid(), kind: 'gift', title: capital(title.trim()).slice(0, 120), for: who, by: store.state.meId, bought: false, at: now() });
  store.save(); rerender();
}

export function giftClick(a, el, id) {
  const s = store.state;
  const x = s.items.find((y) => y.id === id && y.kind === 'gift');
  if (a === 'gift-add') { giftSheet(); return true; }
  if (a === 'gift-toggle') { if (x) { x.bought = !x.bought; x.boughtBy = x.bought ? s.meId : null; store.save(); rerender(); } return true; }
  if (a === 'gift-delete') { markUndo(store.snapshot()); s.items = s.items.filter((y) => y.id !== id); store.save(); rerender(); toast('Removed', '', { undo: true }); return true; }
  return false;
}

export function giftSubmit(form, kind) {
  if (kind !== 'gift') return false;
  const title = form.elements.title.value.trim();
  if (!title) return true;
  forceCloseSheet(); add(title, form.elements.who.value);
  toast('Saved', `${nameOf(form.elements.who.value)} won’t see it.`, { undo: true });
  return true;
}

// "present idea for Dad: a head torch"
export function tryGift(text) {
  const m = text.trim().match(/^(?:add\s+)?(?:a\s+)?(?:(?:present|gift)(?:\s+ideas?)?|(?:birthday|christmas)\s+(?:present|gift)(?:\s+ideas?)?)\s+for\s+([a-z]+)\s*(?::|-|–|,|\bis\b|\bcould be\b)?\s+(.+?)[.!]*$/i);
  const who = m && personByWord(m[1], store.state.people, store.state.meId);
  if (!who || who.id === store.state.meId || /^(on|by|before|tomorrow|today)\b/i.test(m[2])) return null;
  add(m[2].replace(/^(a|an|some)\s+/i, ''), who.id);
  return ['Present idea saved', `${who.name} won’t see it.`];
}
