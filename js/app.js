// Family OS: the screens and buttons.

import { store, PERSON_COLOURS, uid } from './store.js';
import { interpret, parseEmail, startOfDay } from './parser.js';
import {
  now, tick, fmtTime, fmtDay, fmtDate, fmtAgo, fmtIn, eventWhen, nameOf, isFor, eventsFor, whoLabel,
  createRelay, sendNow, answer, snooze, relayForRecipient, relayForSender, relayStatus, nudgesFor, rundownFor,
} from './brain.js';

const DAY = 864e5;
const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Icons ----------
const I = {
  today: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  messages: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12Z"/></svg>',
  family: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17.5" cy="9.5" r="2.5"/><path d="M16.5 14.2A5 5 0 0 1 21.5 19"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4l2-2ZM10 21h4"/></svg>',
  reply: '<svg viewBox="0 0 24 24"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/></svg>',
  car: '<svg viewBox="0 0 24 24"><path d="M5 17h14M5 17v2M19 17v2M3 13l2-6h14l2 6v4H3v-4ZM3 13h18"/><circle cx="7.5" cy="15" r=".6"/><circle cx="16.5" cy="15" r=".6"/></svg>',
  speak: '<svg viewBox="0 0 24 24"><path d="M11 5 6 9H3v6h3l5 4V5ZM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
  text: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v3"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M12 3v12M8 7l4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>',
};

const TABS = [
  { id: 'today', label: 'Today' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'messages', label: 'Messages' },
  { id: 'family', label: 'Family' },
];

const ui = {
  tab: 'today',
  calFilter: 'all',
  calWeekStart: null,
  calDay: null,
  msgTab: 'to',
  undo: null,
};

// ---------- Small helpers ----------
function me() {
  return store.person(store.state.meId);
}

function avatar(id, size = '') {
  if (id === 'all') return `<span class="avatar all ${size}" title="Everyone"></span>`;
  const p = store.person(id);
  if (!p) return '';
  return `<span class="avatar ${size}" style="--c:${p.colour}" title="${esc(p.name)}">${esc(p.name.charAt(0))}</span>`;
}

function eventColour(e) {
  if (e.people.includes('all')) return 'var(--accent)';
  return store.person(e.people[0])?.colour || 'var(--accent)';
}

function mondayOf(ms) {
  const d = new Date(startOfDay(ms));
  const wd = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - wd);
  return d.getTime();
}

