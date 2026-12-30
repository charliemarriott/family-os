// The parts that look after the family's set-up: the "get set up" guide, linked
// calendars, recently deleted things and recovery codes. Online mode only.

import { store } from './store.js';
import { now, nameOf, fmtDate, fmtAgo, fmtTime, eventsFor } from './brain.js';
import { $, esc, I, openSheet, forceCloseSheet, toast } from './ui.js';
import { clashes, clashText } from './shared/clash.js';
import { occurrencesIn, dayKey } from './shared/recur.js';

const DAY = 864e5;
let rerender = () => {};
let feeds = null;      // null until the server has answered
let recovery = null;   // likewise: does this account have a recovery code?
let asked = false;

export function initCare({ render }) { rerender = render; }

export async function refreshCare() {
  const b = store.backend;
  if (!b?.feeds) return;
  try { [feeds, recovery] = await Promise.all([b.feeds(), b.hasRecovery()]); rerender(); } catch { asked = false; }
}
function lookOnce() { if (!asked && store.backend?.feeds) { asked = true; refreshCare(); } }

export const isLinked = (e) => !!e.source?.startsWith('feed:');
export const linkedName = (e) => feeds?.find((f) => `feed:${f.id}` === e.source)?.name || 'a linked calendar';
const whoText = (people) => (people.includes('all') ? 'Everyone' : people.map(nameOf).join(' & '));

// ---------- Get set up ----------
const isPhone = () => /iphone|ipad|android/i.test(navigator.userAgent);
const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function steps(ui) {
  const s = store.state;
  const seen = s.prefs.guideDone || [];
  const owner = s.family.createdBy === s.user?.id;
  const missing = s.people.filter((p) => !p.userId);
  const phone = isPhone();
  return [
    phone && !installed() && { id: 'install', title: 'Put it on your Home Screen', text: 'Then it opens like an app and can send you notifications.', action: 'guide-install', button: 'Show me' },
    phone && installed() && ui.push !== 'on' && ui.push !== null && { id: 'push', title: 'Turn on notifications', text: 'Only when it’s a good moment for you.', action: 'push-on', button: 'Turn on' },
    recovery === false && { id: 'recovery', title: 'Save a recovery code', text: owner ? 'You run this family, so nobody else can reset your password.' : 'It gets you back in if you forget your password.', action: 'recovery-new', button: 'Get one' },
    owner && missing.length && missing.length < s.people.length && { id: 'invite', title: `Invite ${missing.length > 2 ? 'the family' : missing.map((p) => p.name).join(' and ')}`, text: 'It only works if everyone’s in.', action: 'copy-invite', button: 'Invite' },
    !seen.includes('times') && { id: 'times', title: 'Check your good times', text: 'When Family OS may bring things up with you.', action: 'guide-times', button: 'Check' },
    feeds?.length === 0 && !seen.includes('feeds') && { id: 'feeds', title: 'Link a calendar you already use', text: 'Google, Apple, school or club. It fills itself in and stays up to date.', action: 'feed-add', button: 'Link one' },
  ].filter(Boolean);
}

export function guideCard(ui) {
  if (!store.backend?.feeds) return '';
  lookOnce();
  if (store.state.prefs.guideHidden || feeds === null) return '';
  const todo = steps(ui);
  if (!todo.length) return '';
  return `<div class="section"><h2>Get set up</h2><button class="link" data-action="guide-hide">Hide</button></div>
    <div class="card list">${todo.slice(0, 3).map((x) => `<div class="list-item"><span class="tx"><b>${esc(x.title)}</b><span>${esc(x.text)}</span></span><button class="btn sm" data-action="${x.action}">${x.button}</button></div>`).join('')}</div>`;
}

function tick(id) {
  const p = store.state.prefs;
  p.guideDone = [...new Set([...(p.guideDone || []), id])];
  store.save();
}

function installSheet() {
  const iphone = /iphone|ipad/i.test(navigator.userAgent);
  openSheet(`<h2>Put it on your Home Screen</h2>
    ${iphone ? `<ol class="steps"><li>Open this page in <b>Safari</b>, if it isn’t already.</li><li>Tap the <b>Share</b> button (a square with an arrow). Can’t see it? Tap the <b>three dots</b> by the address bar first.</li><li>Scroll down and tap <b>Add to Home Screen</b>. Leave <b>Open as Web App</b> on if you see it, then tap <b>Add</b>.</li><li>Open Family OS from its new icon and <b>sign in again</b>. iPhones keep the two separate, so it asks once more.</li><li>Tap <b>Turn on</b> next to notifications.</li></ol>`
    : '<ol class="steps"><li>Open this page in <b>Chrome</b>.</li><li>Tap the <b>three dots</b>, top right.</li><li>Tap <b>Add to Home screen</b>, then <b>Install</b>.</li></ol>'}
    <div class="row end"><button class="btn primary" data-action="close">Got it</button></div>`);
}

