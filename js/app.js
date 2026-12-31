// Family OS: the screens and buttons.

import { store, PERSON_COLOURS, uid, demoData } from './store.js';
import { interpret, startOfDay, addDays, atMinutes } from './parser.js';
import {
  now, tick, fmtTime, timeOn, fmtDay, fmtDate, fmtAgo, fmtIn, eventWhen, nameOf, isFor, eventsFor, whoLabel,
  sendNow, answer, snooze, relayForRecipient, relayForSender, relayStatus, nudgesFor, rundownFor, ifYes,
} from './brain.js';
import { $, esc, I, avatar, openSheet, closeSheet, forceCloseSheet, toast, markUndo, takeUndo, rebaseUndo, applyTheme, touched, onlyTouched, onSheetClosed } from './ui.js';
import { pickBackend, hasOnline } from './backend/index.js';
import { REPEATS, dayKey } from './shared/recur.js';
import { showSignIn, showFamilySetup, showPickPerson, showLoading, hideAuth, inviteFromLink } from './auth.js';
import { ask, checkServerAI, saveServerKey, aiMode, aiModeLabel, ownKey, testAI, aiRundown, FREE_ROUTER } from './ai.js';
import {
  initHome, renderHome, renderKitchen, startKitchenClock, glanceStrip, countdowns, homeNudges, homeRundownLines,
  homeClick, homeSubmit, weatherPlace, weatherAdvice,
} from './home.js';

import { readPasted, splitChat } from './paste.js';
import { initFirstDay, firstDayClick, firstDaySubmit, canPush, pushBlock, isApple } from './firstday.js';
import { initCare, guideCard, linkedCalendarsCard, safetyRows, clashWith, careClick, careSubmit, isLinked, linkedName } from './care.js';
import { initRoutines, routineNudges, routineLines, routineClick, routineSubmit } from './routines.js';
import { initGifts, giftClick, giftSubmit } from './gifts.js';
import { initAhead, problems, renderAhead, aheadClick } from './ahead.js';
import { initLifts, liftLabel, liftSection, liftClick } from './lifts.js';
import { understand, withAnswer } from './understand.js';
import { act, applyChange, ctxNow } from './act.js';
import { readFiles } from './reader.js';
import { initQuick, quickCard, quickClick, foundCard, dropFound } from './quick.js';
import { initMuse, museCard, museClick } from './muse.js';

const DAY = 864e5;
const COLOUR_NAMES = { '#C8553D': 'Red', '#3D6FA8': 'Blue', '#7A5BA6': 'Purple', '#C9921A': 'Gold', '#2E8B7A': 'Teal', '#B84A7E': 'Pink', '#5C7A2E': 'Green', '#8A6A4F': 'Brown' };

const TABS = [
  { id: 'today', label: 'Today' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'messages', label: 'Messages' },
  { id: 'home', label: 'Home' },
  { id: 'ask', label: 'Ask' },
];
const PAGES = ['family', 'settings', 'memory', 'kitchen'];

const ui = {
  tab: 'today',
  calFilter: 'all',
  calWeekStart: null,
  calDay: null,
  msgTab: 'to',
  homeTab: 'shopping',
  mealWeek: null,
  memFilter: 'all',
  askBusy: false,
  aiRundown: null, // { key, text }
  aiRundownBusy: false,
  net: { online: true, pending: false },
  folds: {}, // which shut-away parts are open
  push: 'unknown', // unknown | off | on | busy
  calLink: undefined, // undefined until we've asked the server
};

let backend = null;

function snapshot() {
  markUndo(store.snapshot());
}

const isDemo = () => !!backend?.isDemo;
const isOwner = () => isDemo() || store.state.family.createdBy === store.state.user?.id;

