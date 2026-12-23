// The showcase page: the live phone demo, the "try the brain" playground and
// the good-moments timeline. Uses the app's own parser so it behaves the same.

import { startOfDay } from './parser.js';
import { understand } from './understand.js';
import { demoPeople } from './store.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const people = demoPeople();
const nameOf = (id) => (id === 'all' ? 'Everyone' : people.find((p) => p.id === id)?.name || id);
const colourOf = (id) => people.find((p) => p.id === id)?.colour || '#2F5D50';

// ---------- Reveal on scroll ----------
const io = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
}, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
$$('.reveal').forEach((el, i) => { el.style.setProperty('--d', `${(i % 4) * 70}ms`); io.observe(el); });

// Shrink the nav once you scroll.
const nav = $('.nav');
addEventListener('scroll', () => nav.classList.toggle('scrolled', scrollY > 20), { passive: true });

// ---------- The live phone ----------
const frame = $('#demo');
let viewing = 'mum';

function goTo(hash) {
  try {
    frame.contentWindow.location.hash = hash;
  } catch {
    frame.src = `app.html?demo&embed&as=${viewing}#${hash}`;
  }
  frame.closest('.device-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

$$('[data-go]').forEach((b) => b.addEventListener('click', () => goTo(b.dataset.go)));

$$('.who button').forEach((b) => b.addEventListener('click', () => {
  viewing = b.dataset.as;
  $$('.who button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  let hash = '#today';
  try { hash = frame.contentWindow.location.hash || '#today'; } catch { /* ignore */ }
  frame.src = `app.html?demo&embed&as=${viewing}${hash}`;
}));

// ---------- Try the brain ----------
const input = $('#pgInput');
const out = $('#pgOut');
const DAY = 864e5;

const fmtTime = (ms) => {
  const d = new Date(ms); let h = d.getHours(); const m = d.getMinutes();
  const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12;
  return m ? `${h}:${String(m).padStart(2, '0')}${ap}` : `${h}${ap}`;
};
const fmtDay = (ms) => {
  const diff = Math.round((startOfDay(ms) - startOfDay(Date.now())) / DAY);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  return new Date(ms).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
};
const chip = (id) => `<span class="pg-who" style="--c:${colourOf(id)}">${esc(nameOf(id))}</span>`;

function explain(text) {
  const now = Date.now();
  if (!text.trim()) return { kind: 'Waiting', rows: [['', 'Type something above.']] };
  const parts = understand(text, { people, meId: 'charlie', now });
  if (parts.length > 1) {
    const each = parts.map((p) => explainOne(p.r, now));
    return { kind: `${parts.length} things at once`, rows: each.map((e) => [e.kind, e.rows.slice(0, 3).map(([, v]) => v).join(' · ')]) };
  }
  return parts.length ? explainOne(parts[0].r, now) : { kind: 'Waiting', rows: [['', 'Type something above.']] };
}

function explainOne(r, now) {
  if (r.type === 'shop') return { kind: 'Shopping list', rows: [['Adds', r.items.map((x) => `<span class="pg-tag">${esc(x)}</span>`).join(' ')], ['Where', 'The shared list, sorted into aisles']] };
  if (r.type === 'meal') return { kind: 'Meal plan', rows: [['Dinner', esc(r.title)], ['When', esc(fmtDay(r.date))]] };
  if (r.type === 'countdown') return { kind: 'Countdown', rows: [['To', esc(r.title)], ['Date', esc(fmtDay(r.date))], ['Days to go', String(Math.round((r.date - startOfDay(now)) / DAY))]] };
  if (r.type === 'shop-off') return { kind: 'Shopping list', rows: [['Ticks off', r.items.map((x) => `<span class="pg-tag">${esc(x)}</span>`).join(' ')]] };
  if (r.type === 'question') return { kind: 'Question', rows: [['Goes to', 'The assistant, which answers from the family’s calendar, lists and memory']] };
  if (r.type === 'memory') return { kind: 'Something to remember', rows: [['Goes to', 'The family’s memory']] };
  if (r.type === 'change') return { kind: 'Calendar change', rows: [[r.op === 'move' ? 'Moves' : 'Takes out', esc(r.about)], ['First', 'Shows you which one, so you can check']] };
  if (r.type === 'unsure') return { kind: 'Asks first', rows: [['Asks', esc(r.question)], ...(r.options.length ? [['Choices', r.options.map((o) => `<span class="pg-tag">${esc(o.label)}</span>`).join(' ')]] : [])] };
  if (r.type === 'event') {
    return { kind: 'Calendar event', rows: [['What', esc(r.title)], ['Who', r.people.map(chip).join(' ')], ['When', `${esc(fmtDay(r.start))}${r.allDay ? ', all day' : `, ${fmtTime(r.start)} to ${fmtTime(r.end)}`}`]] };
  }
  if (r.type === 'relay' && r.self) {
    return { kind: 'To-do', rows: [['For', `${chip('charlie')} (you, in this demo)`], ['Job', esc(r.text.replace(/^to\s+/, ''))], ['Then', 'Nudged at good moments until it’s done']] };
  }
  if (r.type === 'relay') {
    const kind = { ask: 'Question to pass on', remind: 'Reminder', tell: 'Message to pass on' }[r.kind];
    const when = r.notBefore
      ? `Not before ${esc(fmtDay(r.notBefore).toLowerCase())} ${fmtTime(r.notBefore)}, then at their next good moment`
      : r.urgent ? 'Straight away (urgent)' : 'At their next good moment';
    return { kind, rows: [['For', r.to.map(chip).join(' ')], ['Says', esc(r.text)], ['Delivered', when]] };
  }
  return { kind: 'Not sure', rows: [['', 'Try a day, a time, or a name.']] };
}

function showBrain() {
  const { kind, rows } = explain(input.value);
  out.innerHTML = `<div class="pg-kind">${esc(kind)}</div>${rows.map(([k, v]) => `<div class="pg-row"><span>${esc(k)}</span><b>${v}</b></div>`).join('')}`;
}
input.addEventListener('input', showBrain);
$$('.pg-chips button').forEach((b) => b.addEventListener('click', () => { input.value = b.textContent; showBrain(); input.focus(); }));
showBrain();

// Send the sentence into the phone above, as if typed there.
$('#pgSend').addEventListener('click', () => {
  const text = input.value.trim();
  if (!text) return;
  try {
    const doc = frame.contentDocument;
    const box = doc.querySelector('#composerInput');
    const form = doc.querySelector('#composer');
    if (!box || !form) throw new Error('not ready');
    box.value = text;
    form.requestSubmit();
    frame.closest('.device-wrap').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
    location.href = 'app.html?demo';
  }
});

// ---------- Good moments ----------
const slider = $('#moSlider');
const rows = $('#moRows');
const MIN0 = 5 * 60;
const MIN1 = 23 * 60;
const pct = (m) => ((m - MIN0) / (MIN1 - MIN0)) * 100;
const fmtMin = (m) => fmtTime(new Date(2000, 0, 1, Math.floor(m / 60), m % 60).getTime());

function nextMoment(p, sent) {
  const w = [...p.goodTimes].sort((a, b) => a[0] - b[0]);
  for (const [a, b] of w) if (sent < b) return { at: Math.max(sent, a), tomorrow: false };
  return { at: w[0][0], tomorrow: true };
}

function drawMoments() {
  const sent = +slider.value;
  $('#moTime').textContent = fmtMin(sent);
  rows.innerHTML = people.map((p) => {
    const n = nextMoment(p, sent);
    const now = !n.tomorrow && n.at === sent;
    return `<div class="mo-row">
      <span class="mo-name"><i style="background:${p.colour}">${p.name[0]}</i>${esc(p.name)}</span>
      <span class="mo-track">
        ${p.goodTimes.map(([a, b]) => `<span class="mo-win" style="left:${pct(a)}%;width:${pct(b) - pct(a)}%;--c:${p.colour}"></span>`).join('')}
        <span class="mo-sent" style="left:${pct(sent)}%"></span>
        ${n.tomorrow ? '' : `<span class="mo-path" style="left:${pct(sent)}%;width:${pct(n.at) - pct(sent)}%;--c:${p.colour}"></span><span class="mo-dot" style="left:${pct(n.at)}%;--c:${p.colour}"></span>`}
      </span>
      <span class="mo-when">${n.tomorrow ? `Tomorrow ${fmtMin(n.at)}` : now ? 'Right away' : fmtMin(n.at)}</span>
    </div>`;
  }).join('');
}
$('#moTicks').innerHTML = [5, 8, 11, 14, 17, 20, 23].map((h) => `<span style="left:${pct(h * 60)}%">${fmtMin(h * 60)}</span>`).join('');
slider.addEventListener('input', drawMoments);
drawMoments();

// ---------- Count-up numbers ----------
$$('[data-count]').forEach((el) => {
  const target = +el.dataset.count;
  if (!target) return;
  let n = 0;
  const step = () => { n = Math.min(target, n + 1); el.textContent = n; if (n < target) setTimeout(step, 60); };
  el.textContent = '0';
  new IntersectionObserver(([e], o) => { if (e.isIntersecting) { step(); o.disconnect(); } }).observe(el);
});
