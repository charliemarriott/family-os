// Family OS: the screens and buttons.

import { store, PERSON_COLOURS, uid, demoData } from './store.js';
import { interpret, parseEmail, startOfDay } from './parser.js';
import {
  now, tick, fmtTime, fmtDay, fmtDate, fmtAgo, fmtIn, eventWhen, nameOf, isFor, eventsFor, whoLabel,
  createRelay, sendNow, answer, snooze, relayForRecipient, relayForSender, relayStatus, nudgesFor, rundownFor,
} from './brain.js';
import { $, esc, I, avatar, openSheet, closeSheet, forceCloseSheet, toast, markUndo, takeUndo, applyTheme } from './ui.js';
import { pickBackend } from './backend/index.js';
import { showSignIn, showFamilySetup, showPickPerson, showLoading, hideAuth } from './auth.js';
import { ask, aiMode, aiModeLabel, ownKey, testAI, aiRundown, FREE_ROUTER } from './ai.js';
import {
  initHome, renderHome, renderKitchen, startKitchenClock, todayExtras, homeNudges, homeRundownLines,
  parseHome, applyHome, homeClick, homeSubmit, weatherPlace,
} from './home.js';

const DAY = 864e5;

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
};

let backend = null;

function snapshot() {
  markUndo(store.snapshot());
}

const isDemo = () => !!backend?.isDemo;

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

function addDays(ms, n) {
  const d = new Date(ms);
  d.setDate(d.getDate() + n);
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
  const extra = homeRundownLines(id, t);
  return { ...rd, lines: [...(extra[0]?.startsWith('Weather') ? [extra.shift()] : []), ...rd.lines, ...extra] };
}