function addDays(ms, n) {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

function snapshot() {
  ui.undo = JSON.stringify(store.state);
}

function waitingForMe() {
  return store.state.relays.filter((r) => r.to === store.state.meId && r.status === 'delivered');
}

// ---------- Rendering ----------
function render() {
  if (!store.state.meId) return;
  renderNav();
  const titles = { today: 'Today', calendar: 'Calendar', messages: 'Messages', family: 'Family' };
  $('#pageTitle').textContent = titles[ui.tab];
  $('#pageSub').textContent = ui.tab === 'today' ? fmtDate(now()) : ui.tab === 'family' ? 'People, settings and this prototype' : '';
  const view = $('#view');
  if (ui.tab === 'today') view.innerHTML = renderToday();
  if (ui.tab === 'calendar') view.innerHTML = renderCalendar();
  if (ui.tab === 'messages') view.innerHTML = renderMessages();
  if (ui.tab === 'family') view.innerHTML = renderFamily();
}

function renderNav() {
  const count = waitingForMe().length;
  const html = TABS.map((t) => `
    <a class="tab" href="#${t.id}" ${ui.tab === t.id ? 'aria-current="page"' : ''}>
      ${I[t.id]}<span>${t.label}</span>
      ${t.id === 'messages' && count ? `<span class="badge">${count}</span>` : ''}
    </a>`).join('');
  $('#tabbar').innerHTML = html;
  $('#sideNav').innerHTML = html;
  const p = me();
  $('#topMe').innerHTML = avatar(p.id);
  $('#sideMe').innerHTML = `${avatar(p.id)}<span>${esc(p.name)}<small>Switch person</small></span>`;
}

function nudgeHTML(n) {
  const r = n.relay ? store.state.relays.find((x) => x.id === n.relay) : null;
  const action = r
    ? `<button class="btn sm act" data-action="done" data-id="${r.id}">${I.check}Done</button>`
    : '';
  const tag = n.link ? `a href="#${n.link}"` : 'div';
  return `<${tag} class="nudge ${n.tone}">
    <span class="ic">${I[n.icon] || I.bell}</span>
    <span class="tx"><strong>${esc(n.title)}</strong><span>${esc(n.detail)}</span></span>
    ${action}
  </${n.link ? 'a' : 'div'}>`;
}

function renderToday() {
  const t = now();
  const id = store.state.meId;
  const rd = rundownFor(id, t);
  const nudges = nudgesFor(id, t);
  const forMe = waitingForMe().filter((r) => r.kind !== 'remind');
  const todays = eventsFor(id, startOfDay(t), startOfDay(t) + DAY);

  return `
  <div class="today-grid">
    <div>
      <article class="card rundown">
        <div class="eyebrow">Your rundown</div>
        <h2>${esc(rd.greeting)}</h2>
        ${rd.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        <div class="row">
          <button class="btn sm" data-action="speak">${I.speak}Read it to me</button>
        </div>
      </article>

      ${forMe.length ? `
      <div class="section"><h2>For you</h2><a class="link" href="#messages">All messages</a></div>
      <div class="msgs">${forMe.map(msgToMeHTML).join('')}</div>` : ''}

      <div class="section"><h2>Today</h2><a class="link" href="#calendar">Calendar</a></div>
      ${todays.length ? todays.map((e) => eventHTML(e, t)).join('') : '<div class="card empty">Nothing on today. Enjoy it.</div>'}
    </div>

    <div>
      <div class="section"><h2>Coming up</h2></div>
      <div class="nudges">
        ${nudges.length ? nudges.slice(0, 8).map(nudgeHTML).join('') : '<div class="card empty">All clear. Nothing needs you right now.</div>'}
      </div>
      <p class="hint">Just type or say things in the box below, for example <code>Harry dentist Thursday 3pm</code>, <code>ask Mum about my black tie</code> or <code>remind Harry to take the bins out tonight</code>.</p>
    </div>
  </div>`;
}

function srcIcon(e) {
  const m = { email: I.mail, voice: I.mic, text: I.text };
  return m[e.source] ? `<span class="src" title="Added from ${e.source === 'text' ? 'a text' : e.source === 'email' ? 'an email' : 'a voice note'}">${m[e.source]}</span>` : '';
}

function eventHTML(e, t = now()) {
  const past = e.end < t;
  return `<button class="event ${past ? 'past' : ''}" style="--c:${eventColour(e)}" data-action="open-event" data-id="${e.id}">
    <span class="bar"></span>
    <span class="time">${e.allDay ? 'All day' : `${fmtTime(e.start)}<small>${fmtTime(e.end)}</small>`}</span>
    <span class="tx"><strong>${esc(e.title)}</strong><span>${esc(whoLabel(e))}${srcIcon(e)}</span></span>
    <span class="avatars">${e.people.slice(0, 3).map((p) => avatar(p, 'sm')).join('')}</span>
  </button>`;
}

function renderCalendar() {
  const t = now();
  if (ui.calWeekStart === null) ui.calWeekStart = mondayOf(t);
  const ws = ui.calWeekStart;
  const filterId = ui.calFilter;
  const people = store.state.people;
  const evs = (from, to) => eventsFor(filterId, from, to);

  const chips = `<div class="chips">
    <button class="chip" data-action="cal-filter" data-id="all" aria-pressed="${filterId === 'all'}">${avatar('all', 'sm')}Everyone</button>
    ${people.map((p) => `<button class="chip" data-action="cal-filter" data-id="${p.id}" aria-pressed="${filterId === p.id}">${avatar(p.id, 'sm')}${esc(p.name)}</button>`).join('')}
  </div>`;

  const days = Array.from({ length: 7 }, (_, i) => addDays(ws, i));
  const weekLabel = `${new Date(ws).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} to ${new Date(addDays(ws, 6)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  const strip = `
  <div class="week-nav">
    <strong>${weekLabel}</strong>
    <div class="row">
      <button class="icon-btn" data-action="week" data-n="-1" aria-label="Previous week">${I.left}</button>
      <button class="btn sm ghost" data-action="week" data-n="0">This week</button>
      <button class="icon-btn" data-action="week" data-n="1" aria-label="Next week">${I.right}</button>
    </div>
  </div>
  <div class="week">
    ${days.map((d) => {
      const list = evs(d, d + DAY);
      const dots = list.slice(0, 4).map((e) => `<i style="--c:${eventColour(e)}"></i>`).join('');
      const dt = new Date(d);
      return `<button data-action="cal-day" data-day="${d}" ${startOfDay(t) === d ? 'aria-current="date"' : ''} aria-pressed="${ui.calDay === d}">
        ${dt.toLocaleDateString('en-GB', { weekday: 'narrow' })}<b>${dt.getDate()}</b><span class="dots">${dots}</span></button>`;
    }).join('')}
  </div>`;

  const shown = ui.calDay !== null ? [ui.calDay] : days;
  const blocks = shown.map((d) => {
    const list = evs(d, d + DAY);
    const isToday = startOfDay(t) === d;
    if (!list.length && ui.calDay === null && d < startOfDay(t)) return '';
    return `<section class="day-block ${isToday ? 'is-today' : ''}">
      <h3>${fmtDay(d, t)}<span>${new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}</span></h3>
      ${list.length ? list.map((e) => eventHTML(e, t)).join('') : '<div class="hint" style="margin:0 2px 6px">Nothing on</div>'}
    </section>`;
  }).join('');

  return `
    ${chips}
    ${strip}
    <div class="row" style="margin-top:10px">
      <button class="btn sm" data-action="email">${I.mail}Add from an email</button>
      ${ui.calDay !== null ? '<button class="btn sm ghost" data-action="cal-day" data-day="">Show whole week</button>' : ''}
    </div>
    ${blocks}
    <p class="hint">No forms: type things like <code>Dad car service 21/12 8:30am</code> or <code>family dinner Sunday 6pm</code> in the box below, or paste an email.</p>`;
}

function msgToMeHTML(r) {
  const t = now();
  const { lead, body } = relayForRecipient(r);
  const done = r.status === 'done';
  let actions = '';
  if (!done) {
    if (r.kind === 'ask') {
      actions = `
        <div class="row">
          <button class="btn sm" data-action="quick-reply" data-id="${r.id}" data-reply="Yes">Yes</button>
          <button class="btn sm" data-action="quick-reply" data-id="${r.id}" data-reply="No">No</button>
          <button class="btn sm" data-action="quick-reply" data-id="${r.id}" data-reply="Let’s talk later">Let’s talk later</button>
        </div>
        <form class="reply-row" data-form="reply" data-id="${r.id}">
          <input name="reply" placeholder="Or type a reply…" enterkeyhint="send">
          <button class="btn sm primary">Send</button>
        </form>`;
    } else if (r.kind === 'remind') {
      actions = `<div class="row">
        <button class="btn sm primary" data-action="done" data-id="${r.id}">${I.check}Done</button>
        <button class="btn sm" data-action="snooze" data-id="${r.id}">Not now</button>
      </div>`;
    } else {
      actions = `<div class="row"><button class="btn sm" data-action="seen" data-id="${r.id}">${I.check}Got it</button></div>`;
    }
  }
  const chased = !done && r.kind === 'remind' && r.chases ? ` · reminded ${r.chases === 1 ? 'again once' : r.chases + ' times'}` : '';
  return `<article class="card msg ${done ? 'done' : ''}">
    <div class="who">${avatar(r.self ? r.to : r.from)}<b>${r.self ? 'Your to-do' : esc(nameOf(r.from))}</b><time>${esc(fmtAgo(r.deliveredAt || r.created, t))}${chased}</time></div>
    <div class="lead">${esc(r.self ? 'You asked me to remind you' : lead)}</div>
    <div class="body">${esc(body)}</div>
    ${done ? `<div class="status done">${r.reply ? `You replied: “${esc(r.reply)}”` : r.kind === 'remind' ? 'Done' : 'Seen'}</div>` : actions}
  </article>`;
}

function msgFromMeHTML(r) {
  const t = now();
  const st = relayStatus(r, t);
  return `<article class="card msg ${r.status === 'done' ? 'done' : ''}">
    <div class="who">${avatar(r.to)}<b>To ${esc(nameOf(r.to))}</b><time>${esc(fmtAgo(r.created, t))}</time></div>
    <div class="body">${esc(relayForSender(r))}</div>
    <div class="status ${st.tone}">${esc(st.text)}</div>
    ${r.status === 'queued' ? `<div class="row" style="margin-top:10px">
      <button class="btn sm" data-action="send-now" data-id="${r.id}">It’s urgent, send now</button>
      <button class="btn sm ghost" data-action="cancel-relay" data-id="${r.id}">Cancel</button></div>` : ''}
  </article>`;
}

function renderMessages() {
  const id = store.state.meId;
  const all = store.state.relays;
  const toMe = all.filter((r) => r.to === id && r.status !== 'queued' && !(r.self && r.from === id && false))
    .sort((a, b) => (a.status === 'done') - (b.status === 'done') || (b.deliveredAt || 0) - (a.deliveredAt || 0));
  const fromMe = all.filter((r) => r.from === id && !r.self)
    .sort((a, b) => (a.status === 'done') - (b.status === 'done') || b.created - a.created);

  const list = ui.msgTab === 'to' ? toMe : fromMe;
  const tpl = ui.msgTab === 'to' ? msgToMeHTML : msgFromMeHTML;
  const empty = ui.msgTab === 'to'
    ? 'Nothing for you right now. Messages arrive when you’re likely to be free, not the moment they’re sent.'
    : 'You haven’t passed anything on yet. Try typing “ask Mum about…” below.';

  return `
    <div class="seg" role="group" aria-label="Which messages">
      <button data-action="msg-tab" data-id="to" aria-pressed="${ui.msgTab === 'to'}">For me</button>
      <button data-action="msg-tab" data-id="from" aria-pressed="${ui.msgTab === 'from'}">Sent by me</button>
    </div>
    <p class="hint">${ui.msgTab === 'to'
      ? 'When someone asks Family OS to pass something on, it waits for a good moment for you instead of interrupting.'
      : 'Family OS holds what you send until the other person is likely to be free, then chases reminders until they’re done.'}</p>
    <div class="msgs" style="margin-top:12px">${list.length ? list.map(tpl).join('') : `<div class="card empty">${empty}</div>`}</div>`;
}

function timesText(p) {
  const f = (m) => fmtTime(startOfDay(now()) + m * 60e3);
  return (p.goodTimes || []).map(([a, b]) => `${f(a)}–${f(b)}`).join(', ') || 'Any time';
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function renderFamily() {
  const p = me();
  const offset = store.state.settings.clockOffset || 0;
  const notif = 'Notification' in window ? Notification.permission : 'unsupported';
  return `
    <div class="section"><h2>You</h2></div>
    <div class="card list">
      <button class="list-item" data-action="switch-person">${avatar(p.id)}<span class="tx"><b>${esc(p.name)}</b><span>This phone is set up for ${esc(p.name)}. Tap to switch person.</span></span><span class="chev">${I.right}</span></button>
    </div>

    <div class="section"><h2>The family</h2><button class="link" data-action="add-person">Add someone</button></div>
    <div class="card list">
      ${store.state.people.map((x) => `
        <button class="list-item" data-action="edit-person" data-id="${x.id}">${avatar(x.id)}
          <span class="tx"><b>${esc(x.name)}</b><span>Good times to reach: ${esc(timesText(x))}</span></span><span class="chev">${I.right}</span>
        </button>`).join('')}
    </div>
    <p class="hint">“Good times” are when Family OS is allowed to bring up messages and reminders, so it never interrupts at a bad moment. It also skips anything in that person’s calendar.</p>

    <div class="section"><h2>On this phone</h2></div>
    <div class="card list">
      <div class="list-item"><span class="tx"><b>Add to Home Screen</b>
        <span>${isStandalone() ? 'Done. You’re using it like an app.' : 'On iPhone: open this page in Safari, tap the Share button, then “Add to Home Screen”.'}</span></span>
        ${isStandalone() ? `<span style="color:var(--accent)">${I.check}</span>` : `<span class="chev">${I.share}</span>`}
      </div>
      <div class="list-item"><span class="tx"><b>Notifications</b>
        <span>${notif === 'granted' ? 'On. You’ll get nudges while Family OS is open.'
          : notif === 'denied' ? 'Blocked in your phone’s settings.'
          : notif === 'unsupported' ? 'On iPhone, add Family OS to your Home Screen first, then turn these on.'
          : 'Get nudges as alerts, not just on this screen.'}</span></span>
        ${notif === 'default' ? '<button class="btn sm" data-action="notify">Turn on</button>' : ''}
      </div>
    </div>

    <div class="section"><h2>Try it out</h2></div>
    <div class="card note">
      <b>Pretend it’s a different time.</b> Jump the clock forward to watch messages arrive at good moments, reminders get chased and the morning rundown change.
      <div class="row" style="margin-top:12px">
        <button class="btn sm" data-action="clock" data-n="1">+1 hour</button>
        <button class="btn sm" data-action="clock" data-n="3">+3 hours</button>
        <button class="btn sm" data-action="clock" data-n="morning">Tomorrow 7am</button>
        ${offset ? '<button class="btn sm ghost" data-action="clock" data-n="reset">Back to real time</button>' : ''}
      </div>
      ${offset ? `<p style="margin:10px 0 0">Pretend time: <b>${fmtDay(now(), Date.now(), { long: true })}, ${fmtTime(now())}</b></p>` : ''}
    </div>

    <div class="section"><h2>About this prototype</h2></div>
    <div class="card note">
      <ul class="steps">
        <li><b>Everything stays on this device.</b> Nothing is sent anywhere yet, so each phone has its own copy. Sharing between phones is the next step.</li>
        <li><b>The family here is demo data.</b> Change the names and good times above, or reset below.</li>
        <li><b>The “brain” is simple rules for now</b>, not a paid AI. It understands short texts, dates and times, and pasted emails.</li>
      </ul>
      <div class="row" style="margin-top:12px"><button class="btn sm danger" data-action="reset">Reset demo data</button></div>
    </div>`;
}

// ---------- Sheets (pop-up panels) ----------
function openSheet(html, { locked = false } = {}) {
  const sheet = $('#sheet');
  sheet.innerHTML = `<div class="grab"></div>${html}`;
  sheet.hidden = false;
  $('#scrim').hidden = false;
  $('#scrim').dataset.locked = locked ? '1' : '';
  const first = sheet.querySelector('input, textarea, button');
  if (first && window.matchMedia('(min-width: 700px)').matches) first.focus();
}

function closeSheet() {
  if ($('#scrim').dataset.locked) return;
  $('#sheet').hidden = true;
  $('#scrim').hidden = true;
}

function forceCloseSheet() {
  $('#scrim').dataset.locked = '';
  closeSheet();
}

function pickPersonSheet(first = false) {
  openSheet(`
    <h2>${first ? 'Who’s using this phone?' : 'Switch person'}</h2>
    <p class="sub">${first ? 'Family OS shows each person their own day, messages and nudges.' : 'See Family OS as someone else in the family.'}</p>
    <div class="people-pick">
      ${store.state.people.map((p) => `<button data-action="pick-person" data-id="${p.id}" aria-pressed="${store.state.meId === p.id}">${avatar(p.id, 'lg')}${esc(p.name)}</button>`).join('')}
    </div>
    ${first ? '<p class="hint">This is a prototype filled with a made-up week, so there’s something to look at. You can change everything in Family.</p>' : ''}
  `, { locked: first });
}

function eventSheet(id) {
  const e = store.state.events.find((x) => x.id === id);
  if (!e) return;
  const src = { email: 'from an email', voice: 'from a voice note', text: 'from a quick text', demo: '' }[e.source] || '';
  const when = e.allDay
    ? `${fmtDay(e.start, now(), { long: true })}, all day`
    : `${fmtDay(e.start, now(), { long: true })}, ${fmtTime(e.start)} to ${fmtTime(e.end)}`;
  openSheet(`
    <h2>${esc(e.title)}</h2>
    <p class="sub">${esc(when)}</p>
    <div class="row">${e.people.map((p) => avatar(p)).join('')}<span>${esc(whoLabel(e))}</span></div>
    ${e.createdBy ? `<p class="hint">Added by ${esc(nameOf(e.createdBy))} ${src}</p>` : ''}
    <div class="row end">
      <button class="btn danger" data-action="delete-event" data-id="${e.id}">Delete</button>
      <button class="btn primary" data-action="close">Close</button>
    </div>`);
}

const EXAMPLE_EMAIL = `---------- Forwarded message ---------
From: Smile Dental <reception@example.com>
Sent: Monday, 14 December 2026 09:12
Subject: Appointment reminder for Harry

Hello,

This is a reminder that Harry has a check-up booked on Thursday 7th January at 4:15pm.
Please arrive 10 minutes early.

Thanks,
Smile Dental`;

function emailSheet(prefill = '') {
  openSheet(`
    <h2>Add from an email</h2>
    <p class="sub">Paste a booking or confirmation email and Family OS will pull out what’s happening and when.</p>
    <form data-form="email">
      <div class="field">
        <label for="emailText">The email</label>
        <textarea id="emailText" name="email" placeholder="Paste the whole email here, including the subject line">${esc(prefill)}</textarea>
      </div>
      <div class="row">
        <button class="btn primary" type="submit">Read it</button>
        <button class="btn ghost" type="button" data-action="email-example">Try an example</button>
      </div>
      <div id="emailPreview"></div>
    </form>
    <p class="hint">Later, everyone will have their own Family OS email address to forward things to, so there’s no copying and pasting.</p>`);
}

let pendingEmailEvent = null;

function emailPreview(text) {
  const ctx = { people: store.state.people, meId: store.state.meId, now: now() };
  const r = parseEmail(text, ctx);
  const box = $('#emailPreview');
  if (r.type !== 'event') {
    pendingEmailEvent = null;
    box.innerHTML = '<div class="preview">I couldn’t find a date in that email. Check it includes the day it’s on, like “Thursday 7th January”.</div>';
    return;
  }
  pendingEmailEvent = r;
  box.innerHTML = `<div class="preview">
    <div class="k">Found</div>
    <div class="field" style="margin:8px 0 10px"><input id="emailTitle" value="${esc(r.title)}" aria-label="Title"></div>
    <div>${esc(eventWhen({ ...r }, now()))}${r.allDay ? '' : ` to ${fmtTime(r.end)}`}</div>
    <div class="chips" style="margin:8px 0 0;padding-left:0">
      ${store.state.people.map((p) => `<button type="button" class="chip" data-action="email-person" data-id="${p.id}" aria-pressed="${r.people.includes(p.id) || r.people.includes('all')}">${avatar(p.id, 'sm')}${esc(p.name)}</button>`).join('')}
    </div>
    <div class="row end" style="margin-top:12px"><button type="button" class="btn primary" data-action="email-add">Add to calendar</button></div>
  </div>`;
}

function personSheet(id) {
  const isNew = !id;
  const p = isNew
    ? { id: '', name: '', role: 'child', colour: PERSON_COLOURS[store.state.people.length % PERSON_COLOURS.length], goodTimes: [[7 * 60 + 30, 8 * 60 + 15], [19 * 60, 21 * 60]] }
    : store.person(id);
  const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  openSheet(`
    <h2>${isNew ? 'Add someone' : esc(p.name)}</h2>
    <p class="sub">${isNew ? 'Add a family member.' : 'Name, colour and good times to reach them.'}</p>
    <form data-form="person" data-id="${p.id}">
      <div class="field"><label for="pName">Name</label><input id="pName" name="name" value="${esc(p.name)}" required autocomplete="off"></div>
      <div class="field"><label>Colour</label>
        <div class="swatches">${PERSON_COLOURS.map((c) => `<button type="button" data-action="swatch" data-c="${c}" style="--c:${c}" aria-pressed="${p.colour === c}" aria-label="Colour"></button>`).join('')}</div>
        <input type="hidden" name="colour" value="${p.colour}">
      </div>
      <div class="field"><label for="pRole">In the family</label>
        <select id="pRole" name="role">
          <option value="parent" ${p.role === 'parent' ? 'selected' : ''}>Parent</option>
          <option value="child" ${p.role !== 'parent' ? 'selected' : ''}>Son, daughter or anyone else</option>
        </select>
        <p class="hint" style="margin:0">Parents get heads-ups about the kids’ appointments, like “Does Harry need a lift?”</p>
      </div>
      <div class="field"><label>Good times to reach ${esc(p.name || 'them')}</label>
        <div class="times" id="timesList">
          ${(p.goodTimes || []).map(([a, b]) => timeRow(hhmm(a), hhmm(b))).join('')}
        </div>
        <button type="button" class="btn sm ghost" data-action="add-time" style="align-self:flex-start">${I.plus}Add a time</button>
      </div>
      <div class="row end">
        ${isNew ? '' : `<button type="button" class="btn danger" data-action="delete-person" data-id="${p.id}">Remove</button>`}
        <button type="button" class="btn ghost" data-action="close">Cancel</button>
        <button class="btn primary" type="submit">Save</button>
      </div>
    </form>`);
}

function timeRow(a = '19:00', b = '21:00') {
  return `<div class="row"><input type="time" name="ts" value="${a}" aria-label="From"><span>to</span><input type="time" name="te" value="${b}" aria-label="Until"><button type="button" class="icon-btn" data-action="remove-time" aria-label="Remove">×</button></div>`;
}

// ---------- Toast ----------
let toastTimer;
function toast(main, sub = '', { undo = false } = {}) {
  const el = $('#toast');
  el.innerHTML = `<span class="tx">${esc(main)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${undo ? '<button data-action="undo">Undo</button>' : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 6000 : 3500);
}

// ---------- The text box ----------
function handleInput(text, source = 'text') {
  const t = now();
  const ctx = { people: store.state.people, meId: store.state.meId, now: t };
  const r = interpret(text, ctx);
  snapshot();

  if (r.type === 'event') {
    const dupe = store.state.events.find((e) => e.start === r.start && e.title.toLowerCase() === r.title.toLowerCase());
    if (dupe) {
      toast('That’s already in the calendar', `${dupe.title} · ${whoLabel(dupe)} · ${eventWhen(dupe, t)}`);
      return true;
    }
    const ev = { id: uid(), title: r.title, people: r.people, start: r.start, end: r.end, allDay: r.allDay, source, createdBy: store.state.meId };
    store.state.events.push(ev);
    store.save();
    toast(`Added to the calendar: ${r.title}`, `${whoLabel(ev)} · ${eventWhen(ev, t)}`, { undo: true });
    render();
    return true;
  }

  if (r.type === 'relay') {
    const made = createRelay({ from: store.state.meId, ...r });
    store.save();
    if (r.self) {
      toast('Added to your to-dos', 'I’ll nudge you at good moments until it’s done.', { undo: true });
    } else {
      const names = made.map((x) => nameOf(x.to)).join(' & ');
      const verb = r.kind === 'ask' ? 'ask' : r.kind === 'remind' ? 'remind' : 'tell';
      const first = made[0];
      const when = first.status !== 'queued' ? 'now' : fmtIn(first.deliverAt, t);
      if (first.status === 'queued') {
        toast(`Got it. I’ll ${verb} ${names} ${when}.`, 'That’s their next good moment, so it won’t interrupt.', { undo: true });
      } else {
        toast(`Sent. ${names} ${made.length > 1 ? 'are' : 'is'} usually free about now.`, '', { undo: true });
      }
    }
    render();
    return true;
  }

  toast('I didn’t catch that', 'Try something like “Harry dentist Thursday 3pm” or “ask Mum about my black tie”.');
  return false;
}

const PLACEHOLDERS = [
  'Tell Family OS…',
  'e.g. Harry dentist Thursday 3pm',
  'e.g. ask Mum about my black tie',
  'e.g. remind Harry to take the bins out tonight',
  'e.g. family dinner Sunday 6pm',
];

function setupComposer() {
  const form = $('#composer');
  const input = $('#composerInput');
  let i = 0;
  setInterval(() => {
    if (document.activeElement !== input && !input.value) {
      i = (i + 1) % PLACEHOLDERS.length;
      input.placeholder = PLACEHOLDERS[i];
    }
  }, 4000);

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (handleInput(text, form.dataset.source || 'text')) {
      input.value = '';
      form.dataset.source = '';
    }
  });
  input.addEventListener('focus', () => { if (window.matchMedia('(max-width: 899px)').matches) document.body.classList.add('typing'); });
  input.addEventListener('blur', () => setTimeout(() => document.body.classList.remove('typing'), 100));

  // Voice: uses the phone's own speech recognition, which is free.
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = $('#micBtn');
  let rec = null;
  mic.addEventListener('click', () => {
    if (!SR) {
      input.focus();
      toast('Tap the microphone on your keyboard', 'Your phone will type what you say, then press send.');
      return;
    }
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = 'en-GB';
    rec.interimResults = true;
    rec.continuous = false;
    mic.classList.add('listening');
    rec.onresult = (e) => {
      input.value = Array.from(e.results).map((r) => r[0].transcript).join(' ');
      form.dataset.source = 'voice';
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed') toast('Microphone blocked', 'Allow the microphone for this site in your settings, or use the keyboard’s microphone.');
    };
    rec.onend = () => {
      mic.classList.remove('listening');
      rec = null;
      if (input.value.trim()) toast('Check it, then press send', input.value.trim());
    };
    rec.start();
  });
}

