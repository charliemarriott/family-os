// The first day in a new family: getting notifications going, tapping in the
// weekly things and birthdays, and asking everyone else in.

import { store, uid } from './store.js';
import { startOfDay, addDays, atMinutes, endAt } from './parser.js';
import { now, nameOf, whoLabel, fmtTime } from './brain.js';
import { dayKey } from './shared/recur.js';
import { esc, I, avatar, openSheet, forceCloseSheet, toast, onlyTouched } from './ui.js';

let rerender = () => {};
export function initFirstDay({ render }) { rerender = render; }

// An iPad says it's a Mac, but no Mac has a touch screen.
export const isApple = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const installed = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

// ---------- Notifications ----------
// What stands between this phone and notifications: 'install', 'update', 'blocked', 'no' or nothing.
export function pushBlock() {
  if (!canPush()) return !isApple() ? 'no' : installed() ? 'update' : 'install';
  return Notification.permission === 'denied' ? 'blocked' : '';
}

export function installSheet() {
  openSheet(`<h2>Put it on your Home Screen</h2>
    ${isApple() ? `<p class="sub">Apple only allows notifications from an app on the Home Screen, so this comes first. It takes about a minute.</p>
      <ol class="steps"><li>Open this page in <b>Safari</b>, if it isn’t already.</li><li>Tap the <b>Share</b> button (a square with an arrow). Can’t see it? Tap the <b>three dots</b> by the address bar first.</li><li>Scroll down and tap <b>Add to Home Screen</b>. Leave <b>Open as Web App</b> on if you see it, then tap <b>Add</b>.</li><li>Open Family OS from its new icon and <b>sign in again</b>${store.state.user?.email ? ` as <b>${esc(store.state.user.email)}</b>` : ''}. iPhones keep the two separate, so it asks once more.</li><li>Tap <b>Turn on</b> next to notifications, then <b>Allow</b>.</li></ol>`
    : '<ol class="steps"><li>Open this page in <b>Chrome</b>.</li><li>Tap the <b>three dots</b>, top right.</li><li>Tap <b>Add to Home screen</b>, then <b>Install</b>.</li></ol>'}
    <div class="row end"><button class="btn primary" data-action="close">Got it</button></div>`);
}

function pushHelpSheet() {
  openSheet(`<h2>Notifications not arriving?</h2>
    ${isApple() ? `<ol class="steps"><li>Open the iPhone’s own <b>Settings</b> app.</li><li>Tap <b>Notifications</b> (it may be inside <b>Apps</b>), then find <b>Family OS</b> in the list.</li><li>Turn on <b>Allow Notifications</b>, with <b>Lock Screen</b> and <b>Banners</b> ticked.</li><li>Check that <b>Do Not Disturb</b> or another Focus isn’t on. It holds them back.</li><li>Come back here and tap <b>Turn on</b> or <b>Test</b>.</li></ol>
      <p class="hint">Family OS not in the list? Delete its icon from the Home Screen, add it again from Safari, and tap Allow when it asks.</p>`
    : `<ol class="steps"><li>Open your ${/android/i.test(navigator.userAgent) ? 'phone’s <b>Settings</b>, then <b>Notifications</b>' : 'browser’s <b>settings</b>, then <b>Notifications</b>'}.</li><li>Find <b>Family OS</b>, or this site’s address, and allow notifications.</li><li>Check that Do Not Disturb isn’t on.</li><li>Come back here and tap <b>Turn on</b> or <b>Test</b>.</li></ol>`}
    <div class="row end"><button class="btn primary" data-action="close">Got it</button></div>`);
}

