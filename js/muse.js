// Connecting someone's own Muse (Meta's assistant) to Family OS. The server side
// is server/mcp.js. Online mode only.

import { store } from './store.js';
import { fmtAgo } from './brain.js';
import { $, esc, I, openSheet, forceCloseSheet, toast } from './ui.js';

let rerender = () => {};
let link = null;  // null until the server has answered
let asked = false;
let key = null;   // only while the set-up steps are open

export function initMuse({ render }) { rerender = render; }

async function refresh() {
  try { link = await store.backend.assistant(); rerender(); } catch { asked = false; }
}

const setUp = () => `Create a custom connector called Family OS. It is a remote MCP server using Streamable HTTP at ${location.origin}/api/mcp

It signs in with a bearer token, sent as "Authorization: Bearer <token>". Ask me for the token through your secure credentials prompt, never in this chat.

Then list its tools and run whats_on to check it works, but don't change anything yet. Save it as a skill, and use it whenever I talk about the family, our calendar, shopping, dinners or passing on a message.`;

const ROUTINE = `Every morning at 7, look through my new emails for family dates, like school, appointments, clubs and travel. Check Family OS to see if they're already there. Tell me what's missing and ask before you add anything. Also tell me if any Family OS messages are waiting for me.`;

export function museCard() {
  if (!store.backend?.assistant) return '';
  if (!asked) { asked = true; refresh(); }
  if (!link) return '';
  return `<div class="section"><h2>Muse</h2></div>
    <div class="card note">
      ${link.on ? `
        <p style="margin-top:0"><b>${link.lastUsedAt ? `Connected. Last used ${esc(fmtAgo(link.lastUsedAt, Date.now()))}.` : 'Key made, but Muse hasn’t used it yet.'}</b> It can ${link.canChange ? 'see and change what you can' : 'look, but not change anything'}.</p>
        <div class="row"><button class="btn sm" data-action="muse-routine">Daily email check</button><button class="btn sm" data-action="muse-start">New key</button><button class="btn sm ghost" data-action="muse-off">Disconnect</button></div>`
    : `<p style="margin-top:0">Let your own Muse see the family calendar, add dates it finds in your email, fill the shopping list and pass on messages.</p>
        <button class="btn sm primary" data-action="muse-start">Connect Muse</button>`}
    </div>`;
}

function startSheet() {
  openSheet(`<h2>${link?.on ? 'Make a new key' : 'Connect Muse'}</h2>
    <p class="sub">Muse will act as you. It never sees your private memories, or messages between other people.</p>
    <label class="check"><input type="checkbox" id="museChange" ${link?.canChange === false ? '' : 'checked'}> Let it add and change things, not just look</label>
    <p class="hint">Whatever Muse reads here goes to Meta, including the rest of the family’s events. Make sure they’re happy with that.${link?.on ? ' Your old key stops working.' : ''}</p>
    <div class="row end"><button class="btn ghost" data-action="close">Cancel</button><button class="btn primary" data-action="muse-new">Make my key</button></div>`);
}

function stepsSheet() {
  openSheet(`<h2>Now tell Muse</h2>
    <p class="sub">Do this in the Muse app or at muse.ai. Setting it up from the WhatsApp chat may not work.</p>
    <ol class="steps">
      <li><b>Paste this to Muse.</b><br><button class="btn sm" data-action="muse-copy" data-what="setup">${I.copy}Copy message</button></li>
      <li><b>When a secure box asks for the token, paste the key.</b> Never put it in the chat. If no box appears, ask Muse for its secure credentials prompt.<br><button class="btn sm" data-action="muse-copy" data-what="key">${I.copy}Copy key</button></li>
      <li><b>Ask “what’s on this week in Family OS?”</b></li>
    </ol>
    <p class="hint">The key is only shown now. If you lose it, make a new one.</p>
    <div class="row end"><button class="btn primary" data-action="muse-done">Done</button></div>`, { locked: true });
}

export function museClick(action, el) {
  switch (action) {
    case 'muse-start': startSheet(); return true;
    case 'muse-new': {
      const canChange = $('#museChange').checked;
      el.disabled = true;
      store.backend.newAssistantKey(canChange).then((k) => { key = k; stepsSheet(); refresh(); }).catch((e) => { el.disabled = false; toast('Couldn’t make a key', e.message); });
      return true;
    }
    case 'muse-copy': {
      const text = { setup: setUp(), key, routine: ROUTINE }[el.dataset.what];
      Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast('Copied')).catch(() => prompt('Copy this', text));
      return true;
    }
    case 'muse-done': key = null; forceCloseSheet(); refresh(); return true;
    case 'muse-routine':
      openSheet(`<h2>Daily email check</h2><p class="sub">Paste this to Muse. It needs your email connected in Muse’s own settings. Change the wording however you like.</p>
        <p class="card note">${esc(ROUTINE)}</p>
        <div class="row end"><button class="btn ghost" data-action="close">Close</button><button class="btn primary" data-action="muse-copy" data-what="routine">${I.copy}Copy</button></div>`);
      return true;
    case 'muse-off':
      if (!confirm('Disconnect Muse? Its key stops working straight away.')) return true;
      store.backend.removeAssistant().then(() => { toast('Disconnected', 'You can delete the connector in Muse too.'); return refresh(); }).catch((e) => toast('Couldn’t disconnect', e.message));
      return true;
    default: return false;
  }
}