// ---------- Small helpers ----------
function me() {
  return store.person(store.state.meId);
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

function waitingForMe() {
  return store.state.relays.filter((r) => r.to === store.state.meId && r.status === 'delivered');
}

// ---------- Rendering ----------
const TITLES = { today: 'Today', calendar: 'Calendar', messages: 'Messages', home: 'Home', ask: 'Ask Family OS', family: 'Family', settings: 'Settings', memory: 'Memory', kitchen: 'Kitchen' };

// The rundown, plus weather, dinner, chores and countdowns.
function fullRundown(id, t) {
  const rd = rundownFor(id, t);
  // The first line is whatever matters most, then what the weather means for them.
  return { ...rd, lines: [...rd.lines.slice(0, 1), ...weatherAdvice(id, t), ...rd.lines.slice(1), ...homeRundownLines(id, t), ...routineLines(id, t)] };
}

// `quiet` is for keeping up with the clock: it leaves the screen alone if nothing on it changed.
function render({ quiet = false } = {}) {
  if (!store.state?.meId) return;
  newDay();
  renderNav();
  $('#pageTitle').textContent = TITLES[ui.tab];
  const subs = {
    today: fmtDate(now()),
    family: store.state.family?.name || '',
  };
  $('#pageSub').textContent = subs[ui.tab] || '';
  document.body.dataset.tab = ui.tab;
  $('#composerInput').placeholder = ui.tab === 'ask' ? 'Ask Family OS anything…' : 'Tell Family OS…';
  const view = $('#view');
  const screens = { today: renderToday, calendar: renderCalendar, messages: renderMessages, home: () => renderHome(ui), ask: renderAsk, family: renderFamily, settings: renderSettings, memory: renderMemory, kitchen: renderKitchen };
  // Redrawing shouldn't replay the entrance, lose your place in a row of
  // names, or make VoiceOver start again from the top.
  const same = ui.drawn === ui.tab;
  const html = netBanner() + (ui.tab === 'kitchen' ? '' : viewAsBanner()) + screens[ui.tab]();
  ui.stale = false;
  if (quiet && same && html === ui.html) return;
  ui.html = html;
  view.classList.toggle('enter', !same);
  ui.drawn = ui.tab;
  const places = same ? [...view.querySelectorAll('.chips, .seg')].map((x) => x.scrollLeft) : [];
  const on = same && view.contains(document.activeElement) ? document.activeElement.dataset : null;
  view.innerHTML = html;
  view.querySelectorAll('.chips, .seg').forEach((x, i) => { if (places[i]) x.scrollLeft = places[i]; });
  if (on?.action) [...view.querySelectorAll(`[data-action="${on.action}"]`)].find((x) => ['id', 'day', 'n', 'at'].every((k) => x.dataset[k] === on[k]))?.focus({ preventScroll: true });
  if (ui.tab === 'kitchen') startKitchenClock();
  const chat = `${store.state.chat.length}${ui.askBusy}`;
  if (ui.tab === 'ask' && (!same || chat !== ui.chat)) requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
  ui.chat = chat;
  if (ui.tab === 'today') maybeAutoRundown();
}

// Left open past midnight: "this week" and "today" have moved on.
function newDay() {
  const today = startOfDay(now());
  if (ui.day && ui.day !== today) {
    if (ui.calWeekStart === mondayOf(ui.day)) ui.calWeekStart = null;
    if (ui.mealWeek === mondayOf(ui.day)) ui.mealWeek = null;
    if (ui.calDay === ui.day) ui.calDay = null;
  }
  ui.day = today;
}

function netBanner() {
  if (ui.net.online) return '';
  return `<div class="banner" role="status">No signal. ${ui.net.pending ? 'Your changes are saved on this phone and will send when you’re back.' : 'You’re seeing the last copy saved on this phone.'}</div>`;
}

function viewAsBanner() {
  const s = store.state;
  if (s.meId === s.myPersonId) return '';
  return `<div class="banner">Viewing as <b>${esc(nameOf(s.meId))}</b> (demo only). <button class="link" data-action="pick-person" data-id="${esc(s.myPersonId)}">Back to me</button></div>`;
}

function renderNav() {
  const count = waitingForMe().length;
  const html = TABS.map((t) => `
    <a class="tab" href="#${t.id}" ${ui.tab === t.id ? 'aria-current="page"' : ''}>
      ${I[t.id]}<span>${t.label}</span>
      ${t.id === 'messages' && count ? `<span class="badge">${count}<span class="sr-only"> waiting</span></span>` : ''}
    </a>`).join('');
  $('#tabbar').innerHTML = html;
  const extra = [['family', 'Family'], ['kitchen', 'Kitchen display']].map(([id, label]) => `<a class="tab" href="#${id}" ${ui.tab === id ? 'aria-current="page"' : ''}>${I[id === 'kitchen' ? 'screen' : id]}<span>${label}</span></a>`).join('');
  $('#sideNav').innerHTML = html + extra + `
    <a class="tab" href="#memory" ${ui.tab === 'memory' ? 'aria-current="page"' : ''}>${I.memory}<span>Memory</span></a>
    <a class="tab" href="#settings" ${ui.tab === 'settings' ? 'aria-current="page"' : ''}>${I.settings}<span>Settings</span></a>`;
  const p = me();
  $('#topMe').innerHTML = avatar(p.id);
  $('#sideMe').innerHTML = `${avatar(p.id)}<span>${esc(p.name)}<small>${esc(store.state.user?.email || '')}</small></span>`;
}

function nudgeHTML(n) {
  const r = n.relay ? store.state.relays.find((x) => x.id === n.relay) : null;
  const action = r
    ? `<button class="btn sm act" data-action="done" data-id="${r.id}">${I.check}Done</button>`
    : n.chore ? `<button class="btn sm act" data-action="chore-toggle" data-id="${n.chore}">${I.check}Done</button>`
      : n.act ? `<button class="btn sm act" data-action="${n.act.action}" data-id="${esc(n.act.id)}" data-day="${n.act.day || ''}">${I.check}${n.act.label}</button>` : '';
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
  const rd = fullRundown(id, t);
  const aiText = ui.aiRundown?.key === rundownKey() ? ui.aiRundown.text : '';
  const nudges = [...nudgesFor(id, t), ...homeNudges(id, t), ...routineNudges(id, t)].sort((a, b) => (a.tone === 'now' ? 0 : 1) - (b.tone === 'now' ? 0 : 1));
  const forMe = waitingForMe().filter((r) => r.kind !== 'remind');
  const todays = eventsFor(id, startOfDay(t), addDays(startOfDay(t), 1));

  const today0 = startOfDay(t);
  // What's on today has its own list, so it isn't said again under Coming up.
  const listed = new Set(todays.map((e) => `ev-${e.id}-${e.start}`));
  const coming = nudges.filter((n) => ![...listed].some((k) => n.id.startsWith(k)));
  const over = todays.filter((e) => e.end <= t);
  const left = todays.filter((e) => e.end > t);
  const cd = countdowns(t).find((c) => c.days > 0 && !coming.some((n) => n.id === `cd-${c.id}`));
  if (cd && coming.length < COMING) coming.push({ id: `cd-${cd.id}`, tone: 'later', icon: 'gift', title: cd.title, detail: `${cd.days} day${cd.days > 1 ? 's' : ''} to go`, link: 'home&countdowns' });

  return `
  <div class="today-grid">
    <div>
      <article class="card rundown">
        <button class="speak" data-action="speak" aria-label="Read my rundown to me">${I.speak}</button>
        <h2>${esc(rd.greeting)}</h2>
        ${(aiText ? [aiText] : cardLines(rd.lines, problems(t).length)).map((l) => `<p>${esc(l)}</p>`).join('')}
        ${aiMode() !== 'demo' ? `<div class="row"><button class="btn sm" data-action="ai-rundown" ${ui.aiRundownBusy ? 'disabled' : ''}>${I.ask}${ui.aiRundownBusy ? 'Writing…' : aiText ? 'Rewrite' : 'Write it with AI'}</button></div>` : ''}
        ${glanceStrip()}
      </article>

      ${renderAhead(t)}
      ${foundCard()}
      ${forMe.length ? `
      <div class="section"><h2>For you</h2><a class="link" href="#messages">All messages</a></div>
      <div class="msgs">${forMe.map(msgToMeHTML).join('')}</div>` : ''}
      ${guideCard(ui)}

      ${todays.length || store.state.events.length ? `<div class="section"><h2>Today</h2><a class="link" href="#calendar">Calendar</a></div>
      ${left.length ? left.map((e) => eventHTML(e, t, today0)).join('') : `<p class="quiet">${over.length ? 'That’s everything for today.' : 'Nothing on today.'}</p>`}
      ${over.length ? `<details class="earlier" data-fold="earlier" ${ui.folds.earlier ? 'open' : ''}><summary>Earlier today (${over.length})</summary>${over.map((e) => eventHTML(e, t, today0)).join('')}</details>` : ''}` : ''}
    </div>

    <div>
      ${coming.length ? `<div class="section"><h2>Coming up</h2>${coming.length > COMING ? `<button class="link" data-action="coming-all" aria-expanded="${!!ui.comingAll}">${ui.comingAll ? 'Show fewer' : `Show all ${coming.length}`}</button>` : ''}</div>
      <div class="card nudges joined">${coming.slice(0, ui.comingAll ? undefined : COMING).map(nudgeHTML).join('')}</div>` : ''}
      ${store.state.events.length < 5 ? `<p class="hint">Type or say things in the box below, like <code>${esc(eg().kid)} swimming Saturday 10am</code>, <code>ask ${esc(eg().other)} to pick up milk</code> or <code>what’s on tomorrow?</code></p>` : ''}
    </div>
  </div>`;
}
const COMING = 5;

// The whole rundown is for reading out. The card says it in a glance, and leaves
// out what has its own place on the screen.
function cardLines(lines, toSort) {
  const rest = (toSort ? lines.slice(1) : lines).filter((l) => !/^(?:Dinner tonight:|Your jobs:|\d+ days? until )/.test(l));
  return [...(toSort ? [`${toSort === 1 ? 'One thing needs' : `${toSort} things need`} sorting.`] : []), ...rest].slice(0, 3);
}

// Names from this family for the examples, so they make sense to whoever's reading.
function eg() {
  const others = store.state.people.filter((p) => p.id !== store.state.meId);
  const kid = others.findLast((p) => p.role !== 'parent') || others[0];
  const other = others.find((p) => p.role === 'parent') || others[0];
  return { kid: kid?.name || 'Sam', other: other?.name || 'Mum' };
}

function srcIcon(e) {
  const m = { email: I.mail, voice: I.mic, text: I.text };
  return m[e.source] ? `<span class="src" title="Added from ${e.source === 'text' ? 'a text' : e.source === 'email' ? 'an email' : 'a voice note'}">${m[e.source]}</span>` : '';
}

function eventHTML(e, t = now(), day = t) {
  const [from, to] = timeOn(e, day);
  const past = e.end < t;
  return `<button class="event ${past ? 'past' : ''}" style="--c:${eventColour(e)}" data-action="open-event" data-id="${e.id}" data-at="${e.start}">
    <span class="bar"></span>
    <span class="time">${from}${to ? `<small>${to}</small>` : ''}</span>
    <span class="tx"><strong>${esc(e.title)}</strong><span>${esc(whoLabel(e))}${e.location ? ` · ${esc(e.location)}` : ''}${liftLabel(e) ? ` · ${liftLabel(e)}` : ''}${e.repeat ? `<span class="src" title="${REPEATS[e.repeat]}">${I.rotate}</span>` : ''}${srcIcon(e)}</span></span>
    <span class="avatars">${e.people.slice(0, 3).map((p) => avatar(p, 'sm')).join('')}</span>
  </button>`;
}

function renderCalendar() {
  const t = now();
  if (ui.calWeekStart === null) ui.calWeekStart = mondayOf(t);
  const ws = ui.calWeekStart;
  const filterId = ui.calFilter;
  const people = store.state.people;
  const evs = (day) => eventsFor(filterId, day, addDays(day, 1));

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
      ${ws === mondayOf(t) ? '' : '<button class="btn sm ghost" data-action="week" data-n="0">This week</button>'}
      <button class="icon-btn" data-action="week" data-n="1" aria-label="Next week">${I.right}</button>
    </div>
  </div>
  <div class="week">
    ${days.map((d) => {
      const list = evs(d);
      const dots = list.slice(0, 4).map((e) => `<i style="--c:${eventColour(e)}"></i>`).join('');
      const dt = new Date(d);
      return `<button data-action="cal-day" data-day="${d}" ${startOfDay(t) === d ? 'aria-current="date"' : ''} aria-pressed="${ui.calDay === d}" aria-label="${dt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${list.length || 'no'} event${list.length === 1 ? '' : 's'}">
        ${dt.toLocaleDateString('en-GB', { weekday: 'narrow' })}<b>${dt.getDate()}</b><span class="dots">${dots}</span></button>`;
    }).join('')}
  </div>`;

  const shown = ui.calDay !== null ? [ui.calDay] : days;
  const label = (d) => fmtDay(d, t);
  const blocks = [];
  let blank = [];
  // Days with nothing on share a line, so the week isn't mostly gaps.
  const flush = () => {
    if (!blank.length) return;
    const names = blank.length > 2 ? `${label(blank[0])} to ${label(blank.at(-1))}` : blank.map(label).join(' and ');
    blocks.push(`<p class="quiet free"><b>${names}</b> Nothing on</p>`);
    blank = [];
  };
  for (const d of shown) {
    const list = evs(d);
    if (!list.length) { if (ui.calDay !== null || d >= startOfDay(t)) blank.push(d); continue; }
    flush();
    blocks.push(`<section class="day-block ${startOfDay(t) === d ? 'is-today' : ''}">
      <h3>${label(d)}<span>${new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}</span></h3>
      ${list.map((e) => eventHTML(e, t, d)).join('')}
    </section>`);
  }
  flush();
  const bring = `<button class="btn sm ${store.state.events.length ? '' : 'primary'}" data-action="bring">${I.plus}Bring in plans</button>
      ${store.state.events.some((e) => e.repeat) ? '' : `<button class="btn sm" data-action="week-start">${I.rotate}Add your normal week</button>`}`;

  if (!store.state.events.length) {
    return `${chips}${strip}
    <div class="card start"><span class="ic">${I.calendar}</span><h2>Nothing in here yet</h2>
      <p>Bring in a calendar you already use, or a screenshot, letter or WhatsApp chat. Or type something in the box below, like <b>${esc(eg().kid)} dentist Thursday 3pm</b>.</p>
      <div class="row">${bring}</div></div>`;
  }
  return `
    ${chips}
    ${strip}
    ${ui.calDay !== null ? '<div class="row" style="margin-top:10px"><button class="btn sm" data-action="cal-day" data-day="">Show whole week</button></div>' : ''}
    ${blocks.join('') || '<p class="quiet">Nothing on the rest of this week.</p>'}
    <div class="row foot">${bring}</div>
    ${store.state.events.length < 5 ? `<p class="hint">Or type it in the box below, like <code>${esc(eg().kid)} swimming every Tuesday 4:30pm</code>. Tap anything to change it.</p>` : ''}`;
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
          <input name="reply" placeholder="Or type a reply…" aria-label="Your reply to ${esc(nameOf(r.from))}" enterkeyhint="send" autocomplete="off">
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
  const chased = !done && r.chases ? ` · ${r.kind === 'ask' ? 'asked' : 'reminded'} ${r.chases === 1 ? 'again once' : r.chases + ' times'}` : '';
  return `<article class="card msg ${done ? 'done' : ''}">
    <div class="who">${avatar(r.self ? r.to : r.from)}<b>${r.self ? 'Your to-do' : esc(nameOf(r.from))}</b><time>${esc(fmtAgo(r.deliveredAt || r.created, t))}${chased}</time></div>
    <div class="lead">${esc(r.self ? 'You asked me to remind you' : lead)}</div>
    <div class="body">${esc(body)}</div>
    ${ifYes(r) ? `<p class="hint if-yes">${esc(ifYes(r))}</p>` : ''}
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
    ? 'Nothing for you right now. When someone passes something on, it arrives when you’re likely to be free, not the moment it’s sent.'
    : 'Nothing sent yet. Try typing “ask ' + eg().other + ' to pick up milk” below. Family OS waits until they’re likely to be free, then chases until it’s done.';

  return `
    <div class="seg" role="group" aria-label="Which messages">
      <button data-action="msg-tab" data-id="to" aria-pressed="${ui.msgTab === 'to'}">For me</button>
      <button data-action="msg-tab" data-id="from" aria-pressed="${ui.msgTab === 'from'}">Sent by me</button>
    </div>
    <div class="msgs" style="margin-top:12px">${list.length ? list.map(tpl).join('') : `<div class="card empty">${empty}</div>`}</div>`;
}

function timesText(p) {
  const f = (m) => fmtTime(atMinutes(now(), m));
  return (p.goodTimes || []).map(([a, b]) => `${f(a)}–${f(b)}`).join(', ') || 'Any time from 8am to 8pm';
}

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}


// ---------- Ask (the assistant) ----------
const suggestions = () => [
  'What needs sorting?',
  'What’s on tomorrow?',
  'What’s everyone doing this weekend?',
  `What has ${eg().kid} got on this week?`,
  `Remember that ${eg().kid}’s shoes are size 13`,
  `Ask ${eg().other} what we need from the shops`,
];