function render() {
  if (!store.state?.meId) return;
  renderNav();
  $('#pageTitle').textContent = TITLES[ui.tab];
  const subs = {
    today: fmtDate(now()),
    ask: aiModeLabel(),
    family: store.state.family?.name || '',
    settings: 'Your account, preferences and this phone',
    memory: 'Things Family OS remembers',
    home: 'Shopping, meals, chores and countdowns',
  };
  $('#pageSub').textContent = subs[ui.tab] || '';
  document.body.dataset.tab = ui.tab;
  $('#composerInput').placeholder = ui.tab === 'ask' ? 'Ask Family OS anything…' : 'Tell Family OS…';
  const view = $('#view');
  const screens = { today: renderToday, calendar: renderCalendar, messages: renderMessages, home: () => renderHome(ui), ask: renderAsk, family: renderFamily, settings: renderSettings, memory: renderMemory, kitchen: renderKitchen };
  view.innerHTML = (ui.tab === 'kitchen' ? '' : viewAsBanner()) + screens[ui.tab]();
  if (ui.tab === 'kitchen') startKitchenClock();
  if (ui.tab === 'ask') requestAnimationFrame(() => window.scrollTo(0, document.body.scrollHeight));
  if (ui.tab === 'today') maybeAutoRundown();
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
      ${t.id === 'messages' && count ? `<span class="badge">${count}</span>` : ''}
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
    : n.chore ? `<button class="btn sm act" data-action="chore-toggle" data-id="${n.chore}">${I.check}Done</button>` : '';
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
  const nudges = [...nudgesFor(id, t), ...homeNudges(id, t)].sort((a, b) => (a.tone === 'now' ? 0 : 1) - (b.tone === 'now' ? 0 : 1));
  const forMe = waitingForMe().filter((r) => r.kind !== 'remind');
  const todays = eventsFor(id, startOfDay(t), startOfDay(t) + DAY);

  return `
  <div class="today-grid">
    <div>
      <article class="card rundown">
        <div class="eyebrow">Your rundown</div>
        <h2>${esc(rd.greeting)}</h2>
        ${aiText ? `<p>${esc(aiText)}</p>` : rd.lines.map((l) => `<p>${esc(l)}</p>`).join('')}
        <div class="row">
          <button class="btn sm" data-action="speak">${I.speak}Read it to me</button>
          ${aiMode() !== 'demo' ? `<button class="btn sm" data-action="ai-rundown" ${ui.aiRundownBusy ? 'disabled' : ''}>${I.ask}${ui.aiRundownBusy ? 'Writing…' : aiText ? 'Rewrite' : 'Write it with AI'}</button>` : ''}
        </div>
      </article>

      ${forMe.length ? `
      <div class="section"><h2>For you</h2><a class="link" href="#messages">All messages</a></div>
      <div class="msgs">${forMe.map(msgToMeHTML).join('')}</div>` : ''}

      <div class="section"><h2>Today</h2><a class="link" href="#calendar">Calendar</a></div>
      ${todays.length ? todays.map((e) => eventHTML(e, t)).join('') : '<div class="card empty">Nothing on today. Enjoy it.</div>'}
    </div>

    <div>
      <div class="section"><h2>At a glance</h2></div>
      ${todayExtras()}
      <div class="section"><h2>Coming up</h2></div>
      <div class="nudges">
        ${nudges.length ? nudges.slice(0, 8).map(nudgeHTML).join('') : '<div class="card empty">All clear. Nothing needs you right now.</div>'}
      </div>
      <p class="hint">Just type or say things in the box below, for example <code>Monty swimming Saturday 10am</code>, <code>ask Mum about my black tie</code>, <code>remind Harry to take the bins out tonight</code> or ask a question like <code>what’s on tomorrow?</code></p>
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
      <button class="btn sm" data-action="ics-import">${I.share}Import .ics</button>
      <button class="btn sm" data-action="ics-export">${I.calendar}Export to my calendar</button>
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


// ---------- Ask (the assistant) ----------
const SUGGESTIONS = [
  'What’s on tomorrow?',
  'What’s everyone doing this weekend?',
  'When is Harry’s dentist?',
  'Remember that Monty’s school shoes are size 13',
  'Ask Mum if I can borrow the car on Friday',
];

function renderAsk() {
  const chat = store.state.chat;
  const mode = aiMode();
  const intro = `<div class="card ask-intro">
      <div class="eyebrow">${I.ask} Your family assistant</div>
      <p>Ask about anyone’s plans, add things, pass messages on, or tell me things to remember. I can see the family calendar, messages and memory.</p>
      ${mode === 'demo' ? `<p class="hint" style="margin:0">Running on simple built-in rules for now. <a class="link" href="#settings">Switch on real AI</a></p>` : ''}
    </div>`;
  const bubbles = chat.slice(-60).map((m) => `
    <div class="bubble ${m.role}">
      <div class="bubble-text">${esc(m.text).replace(/\n/g, '<br>')}</div>
      ${m.actions?.length ? `<ul class="did">${m.actions.map((a) => `<li>${I.check}<span>${esc(a)}</span></li>`).join('')}</ul>` : ''}
      <time>${esc(fmtAgo(m.at))}</time>
    </div>`).join('');
  return `
    ${intro}
    <div class="chat">${bubbles}
      ${ui.askBusy ? '<div class="bubble assistant thinking"><span></span><span></span><span></span></div>' : ''}
    </div>
    ${chat.length && !ui.askBusy ? '' : `<div class="chips wrap">${SUGGESTIONS.map((s) => `<button class="chip" data-action="ask-suggest" data-text="${esc(s)}">${esc(s)}</button>`).join('')}</div>`}
    ${chat.length ? '<div class="row" style="margin-top:6px"><button class="btn sm ghost" data-action="clear-chat">Clear this conversation</button></div>' : ''}`;
}

async function runAsk(text) {
  if (ui.askBusy) return;
  ui.askBusy = true;
  if (location.hash !== '#ask') location.hash = '#ask';
  else render();
  try {
    const { reply, undo } = await ask(text);
    if (undo) {
      markUndo(undo);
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
    <p class="hint" style="margin-top:0">Family OS uses these to give better answers and nudges: sizes, routines, allergies, where things live. Shared ones help the whole family. Private ones are only ever shown to you.</p>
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
          <p>${esc(m.text)}</p>
          <div class="row end"><button class="icon-btn" data-action="mem-delete" data-id="${m.id}" aria-label="Forget this">${I.trash}</button></div>
        </article>`).join('') : '<div class="card empty">Nothing saved yet. Add something above, or tell the assistant “remember that…”.</div>'}
    </div>`;
}

// ---------- Family ----------
function renderFamily() {
  const s = store.state;
  return `
    <div class="section"><h2>${esc(s.family.name)}</h2><button class="link" data-action="edit-family-name">Rename</button></div>
    <div class="card invite">
      <div><div class="eyebrow">Invite code</div><div class="code">${esc(s.family.inviteCode || '')}</div>
      <p class="hint" style="margin:4px 0 0">${isDemo() ? 'In demo mode this only works in this browser. Once online, family members sign up and type this code to join.' : 'Send this to family members. They create an account, then type it to join.'}</p></div>
      <div class="row"><button class="btn sm" data-action="copy-invite">${I.copy}Copy</button><button class="btn sm ghost" data-action="new-invite">New code</button></div>
    </div>

    <div class="section"><h2>The family</h2><button class="link" data-action="add-person">Add someone</button></div>
    <div class="card list">
      ${s.people.map((x) => `
        <button class="list-item" data-action="edit-person" data-id="${x.id}">${avatar(x.id)}
          <span class="tx"><b>${esc(x.name)}${x.id === s.myPersonId ? ' (you)' : ''}</b><span>${x.userId ? 'Has an account' : 'No account yet'} · Good times: ${esc(timesText(x))}</span></span><span class="chev">${I.right}</span>
        </button>`).join('')}
    </div>
    <p class="hint">“Good times” are when Family OS is allowed to bring up messages and reminders, so it never interrupts at a bad moment. It also skips anything in that person’s calendar.</p>

    <a class="card list-item link-card" href="#memory">${I.memory}<span class="tx"><b>Memory</b><span>${s.memories.length} things Family OS remembers about the family</span></span><span class="chev">${I.right}</span></a>
    <a class="card list-item link-card" href="#settings">${I.settings}<span class="tx"><b>Settings</b><span>Account, preferences, AI and this phone</span></span><span class="chev">${I.right}</span></a>`;
}

// ---------- Settings ----------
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
  const notif = 'Notification' in window ? Notification.permission : 'unsupported';
  const offset = s.device.clockOffset || 0;
  const provider = { google: 'Google', email: 'Email and password', guest: 'Guest (demo)' }[u.provider] || u.provider;
  const hours = [5, 6, 7, 8, 9];

  return `
    <div class="section"><h2>Account</h2></div>
    <div class="card list">
      <div class="list-item profile">${avatar(p.id, 'lg')}<span class="tx"><b>${esc(u.name || p.name)}</b><span>${esc(u.email || '')}</span><span>Signed in with ${esc(provider)}</span></span></div>
      <button class="list-item" data-action="edit-account">${I.user}<span class="tx"><b>Your name</b><span>${esc(u.name || 'Not set')}</span></span><span class="chev">${I.right}</span></button>
      ${u.provider === 'email' ? `<button class="list-item" data-action="change-password">${I.lock}<span class="tx"><b>Change password</b><span>At least 8 characters</span></span><span class="chev">${I.right}</span></button>` : ''}
      <button class="list-item" data-action="sign-out">${I.out}<span class="tx"><b>Sign out</b><span>Your data stays saved</span></span></button>
    </div>

    <div class="section"><h2>Your profile in the family</h2></div>
    <div class="card list">
      <button class="list-item" data-action="edit-person" data-id="${p.id}">${avatar(p.id)}<span class="tx"><b>${esc(p.name)}</b><span>${p.role === 'parent' ? 'Parent' : 'Son, daughter or someone else'} · Good times: ${esc(timesText(p))}</span></span><span class="chev">${I.right}</span></button>
      <a class="list-item" href="#memory">${I.memory}<span class="tx"><b>Your memory</b><span>${s.memories.filter((m) => m.about === p.id || (m.private && m.ownerPerson === p.id)).length} things saved about or for you</span></span><span class="chev">${I.right}</span></a>
    </div>

    <div class="section"><h2>Preferences</h2></div>
    <div class="card list">
      <label class="list-item"><span class="tx"><b>Morning rundown</b><span>When your day’s summary is ready</span></span>
        <select data-pref="rundownHour">${hours.map((h) => `<option value="${h}" ${+prefs.rundownHour === h ? 'selected' : ''}>${h}am</option>`).join('')}</select></label>
      <label class="list-item"><span class="tx"><b>Appearance</b><span>Light, dark or match the phone</span></span>
        <select data-pref="theme">${[['system', 'Match phone'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) => `<option value="${v}" ${prefs.theme === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${toggle('composerAI', 'Send questions to the assistant', 'Typing “what’s on tomorrow?” in the box opens Ask')}
      ${toggle('aiRundown', 'AI-written rundown', mode === 'demo' ? 'Needs AI switched on below' : 'A warmer morning summary, written by the AI each day')}
    </div>

    <div class="section"><h2>AI assistant</h2></div>
    <div class="card note">
      <p style="margin-top:0"><b>${esc(aiModeLabel(mode))}.</b></p>
      ${mode === 'server' ? `<p>Uses free models through OpenRouter. Your key is kept on the server, never in the app.</p>` : ''}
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
    </div>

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

    <div class="section"><h2>Connection</h2></div>
    <div class="card note">
      <p style="margin-top:0">${I.cloud} <b>${esc(backend.label)}.</b></p>
      ${backend.isDemo
        ? '<p>Each browser has its own copy, so the family can’t share yet. Switching on the online database (free) gives real accounts, Google sign-in and one shared calendar on every phone. The setup guide is in the project, in docs/SETUP.md.</p>'
        : '<p>Changes save straight away and show up on everyone’s phone.</p>'}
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
      <button class="list-item" data-action="ics-import">${I.share}<span class="tx"><b>Import a calendar</b><span>School terms, clubs or work, from a .ics file</span></span><span class="chev">${I.right}</span></button>
      <button class="list-item" data-action="ics-export">${I.calendar}<span class="tx"><b>Export the family calendar</b><span>Add it to Apple, Google or Outlook calendar</span></span><span class="chev">${I.right}</span></button>
      <a class="list-item" href="#kitchen">${I.screen}<span class="tx"><b>Kitchen display</b><span>Full-screen view for a tablet</span></span><span class="chev">${I.right}</span></a>
    </div>

    <div class="section"><h2>Your data</h2></div>
    <div class="card list">
      <button class="list-item" data-action="export">${I.share}<span class="tx"><b>Download a copy</b><span>Everything you can see, as a file</span></span></button>
      ${backend.isDemo ? `<button class="list-item" data-action="reset">${I.today}<span class="tx"><b>Reset demo data</b><span>Back to the made-up week</span></span></button>` : ''}
      <button class="list-item" data-action="leave-family">${I.out}<span class="tx"><b>Leave ${esc(s.family.name)}</b><span>You can rejoin with the invite code</span></span></button>
      <button class="list-item danger-text" data-action="delete-account">${I.trash}<span class="tx"><b>Delete my account</b><span>Removes your login, private memories and chats</span></span></button>
    </div>
    <p class="hint center">Family OS ${backend.isDemo ? 'demo' : ''} · made for the family</p>`;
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

function textSheet({ title, sub = '', form, label, value = '', type = 'text', button = 'Save' }) {
  openSheet(`
    <h2>${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : ''}
    <form data-form="${form}">
      <div class="field"><label for="tsInput">${esc(label)}</label><input id="tsInput" name="value" type="${type}" value="${esc(value)}" required ${type === 'password' ? 'minlength="8" autocomplete="new-password"' : ''}></div>
      <div class="row end"><button type="button" class="btn ghost" data-action="close">Cancel</button><button class="btn primary" type="submit">${esc(button)}</button></div>
    </form>`);
}

// ---------- Sheets (pop-up panels) ----------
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
      <div class="field"><label for="pNote">About them</label><input id="pNote" name="note" value="${esc(p.note || '')}" placeholder="e.g. Youngest, at primary school" autocomplete="off">
        <p class="hint" style="margin:0">Helps the assistant understand the family.</p></div>
      <div class="field"><label for="pBday">Birthday</label><input id="pBday" name="birthday" type="date" value="${esc(p.birthday || '')}"></div>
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


// ---------- The text box ----------
function handleInput(text, source = 'text') {
  const t = now();
  const ctx = { people: store.state.people, meId: store.state.meId, now: t };
  const home = parseHome(text, t);
  if (home) {
    const [main, sub] = applyHome(home);
    toast(main, sub, { undo: true });
    return true;
  }
  const r = interpret(text, ctx);
  snapshot();

  // Questions and "remember that..." go to the assistant; everything the
  // simple rules understand (events, messages, to-dos) is handled instantly.
  const question = /\?\s*$/.test(text) || /^(what|when|who|where|whats|what’s|what's|is|are|does|do|has|have|am|how|any|should)\b/i.test(text.trim());
  const memory = /^(please\s+)?(remember|note)\s+that\b/i.test(text.trim());
  const relayed = r.type === 'relay' && !r.self;
  if (store.state.prefs.composerAI !== false && !relayed && (question || memory)) {
    runAsk(text);
    return true;
  }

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

  if (store.state.prefs.composerAI !== false) { runAsk(text); return true; }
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
  // Buttons inside a tappable card shouldn't also follow the card's link.
  if (el.tagName === 'BUTTON' && el.closest('a[href]')) ev.preventDefault();
  if (homeClick(a, el, id, ui)) return;

  switch (a) {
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
      if (id === store.state.myPersonId) { toast('That’s you', 'To leave the family, use Settings.'); break; }
      if (store.person(id)?.userId) { toast(`${nameOf(id)} has an account`, 'They need to leave the family themselves first.'); break; }
      if (!confirm(`Remove ${nameOf(id)} from Family OS? Their messages will go too.`)) break;
      snapshot();
      store.state.people = store.state.people.filter((p) => p.id !== id);
      store.state.relays = store.state.relays.filter((r) => r.to !== id && r.from !== id);
      store.state.events = store.state.events
        .map((e) => ({ ...e, people: e.people.filter((p) => p !== id) }))
        .filter((e) => e.people.length);
      if (store.state.meId === id) store.state.meId = store.state.myPersonId;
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
    case 'clear-chat':
      if (!confirm('Clear your conversation with the assistant? Anything it added or remembered stays.')) break;
      store.state.chat = [];
      backend.clearChat?.();
      store.save(); render();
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
      const text = `Join our family on Family OS: ${location.origin + location.pathname} and use the code ${code}`;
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
      textSheet({ title: 'Change password', sub: 'At least 8 characters.', form: 'password', label: 'New password', type: 'password', button: 'Change it' });
      break;
    case 'sign-out':
      backend.signOut().then(() => location.reload());
      break;
    case 'leave-family':
      if (!confirm(`Leave ${store.state.family.name}? You can join again with the invite code.`)) break;
      backend.leaveFamily().then(() => location.reload());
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
  if (homeSubmit(form, kind)) return;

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
      Object.assign(p, { name, colour: form.colour.value, role: form.role.value, goodTimes, note: form.note.value.trim(), birthday: form.birthday.value });
    } else {
      const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
      let pid = base; let n = 2;
      while (store.person(pid)) pid = base + n++;
      store.state.people.push({ id: pid, name, aliases: [], colour: form.colour.value, role: form.role.value, goodTimes, note: form.note.value.trim(), birthday: form.birthday.value });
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
    backend.updatePassword(form.value.value).then(() => { forceCloseSheet(); toast('Password changed'); })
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
  render();
  if (ui.tab !== 'ask') window.scrollTo(0, 0);
}

let booting = false;
let running = false;

async function boot() {
  if (booting || running) return;
  booting = true;
  try {
    let user = await backend.getUser();
    // ?demo opens straight into the made-up family, no typing (used by the showcase page).
    const params = new URLSearchParams(location.search);
    if (params.has('demo') && backend.isDemo) user = await startDemo(user, params.get('as'));
    if (!user) { showSignIn(backend, { onSignedIn: () => { booting = false; boot(); } }); return; }
    showLoading();
    const loaded = await backend.loadFamily();
    const again = () => { booting = false; boot(); };
    if (!loaded?.family) { showFamilySetup(backend, user, { onReady: again }); return; }
    if (!loaded.personId || !loaded.people.some((p) => p.id === loaded.personId)) { showPickPerson(backend, loaded, { onReady: again }); return; }

    store.setLoaded(loaded);
    applyTheme(store.state.prefs.theme);
    hideAuth();
    running = true;
    tick();
    route();

    backend.subscribe((fresh) => {
      if (!fresh?.family) return;
      store.applyRemote(fresh);
      tick();
      if (!$('#sheet').hidden || document.activeElement?.matches('input, textarea, select')) return;
      render();
    });

    // Keep the world moving while the app is open.
    setInterval(() => { if (tick()) render(); notifyNew(); }, 30e3);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && store.state?.meId) { tick(); render(); notifyNew(); }
    });
  } catch (e) {
    console.error(e);
    showLoading(`Something went wrong: ${e.message}. Try reloading.`);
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
  history.replaceState(null, '', location.pathname + location.hash);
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
  document.addEventListener('change', onPrefChange);
  $('#scrim').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  window.addEventListener('hashchange', () => { if (running) route(); });
  setupComposer();
  initHome({ render });
  document.addEventListener('keydown', onKey);
  if (new URLSearchParams(location.search).has('embed')) document.body.classList.add('embed');

  showLoading('Opening Family OS…');
  backend = await pickBackend();
  store.init(backend);
  backend.onAuthChange((event) => {
    if (event === 'SIGNED_OUT' && running) location.reload();
    else if (!running) boot();
  });
  await boot();

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

start();
