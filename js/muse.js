// Connecting someone's own Muse (Meta's assistant) to Family OS. The server side
// is server/mcp.js. Online mode only.

import { store } from './store.js';
import { fmtAgo } from './brain.js';
import { $, esc, I, openSheet, forceCloseSheet, toast } from './ui.js';

let rerender = () => {};
let link = null;  // null until the server has answered
let asked = false;
let key = null;   // only while the set-up steps are open
let again = false; // Muse is already connected and just needs a new key

export function initMuse({ render }) {
  rerender = render;
  // Back from the Muse app with the steps still open: has it worked?
  document.addEventListener('visibilitychange', () => { if (!document.hidden && key && $('#museSteps')) check(); });
}

async function refresh() {
  try { link = await store.backend.assistant(); } catch { asked = false; return; }
  // The page isn't redrawn while a panel is open, so keep the card behind it right.
  const card = $('#museCard');
  if (card) card.outerHTML = museCard(); else rerender();
}

async function check(tapped) {
  await refresh();
  if (!$('#museSteps')) return;
  if (link?.lastUsedAt) { key = null; connectedSheet(); } else if (tapped) toast('Not connected yet', 'Muse hasn’t used your key. Paste it in Muse’s secure box, then try again.');
}

const setUp = () => (again ? `My Family OS token has changed. Ask me for the new one through your secure credentials prompt, never in this chat, and use it for the Family OS connector at ${location.origin}/api/mcp from now on. Then run catch_up to check it works, but don't change anything.`
  : `Create a custom connector called Family OS. It is a remote MCP server using Streamable HTTP at ${location.origin}/api/mcp

It signs in with a bearer token, sent as "Authorization: Bearer <token>". Ask me for the token through your secure credentials prompt, never in this chat.

Then list its tools and run catch_up to check it works, but don't change anything yet. Save it as a skill, and use it whenever I talk about the family, our calendar, shopping, dinners, lifts or passing on a message.`);

const ROUTINE = `Every morning at 7, run catch_up in Family OS and look through my new emails for family dates (school, appointments, clubs, travel) and things that run out, like an MOT or insurance.

Send me one short message with what's on today, what needs sorting, any Family OS messages waiting for me, and anything in my email that isn't in Family OS yet. Ask before you add it. If there's nothing worth saying, don't message me.`;

const TRY = ['What’s on for the family this week?', 'Look through my email for school dates and add them to Family OS', 'When are we all free for dinner out next week?', 'Plan five dinners and put the ingredients on the shopping list', 'Ask who can take the kids to anything that isn’t sorted'];

export function museCard() {
  if (!store.backend?.assistant) return '';
  if (!asked) { asked = true; refresh(); }
  if (!link) return '';
  return `<div id="museCard"><div class="section"><h2>Muse</h2></div>
    <div class="card note">
      ${link.on ? `
        <p style="margin-top:0"><b>${link.lastUsedAt ? `Connected. Last used ${esc(fmtAgo(link.lastUsedAt, Date.now()))}.` : 'Key made, but Muse hasn’t used it yet.'}</b> It can ${link.canChange ? 'see and change what you can' : 'look, but not change anything'}.</p>
        <div class="row">${link.lastUsedAt ? '<button class="btn sm" data-action="muse-try">Things to ask</button><button class="btn sm" data-action="muse-routine">Morning check</button>' : ''}<button class="btn sm" data-action="muse-start">${link.lastUsedAt ? 'New key' : 'Finish connecting'}</button><button class="btn sm ghost" data-action="muse-off">Disconnect</button></div>`
    : `<p style="margin-top:0">Let your own Muse see the family calendar, add dates it finds in your email, fill the shopping list and pass on messages.</p>
        <button class="btn sm primary" data-action="muse-start">Connect Muse</button>`}
    </div></div>`;
}