function renderAsk() {
  const chat = store.state.chat;
  const mode = aiMode();
  const intro = chat.length ? '' : `<div class="ask-intro">
      <h2>What do you need, ${esc(nameOf(store.state.meId))}?</h2>
      <p>Ask about anyone’s plans, add things, pass a message on, or tell me something to remember.</p>
    </div>`;
  const ai = mode === 'demo' ? `<p class="hint">It understands everyday sentences about your family. <button class="link" data-action="open-fold" data-id="ai">${isDemo() || isOwner() ? 'Add AI for harder questions' : 'About AI'}</button></p>` : '';
  const bubbles = chat.slice(-60).map((m) => `
    <div class="bubble ${m.role}">
      <div class="bubble-text">${esc(m.text).replace(/\n/g, '<br>')}</div>
      ${m.actions?.length ? `<ul class="did">${m.actions.map((a) => `<li>${I.check}<span>${esc(a)}</span></li>`).join('')}</ul>` : ''}
      <time>${esc(fmtAgo(m.at))}</time>
    </div>${m.choices?.length && m === chat.at(-1) && !ui.askBusy ? `<div class="chips wrap">${m.choices.map((o, i) => `<button class="chip" data-action="chat-pick" data-n="${i}">${esc(o.label)}</button>`).join('')}</div>` : ''}`).join('');
  return `
    ${intro}
    <div class="chat">${bubbles}
      ${ui.askBusy ? '<div class="bubble assistant thinking"><span></span><span></span><span></span></div>' : ''}
    </div>
    ${chat.length && !ui.askBusy ? '' : `<div class="card list asks">${suggestions().map((s) => `<button class="list-item" data-action="ask-suggest" data-text="${esc(s)}"><span class="tx">${esc(s)}</span><span class="chev">${I.right}</span></button>`).join('')}</div>`}
    ${chat.length && !ui.askBusy && !chat.at(-1).choices?.length ? `<div class="chips next">${suggestions().filter((s) => !chat.slice(-4).some((m) => m.text === s)).slice(0, 4).map((s) => `<button class="chip" data-action="ask-suggest" data-text="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
    ${chat.length ? '<div class="row" style="margin-top:6px"><button class="btn sm ghost" data-action="clear-chat">Clear this conversation</button></div>' : ai}`;
}

// `undoTo` also takes back anything done just before this was asked.
async function runAsk(text, undoTo = null) {
  if (ui.askBusy) return;
  ui.askBusy = true;
  if (location.hash !== '#ask') location.hash = '#ask';
  else render();
  try {
    const { reply, undo } = await ask(text);
    if (undo) {
      markUndo(undoTo || undo);
      toast('Done', reply.actions.join(' · '), { undo: true });
    }
  } catch (e) {
    toast('Something went wrong', e.message);
  }
  ui.askBusy = false;
  render();
}

// ---------- Memory ----------
function renderMemory() {
  const s = store.state;
  const f = ui.memFilter;
  const list = s.memories.filter((m) => f === 'all' || m.about === f).sort((a, b) => b.created - a.created);
  const chips = `<div class="chips">
    <button class="chip" data-action="mem-filter" data-id="all" aria-pressed="${f === 'all'}">${avatar('all', 'sm')}Everything</button>
    ${s.people.map((p) => `<button class="chip" data-action="mem-filter" data-id="${p.id}" aria-pressed="${f === p.id}">${avatar(p.id, 'sm')}${esc(p.name)}</button>`).join('')}
  </div>`;
  return `
    <p class="hint" style="margin:0 2px 14px">Sizes, routines, allergies, where things live. Everyone in the family can see these, unless you tick “Just for me”.</p>
    <form class="card mem-add" data-form="memory">
      <div class="field"><label for="memText">Something to remember</label>
        <textarea id="memText" name="text" rows="2" placeholder="e.g. Monty’s swimming kit is in the blue bag by the back door" required></textarea></div>
      <div class="row">
        <label class="sr-only" for="memAbout">About</label>
        <select id="memAbout" name="about">
          <option value="all">About the family</option>
          ${s.people.map((p) => `<option value="${p.id}" ${f === p.id ? 'selected' : ''}>About ${esc(p.name)}</option>`).join('')}
        </select>
        <label class="check inline"><input type="checkbox" name="private"> ${I.lock} Just for me</label>
        <button class="btn primary sm" type="submit">Save</button>
      </div>
    </form>
    ${chips}
    <div class="mem-list">
      ${list.length ? list.map((m) => `
        <article class="card mem">
          <div class="who">${avatar(m.about, 'sm')}<b>${m.about === 'all' ? 'Family' : esc(nameOf(m.about))}</b>
            ${m.private ? `<span class="pill">${I.lock}Private</span>` : ''}
            ${m.source === 'ai' ? '<span class="pill">From a chat</span>' : ''}
            <time>${esc(fmtAgo(m.created))}${m.ownerPerson ? ` · ${esc(nameOf(m.ownerPerson))}` : ''}</time></div>
          <div class="mem-line"><p>${esc(m.text)}</p><button class="icon-btn" data-action="mem-delete" data-id="${m.id}" aria-label="Forget: ${esc(m.text.slice(0, 60))}">${I.trash}</button></div>
        </article>`).join('') : `<div class="card empty">${f === 'all' ? 'Nothing saved yet. Add something above, or tell the assistant “remember that…”.' : `Nothing saved about ${esc(nameOf(f))} yet.`}</div>`}
    </div>`;
}

// ---------- Family ----------
function renderFamily() {
  const s = store.state;
  return `
    <div class="section"><h2>Invite the family</h2><button class="link" data-action="edit-family-name">Rename family</button></div>
    <div class="card invite">
      <div><div class="eyebrow">Invite code</div><div class="code">${esc(s.family.inviteCode || '')}</div>
      <p class="hint" style="margin:4px 0 0">${isDemo() ? 'In demo mode this only works in this browser.' : 'Send this to your family. The link fills in the code for them. Only share it with people you want in here.'}</p></div>
      <div class="row"><button class="btn sm primary" data-action="${isDemo() ? 'copy-invite' : 'invite-people'}">${I.share}Send invite</button>${isOwner() ? '<button class="btn sm ghost" data-action="new-invite">New code</button>' : ''}</div>
    </div>

    <div class="section"><h2>Who’s in it</h2><button class="link" data-action="add-person">Add someone</button></div>
    <div class="card list">
      ${s.people.map((x) => `
        <button class="list-item" data-action="edit-person" data-id="${x.id}">${avatar(x.id)}
          <span class="tx"><b>${esc(x.name)}${x.id === s.myPersonId ? ' (you)' : ''}</b><span>${x.userId ? 'Has joined' : 'Hasn’t joined yet'}</span></span><span class="chev">${I.right}</span>
        </button>`).join('')}
    </div>
    <p class="hint">Tap someone to set their birthday, and the good times to reach them.</p>

    <a class="card list-item link-card" href="#memory">${I.memory}<span class="tx"><b>Memory</b><span>${s.memories.length} things Family OS remembers about the family</span></span><span class="chev">${I.right}</span></a>
    <a class="card list-item link-card" href="#settings">${I.settings}<span class="tx"><b>Settings</b><span>Account, preferences, AI and this phone</span></span><span class="chev">${I.right}</span></a>`;
}

// ---------- Settings ----------
// Things most people set up once or never stay shut until they're wanted.
function fold(id, icon, title, sub, html) {
  const body = html.trim(); // its own heading is hidden, as this row says it
  return body ? `<details data-fold="${id}" ${ui.folds[id] ? 'open' : ''}><summary class="list-item">${icon}<span class="tx"><b>${title}</b><span>${esc(sub)}</span></span><span class="chev">${I.right}</span></summary>${body}</details>` : '';
}

function toggle(pref, label, sub) {
  const on = !!store.state.prefs[pref];
  return `<label class="list-item switch-row"><span class="tx"><b>${label}</b><span>${sub}</span></span>
    <input type="checkbox" class="switch" data-pref="${pref}" ${on ? 'checked' : ''}></label>`;
}

function renderSettings() {
  const s = store.state;
  const u = s.user || {};
  const p = store.person(s.myPersonId);
  const prefs = s.prefs;
  const mode = aiMode();
  const linked = linkedCalendarsCard();
  const offset = s.device.clockOffset || 0;
  const provider = { google: 'Google', email: 'Email and password', guest: 'Guest (demo)' }[u.provider] || u.provider;
  const hours = [5, 6, 7, 8, 9];

  return `
    <div class="section"><h2>Account</h2></div>
    <div class="card list">
      <div class="list-item profile">${avatar(p.id, 'lg')}<span class="tx"><b>${esc(u.name || p.name)}</b><span>${esc(u.email || '')}</span><span>Signed in with ${esc(provider)}</span></span></div>
      <button class="list-item" data-action="edit-account">${I.user}<span class="tx"><b>Your name</b><span>${esc(u.name || 'Not set')}</span></span><span class="chev">${I.right}</span></button>
      ${u.provider === 'email' || !isDemo() ? `<button class="list-item" data-action="change-password">${I.lock}<span class="tx"><b>${u.provider === 'email' ? 'Change password' : 'Add a password'}</b><span>At least 8 characters</span></span><span class="chev">${I.right}</span></button>` : ''}
      ${safetyRows().recovery || ''}
      <button class="list-item" data-action="sign-out">${I.out}<span class="tx"><b>Sign out</b><span>Your data stays saved</span></span></button>
    </div>

    <div class="section"><h2>On this phone</h2></div>
    <div class="card list">
      ${isStandalone() ? `<div class="list-item"><span class="tx"><b>Add to Home Screen</b><span>Done. You’re using it like an app.</span></span><span style="color:var(--accent)">${I.check}</span></div>`
        : `<button class="list-item" data-action="guide-install"><span class="tx"><b>Add to Home Screen</b><span>So it opens like an app. Shows you how, step by step.</span></span><span class="chev">${I.right}</span></button>`}
      ${notifyRow()}
      ${!backend.isDemo && ui.push === 'on' ? toggle('pushRundown', 'Morning rundown', `Your day at ${prefs.rundownHour}am`) + toggle('pushMessages', 'Messages and reminders', 'When it’s a good moment for you') + toggle('pushEvents', 'An hour before events', 'Parents hear about the kids’ ones too') + toggle('pushTomorrow', 'The night before', 'At 8pm, if there’s anything on tomorrow') + (p.role === 'parent' ? toggle('pushWeek', 'The week ahead', 'Sundays at 6pm, with any clashes') : '') : ''}
    </div>

    <div class="section"><h2>Your profile in the family</h2></div>
    <div class="card list">
      <button class="list-item" data-action="edit-person" data-id="${p.id}">${avatar(p.id)}<span class="tx"><b>${esc(p.name)}</b><span>${p.role === 'parent' ? 'Parent' : 'Son, daughter or someone else'}</span><span>Good times: ${esc(timesText(p))}</span></span><span class="chev">${I.right}</span></button>
      <a class="list-item" href="#memory">${I.memory}<span class="tx"><b>Your memory</b><span>${s.memories.filter((m) => m.about === p.id || (m.private && m.ownerPerson === p.id)).length} things saved about or for you</span></span><span class="chev">${I.right}</span></a>
    </div>

    <div class="section"><h2>Preferences</h2></div>
    <div class="card list">
      <label class="list-item"><span class="tx"><b>Morning rundown</b><span>When your day’s summary is ready</span></span>
        <select data-pref="rundownHour">${hours.map((h) => `<option value="${h}" ${+prefs.rundownHour === h ? 'selected' : ''}>${h}am</option>`).join('')}</select></label>
      <label class="list-item"><span class="tx"><b>Appearance</b><span>Light, dark or match the phone</span></span>
        <select data-pref="theme">${[['system', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<option value="${v}" ${prefs.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${toggle('composerAI', 'Answer questions I type', 'Typing “what’s on tomorrow?” in any screen’s box opens Ask')}
      ${toggle('aiRundown', 'AI-written rundown', mode === 'demo' ? 'Needs the AI assistant switched on' : 'A warmer morning summary, written by the AI each day')}
    </div>

    <div class="section"><h2>Connect other things</h2></div>
    <div class="card folds">
      ${fold('feeds', I.calendar, 'Linked calendars', linked.includes('var(--warn)') ? 'One of them needs looking at' : 'Google, Apple, Outlook, school or club', linked)}
      ${fold('quick', I.mic, 'Siri and Share', 'Add things without opening the app', quickCard())}
      ${fold('muse', I.messages, 'Muse', 'Let your own Muse see the calendar', museCard())}
      ${fold('share', I.share, 'Share with other calendars', 'See the family calendar in Google, Apple or Outlook', backend.isDemo ? '' : calendarLinkCard())}
      ${fold('ai', I.ask, 'AI assistant', mode === 'demo' ? 'Off. Optional and free' : aiModeLabel(mode), `
    <div class="card note">
      <p style="margin-top:0"><b>${esc(aiModeLabel(mode))}.</b></p>
      ${!backend.isDemo && mode === 'server' ? '<p>Uses free models through OpenRouter. The key is kept on the server.</p>' : ''}
      ${!backend.isDemo && isOwner() ? `
        ${mode === 'server' ? '' : '<p>To switch on real AI for everyone, paste a free <b>OpenRouter key</b> (openrouter.ai, Keys, Create). Set its credit limit to 0 so it can never spend money.</p>'}
        <form data-form="server-key" class="row">
          <label class="sr-only" for="srvKey">OpenRouter key</label>
          <input id="srvKey" name="key" type="password" autocomplete="off" placeholder="${mode === 'server' ? 'Paste a new key to replace it' : 'sk-or-v1-…'}" style="flex:1;min-width:180px">
          <button class="btn sm primary" type="submit">Save key</button>
          ${mode === 'server' ? '<button class="btn sm ghost" type="button" data-action="remove-server-key">Switch AI off</button>' : ''}
        </form>` : ''}
      ${!backend.isDemo && !isOwner() && mode !== 'server' ? `<p>${esc(s.people.find((x) => x.userId === s.family.createdBy)?.name || 'Whoever set up the family')} can switch on real AI from their Settings.</p>` : ''}
      <p class="hint">When AI is on, what you ask is sent to OpenRouter and the free model it picks, along with your family’s calendar, lists, your messages and shared memories. Your private memories are never sent. Free models may keep or learn from what they’re sent.</p>
      ${backend.isDemo ? `
        <p>To try real AI now, paste an <b>OpenRouter key</b>. It’s saved on this device only and sent only to OpenRouter. Family OS only uses <b>free models</b>, so this costs nothing. See the setup guide for how to get one.</p>
        <form data-form="key" class="row">
          <label class="sr-only" for="orKey">OpenRouter key</label>
          <input id="orKey" name="key" type="password" autocomplete="off" placeholder="${ownKey.get() ? 'Key saved on this device' : 'sk-or-v1-…'}" style="flex:1;min-width:180px">
          <button class="btn sm primary" type="submit">Save key</button>
          ${ownKey.get() ? '<button class="btn sm ghost" type="button" data-action="remove-key">Remove</button>' : ''}
        </form>` : ''}
      <form data-form="model" class="row" style="margin-top:10px">
        <label for="aiModel" style="flex-basis:100%;font-size:14px;color:var(--muted)">Model (free ones only, ending in <code>:free</code>)</label>
        <input id="aiModel" name="model" value="${esc(prefs.aiModel || '')}" placeholder="${FREE_ROUTER} (picks a free model for you)" style="flex:1;min-width:180px">
        <button class="btn sm" type="submit">Save</button>
      </form>
      ${mode !== 'demo' ? '<div class="row" style="margin-top:10px"><button class="btn sm" data-action="test-ai">Test the AI</button></div>' : ''}
    </div>`)}
    </div>

    <div class="section"><h2>Connection</h2></div>
    <div class="card note">
      <p style="margin-top:0">${I.cloud} <b>${esc(backend.label)}.</b></p>
      ${backend.isDemo
        ? `<p>This is the demo, so nothing here is shared between phones.${hasOnline ? ' <a class="link" href="app.html">Go to the real Family OS</a>' : ''}</p>`
        : `<p>${ui.net.online ? (ui.net.pending ? 'Saving your latest changes…' : 'Everything is saved and shared.') : 'No signal. Changes are kept on this phone until it’s back.'}</p>`}
    </div>

    ${backend.isDemo ? `
    <div class="section"><h2>Try it out</h2></div>
    <div class="card note">
      <b>See it as someone else.</b> Look at Family OS as Mum, Harry or Monty to watch messages arrive.
      <div class="row" style="margin-top:12px"><button class="btn sm" data-action="view-as">View as…</button></div>
      <hr>
      <b>Pretend it’s a different time.</b> Jump the clock forward to watch messages arrive at good moments, reminders get chased and the rundown change.
      <div class="row" style="margin-top:12px">
        <button class="btn sm" data-action="clock" data-n="1">+1 hour</button>
        <button class="btn sm" data-action="clock" data-n="3">+3 hours</button>
        <button class="btn sm" data-action="clock" data-n="morning">Tomorrow 7am</button>
        ${offset ? '<button class="btn sm ghost" data-action="clock" data-n="reset">Back to real time</button>' : ''}
      </div>
      ${offset ? `<p style="margin:10px 0 0">Pretend time: <b>${fmtDay(now(), Date.now(), { long: true })}, ${fmtTime(now())}</b></p>` : ''}
    </div>` : ''}

    <div class="section"><h2>Home and calendar</h2></div>
    <div class="card list">
      <button class="list-item" data-action="wx-place">${I.cloud}<span class="tx"><b>Weather town</b><span>${esc(weatherPlace()?.name || 'Not set')}${!prefs.weatherPlace && weatherPlace() ? ' (demo default)' : ''}</span></span><span class="chev">${I.right}</span></button>
      <button class="list-item" data-action="ics-import">${I.share}<span class="tx"><b>Add events from a calendar file</b><span>School terms, clubs or work (a file ending in .ics)</span></span><span class="chev">${I.right}</span></button>
      <button class="list-item" data-action="ics-export">${I.calendar}<span class="tx"><b>Save the calendar as a file</b><span>A one-off copy for Apple, Google or Outlook</span></span><span class="chev">${I.right}</span></button>
      <a class="list-item" href="#kitchen">${I.screen}<span class="tx"><b>Kitchen display</b><span>Full-screen view for a tablet</span></span><span class="chev">${I.right}</span></a>
    </div>

    <div class="section"><h2>Your data</h2></div>
    <div class="card list">
      ${safetyRows().trash || ''}
      <button class="list-item" data-action="export">${I.share}<span class="tx"><b>Download a copy</b><span>Everything you can see, as a file</span></span></button>
      ${backend.isDemo ? `<button class="list-item" data-action="reset">${I.today}<span class="tx"><b>Reset demo data</b><span>Back to the made-up week</span></span></button>` : ''}
      <button class="list-item" data-action="leave-family">${I.out}<span class="tx"><b>Leave ${esc(s.family.name)}</b><span>You can rejoin with the invite code</span></span></button>
      <button class="list-item danger-text" data-action="delete-account">${I.trash}<span class="tx"><b>Delete my account</b><span>Removes your login, private memories and chats</span></span></button>
    </div>
    <p class="hint center">Family OS ${backend.isDemo ? 'demo' : ''} · made for the family</p>`;
}

function notifyRow() {
  const permission = 'Notification' in window ? Notification.permission : 'unsupported';
  const supported = isDemo() ? permission !== 'unsupported' : canPush();
  let text; let button = '';
  const block = isDemo() ? '' : pushBlock();
  if (!supported) {
    text = block === 'update' ? 'Your iPhone needs a newer iOS for these. In its Settings, tap General, then Software Update.'
      : block === 'no' ? 'This browser can’t show them. Try Chrome, or Safari on a newer phone or computer.' : 'On iPhone, add Family OS to your Home Screen first, open it from there, then turn these on.';
    if (block === 'install' || (isDemo() && isApple())) button = '<button class="btn sm primary" data-action="guide-install">Show me</button>';
  } else if (permission === 'denied') {
    text = 'Blocked in this phone or computer’s own settings.';
    button = '<button class="btn sm" data-action="push-help">Fix it</button>';
  } else if (isDemo()) {
    text = permission === 'granted' ? 'On while the demo is open.' : 'Get nudges as alerts, not just on this screen.';
    if (permission === 'default') button = '<button class="btn sm" data-action="notify">Turn on</button>';
  } else if (ui.push === 'on') {
    text = 'On, even when your phone is locked. <button class="link" data-action="push-help">Not arriving?</button>';
    button = '<span class="row"><button class="btn sm" data-action="push-test">Test</button><button class="btn sm ghost" data-action="push-off">Turn off</button></span>';
  } else {
    text = 'Get messages, reminders and your morning rundown even when your phone is locked.';
    button = `<button class="btn sm primary" data-action="push-on" ${ui.push === 'busy' ? 'disabled' : ''}>${ui.push === 'busy' ? 'Turning on…' : 'Turn on'}</button>`;
  }
  return `<div class="list-item"><span class="tx"><b>Notifications</b><span>${text}</span></span>${button}</div>`;
}

function calendarLinkCard() {
  if (ui.calLink === undefined) {
    ui.calLink = null;
    backend.calendarLink().then((x) => { ui.calLink = x; if (x && ui.tab === 'settings') render(); }).catch(() => { ui.calLink = undefined; });
  }
  return `<div class="section"><h2>Share with other calendars</h2></div>
    <div class="card note">
      <p style="margin-top:0">A private link that puts the family calendar inside Google, Apple or Outlook calendar and keeps it up to date. Assistants that can read your Google Calendar can then see it too.</p>
      ${ui.calLink ? `
        <div class="row">
          <button class="btn sm primary" data-action="cal-link-copy">${I.copy}Copy link</button>
          <a class="btn sm" href="${esc(ui.calLink.replace(/^https:/, 'webcal:'))}">Add to Apple Calendar</a>
          <button class="btn sm ghost" data-action="cal-link-off">Switch off</button>
        </div>
        <p class="hint">Google: on a computer, open Google Calendar, Other calendars, +, From URL, and paste the link. Google can take several hours to pick up changes. Anyone with this link can read the family calendar, so only give it to people you trust.</p>`
        : '<button class="btn sm" data-action="cal-link-on">Make a link</button>'}
    </div>`;
}

// ---------- Morning rundown by AI ----------
function rundownKey() {
  return `${store.state.meId}-${startOfDay(now())}`;
}

async function makeAiRundown() {
  if (ui.aiRundownBusy || aiMode() === 'demo') return;
  ui.aiRundownBusy = true;
  render();
  try {
    const rd = fullRundown(store.state.meId, now());
    const text = await aiRundown(store.state.meId, rd.lines);
    if (text) ui.aiRundown = { key: rundownKey(), text };
  } catch (e) {
    toast('Couldn’t write it with AI', e.message);
  }
  ui.aiRundownBusy = false;
  render();
}

function maybeAutoRundown() {
  if (!store.state.prefs.aiRundown || aiMode() === 'demo' || ui.aiRundownBusy) return;
  if (ui.aiRundown?.key === rundownKey() || ui.aiRundownTried === rundownKey()) return;
  ui.aiRundownTried = rundownKey();
  setTimeout(makeAiRundown, 50);
}

// ---------- Small sheets ----------
function pickPersonSheet() {
  openSheet(`
    <h2>View as someone else</h2>
    <p class="sub">Demo only: see Family OS as another person in the family.</p>
    <div class="people-pick">
      ${store.state.people.map((p) => `<button data-action="pick-person" data-id="${p.id}" aria-pressed="${store.state.meId === p.id}">${avatar(p.id, 'lg')}${esc(p.name)}</button>`).join('')}
    </div>`);
}

function textSheet({ title, sub = '', form, label, value = '', type = 'text', button = 'Save', before = '' }) {
  openSheet(`
    <h2>${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
    <form data-form="${form}">
      ${before}
      <div class="field"><label for="tsInput">${esc(label)}</label><input id="tsInput" name="value" type="${type}" value="${esc(value)}" required ${type === 'password' ? 'minlength="8" autocomplete="new-password"' : ''}></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">${esc(button)}</button></div>
    </form>`);
}

// ---------- Sheets (pop-up panels) ----------
const pad2 = (n) => String(n).padStart(2, '0');
const timeValue = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const fromInputs = (date, time = '00:00') => {
  const [y, m, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi).getTime();
};

// The one day of a repeating event that was tapped, or the event itself.
function occurrenceAt(e, at) {
  if (!e.repeat || !at) return e;
  return eventsFor('all', at, at + 1).find((x) => x.id === e.id && x.start === at) || e;
}

function eventSheet(id, at) {
  const base = store.state.events.find((x) => x.id === id);
  if (!base) return;
  const e = occurrenceAt(base, at);
  const src = { email: 'from an email', voice: 'from a voice note', text: 'from a quick text', ai: 'by the assistant', import: 'from a calendar file', muse: 'through Muse' }[e.source] || '';
  const day = fmtDay(e.start, now(), { long: true });
  const lastDay = addDays(e.end, -1);
  const when = e.allDay
    ? (startOfDay(lastDay) > e.start ? `${day} to ${fmtDay(lastDay, now(), { long: true })}` : `${day}, all day`)
    : `${day}, ${fmtTime(e.start)} to ${fmtTime(e.end)}`;
  openSheet(`
    <h2>${esc(e.title)}</h2>
    <p class="sub">${esc(when)}${e.repeat ? `<br>${REPEATS[e.repeat]}${e.repeatUntil ? ` until ${fmtDate(e.repeatUntil)}` : ''}` : ''}</p>
    <div class="row">${e.people.map((p) => avatar(p)).join('')}<span>${esc(whoLabel(e))}</span></div>
    ${e.location ? `<p>${esc(e.location)}</p>` : ''}
    ${e.notes ? `<p style="white-space:pre-line">${esc(e.notes)}</p>` : ''}
    ${liftSection(e)}
    ${e.createdBy ? `<p class="hint">Added by ${esc(nameOf(e.createdBy))} ${src}</p>` : ''}
    ${isLinked(e) ? `<p class="hint">From ${esc(linkedName(e))}. Change it there and it updates here within a few hours.</p><div class="row end"><button class="btn primary" data-action="close">Done</button></div>` : `<div class="row end">
      ${e.repeat && e.occ
        ? `<button class="btn danger" data-action="skip-event" data-id="${e.id}" data-key="${e.occ}">Delete just this one</button>
           <button class="btn danger" data-action="delete-event" data-id="${e.id}">Delete all</button>`
        : `<button class="btn danger" data-action="delete-event" data-id="${e.id}">Delete</button>`}
      <button class="btn primary" data-action="edit-event" data-id="${e.id}" data-at="${e.start}">Change</button>
    </div>`}`);
}

function editEventSheet(id, at) {
  const base = store.state.events.find((x) => x.id === id);
  if (!base) return;
  const e = occurrenceAt(base, at);
  const everyone = e.people.includes('all');
  openSheet(`
    <h2>Change event</h2>
    ${e.repeat ? '<p class="sub">This repeats, so changes apply to every one of them.</p>' : ''}
    <form data-form="event" data-id="${e.id}" data-at="${e.start}">
      <div class="field"><label for="evTitle">What</label><input id="evTitle" name="title" value="${esc(e.title)}" maxlength="120" required autocomplete="off"></div>
      <fieldset class="field who-pick"><legend>Who</legend>
        <div class="chips wrap">${store.state.people.map((p) => `<label class="chip"><input type="checkbox" name="who" value="${esc(p.id)}" ${everyone || e.people.includes(p.id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}</div></fieldset>
      <div class="field"><label for="evDate">Day</label><input id="evDate" name="date" type="date" value="${dayKey(e.start)}" required></div>
      <label class="check"><input type="checkbox" name="allDay" data-action="all-day" ${e.allDay ? 'checked' : ''}> All day</label>
      <div class="two" id="evTimes" ${e.allDay ? 'hidden' : ''}>
        <div class="field"><label for="evFrom">Starts</label><input id="evFrom" name="from" type="time" value="${e.allDay ? '09:00' : timeValue(e.start)}"></div>
        <div class="field"><label for="evTo">Ends</label><input id="evTo" name="to" type="time" value="${e.allDay ? '10:00' : timeValue(e.end)}"></div>
      </div>
      <div class="field"><label for="evRepeat">Repeats</label>
        <select id="evRepeat" name="repeat"><option value="">Doesn’t repeat</option>${Object.entries(REPEATS).map(([k, l]) => `<option value="${k}" ${e.repeat === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label for="evUntil">Stop repeating after (optional)</label><input id="evUntil" name="until" type="date" value="${e.repeatUntil ? dayKey(e.repeatUntil) : ''}"></div>
      <div class="field"><label for="evPlace">Where</label><input id="evPlace" name="location" value="${esc(e.location || '')}" maxlength="120" autocomplete="off"></div>
      <div class="field"><label for="evNotes">Notes</label><textarea id="evNotes" name="notes" rows="2" maxlength="2000">${esc(e.notes || '')}</textarea></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">Save</button></div>
    </form>`);
}

function saveEvent(form) {
  const e = store.state.events.find((x) => x.id === form.dataset.id);
  const f = form.elements;
  if (!e) { forceCloseSheet(); toast('That event has gone', 'Someone else deleted it.'); return; }
  const who = [...form.querySelectorAll('[name=who]:checked')].map((x) => x.value);
  if (!who.length) { toast('Pick at least one person'); return; }
  const shown = occurrenceAt(e, +form.dataset.at);
  const changed = (...names) => names.some((n) => touched(form, n));
  let allDay = f.allDay.checked;
  let start = fromInputs(f.date.value, allDay ? '00:00' : f.from.value || '09:00');
  let end;
  if (allDay) {
    const days = e.allDay ? Math.max(1, Math.round((shown.end - shown.start) / DAY)) : 1;
    end = addDays(start, days);
  } else {
    end = fromInputs(f.date.value, f.to.value || '10:00');
    // Something lasting days, like a trip, keeps its length in days.
    const nights = e.allDay ? 0 : Math.round((startOfDay(shown.end) - startOfDay(shown.start)) / DAY);
    if (nights > 1 || (nights === 1 && shown.end - shown.start > DAY)) end = addDays(end, nights);
    // Ends before it starts: it runs past midnight. (Or it's the hour the clocks skip.)
    if (end <= start && (f.to.value || '10:00') > (f.from.value || '09:00')) end = start + 3600e3;
    else if (end <= start) end = addDays(end, 1);
  }
  const repeat = (changed('repeat') ? f.repeat.value : e.repeat) || null;
  snapshot();
  // They were looking at one date of a series, so shift the first one by the same number of days.
  if (e.repeat && repeat && shown.start !== e.start) {
    const back = Math.round((startOfDay(shown.start) - startOfDay(e.start)) / DAY);
    start = addDays(start, -back); end = addDays(end, -back);
  }
  // Only what they changed, in case someone else changed the rest meanwhile.
  if (!changed('date', 'allDay', 'from', 'to') && !(e.repeat && !repeat)) ({ start, end, allDay } = e);
  // Dates deleted from a series move along with it.
  const moved = ['day', 'weekday'].includes(repeat) ? 0 : Math.round((startOfDay(start) - startOfDay(e.start)) / DAY);
  const skips = !repeat ? [] : (e.skips || []).map((k) => (moved ? dayKey(addDays(fromInputs(k), moved)) : k));
  Object.assign(e, { start, end, allDay, repeat, skips });
  if (changed('title')) e.title = f.title.value.trim();
  if (changed('who')) e.people = who.length === store.state.people.length && who.length > 1 ? ['all'] : who;
  if (changed('location')) e.location = f.location.value.trim();
  if (changed('notes')) e.notes = f.notes.value.trim();
  if (!repeat) e.repeatUntil = null;
  else if (changed('until')) e.repeatUntil = f.until.value ? addDays(fromInputs(f.until.value), 1) - 1 : null;
  store.save(); forceCloseSheet(); render();
  toast('Saved', `${e.title} · ${whoLabel(e)}`, { undo: true });
}

const EXAMPLE_EMAIL = `Subject: January news from Oakfield Primary

Dear parents,

Here are the dates for next half term.

- Tuesday 12 January: Years 5/6 trip to the science museum, 9am to 3:30pm. Please bring a packed lunch and a waterproof coat.
- Friday 22 January: Monty's class assembly at 9:15am
- Monday 15 to Friday 19 February: Half term

Please return the trip form and £12.50 by Friday 8 January.

Thanks,
The school office`;

function emailSheet(prefill = '') {
  openSheet(`
    <h2>Add from a letter, email or chat</h2>
    <p class="sub">Take a photo of it, choose a PDF or screenshot, or paste the words. In WhatsApp, hold a message, tap any others, then Copy. Family OS pulls out every date.</p>
    <form data-form="email">
      <label class="btn primary file-btn">${I.camera}Photo or PDF<input type="file" id="letterFile" accept="image/*,application/pdf" multiple></label>
      <p class="hint" id="letterSay" role="status">It’s read on this ${matchMedia('(max-width: 899px)').matches ? 'phone' : 'device'} and never sent anywhere.</p>
      <div class="field">
        <label for="emailText">Or paste the words</label>
        <textarea id="emailText" name="email" placeholder="Paste all of it here">${esc(prefill)}</textarea>
      </div>
      <div class="row">
        <button class="btn" type="submit">Read it</button>
        <button class="btn ghost" type="button" data-action="email-example">Try an example</button>
      </div>
      <div id="emailPreview"></div>
    </form>
    <p class="hint">It’s simple rules, not a person, so check what it found before adding.</p>`);
}

// Someone picked photos or a PDF of the letter.
async function letterFiles(input) {
  const files = [...input.files].slice(0, 8);
  if (!files.length) return;
  const label = input.closest('.file-btn');
  const say = (t) => { const el = $('#letterSay'); if (el) el.textContent = t; };
  label.classList.add('busy'); input.disabled = true;
  try {
    const { text, lines } = await readFiles(files, say);
    if (!$('#emailText')) return; // closed while it was reading
    if (text.replace(/[^a-z0-9]/gi, '').length < 12) { say('I couldn’t make out any words. Try again in better light, with the page flat and filling the picture.'); return; }
    $('#emailText').value = text;
    emailPreview(text, null, lines);
    if (!found.length) $('#emailText').hidden = false; // the screenshot panel keeps it out of the way
    say(found.length ? 'Check these before adding. Photos can be misread.' : 'I read it, but couldn’t find a date. The words are below if you want to fix them.');
  } catch (e) {
    console.warn('letter', e);
    say(navigator.onLine === false ? 'This needs a signal the first time you use it.' : e.message?.startsWith('That ') ? e.message : 'That didn’t work. Try again, or paste the words instead.');
  } finally { label.classList.remove('busy'); input.disabled = false; input.value = ''; }
}

let found = []; // what the letter had in it
let foundIn = null; // the shared letter it came from, to clear once it's been dealt with

function emailPreview(text, shared = null, lines = null) {
  foundIn = shared?.id || null;
  // "Tomorrow" in something shared yesterday means today.
  found = readPasted(text, { people: store.state.people, meId: store.state.meId, now: shared?.at || now(), lines });
  const box = $('#emailPreview');
  if (!found.length) {
    box.innerHTML = '<div class="preview">I couldn’t find a date in that. Check it includes the day it’s on, like “Thursday 7th January”.</div>';
    return;
  }
  $('#emailText').rows = 3; $('#emailText').classList.add('short');
  const have = (r) => store.state.events.some((e) => e.start === r.start && e.title.toLowerCase() === r.title.toLowerCase());
  box.innerHTML = `<div class="preview">
    <div class="k">Found ${found.length === 1 ? 'one thing' : `${found.length} things`}</div>
    ${found.map((r, i) => `<div class="found">
      <input type="checkbox" name="pick" value="${i}" ${have(r) || r.check ? '' : 'checked'} aria-label="Add ${esc(r.title)}">
      <div><input name="title${i}" value="${esc(r.title)}" aria-label="Title" maxlength="120">
        <div class="when">${esc(foundWhen(r))}${r.repeat ? ' · every week' : ''}${r.location ? ` · ${esc(r.location)}` : ''}${have(r) ? ' · already in the calendar' : ''}</div>
        ${r.check ? `<div class="when check-this">Check this one: ${esc(r.check)}</div>` : ''}
        ${r.notes ? `<div class="when">${esc(r.notes)}</div>` : ''}
        <div class="chips wrap">${store.state.people.map((p) => `<button type="button" class="chip sm" data-action="email-person" data-id="${p.id}" data-n="${i}" aria-pressed="${r.people.includes(p.id) || r.people.includes('all')}">${esc(p.name)}</button>`).join('')}</div>
      </div></div>`).join('')}
    <div class="row end" style="margin-top:12px"><button type="button" class="btn primary" data-action="email-add">Add to calendar</button></div>
  </div>`;
  box.scrollIntoView({ block: 'nearest' });
}

function foundWhen(r) {
  const last = addDays(r.end, -1);
  if (r.allDay && startOfDay(last) > r.start) return `${fmtDay(r.start, now(), { long: true })} to ${fmtDay(last, now(), { long: true })}`;
  return `${fmtDay(r.start, now(), { long: true })}${r.allDay ? ', all day' : `, ${fmtTime(r.start)} to ${fmtTime(r.end)}`}`;
}

function personSheet(id) {
  const isNew = !id;
  const p = isNew
    ? { id: '', name: '', role: 'child', colour: PERSON_COLOURS[store.state.people.length % PERSON_COLOURS.length], goodTimes: [[7 * 60 + 30, 8 * 60 + 15], [19 * 60, 21 * 60]] }
    : store.person(id);
  const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  openSheet(`
    <h2>${isNew ? 'Add someone' : esc(p.name)}</h2>
    <p class="sub">${isNew ? 'Add a family member.' : 'Name, colour and good times to reach them.'}</p>
    <form data-form="person" data-id="${p.id}" data-colour="${p.colour}" data-times="${esc(JSON.stringify(p.goodTimes || []))}">
      <div class="field"><label for="pName">Name</label><input id="pName" name="name" value="${esc(p.name)}" required autocomplete="off"></div>
      <div class="field"><label for="pNote">About them</label><input id="pNote" name="note" value="${esc(p.note || '')}" placeholder="e.g. Youngest, at primary school" autocomplete="off">
        <p class="hint" style="margin:0">Helps the assistant understand the family.</p></div>
      <div class="field"><label for="pBday">Birthday</label><input id="pBday" name="birthday" type="date" value="${esc(p.birthday || '')}"></div>
      <div class="field"><label>Colour</label>
        <div class="swatches">${PERSON_COLOURS.map((c) => `<button type="button" data-action="swatch" data-c="${c}" style="--c:${c}" aria-pressed="${p.colour === c}" aria-label="${COLOUR_NAMES[c] || 'Colour'}"></button>`).join('')}</div>
        <input type="hidden" name="colour" value="${p.colour}">
      </div>
      <div class="field"><label for="pRole">In the family</label>
        <select id="pRole" name="role">
          <option value="parent" ${p.role === 'parent' ? 'selected' : ''}>Parent</option>
          <option value="child" ${p.role !== 'parent' ? 'selected' : ''}>Son, daughter or anyone else</option>
        </select>
        <p class="hint" style="margin:0">Parents get asked who’s taking the kids to things.</p>
      </div>
      <label class="check"><input type="checkbox" name="independent" ${p.independent ? 'checked' : ''}> Gets around without a lift</label>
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
      ${!isDemo() && isOwner() && p.userId && p.id !== store.state.myPersonId ? `<p class="hint">Can’t get in? <button type="button" class="link" data-action="reset-member" data-id="${p.id}">Reset their password</button></p>` : ''}
    </form>`);
}

function timeRow(a = '19:00', b = '21:00') {
  return `<div class="row"><input type="time" name="ts" value="${a}" aria-label="From"><span>to</span><input type="time" name="te" value="${b}" aria-label="Until"><button type="button" class="icon-btn" data-action="remove-time" aria-label="Remove">×</button></div>`;
}


// Something shared from another app: a letter opens the reader, a sentence waits in the box.
function openShared() {
  const text = sessionStorage.getItem('familyos.shared');
  if (!text) return;
  sessionStorage.removeItem('familyos.shared');
  if (text.length > 160 || text.trim().split(/\n+/).length > 3) { emailSheet(text); emailPreview(text); } else { $('#composerInput').value = text; $('#composerInput').focus(); }
}

// ---------- The text box ----------
let toAsk = []; // questions still to settle: [{ question, options, ask, rest, text, source }]

// Works out everything that was typed, does what's clear and asks about the rest.
function handleInput(text, source = 'text', { answering = false } = {}) {
  // A question they closed without answering was left on purpose, so it doesn't come back.
  if (!answering) toAsk = [];
  const ctx = ctxNow();
  const before = store.snapshot();
  const said = [];
  const asks = [];
  let chat = null;
  for (const part of understand(text, ctx)) {
    let out = act(part, source);
    if (out.chat && store.state.prefs.composerAI === false) {
      const r = interpret(part.text, ctx);
      out = r.type === 'unknown' ? {} : act({ ...part, r }, source);
    }
    if (out.said) said.push(out.said);
    if (out.ask) asks.push({ ...out.ask, source });
    if (out.chat) chat = chat ? `${chat} ${part.text}` : part.text;
  }
  if (said.length) { markUndo(before); render(); }
  if (chat && !asks.length) { runAsk(chat, said.length ? before : null); return true; }
  const [main, sub] = said.length > 1 ? [said.some(([x]) => /^(?:That|Already)/.test(x)) ? 'Here’s how that went' : `Done: ${said.length} things`, said.map(([x]) => x).join(' · ')] : said[0] || [];
  if (asks.length) { toAsk = [...asks, ...toAsk]; askSheet(main ? (said.length > 1 ? `${main}. ${sub}` : main) : ''); return true; }
  if (main) { toast(main, sub, { undo: true }); return true; }
  toast('I didn’t catch that', 'Try something like “Harry dentist Thursday 3pm” or “ask Mum about my black tie”.');
  return false;
}

// "Is that 7am or 7pm?"
function askSheet(done = '') {
  const q = toAsk[0];
  if (!q) return;
  openSheet(`
    <h2>${esc(q.question)}</h2>
    <p class="sub">${done ? `${esc(done)}<br>` : ''}You said “${esc(q.text)}”</p>
    <div class="choices">${q.options.map((o, i) => `<button type="button" class="btn" data-action="settle" data-n="${i}">${esc(o.label)}</button>`).join('')}</div>
    ${q.ask ? `<form data-form="settle" autocomplete="off"><div class="field"><label for="settleInput">${q.ask === 'what' ? 'What is it?' : q.options.length ? 'Or say when' : 'Say when'}</label>
      <input id="settleInput" name="value" placeholder="${q.ask === 'what' ? 'e.g. dentist' : 'e.g. Thursday 3pm'}" required></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="settle-skip">Leave it</button><button class="btn primary" type="submit">Save</button></div></form>`
    : '<div class="row end"><button type="button" class="btn ghost" data-action="settle-skip">Leave it</button></div>'}`);
}

// Someone picked an answer: carry on, then ask the next one if there is one.
function settle(option) {
  const q = toAsk.shift();
  forceCloseSheet();
  if (option.event) pickedChange(option);
  else handleInput(option.text, q.source, { answering: true });
  if (toAsk.length && $('#sheet').hidden) askSheet();
}

function pickedChange(o) {
  if (o.op === 'open') { toAsk = []; eventSheet(o.event, o.at); return; }
  snapshot();
  const [main, sub] = applyChange(o);
  render(); toast(main, sub, { undo: true });
}


const PLACEHOLDERS = [
  () => 'Tell Family OS…',
  () => `${eg().kid} dentist Thursday 3pm`,
  () => `ask ${eg().other} to get milk`,
  () => `remind ${eg().kid} about the bins`,
  () => 'family dinner Sunday 6pm',
  () => 'we need milk and eggs',
];

function setupComposer() {
  const form = $('#composer');
  const input = $('#composerInput');
  let i = 0;
  setInterval(() => {
    if (running && ui.tab !== 'ask' && document.activeElement !== input && !input.value) {
      i = (i + 1) % PLACEHOLDERS.length;
      input.placeholder = PLACEHOLDERS[i]();
    }
  }, 4000);

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (ui.tab === 'ask') {
      input.value = '';
      runAsk(text);
      return;
    }
    if (handleInput(text, form.dataset.source || 'text')) {
      input.value = '';
      form.dataset.source = '';
    }
  });
  // A whole letter pasted in the box opens the letter reader instead.
  input.addEventListener('paste', (ev) => {
    const text = ev.clipboardData?.getData('text') || '';
    if ((text.length < 160 && !splitChat(text, now())) || ui.tab === 'ask') return;
    ev.preventDefault();
    emailSheet(text); emailPreview(text);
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
  const rd = fullRundown(store.state.meId, now());
  const aiText = ui.aiRundown?.key === rundownKey() ? ui.aiRundown.text : '';
  const u = new SpeechSynthesisUtterance([rd.greeting, ...(aiText ? [aiText] : rd.lines)].join(' '));
  u.lang = 'en-GB';
  const voice = speechSynthesis.getVoices().find((v) => v.lang === 'en-GB');
  if (voice) u.voice = voice;
  u.rate = 1.02;
  speechSynthesis.speak(u);
}

// ---------- Notifications ----------
async function notifyNew() {
  // Online, real notifications come from the server, so don't send each one twice.
  if (!isDemo() || !('Notification' in window) || Notification.permission !== 'granted') return;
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
  // Buttons inside a tappable card shouldn't also follow the card's link.
  if (el.tagName === 'BUTTON' && el.closest('a[href]')) ev.preventDefault();
  if (aheadClick(a, el, id) || homeClick(a, el, id, ui) || careClick(a, el, id) || firstDayClick(a, el, id) || liftClick(a, el, id) || routineClick(a, el, id) || giftClick(a, el, id) || museClick(a, el) || quickClick(a, el, id)) return;

  switch (a) {
    case 'my-settings': location.hash = '#settings'; break;
    case 'view-as': pickPersonSheet(); break;
    case 'pick-person': {
      const s = store.state;
      s.meId = id;
      s.device.viewAs = id === s.myPersonId ? null : id;
      store.save(); forceCloseSheet(); tick(); ui.aiRundown = null; render();
      toast(id === s.myPersonId ? 'Back to your own view' : `Viewing as ${nameOf(id)}`, id === s.myPersonId ? '' : 'Demo only. Settings has the way back.');
      break;
    }
    case 'close': closeSheet(); break;
    case 'speak': speakRundown(); break;
    case 'coming-all': ui.comingAll = !ui.comingAll; render(); break;
    case 'open-fold': ui.folds[id] = true; location.hash = '#settings'; setTimeout(() => $(`[data-fold="${id}"]`)?.scrollIntoView({ block: 'center' }), 60); break;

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
      snapshot();
      { const did = answer(id, el.dataset.reply); render(); toast(`Sent to ${nameOf(relay.from)}`, did || `“${el.dataset.reply}”`, { undo: true }); }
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
    case 'open-event': eventSheet(id, +el.dataset.at); break;
    case 'edit-event': editEventSheet(id, +el.dataset.at); break;
    case 'all-day': $('#evTimes').hidden = el.checked; break;
    case 'skip-event': {
      const e = store.state.events.find((x) => x.id === id);
      if (!e) break;
      snapshot();
      e.skips = [...(e.skips || []), el.dataset.key];
      store.save(); forceCloseSheet(); render(); toast('Deleted just that one', '', { undo: true });
      break;
    }
    case 'delete-event':
      snapshot();
      store.state.events = store.state.events.filter((e) => e.id !== id);
      store.save(); forceCloseSheet(); render(); toast('Deleted', '', { undo: true });
      break;

    case 'email': emailSheet(); break;
    case 'email-example': $('#emailText').value = EXAMPLE_EMAIL; emailPreview(EXAMPLE_EMAIL); break;
    case 'email-person': {
      const r = found[+el.dataset.n];
      if (!r) break;
      let list = r.people.includes('all') ? store.state.people.map((p) => p.id) : [...r.people];
      list = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      if (!list.length) { toast('Pick at least one person'); break; }
      r.people = list;
      el.setAttribute('aria-pressed', String(list.includes(id)));
      break;
    }
    case 'email-add': {
      const form = el.closest('form');
      const picked = [...form.querySelectorAll('[name=pick]:checked')].map((x) => +x.value);
      if (!picked.length) { toast('Tick at least one'); break; }
      snapshot();
      const made = picked.map((i) => ({
        id: uid(), title: form.elements[`title${i}`].value.trim() || found[i].title, people: found[i].people.length === store.state.people.length ? ['all'] : found[i].people,
        start: found[i].start, end: found[i].end, allDay: found[i].allDay, location: found[i].location, notes: found[i].notes, source: 'email', createdBy: store.state.meId, repeat: found[i].repeat || null, repeatUntil: null, skips: [],
      }));
      store.state.events.push(...made);
      if (foundIn) dropFound(foundIn);
      store.save(); found = []; foundIn = null; forceCloseSheet();
      ui.calWeekStart = mondayOf(made[0].start); ui.calDay = null;
      location.hash = '#calendar'; render();
      toast(made.length === 1 ? `Added: ${made[0].title}` : `Added ${made.length} things`, made.map(clashWith).find(Boolean) || (made.length === 1 ? `${whoLabel(made[0])} · ${eventWhen(made[0])}` : 'They’re all in the calendar.'), { undo: true });
      break;
    }

    case 'reset-member':
      if (!confirm(`Give ${nameOf(id)} a temporary password? Their old one stops working.`)) break;
      backend.resetMember(id).then((pw) => openSheet(`<h2>Temporary password</h2>
        <p class="sub">Give this to ${esc(nameOf(id))}. They sign in with it, then change it in Settings. It’s only shown once.</p>
        <p class="code" style="user-select:all">${esc(pw)}</p>
        <div class="row end"><button class="btn primary" data-action="close">Done</button></div>`))
        .catch((e) => toast('Couldn’t reset it', e.message));
      break;
    case 'add-person': personSheet(null); break;
    case 'guide-times': personSheet(store.state.myPersonId); break;
    case 'edit-person': personSheet(id); break;
    case 'swatch':
      el.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', 'false'));
      el.setAttribute('aria-pressed', 'true');
      el.closest('form').querySelector('[name=colour]').value = el.dataset.c;
      break;
    case 'add-time': $('#timesList').insertAdjacentHTML('beforeend', timeRow()); break;
    case 'remove-time': el.parentElement.remove(); break;
    case 'delete-person': {
      if (id === store.state.myPersonId) { toast('That’s you', 'To leave the family, use Settings.'); break; }
      if (store.person(id)?.userId) {
        if (isDemo() || !isOwner()) { toast(`${nameOf(id)} has an account`, 'They can leave in Settings, or whoever set up the family can remove them.'); break; }
        if (!confirm(`Shut ${nameOf(id)} out of Family OS? They can’t see anything here any more. Their messages, private memories and linked calendars are deleted for good. The invite code changes, and the calendar link is switched off.`)) break;
        backend.removeAccount(id).then(() => { forceCloseSheet(); render(); toast(`${nameOf(id)} can’t get in any more`, 'To take their name off the list too, tap Remove again.'); }).catch((e) => toast('That didn’t work', e.message));
        break;
      }
      if (!confirm(`Remove ${nameOf(id)} from Family OS? Their messages, jobs and school kit will go too.`)) break;
      snapshot();
      store.state.people = store.state.people.filter((p) => p.id !== id);
      store.state.relays = store.state.relays.filter((r) => r.to !== id && r.from !== id);
      store.state.events = store.state.events
        .map((e) => ({ ...e, people: e.people.filter((p) => p !== id) }))
        .filter((e) => e.people.length);
      // Their jobs, school kit, lifts and present ideas go. An MOT still needs doing, so whoever tapped Remove takes it on.
      store.state.items = store.state.items
        .filter((x) => !(['chore', 'kit'].includes(x.kind) && x.who === id) && !(x.kind === 'lift' && x.by === id) && !(x.kind === 'gift' && x.for === id))
        .map((x) => (x.kind === 'renewal' && x.who === id ? { ...x, who: store.state.myPersonId } : x));
      if (store.state.meId === id) store.state.meId = store.state.myPersonId;
      store.save(); forceCloseSheet(); render(); toast('Removed', '', { undo: true });
      break;
    }

    case 'push-on':
      ui.push = 'busy'; render();
      // Ask first, straight from the tap: iPhones ignore the question otherwise.
      Notification.requestPermission().then(async (p) => {
        if (p !== 'granted') { ui.push = 'off'; render(); toast('Notifications are off', 'You can turn them on any time.'); return; }
        await backend.enablePush();
        ui.push = 'on'; render();
        await backend.testPush();
        toast('Notifications are on', 'A test one is on its way.');
      }).catch(async (e) => { ui.push = await backend.pushOn().catch(() => false) ? 'on' : 'off'; render(); toast('That didn’t work', e.message); });
      break;
    case 'push-off':
      backend.disablePush().then(() => { ui.push = 'off'; render(); toast('Notifications are off on this phone'); }).catch((e) => toast('Couldn’t turn them off', e.message));
      break;
    case 'push-test':
      backend.testPush().then(() => toast('Sent', 'It should appear in a few seconds.')).catch((e) => toast('That didn’t work', e.message));
      break;
    case 'cal-link-on':
      backend.setCalendarLink(true).then((x) => { ui.calLink = x; render(); }).catch((e) => toast('Couldn’t make a link', e.message));
      break;
    case 'cal-link-off':
      if (!confirm('Switch the link off? Calendars using it will stop updating.')) break;
      backend.setCalendarLink(false).then(() => { ui.calLink = null; render(); toast('Link switched off'); }).catch((e) => toast('Couldn’t switch it off', e.message));
      break;
    case 'cal-link-copy':
      navigator.clipboard?.writeText(ui.calLink).then(() => toast('Link copied')).catch(() => prompt('Copy this link', ui.calLink));
      break;
    case 'remove-server-key':
      if (!confirm('Switch AI off for the whole family? The key is deleted from the server.')) break;
      saveServerKey('').then(() => { render(); toast('AI is off', 'The simple rules still work.'); }).catch((e) => toast('Couldn’t switch it off', e.message));
      break;

    case 'notify':
      Notification.requestPermission().then(() => { render(); notifyNew(); });
      break;
    case 'clock': {
      const s = store.state.settings;
      const n = el.dataset.n;
      if (n === 'reset') s.clockOffset = 0;
      else if (n === 'morning') {
        const target = atMinutes(addDays(now(), 1), 7 * 60);
        s.clockOffset = target - Date.now();
      } else s.clockOffset = (s.clockOffset || 0) + +n * 3600e3;
      store.save(); tick(); render();
      toast(n === 'reset' ? 'Back to real time' : `It’s now ${fmtDay(now(), Date.now(), { long: true })}, ${fmtTime(now())}`, n === 'reset' ? '' : 'Have a look at Today and Messages.');
      break;
    }
    case 'reset': {
      if (!backend.isDemo) break;
      if (!confirm('Reset everything back to the demo family and demo week? Your account stays.')) break;
      const s = store.state;
      const d = demoData(Date.now());
      const mine = store.person(s.myPersonId);
      if (!d.people.some((p) => p.id === mine.id)) d.people.push(mine);
      d.people.forEach((p) => { p.userId = p.id === mine.id ? s.user.id : null; });
      Object.assign(s, d, { chat: [] });
      s.meId = s.myPersonId; s.device.viewAs = null; s.device.clockOffset = 0;
      store.save(); tick(); render(); toast('Demo data reset');
      break;
    }
    case 'undo': {
      const snap = takeUndo();
      if (snap) { store.restore(snap); tick(); render(); $('#toast').hidden = true; }
      break;
    }

    // ----- Ask -----
    case 'ask-suggest': runAsk(el.dataset.text); break;
    case 'chat-pick': {
      const o = store.state.chat.at(-1)?.choices?.[+el.dataset.n];
      if (!o) break;
      if (o.event) { delete store.state.chat.at(-1).choices; pickedChange(o); } else runAsk(o.text);
      break;
    }
    case 'settle': { const o = toAsk[0]?.options[+el.dataset.n]; if (o) settle(o); break; }
    case 'settle-skip': toAsk.shift(); forceCloseSheet(); askSheet(); break;
    case 'clear-chat':
      if (!confirm('Clear your conversation with the assistant? Anything it added or remembered stays.')) break;
      Promise.resolve(backend.clearChat?.()).then(() => { store.state.chat = []; store.save(); render(); })
        .catch((e) => toast('Couldn’t clear it', e.message));
      break;
    case 'ai-rundown': makeAiRundown(); break;

    // ----- Memory -----
    case 'mem-filter': ui.memFilter = id; render(); break;
    case 'mem-delete':
      snapshot();
      store.state.memories = store.state.memories.filter((m) => m.id !== id);
      store.save(); render(); toast('Forgotten', '', { undo: true });
      break;

    // ----- Family -----
    case 'edit-family-name':
      textSheet({ title: 'Rename the family', form: 'family-name', label: 'Family name', value: store.state.family.name });
      break;
    case 'copy-invite': {
      const code = store.state.family.inviteCode;
      const text = `Join our family on Family OS: ${location.origin + location.pathname}${isDemo() ? ` and use the code ${code}` : `#join=${code}`}`;
      if (navigator.share) navigator.share({ title: 'Family OS', text }).catch(() => {});
      else navigator.clipboard?.writeText(text).then(() => toast('Copied', code)).catch(() => toast('Your invite code', code));
      break;
    }
    case 'new-invite':
      if (!confirm('Make a new code? The old one will stop working.')) break;
      backend.newInviteCode().then((code) => { store.state.family.inviteCode = code; render(); toast('New invite code', code); })
        .catch((e) => toast('Couldn’t make a new code', e.message));
      break;

    // ----- Settings and account -----
    case 'edit-account':
      textSheet({ title: 'Your name', form: 'account', label: 'Name', value: store.state.user?.name || me().name });
      break;
    case 'change-password':
      textSheet({
        title: store.state.user.provider === 'email' ? 'Change password' : 'Add a password', sub: 'At least 8 characters. Other phones signed in as you are signed out.', form: 'password', label: 'New password', type: 'password', button: 'Save it',
        before: !isDemo() && store.state.user.provider === 'email' ? '<div class="field"><label for="tsCurrent">Current password</label><input id="tsCurrent" name="current" type="password" autocomplete="current-password" required></div>' : '',
      });
      break;
    case 'sign-out':
      (async () => {
        await backend.disablePush?.().catch(() => {});
        if (await backend.signOut() === false) {
          if (!confirm('Some changes haven’t been sent yet because there’s no signal. Sign out and lose them?')) return;
          await backend.signOut({ force: true });
        }
        location.reload();
      })().catch((e) => toast('Couldn’t sign out', e.message));
      break;
    case 'leave-family':
      if (!confirm(`Leave ${store.state.family.name}? You can join again with the invite code.`)) break;
      backend.leaveFamily().then(() => location.reload()).catch((e) => toast('Couldn’t leave', e.message));
      break;
    case 'delete-account':
      if (!confirm('Delete your account for good? Your login, private memories and assistant chats are removed. Shared family things stay.')) break;
      if (prompt('Type DELETE to confirm') !== 'DELETE') break;
      backend.deleteAccount().then(() => location.reload()).catch((e) => toast('Couldn’t delete the account', e.message));
      break;
    case 'remove-key':
      ownKey.set('');
      render(); toast('Key removed from this device');
      break;
    case 'test-ai':
      toast('Testing…');
      testAI().then((r) => toast('The AI is working', `It said: “${r}”`)).catch((e) => toast('The AI didn’t answer', e.message));
      break;
    case 'export': {
      const s = store.state;
      const data = { exported: new Date().toISOString(), family: s.family, people: s.people, events: s.events, relays: s.relays, memories: s.memories, items: s.items, chat: s.chat };
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      a.download = `family-os-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      break;
    }
  }
}

function onSubmit(ev) {
  const form = ev.target.closest('[data-form]');
  if (!form) return;
  ev.preventDefault();
  const kind = form.dataset.form;
  if (kind === 'settle') {
    const typed = form.elements.value.value.trim();
    if (typed && toAsk[0]) settle({ text: withAnswer(toAsk[0], typed) });
    return;
  }
  if (homeSubmit(form, kind) || routineSubmit(form, kind) || giftSubmit(form, kind) || careSubmit(form, kind) || firstDaySubmit(form, kind)) return;

  if (kind === 'reply') {
    const val = form.reply.value.trim();
    if (!val) return;
    const r = store.state.relays.find((x) => x.id === form.dataset.id);
    snapshot(); const did = answer(form.dataset.id, val); render();
    toast(`Sent to ${nameOf(r.from)}`, did || `“${val}”`, { undo: true });
  }

  if (kind === 'event') { saveEvent(form); return; }

  if (kind === 'email') {
    emailPreview(form.elements.email.value);
  }

  if (kind === 'person') {
    const name = form.name.value.trim();
    if (!name) return;
    const toMin = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
    const starts = [...form.querySelectorAll('[name=ts]')].map((x) => x.value);
    const ends = [...form.querySelectorAll('[name=te]')].map((x) => x.value);
    // Midnight at the end of a window means the end of the day.
    const goodTimes = starts.map((s, i) => [toMin(s), toMin(ends[i]) || (ends[i] ? 1440 : NaN)]).filter(([a, b]) => !isNaN(a) && !isNaN(b));
    if (goodTimes.some(([a, b]) => b <= a)) { toast('Check the good times', 'Each one has to end after it starts, and by midnight.'); return; }
    snapshot();
    if (form.dataset.id) {
      const p = store.person(form.dataset.id);
      if (!p) { forceCloseSheet(); toast('They’ve gone', 'Someone else took them off the list.'); return; }
      Object.assign(p, onlyTouched(form, { name, role: form.role.value, note: form.note.value.trim(), birthday: form.birthday.value, independent: form.independent.checked }));
      if (form.colour.value !== form.dataset.colour) p.colour = form.colour.value;
      if (JSON.stringify(goodTimes) !== form.dataset.times) p.goodTimes = goodTimes;
    } else {
      const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
      let pid = base; let n = 2;
      while (store.person(pid)) pid = base + n++;
      store.state.people.push({ id: pid, name, aliases: [], colour: form.colour.value, role: form.role.value, goodTimes, note: form.note.value.trim(), birthday: form.birthday.value, independent: form.independent.checked });
    }
    store.save(); forceCloseSheet(); render(); toast('Saved', '', { undo: true });
  }

  onSubmitMore(form, kind);
}

function onSubmitMore(form, kind) {
  const s = store.state;
  if (kind === 'memory') {
    const text = form.text.value.trim();
    if (!text) return;
    s.memories.push({ id: uid(), about: form.about.value, text, private: form.private.checked, ownerUser: s.user?.id, ownerPerson: s.myPersonId, source: 'user', created: now() });
    store.save(); render();
    toast(form.private.checked ? 'Saved, just for you' : 'Saved to the family memory');
  }
  if (kind === 'family-name') {
    s.family.name = form.value.value.trim() || s.family.name;
    store.save(); forceCloseSheet(); render(); toast('Renamed');
  }
  if (kind === 'account') {
    const name = form.value.value.trim();
    if (!name) return;
    backend.updateAccount({ name }).then(() => { s.user.name = name; forceCloseSheet(); render(); toast('Saved'); })
      .catch((e) => toast('Couldn’t save', e.message));
  }
  if (kind === 'password') {
    backend.updatePassword(form.value.value, form.current?.value).then(() => { forceCloseSheet(); toast('Password changed'); })
      .catch((e) => toast('Couldn’t change it', e.message));
  }
  if (kind === 'key') {
    const key = form.key.value.trim();
    if (!key) return;
    if (!/^sk-or-/.test(key)) { toast('That doesn’t look like an OpenRouter key', 'They start with sk-or-'); return; }
    ownKey.set(key);
    render();
    toast('Key saved on this device', 'Testing it now…');
    testAI().then(() => toast('The AI is working', 'Try the Ask tab.')).catch((e) => toast('The key was saved, but the AI didn’t answer', e.message));
  }
  if (kind === 'server-key') {
    const key = form.key.value.trim();
    if (!key) return;
    toast('Checking the key…');
    saveServerKey(key).then(() => { render(); return testAI(); })
      .then(() => toast('AI is on for the whole family', 'Try the Ask tab.')).catch((e) => toast('Something’s not right yet', e.message));
    return;
  }
  if (kind === 'model') {
    const m = form.model.value.trim();
    if (m && m !== FREE_ROUTER && !m.endsWith(':free')) {
      toast('Only free models', 'Pick one ending in :free, or leave it empty. Paid models cost money, so they need your OK first.');
      return;
    }
    s.prefs.aiModel = m;
    store.save(); render(); toast('Saved');
  }
}

function onPrefChange(ev) {
  const el = ev.target.closest('[data-pref]');
  if (!el) return;
  const key = el.dataset.pref;
  const s = store.state;
  s.prefs[key] = el.type === 'checkbox' ? el.checked : (key === 'rundownHour' ? +el.value : el.value);
  if (key === 'theme') applyTheme(s.prefs.theme);
  store.save();
  if (key === 'aiRundown' && el.checked && aiMode() === 'demo') toast('AI isn’t on yet', 'Add an OpenRouter key below first.');
  render();
}

// ---------- Start ----------
function route() {
  const [h, sub] = location.hash.replace('#', '').split('&');
  ui.tab = TABS.some((t) => t.id === h) || PAGES.includes(h) ? h : 'today';
  if (ui.tab === 'home' && sub) ui.homeTab = sub;
  if (ui.tab === 'calendar') {
    // A link to one day, like a clash next week. Coming back later shows the week again.
    if (/^\d{4}-\d\d-\d\d$/.test(sub || '')) { ui.calDay = fromInputs(sub); ui.calWeekStart = mondayOf(ui.calDay); ui.calFilter = 'all'; ui.calLinked = true; }
    else if (ui.calLinked) { ui.calDay = null; ui.calWeekStart = null; ui.calLinked = false; }
  }
  render();
  if (ui.tab !== 'ask') window.scrollTo(0, 0);
}

// Redrawing the screen would throw away what they're typing, or a reply they've half written.
const isTyping = () => !$('#sheet').hidden || !!document.activeElement?.matches('#view input:not([type=checkbox]), #view textarea, #view select')
  || [...document.querySelectorAll('#view input:not([type=checkbox]), #view textarea')].some((x) => x.value !== x.defaultValue);
// So it waits, and catches up as soon as they've finished.
function draw(opts) {
  if (!running) return;
  if (isTyping()) ui.stale = true; else render(opts);
}
const catchUp = () => { if (ui.stale) draw(); };

let booting = false;
let running = false;

async function boot() {
  if (booting || running) return;
  booting = true;
  try {
    let user = await backend.getUser();
    // ?demo opens straight into the made-up family, no typing (used by the showcase page).
    const params = new URLSearchParams(location.search);
    if (params.has('demo') && isDemo()) user = await startDemo(user, params.get('as'));
    if (!user) { showSignIn(backend, { mode: inviteFromLink() ? 'signup' : 'signin', onSignedIn: () => { booting = false; boot(); } }); return; }
    showLoading();
    const loaded = await backend.loadFamily();
    const again = () => { booting = false; boot(); };
    if (!loaded?.family) { showFamilySetup(backend, user, { onReady: again }); return; }
    if (!loaded.personId || !loaded.people.some((p) => p.id === loaded.personId)) { showPickPerson(backend, loaded, { onReady: again }); return; }

    store.setLoaded(loaded);
    applyTheme(store.state.prefs.theme);
    hideAuth();
    running = true;
    setTimeout(openShared, 0);
    tick();
    route();

    if (!isDemo()) {
      ui.net = { online: !loaded.offline, pending: false };
      checkServerAI().then((on) => { if (on) render(); });
      if (canPush()) backend.renewPush().then((on) => { ui.push = on ? 'on' : 'off'; draw(); }).catch(() => { ui.push = 'off'; draw(); });
    }
    backend.onStatus?.((net) => {
      const changed = net.online !== ui.net.online || (net.pending !== ui.net.pending && (!net.online || ui.tab === 'settings'));
      ui.net = net;
      if (net.refused) toast('A change couldn’t be saved', 'Family OS put it back how it was.');
      if (changed) draw();
    });
    backend.subscribe((fresh) => {
      if (!fresh?.family) return;
      rebaseUndo(store.state, { ...store.state, ...fresh });
      store.applyRemote(fresh);
      tick();
      draw();
    }, store.state);

    // Keep the world moving while the app is open.
    setInterval(() => { draw({ quiet: !tick() }); notifyNew(); }, 30e3);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !store.state?.meId) return;
      // Phones freeze apps in the background, so catch up before showing anything old.
      draw({ quiet: true });
      if (backend.refresh) backend.refresh().then(() => draw({ quiet: !tick() }));
      else { tick(); render(); notifyNew(); }
    });
  } catch (e) {
    console.error(e);
    showLoading(`Something went wrong: ${e.message}`, { retry: true });
  } finally {
    booting = false;
  }
}

async function startDemo(user, as) {
  if (!user) user = await backend.signInGuest();
  let loaded = await backend.loadFamily();
  if (!loaded?.family) {
    await backend.createFamily({ name: 'The Demo Family', seedDemo: true, now: Date.now() });
    loaded = await backend.loadFamily();
  }
  const want = loaded.people.some((p) => p.id === as) ? as : 'mum';
  if (!loaded.personId) await backend.claimPerson(want);
  else if (as && as !== loaded.personId && loaded.people.some((p) => p.id === as)) await backend.claimPerson(as);
  history.replaceState(null, '', `${location.pathname}${hasOnline ? '?demo' : ''}${location.hash}`);
  return user;
}

// Keyboard: "/" or Ctrl/Cmd+K jumps to the box; 1 to 5 switch sections.
function onKey(e) {
  if (!running) return;
  const typing = document.activeElement?.matches('input, textarea, select');
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
    e.preventDefault();
    $('#composerInput').focus();
    return;
  }
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-5]$/.test(e.key) && $('#sheet').hidden) {
    location.hash = TABS[+e.key - 1].id;
  }
}

async function start() {
  document.addEventListener('click', onClick);
  document.addEventListener('submit', onSubmit);
  // Redrawing mustn't shut what they've just opened.
  document.addEventListener('toggle', (ev) => { const k = ev.target.dataset?.fold; if (k && ev.target.isConnected) ui.folds[k] = ev.target.open; }, true);
  document.addEventListener('change', onPrefChange);
  document.addEventListener('change', (ev) => { if (ev.target.id === 'letterFile') letterFiles(ev.target); });
  $('#scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  window.addEventListener('hashchange', () => { if (running) route(); });
  setupComposer();
  onSheetClosed(catchUp);
  document.addEventListener('focusout', () => setTimeout(catchUp, 400));
  initHome({ render });
  initLifts(render);
  initAhead({ render, openEvent: (id, at) => eventSheet(id, at) });
  initRoutines({ render });
  initGifts({ render });
  initQuick({ render: () => draw(), openLetter: (x) => { emailSheet(x.text); emailPreview(x.text, x); } });
  initMuse({ render: () => draw() });
  initCare({ render: () => draw() });
  initFirstDay({ render });
  document.addEventListener('keydown', onKey);
  if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');

  showLoading('Opening Family OS…');
  const join = location.hash.match(/^#join=([\w-]{4,40})(?:&as=([^&]{1,60}))?/);
  if (join) {
    sessionStorage.setItem('familyos.join', join[1].toUpperCase());
    // The link may say who it was sent to. They still get asked.
    if (join[2]) sessionStorage.setItem('familyos.joinAs', join[2]); else sessionStorage.removeItem('familyos.joinAs');
    history.replaceState(null, '', location.pathname + location.search);
  }
  // Android's Share menu opens the app with what was shared in the address.
  const shared = new URLSearchParams(location.search).getAll('shared').filter(Boolean).join('\n').slice(0, 15000);
  if (shared) { sessionStorage.setItem('familyos.shared', shared); history.replaceState(null, '', `${location.pathname}#today`); }
  try {
    backend = await pickBackend({ demo: new URLSearchParams(location.search).has('demo') });
  } catch (e) {
    console.error(e);
    showLoading('Couldn’t open Family OS. Check your signal.', { retry: true });
    return;
  }
  store.init(backend);
  backend.onAuthChange((event) => {
    if (event === 'SIGNED_OUT' && running) location.reload();
    else if (!running && isDemo()) boot();
    // Signing in with a password carries on by itself; coming back from Google needs this.
    else if (!running && event === 'SIGNED_IN' && !$('#authForm')) boot();
  });
  await boot();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