// ---------- Reading the rundown out loud ----------
function speakRundown() {
  if (!('speechSynthesis' in window)) { toast('Your browser can’t read aloud'); return; }
  if (speechSynthesis.speaking) { speechSynthesis.cancel(); return; }
  const rd = rundownFor(store.state.meId, now());
  const u = new SpeechSynthesisUtterance([rd.greeting, ...rd.lines].join(' '));
  u.lang = 'en-GB';
  const voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-GB');
  if (voice) u.voice = voice;
  u.rate = 1.02;
  speechSynthesis.speak(u);
}

// ---------- Notifications ----------
async function notifyNew() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const s = store.state.settings;
  s.notifiedIds = s.notifiedIds || [];
  const id = store.state.meId;
  const items = [];
  for (const r of waitingForMe()) {
    const key = `relay-${r.id}-${r.chases}`;
    if (!s.notifiedIds.includes(key)) {
      const { lead, body } = relayForRecipient(r);
      items.push({ key, title: r.self ? 'Your to-do' : lead, body });
    }
  }
  for (const n of nudgesFor(id).filter((x) => x.tone === 'now')) {
    if (!s.notifiedIds.includes(n.id)) items.push({ key: n.id, title: n.title, body: n.detail });
  }
  if (!items.length) return;
  const reg = await navigator.serviceWorker?.getRegistration?.();
  for (const it of items.slice(0, 3)) {
    try {
      if (reg) await reg.showNotification(it.title, { body: it.body, icon: 'icons/icon-192.png', tag: it.key });
      else new Notification(it.title, { body: it.body, icon: 'icons/icon-192.png' });
    } catch (e) { /* ignore */ }
  }
  s.notifiedIds.push(...items.map((x) => x.key));
  s.notifiedIds = s.notifiedIds.slice(-200);
  store.save();
}

