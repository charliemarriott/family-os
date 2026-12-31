// Family OS: small shared pieces of the interface (icons, avatars, pop-up
// panels and the little message at the bottom).

import { store } from './store.js';
import { canon } from './backend/sync.js';

export const $ = (sel, el = document) => el.querySelector(sel);
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const I = {
  today: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  messages: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z"/></svg>',
  family: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9.5" r="2.5"/><path d="M16.5 14.2A5 5 0 0 1 21.5 19"/></svg>',
  ask: '<svg viewBox="0 0 24 24"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/></svg>',
  settings: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>',
  memory: '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 0-3 3v.2A3 3 0 0 0 4 10a3 3 0 0 0 1 2.2A3 3 0 0 0 6 17a3 3 0 0 0 3 3h0a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3Z"/><path d="M15 4a3 3 0 0 1 3 3v.2a3 3 0 0 1 2 2.8 3 3 0 0 1-1 2.2A3 3 0 0 1 18 17a3 3 0 0 1-3 3h0a3 3 0 0 1-3-3"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H3"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8H7Z"/></svg>',
  google: '<svg viewBox="0 0 24 24" class="g"><path fill="#4285F4" stroke="none" d="M22.5 12.2c0-.8-.1-1.5-.2-2.2H12v4.2h5.9a5 5 0 0 1-2.2 3.3v2.7h3.6c2-1.9 3.2-4.7 3.2-8Z"/><path fill="#34A853" stroke="none" d="M12 23c3 0 5.5-1 7.3-2.7l-3.6-2.8c-1 .7-2.2 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2.1v2.8A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" stroke="none" d="M5.8 14.1a6.6 6.6 0 0 1 0-4.2V7.1H2.1a11 11 0 0 0 0 9.8l3.7-2.8Z"/><path fill="#EA4335" stroke="none" d="M12 5.4c1.6 0 3.1.6 4.2 1.6l3.2-3.2A11 11 0 0 0 2.1 7.1l3.7 2.8C6.7 7.3 9.1 5.4 12 5.4Z"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2ZM10 21h4"/></svg>',
  reply: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/></svg>',
  bag: '<svg viewBox="0 0 24 24"><path d="M6 9a6 6 0 0 1 12 0v11a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1zM9.5 4V3h5v1M6 14h12M9 14v2.5"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M5 17h14M5 17v2M19 17v2M3 13l2-6h14l2 6v4H3v-4ZM3 13h18"/><circle cx="7.5" cy="15" r=".6"/><circle cx="16.5" cy="15" r=".6"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
  camera: '<svg viewBox="0 0 24 24"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.5" r="3.5"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/></svg>',
  screen: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  meal: '<svg viewBox="0 0 24 24"><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18"/><path d="M17 21V3c-2.2 0-4 2.7-4 6v5h4"/></svg>',
  cart: '<svg viewBox="0 0 24 24"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6.2"/><circle cx="10" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/></svg>',
  gift: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9M12 8v13M12 8S10.5 3 8 3.5 7 8 12 8ZM12 8s1.5-5 4-4.5S17 8 12 8Z"/></svg>',
  star: '<svg viewBox="0 0 24 24" class="star"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  rotate: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg>',
  send: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
};

for (const k of Object.keys(I)) I[k] = I[k].replace('<svg ', '<svg aria-hidden="true" ');

export function avatar(id, size = '') {
  if (id === 'all') return `<span class="avatar all ${size}" title="Everyone"></span>`;
  const p = store.person(id);
  if (!p) return '';
  // Mum and Monty can't both be "M".
  const first = (n) => n.charAt(0).toUpperCase();
  const shared = store.state.people.some((x) => x.id !== p.id && first(x.name) === first(p.name));
  return `<span class="avatar ${size} ${shared ? 'duo' : ''}" style="--c:${p.colour}" title="${esc(p.name)}">${esc(shared ? p.name.slice(0, 2) : p.name.charAt(0))}</span>`;
}