// ---------- Bringing in what they already have ----------
function bringSheet() {
  const row = (action, icon, title, text) => `<button class="list-item" data-action="${action}">${icon}<span class="tx"><b>${title}</b><span>${text}</span></span><span class="chev">${I.right}</span></button>`;
  const online = !!store.backend?.feeds;
  openSheet(`<h2>Bring in your plans</h2>
    <p class="sub">Pick whichever you’ve got. You check everything before it goes in.</p>
    <div class="card list">
      ${row('bring-photo', I.camera, 'A screenshot of your calendar', 'Quickest on a phone. Shows you how.')}
      ${row('email', I.mail, 'A letter, email or WhatsApp chat', 'Take a photo, choose a PDF, or paste the words.')}
      ${online ? row('feed-add', I.share, 'A link to a calendar', 'Google, Apple, Outlook, school or club. Keeps itself up to date.') : ''}
      ${row('ics-import', I.calendar, 'A calendar file', 'One that ends in .ics.')}
      ${row('week-start', I.rotate, 'None of these', 'Tap in your normal week instead.')}
    </div>
    <div class="row end"><button class="btn ghost" data-action="close">Not now</button></div>`);
}

function screenshotSheet() {
  openSheet(`<h2>Screenshot your calendar</h2>
    <ol class="steps">
      <li>Open the calendar you use now and show it as a <b>list</b>. In the iPhone’s own Calendar app that’s the <b>List</b> view, and it’s the one Family OS reads best.</li>
      <li>Take a screenshot${isApple() ? ': press the <b>side button</b> and <b>volume up</b> together' : ''}. Scroll down and take another if there’s more.</li>
      <li>Come back here and choose them, up to eight at once.</li>
    </ol>
    <form data-form="email">
      <label class="btn primary file-btn">${I.camera}Choose screenshots<input type="file" id="letterFile" accept="image/*" multiple></label>
      <p class="hint" id="letterSay" role="status">They’re read on this phone and never sent anywhere.</p>
      <textarea id="emailText" name="email" hidden aria-label="The words it read"></textarea>
      <div id="emailPreview"></div>
    </form>
    <details class="how"><summary>I use Google Calendar</summary><p>Google’s coloured boxes are hard to read from a picture. The iPhone’s own Calendar can show the same plans: open the iPhone’s <b>Settings</b>, then <b>Apps</b>, <b>Calendar</b>, <b>Calendar Accounts</b>, and add your Google account. Then screenshot that.</p></details>
    <p class="hint">Work or school dates further than a few weeks off are better as a link, because that stays up to date.</p>`);
}

// ---------- A normal week ----------
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const LONG = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const IDEAS = ['Football', 'Swimming', 'Rugby', 'Dance', 'Music lesson', 'Gym', 'Work'];
const mins = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

// One weekly event for each day ticked, from the first of those days on or after `from`.
export function weekly({ title, people, days, from, to, first }) {
  const d0 = startOfDay(first);
  return days.map((d) => {
    const day = addDays(d0, (d - new Date(d0).getDay() + 7) % 7);
    const start = atMinutes(day, mins(from));
    let end = to ? endAt(day, mins(from), mins(to)) : start + 60 * 60000;
    if (to && mins(to) < mins(from)) end = atMinutes(addDays(day, 1), mins(to)); // a night shift
    return { title, people, start, end, allDay: false, repeat: 'week', repeatUntil: null, skips: [] };
  });
}