// ---------- Linked calendars ----------
export function linkedCalendarsCard() {
  if (!store.backend?.feeds) return '';
  lookOnce();
  return `<div class="section"><h2>Linked calendars</h2></div>
    <div class="card list">
      ${(feeds || []).map((f) => `<div class="list-item">${I.calendar}<span class="tx"><b>${esc(f.name)}</b><span>${esc(whoText(f.people))}${f.busyOnly ? ' · shows as “Busy”' : ''}</span>
        <span ${f.problem ? 'style="color:var(--warn)"' : ''}>${esc(f.problem || (f.okAt ? `Updated ${fmtAgo(f.okAt, Date.now())}` : ''))}</span></span>
        ${f.mine ? `<button class="btn sm ghost" data-action="feed-remove" data-id="${esc(f.id)}">Remove</button>` : ''}</div>`).join('')}
      <button class="list-item" data-action="feed-add">${I.share}<span class="tx"><b>Link a calendar</b><span>Google, Apple, Outlook, school or club. Checked every few hours.</span></span><span class="chev">${I.right}</span></button>
    </div>`;
}

function feedSheet() {
  const s = store.state;
  openSheet(`<h2>Link a calendar</h2>
    <p class="sub">Paste its iCal link. Family OS copies events in and keeps them up to date. It can’t change the original.</p>
    <details class="how"><summary>Where’s the link in Google Calendar?</summary><p>On a computer: Google Calendar, the cog, Settings, choose the calendar on the left, scroll to <b>Integrate calendar</b>, and copy <b>Secret address in iCal format</b>.</p></details>
    <details class="how"><summary>Apple Calendar (iCloud)</summary><p>On iPhone: Calendar, <b>Calendars</b> at the bottom, the <b>i</b> next to the calendar, turn on <b>Public Calendar</b>, then <b>Share Link</b>. Anyone who has that link can see that calendar.</p></details>
    <details class="how"><summary>Outlook, schools and clubs</summary><p>Outlook on the web: Settings, Calendar, Shared calendars, Publish a calendar, and copy the ICS link. Schools and clubs often have a “Subscribe” or “Add to calendar” link.</p></details>
    <form data-form="feed">
      <div class="field"><label for="fdUrl">Calendar link</label><input id="fdUrl" name="url" placeholder="https://… or webcal://…" autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off" required></div>
      <div class="field"><label for="fdName">Call it</label><input id="fdName" name="name" maxlength="60" placeholder="e.g. School terms" autocomplete="off" required></div>
      <fieldset class="field who-pick"><legend>Whose events are these?</legend><div class="chips wrap">
        ${s.people.map((p) => `<label class="chip"><input type="checkbox" name="who" value="${esc(p.id)}" ${p.id === s.myPersonId ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></fieldset>
      <label class="check"><input type="checkbox" name="busy"> Only show “Busy”, not what it is</label>
      <p class="hint">The whole family will see these events. The link itself stays on the server and isn’t shown to anyone.</p>
      <p class="auth-error" id="fdError" role="alert" hidden></p>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Link it</button></div>
    </form>`);
}

// ---------- Recently deleted ----------
let trash = [];
async function trashSheet() {
  try { trash = await store.backend.trash(); } catch (e) { toast('Couldn’t look', e.message); return; }
  const kinds = { event: 'Event', memory: 'Memory', person: 'Person', meal: 'Dinner', chore: 'Chore', countdown: 'Countdown', kit: 'Kit', renewal: 'Renewal', gift: 'Present idea' };
  openSheet(`<h2>Recently deleted</h2><p class="sub">Kept for 30 days. Shopping isn’t included.</p>
    <div class="list">${trash.length ? trash.map((t, i) => `<div class="list-item"><span class="tx"><b>${esc(t.title)}</b><span>${kinds[t.what] || 'Item'}${t.start ? `, ${esc(fmtDate(t.start))}${t.allDay ? '' : ` ${fmtTime(t.start)}`}` : ''} · deleted ${fmtAgo(t.at, Date.now())}${t.by ? ` by ${esc(t.by)}` : ''}</span></span>
      <button class="btn sm" data-action="trash-restore" data-n="${i}">Bring back</button></div>`).join('') : '<div class="card empty">Nothing deleted lately.</div>'}</div>
    <div class="row end"><button class="btn primary" data-action="close">Done</button></div>`);
}

// ---------- Recovery code ----------
function recoverySheet() {
  if (store.state.user?.provider !== 'email') {
    if (!recovery || confirm('Make a new recovery code? The old one stops working.')) makeRecovery();
    return;
  }
  openSheet(`<h2>${recovery ? 'Make a new recovery code' : 'Get a recovery code'}</h2>
    <p class="sub">${recovery ? 'The old one stops working. ' : ''}Type your password first, so nobody else can make one on your phone.</p>
    <form data-form="recovery">
      <div class="field"><label for="rcPass">Your password</label><input id="rcPass" name="password" type="password" autocomplete="current-password" required></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Get the code</button></div>
    </form>`);
}

async function makeRecovery(password) {
  try {
    const code = await store.backend.newRecovery(password);
    recovery = true;
    rerender();
    openSheet(`<h2>Your recovery code</h2>
      <p class="sub">If you forget your password, this lets you choose a new one. Save it somewhere that isn’t Family OS, like your password manager or a note. It’s only shown once.</p>
      <p class="code" id="recCode" style="user-select:all">${esc(code)}</p>
      <div class="row end"><button class="btn" data-action="recovery-copy">${I.copy}Copy</button><button class="btn primary" data-action="recovery-done">I’ve saved it</button></div>`, { locked: true });
  } catch (e) { toast('Couldn’t make one', e.message); }
}

export function safetyRows() {
  if (!store.backend?.feeds) return '';
  return {
    recovery: `<button class="list-item" data-action="recovery-new">${I.lock}<span class="tx"><b>Recovery code</b><span>${recovery ? 'Saved. Tap to make a new one.' : 'Gets you back in if you forget your password'}</span></span><span class="chev">${I.right}</span></button>`,
    trash: `<button class="list-item" data-action="trash">${I.trash}<span class="tx"><b>Recently deleted</b><span>Bring back anything from the last 30 days</span></span><span class="chev">${I.right}</span></button>`,
  };
}

// ---------- Clashes ----------
// The ones this person can do something about: their own, and everyone's for parents.
export function clashNudges(personId, ref = now()) {
  const me = store.person(personId);
  return clashes(store.state.people, store.state.events, ref, ref + 7 * DAY, undefined, store.state.items)
    .filter((c) => me?.role === 'parent' || c.who.includes(personId)).slice(0, 3)
    .map((c) => ({ id: `clash-${c.key}`, icon: 'bell', title: clashText(c, nameOf), detail: `${fmtDate(c.start)}, ${fmtTime(c.start)}. Tap to sort it out.`, at: c.start, tone: 'todo', link: `calendar&${dayKey(c.start)}` }));
}

// Said straight away when something new is added.
export function clashWith(event) {
  const near = occurrencesIn([event], event.start, event.start + 60 * DAY)[0] || event;
  const around = eventsFor('all', near.start - DAY, near.end + DAY).map((e) => ({ ...e, repeat: null }));
  const c = clashes(store.state.people, around, near.start - DAY, near.end + DAY, undefined, store.state.items).find((x) => x.events.some((e) => e.id === event.id));
  return c ? `Careful: ${clashText(c, nameOf)}.` : '';
}

// ---------- Buttons and forms ----------
export function careClick(action, el, id) {
  switch (action) {
    case 'guide-hide': store.state.prefs.guideHidden = true; store.save(); rerender(); toast('Hidden', 'Everything in it is in Settings too.'); return true;
    case 'guide-install': installSheet(); return true;
    case 'guide-times': tick('times'); return false; // app.js opens your profile
    case 'feed-add': tick('feeds'); feedSheet(); return true;
    case 'feed-remove': {
      const f = feeds.find((x) => x.id === id);
      if (!f || !confirm(`Remove ${f.name}? Its events disappear from Family OS. The original calendar isn’t touched.`)) return true;
      store.backend.removeFeed(id).then(async () => { await store.backend.refresh(); await refreshCare(); toast('Removed'); }).catch((e) => toast('Couldn’t remove it', e.message));
      return true;
    }
    case 'trash': trashSheet(); return true;
    case 'trash-restore': {
      const t = trash[+el.dataset.n];
      el.disabled = true;
      store.backend.restore(t).then(async () => { el.textContent = 'Back'; await store.backend.refresh(); rerender(); }).catch((e) => { el.disabled = false; toast('Couldn’t bring it back', e.message); });
      return true;
    }
    case 'recovery-new': recoverySheet(); return true;
    case 'recovery-done': forceCloseSheet(); return true;
    case 'recovery-copy': navigator.clipboard?.writeText($('#recCode').textContent).then(() => toast('Copied')).catch(() => {}); return true;
    default: return false;
  }
}

export function careSubmit(form, kind) {
  if (kind === 'recovery') { makeRecovery(form.password.value); return true; }
  if (kind !== 'feed') return false;
  const people = [...form.querySelectorAll('[name=who]:checked')].map((x) => x.value);
  const button = form.querySelector('[type=submit]');
  const problem = (m) => { const box = $('#fdError'); if (box) { box.textContent = m; box.hidden = !m; } };
  if (!people.length) { problem('Pick who it’s for.'); return true; }
  problem(''); button.disabled = true; button.textContent = 'Reading it…';
  store.backend.addFeed({ url: form.url.value, name: form.elements.name.value, people: people.length === store.state.people.length ? ['all'] : people, busyOnly: form.busy.checked })
    .then(async ({ count }) => {
      forceCloseSheet();
      await store.backend.refresh(); await refreshCare();
      toast(`Linked. ${count} event${count === 1 ? '' : 's'} added`, 'New ones will turn up by themselves.');
    }).catch((e) => { problem(e.message); button.disabled = false; button.textContent = 'Link it'; });
  return true;
}