// ---------- Pop-up panels ----------
let whenClosed = () => {};
export const onSheetClosed = (fn) => { whenClosed = fn; };
let openedFrom = null; // what to go back to when the panel closes

export function openSheet(html, { locked = false } = {}) {
  const sheet = $('#sheet');
  if (sheet.hidden) openedFrom = document.activeElement;
  sheet.innerHTML = `${locked ? '' : `<button type="button" class="sheet-x" data-action="close" aria-label="Close">${I.close}</button>`}${html}`;
  const title = sheet.querySelector('h2');
  if (title) { title.id ||= 'sheetTitle'; sheet.setAttribute('aria-labelledby', title.id); }
  sheet.hidden = false;
  sheet.scrollTop = 0;
  // The page behind stays still, and out of reach of VoiceOver.
  document.body.classList.add('sheet-open');
  $('#app').inert = true;
  $('#toast').hidden = true; // it would cover the panel's buttons
  $('#scrim').hidden = false;
  $('#scrim').dataset.locked = locked ? '1' : '';
  // On a phone, focusing a box would throw the keyboard up, so focus the panel.
  const first = sheet.querySelector('input, textarea, button:not(.sheet-x)');
  if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
  else sheet.focus({ preventScroll: true });
}

export function closeSheet() {
  if ($('#scrim').dataset.locked) return;
  if ($('#sheet').hidden) return;
  $('#sheet').hidden = true;
  $('#scrim').hidden = true;
  document.body.classList.remove('sheet-open');
  $('#app').inert = false;
  if (openedFrom?.isConnected) openedFrom.focus({ preventScroll: true });
  openedFrom = null;
  whenClosed();
}

export function forceCloseSheet() {
  $('#scrim').dataset.locked = '';
  closeSheet();
}

// ---------- Forms ----------
// Did they change this box? What they left alone may have been changed by
// someone else while the panel was open, so it isn't saved over the top.
export const touched = (form, name) => [...form.querySelectorAll(`[name="${name}"]`)].some((x) => {
  if (x.matches('select')) return x.selectedIndex !== Math.max(0, [...x.options].findIndex((o) => o.defaultSelected));
  return x.matches('[type=checkbox]') ? x.checked !== x.defaultChecked : x.value !== x.defaultValue;
});
export const onlyTouched = (form, data, names = {}) => Object.fromEntries(Object.entries(data).filter(([k]) => touched(form, names[k] || k)));

// ---------- Undo ----------
let undoSnap = null;
export function markUndo(snap = store.snapshot()) { undoSnap = snap; }
// Someone else changed something while Undo was showing. Put their change into
// the saved copy too, so undoing our own change doesn't also undo theirs.
export function rebaseUndo(before, after) {
  if (!undoSnap) return;
  const snap = JSON.parse(undoSnap);
  for (const t of ['people', 'events', 'relays', 'memories', 'items']) {
    const was = new Map(before[t].map((x) => [x.id, canon(x)]));
    const is = new Map(after[t].map((x) => [x.id, x]));
    const rows = new Map(snap[t].map((x) => [x.id, x]));
    for (const [id, row] of is) if (was.get(id) !== canon(row)) rows.set(id, row);
    for (const id of was.keys()) if (!is.has(id)) rows.delete(id);
    snap[t] = [...rows.values()];
  }
  undoSnap = JSON.stringify(snap);
}
export function takeUndo() { const s = undoSnap; undoSnap = null; return s; }

// ---------- Toast ----------
let toastTimer;
export function toast(main, sub = '', { undo = false } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span class="tx">${esc(main)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${undo ? '<button data-action="undo">Undo</button>' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, Math.max(undo ? 6000 : 3500, `${main}${sub}`.length * 70));
}

// ---------- Theme ----------
export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else delete root.dataset.theme;
  // The strip behind the iPhone's clock matches too.
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.dataset.own ||= m.content;
    m.content = theme === 'light' ? '#F5F2EC' : theme === 'dark' ? '#151412' : m.dataset.own;
  });
}