// ---------- Clicks ----------
function onClick(ev) {
  const el = ev.target.closest('[data-action]');
  if (!el) return;
  const a = el.dataset.action;
  const id = el.dataset.id;
  const relay = id ? store.state.relays.find((r) => r.id === id) : null;

  switch (a) {
    case 'switch-person': pickPersonSheet(false); break;
    case 'pick-person':
      store.state.meId = id; store.save(); forceCloseSheet(); tick(); render();
      toast(`Hi ${nameOf(id)}`, 'This is your view of Family OS.');
      break;
    case 'close': closeSheet(); break;
    case 'speak': speakRundown(); break;

    case 'done':
      snapshot(); answer(id); render();
      toast(relay?.self ? 'Ticked off' : `Done. I’ll let ${nameOf(relay.from)} know.`, '', { undo: true });
      break;
    case 'seen': answer(id); render(); break;
    case 'snooze': {
      const at = snooze(id); render();
      toast('No problem', `I’ll bring it up again ${fmtIn(at)}.`);
      break;
    }
    case 'quick-reply':
      snapshot(); answer(id, el.dataset.reply); render();
      toast(`Sent to ${nameOf(relay.from)}`, `“${el.dataset.reply}”`, { undo: true });
      break;
    case 'send-now':
      sendNow(id); render(); toast(`Sent to ${nameOf(relay.to)} now`);
      break;
    case 'cancel-relay':
      snapshot();
      store.state.relays = store.state.relays.filter((r) => r.id !== id);
      store.save(); render(); toast('Cancelled', '', { undo: true });
      break;
    case 'msg-tab': ui.msgTab = id; render(); break;

    case 'cal-filter': ui.calFilter = id; render(); break;
    case 'cal-day': {
      const d = el.dataset.day === '' ? null : +el.dataset.day;
      ui.calDay = ui.calDay === d ? null : d;
      render();
      break;
    }
    case 'week': {
      const n = +el.dataset.n;
      ui.calWeekStart = n === 0 ? mondayOf(now()) : addDays(ui.calWeekStart, 7 * n);
      ui.calDay = null;
      render();
      break;
    }
    case 'open-event': eventSheet(id); break;
    case 'delete-event':
      snapshot();
      store.state.events = store.state.events.filter((e) => e.id !== id);
      store.save(); forceCloseSheet(); render(); toast('Deleted', '', { undo: true });
      break;

    case 'email': emailSheet(); break;
    case 'email-example': $('#emailText').value = EXAMPLE_EMAIL; emailPreview(EXAMPLE_EMAIL); break;
    case 'email-person': {
      if (!pendingEmailEvent) break;
      let list = pendingEmailEvent.people.includes('all') ? store.state.people.map((p) => p.id) : [...pendingEmailEvent.people];
      list = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      pendingEmailEvent.people = list.length ? list : [store.state.meId];
      el.setAttribute('aria-pressed', String(list.includes(id)));
      break;
    }
    case 'email-add': {
      if (!pendingEmailEvent) break;
      snapshot();
      const r = pendingEmailEvent;
      const ev2 = { id: uid(), title: $('#emailTitle').value.trim() || r.title, people: r.people, start: r.start, end: r.end, allDay: r.allDay, source: 'email', createdBy: store.state.meId };
      store.state.events.push(ev2);
      store.save(); pendingEmailEvent = null; forceCloseSheet();
      ui.calWeekStart = mondayOf(ev2.start); ui.calDay = null;
      location.hash = '#calendar'; render();
      toast(`Added: ${ev2.title}`, `${whoLabel(ev2)} · ${eventWhen(ev2)}`, { undo: true });
      break;
    }

    case 'add-person': personSheet(null); break;
    case 'edit-person': personSheet(id); break;
    case 'swatch':
      el.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      el.setAttribute('aria-pressed', 'true');
      el.closest('form').querySelector('[name=colour]').value = el.dataset.c;
      break;
    case 'add-time': $('#timesList').insertAdjacentHTML('beforeend', timeRow()); break;
    case 'remove-time': el.parentElement.remove(); break;
    case 'delete-person': {
      if (store.state.people.length <= 1) { toast('Family OS needs at least one person'); break; }
      if (!confirm(`Remove ${nameOf(id)} from Family OS? Their messages will go too.`)) break;
      snapshot();
      store.state.people = store.state.people.filter((p) => p.id !== id);
      store.state.relays = store.state.relays.filter((r) => r.to !== id && r.from !== id);
      store.state.events = store.state.events
        .map((e) => ({ ...e, people: e.people.filter((p) => p !== id) }))
        .filter((e) => e.people.length);
      if (store.state.meId === id) store.state.meId = store.state.people[0].id;
      store.save(); forceCloseSheet(); render(); toast('Removed', '', { undo: true });
      break;
    }

    case 'notify':
      Notification.requestPermission().then(() => { render(); notifyNew(); });
      break;
    case 'clock': {
      const s = store.state.settings;
      const n = el.dataset.n;
      if (n === 'reset') s.clockOffset = 0;
      else if (n === 'morning') {
        const target = addDays(startOfDay(now()), 1) + 7 * 3600e3;
        s.clockOffset = target - Date.now();
      } else s.clockOffset = (s.clockOffset || 0) + +n * 3600e3;
      store.save(); tick(); render();
      toast(n === 'reset' ? 'Back to real time' : `It’s now ${fmtDay(now(), Date.now(), { long: true })}, ${fmtTime(now())}`, n === 'reset' ? '' : 'Have a look at Today and Messages.');
      break;
    }
    case 'reset':
      if (!confirm('Reset everything back to the demo family and demo week?')) break;
      store.reset(Date.now()); tick(); render(); toast('Demo data reset');
      break;
    case 'undo':
      if (ui.undo) {
        store.state = JSON.parse(ui.undo); ui.undo = null; store.save(); render();
        $('#toast').hidden = true;
      }
      break;
  }
}