let added = [];
function weekSheet(keep = {}) {
  const s = store.state;
  const who = keep.who || [s.myPersonId];
  const list = added.map((id) => s.events.find((e) => e.id === id)).filter(Boolean);
  openSheet(`<h2>Your normal week</h2>
    <p class="sub">Clubs, lessons, work: anything that’s the same every week. Add one, then the next.</p>
    ${list.length ? `<div class="card list" style="margin:12px 0 18px" aria-label="Added">${list.map((e) => `<div class="list-item"><span class="tx"><b>${esc(e.title)}</b><span>${esc(whoLabel(e))} · ${LONG[new Date(e.start).getDay()]}, ${fmtTime(e.start)}</span></span><button type="button" class="btn sm ghost" data-action="week-undo" data-id="${esc(e.id)}" aria-label="Remove ${esc(e.title)}">Remove</button></div>`).join('')}</div>` : ''}
    <form data-form="week" autocomplete="off">
      <fieldset class="field who-pick"><legend>Who?</legend><div class="chips wrap">
        ${s.people.map((p) => `<label class="chip"><input type="checkbox" name="who" value="${esc(p.id)}" ${who.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></fieldset>
      <div class="field"><label for="wkTitle">What?</label>
        <div class="chips wrap">${IDEAS.map((x) => `<button type="button" class="chip" data-action="week-idea" data-title="${x}">${x}</button>`).join('')}</div>
        <input id="wkTitle" name="title" maxlength="80" placeholder="Tap one, or type it" required></div>
      <fieldset class="field who-pick"><legend>Which days?</legend><div class="chips wrap">${DAYS.map(([n, l]) => `<label class="chip day"><input type="checkbox" name="day" value="${n}">${l}</label>`).join('')}</div></fieldset>
      <div class="two"><div class="field"><label for="wkFrom">Starts</label><input id="wkFrom" name="from" type="time" value="${keep.from || '16:00'}" required></div>
        <div class="field"><label for="wkTo">Ends</label><input id="wkTo" name="to" type="time" value="${keep.to || '17:00'}"></div></div>
      <div class="field"><label for="wkFirst">Starting from</label><input id="wkFirst" name="first" type="date" value="${keep.first || dayKey(now())}" required>
        <p class="hint" style="margin:0">If it’s off for the holidays, pick the first day back.</p></div>
      <p class="auth-error" id="wkError" role="alert" hidden></p>
      <div class="row end"><button type="button" class="btn ghost" data-action="week-done">${list.length ? 'Done' : 'Not now'}</button><button class="btn primary" type="submit">Add it</button></div>
    </form>`);
}

function addWeek(form) {
  const s = store.state;
  const box = $id('wkError');
  const problem = (m) => { box.textContent = m; box.hidden = false; box.scrollIntoView({ block: 'nearest' }); };
  const ticked = (n) => [...form.querySelectorAll(`[name=${n}]:checked`)].map((x) => x.value);
  const who = ticked('who');
  const days = ticked('day').map(Number);
  const title = form.elements.title.value.trim();
  if (!who.length) return problem('Pick who it’s for.');
  if (!title) return problem('Say what it is.');
  if (!days.length) return problem('Pick at least one day.');
  const [y, m, d] = form.first.value.split('-').map(Number);
  const people = who.length === s.people.length ? ['all'] : who;
  const fresh = weekly({ title: title[0].toUpperCase() + title.slice(1), people, days, from: form.from.value, to: form.to.value, first: new Date(y, m - 1, d).getTime() })
    // Tapping Add twice shouldn't put it in twice.
    .filter((x) => !s.events.some((e) => e.repeat === 'week' && e.title.toLowerCase() === x.title.toLowerCase() && e.people.join() === people.join()
      && new Date(e.start).getDay() === new Date(x.start).getDay() && fmtTime(e.start) === fmtTime(x.start)))
    .map((x) => ({ id: uid(), ...x, source: 'manual', createdBy: s.meId }));
  if (!fresh.length) return problem('That’s already in the calendar.');
  s.events.push(...fresh);
  added.push(...fresh.map((e) => e.id));
  store.save(); rerender();
  weekSheet({ who, from: form.from.value, to: form.to.value, first: form.first.value });
}
const $id = (id) => document.getElementById(id);

// ---------- Birthdays ----------
function birthdaySheet() {
  openSheet(`<h2>Birthdays</h2>
    <p class="sub">Everyone else is reminded from two weeks before. Leave out any you don’t know.</p>
    <form data-form="birthdays">
      ${store.state.people.map((p) => `<div class="field"><label for="bd-${esc(p.id)}">${esc(p.name)}</label><input id="bd-${esc(p.id)}" name="${esc(p.id)}" type="date" max="${dayKey(now())}" value="${esc(p.birthday || '')}"></div>`).join('')}
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>`);
}

// ---------- Invites ----------
// The name in the link only saves them looking for themselves. They still say yes to it.
export const inviteLink = (code, person) => `${location.origin}${location.pathname}#join=${code}${person ? `&as=${encodeURIComponent(person)}` : ''}`;

function inviteSheet() {
  const s = store.state;
  const missing = s.people.filter((p) => !p.userId && p.id !== s.myPersonId);
  openSheet(`<h2>Invite the family</h2>
    <p class="sub">Send each person their own link. It fills in the code and their name, so they only need an email and a password.</p>
    <div class="card list">${s.people.filter((p) => p.id !== s.myPersonId).map((p) => `<div class="list-item">${avatar(p.id)}<span class="tx"><b>${esc(p.name)}</b><span>${p.userId ? 'Has joined' : 'Hasn’t joined yet'}</span></span>${p.userId ? `<span style="color:var(--accent)">${I.check}</span>` : `<button class="btn sm primary" data-action="invite-send" data-id="${esc(p.id)}" aria-label="Send ${esc(p.name)} their link">${I.share}Send</button>`}</div>`).join('')}</div>
    <p class="hint">${missing.length ? 'Send it to them directly, not in a group with other people in it: anyone with the link can join.' : 'Everyone’s in.'}</p>
    <div class="row end"><button class="btn ghost" data-action="copy-invite">Someone else</button><button class="btn" data-action="close">Done</button></div>`);
}

function sendInvite(id) {
  const link = inviteLink(store.state.family.inviteCode, id);
  const text = `Hi ${nameOf(id)}, this is our family’s calendar, lists and messages in one place. Tap the link to join (on an iPhone, open it in Safari): ${link}`;
  if (navigator.share) navigator.share({ text }).catch(() => {});
  else navigator.clipboard?.writeText(text).then(() => toast('Copied', `Paste it in a message to ${nameOf(id)}.`)).catch(() => prompt('Copy this link', link));
}

// ---------- Buttons and forms ----------
export function firstDayClick(action, el, id) {
  switch (action) {
    case 'guide-install': installSheet(); return true;
    case 'bring': bringSheet(); return true;
    case 'bring-photo': screenshotSheet(); return true;
    case 'push-help': pushHelpSheet(); return true;
    case 'week-start': added = []; weekSheet(); return true;
    case 'week-idea': $id('wkTitle').value = el.dataset.title; return true;
    case 'week-undo':
      store.state.events = store.state.events.filter((e) => e.id !== id);
      store.save(); rerender();
      // Only the row goes, so whatever is half filled in below stays put.
      el.closest('.list-item').remove();
      return true;
    case 'week-done': {
      forceCloseSheet();
      const n = added.filter((x) => store.state.events.some((e) => e.id === x)).length;
      if (n) toast(`${n} weekly ${n === 1 ? 'thing' : 'things'} added`, 'Tap one in the calendar to change it.');
      return true;
    }
    case 'birthdays': birthdaySheet(); return true;
    case 'invite-people': inviteSheet(); return true;
    case 'invite-send': sendInvite(id); return true;
    default: return false;
  }
}

export function firstDaySubmit(form, kind) {
  if (kind === 'week') { addWeek(form); return true; }
  if (kind !== 'birthdays') return false;
  const typed = Object.fromEntries(store.state.people.map((p) => [p.id, $id(`bd-${p.id}`)?.value]));
  for (const [id, birthday] of Object.entries(onlyTouched(form, typed))) store.state.people.find((p) => p.id === id).birthday = birthday;
  store.save(); forceCloseSheet(); rerender(); toast('Birthdays saved', 'They’re in Home, under Dates.');
  return true;
}