// The key is made by the last step, so nothing is lost if the phone closes this
// screen while someone is over in the Muse app.
function stepsSheet() {
  key = null;
  again = !!link?.lastUsedAt; // a key Muse never used means the connector may not be there yet
  openSheet(`<h2 id="museSteps">${again ? 'Give Muse a new key' : 'Connect Muse'}</h2>
    <p class="sub">Muse will act as you. It never sees your private memories, or messages between other people.</p>
    <p class="hint">Whatever Muse reads here goes to Meta, including the rest of the family’s events. Make sure they’re happy with that.</p>
    <ol class="steps muse-steps">
      <li><b>Send this to Muse.</b> Use the Muse app, not WhatsApp.<br><button class="btn sm primary" data-action="muse-copy" data-what="setup">${I.copy}Copy message</button></li>
      <li><b>In Muse, tap Connect, then Continue.</b> ${again ? 'If it doesn’t show a box for the key, ask it for one.' : 'They’re on the Family OS card it shows you.'}</li>
      <li><b>Paste your key in Muse’s secure box.</b> Never put it in the chat.${again ? ' Your old key stops working.' : ''}
        <label class="check"><input type="checkbox" id="museChange" ${link?.canChange === false ? '' : 'checked'}> Let Muse add and change things, not just look</label>
        <button class="btn sm primary" data-action="muse-key">${I.copy}Copy my key</button></li>
    </ol>
    <div class="row end"><button class="btn ghost" data-action="muse-done">Close</button><button class="btn" data-action="muse-check">Check it worked</button></div>`);
}

function connectedSheet() {
  openSheet(`<h2>Muse is connected</h2>
    <p class="sub">Try asking it one of these. Tap one to copy it.</p>
    <div class="muse-try">${TRY.map((t, i) => `<button class="btn" data-action="muse-copy" data-what="${i}">${esc(t)}</button>`).join('')}</div>
    <div class="row end"><button class="btn ghost" data-action="muse-done">Close</button><button class="btn primary" data-action="muse-routine">Set up a morning check</button></div>`);
}

async function copy(text, what = 'Copied') {
  try { await navigator.clipboard.writeText(text); toast(what); } catch { prompt('Copy this', text); }
}

async function copyKey(el) {
  if (key) return copy(key, 'Key copied');
  el.disabled = true;
  const making = store.backend.newAssistantKey($('#museChange').checked);
  // An iPhone only allows copying straight after a tap, so hand it the key as a promise.
  let copied = false;
  const early = globalThis.ClipboardItem && navigator.clipboard?.write
    ? navigator.clipboard.write([new ClipboardItem({ 'text/plain': making.then((k) => new Blob([k], { type: 'text/plain' })) })]).then(() => { copied = true; }, () => {}) : null;
  try {
    key = await making;
    await early;
    if ($('#museChange')) $('#museChange').disabled = true;
    toast(copied ? 'Key copied' : 'Your key is ready', copied ? 'Now paste it in Muse.' : 'Tap Copy my key once more.');
  } catch (e) { toast('Couldn’t make a key', e.message); }
  el.disabled = false;
}

export function museClick(action, el) {
  switch (action) {
    case 'muse-start': stepsSheet(); return true;
    case 'muse-key': copyKey(el); return true;
    case 'muse-check': check(true); return true;
    case 'muse-try': connectedSheet(); return true;
    case 'muse-copy': copy({ setup: setUp(), routine: ROUTINE }[el.dataset.what] ?? TRY[el.dataset.what]); return true;
    case 'muse-done': key = null; forceCloseSheet(); refresh(); return true;
    case 'muse-routine':
      openSheet(`<h2>Morning check</h2><p class="sub">Paste this to Muse. It needs your email connected in Muse’s own settings. Change the wording however you like.</p>
        <p class="card note" style="white-space:pre-line">${esc(ROUTINE)}</p>
        <div class="row end"><button class="btn ghost" data-action="close">Close</button><button class="btn primary" data-action="muse-copy" data-what="routine">${I.copy}Copy</button></div>`);
      return true;
    case 'muse-off':
      if (!confirm('Disconnect Muse? Its key stops working straight away.')) return true;
      store.backend.removeAssistant().then(() => { toast('Disconnected', 'You can delete the connector in Muse too.'); return refresh(); }).catch((e) => toast('Couldn’t disconnect', e.message));
      return true;
    default: return false;
  }
}