function onSubmit(ev) {
  const form = ev.target.closest('[data-form]');
  if (!form) return;
  ev.preventDefault();
  const kind = form.dataset.form;

  if (kind === 'reply') {
    const val = form.reply.value.trim();
    if (!val) return;
    const r = store.state.relays.find((x) => x.id === form.dataset.id);
    snapshot(); answer(form.dataset.id, val); render();
    toast(`Sent to ${nameOf(r.from)}`, `“${val}”`, { undo: true });
  }

  if (kind === 'email') {
    emailPreview(form.email.value);
  }

  if (kind === 'person') {
    const name = form.name.value.trim();
    if (!name) return;
    const toMin = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
    const starts = [...form.querySelectorAll('[name=ts]')].map((x) => x.value);
    const ends = [...form.querySelectorAll('[name=te]')].map((x) => x.value);
    const goodTimes = starts.map((s, i) => [toMin(s), toMin(ends[i])]).filter(([a, b]) => !isNaN(a) && !isNaN(b) && b > a);
    snapshot();
    if (form.dataset.id) {
      const p = store.person(form.dataset.id);
      Object.assign(p, { name, colour: form.colour.value, role: form.role.value, goodTimes });
    } else {
      const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
      let pid = base; let n = 2;
      while (store.person(pid)) pid = base + n++;
      store.state.people.push({ id: pid, name, aliases: [], colour: form.colour.value, role: form.role.value, goodTimes });
    }
    store.save(); forceCloseSheet(); render(); toast('Saved', '', { undo: true });
  }
}

// ---------- Start ----------
function route() {
  const h = location.hash.replace('#', '');
  ui.tab = TABS.some((t) => t.id === h) ? h : 'today';
  render();
  window.scrollTo(0, 0);
}

function start() {
  store.load(Date.now());
  tick();

  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  $('#scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  window.addEventListener('hashchange', route);
  setupComposer();

  if (!store.state.meId || !store.person(store.state.meId)) {
    store.state.meId = null;
    pickPersonSheet(true);
  }
  route();

  // Keep the world moving while the app is open.
  setInterval(() => { if (tick()) render(); notifyNew(); }, 30e3);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && store.state.meId) { tick(); render(); notifyNew(); }
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
