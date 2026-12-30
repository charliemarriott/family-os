// Adding things without opening the app: an iPhone Shortcut for Siri and the
// Share button. The server side is server/quick.js. Online mode only.
// Also the letters shared that way, waiting on Today to be checked.

import { store } from './store.js';
import { fmtAgo, now } from './brain.js';
import { esc, I, openSheet, forceCloseSheet, toast, markUndo } from './ui.js';

let rerender = () => {};
let open = () => {}; // shows a letter in the letter reader
let link = null;
let asked = false;
let key = null; // only while the steps are open

export function initQuick({ render, openLetter }) { rerender = render; open = openLetter; }

async function refresh() {
  try { link = await store.backend.quick(); rerender(); } catch { asked = false; }
}

export function quickCard() {
  if (!store.backend?.quick) return '';
  if (!asked) { asked = true; refresh(); }
  if (!link) return '';
  return `<div class="section"><h2>Siri and Share</h2></div>
    <div class="card note">
      ${link.on ? `<p style="margin-top:0"><b>${link.lastUsedAt ? `Working. Last used ${esc(fmtAgo(link.lastUsedAt, Date.now()))}.` : 'Key made, but not used yet.'}</b> Say “Hey Siri, tell the family”, or share a message to it.</p>
        <div class="row"><button class="btn sm" data-action="quick-start">Set up again</button><button class="btn sm ghost" data-action="quick-off">Switch off</button></div>`
    : `<p style="margin-top:0">Add things on an iPhone without opening the app. Tell Siri “we need milk”, or share a school email or a WhatsApp message straight here.</p>
        <button class="btn sm primary" data-action="quick-start">Set it up</button>`}
    </div>`;
}

function stepsSheet() {
  const copy = (what, label) => `<button class="btn sm" data-action="quick-copy" data-what="${what}">${I.copy}${label}</button>`;
  openSheet(`<h2>Set up Siri and Share</h2>
    <p class="sub">About three minutes, once. Do it on your iPhone, in Apple’s <b>Shortcuts</b> app.</p>
    <ol class="steps">
      <li>Tap <b>+</b> to make a new shortcut. Tap its name at the top, then <b>Rename</b>, and call it <b>Tell the family</b>.</li>
      <li>Search for the action <b>Get Contents of URL</b> and add it. Paste this over the word URL.<br>${copy('url', 'Copy address')}</li>
      <li>Tap the small arrow on that action. Set <b>Method</b> to <b>POST</b>, and <b>Request Body</b> to <b>JSON</b>.</li>
      <li>Tap <b>Add new field</b>, then <b>Text</b>. Type <b>key</b> on the left and paste this on the right.<br>${copy('key', 'Copy key')}</li>
      <li>Add another <b>Text</b> field. Type <b>text</b> on the left. Tap the right side and choose <b>Shortcut Input</b> above the keyboard.</li>
      <li>Search for <b>Show Result</b> and add it underneath. It should say “Show Contents of URL”.</li>
      <li>Tap the <b>i</b> at the bottom and turn on <b>Show in Share Sheet</b>. A line appears at the top of the shortcut. Where it says “If there’s no input: Continue”, change Continue to <b>Ask For</b>, then <b>Text</b>.</li>
      <li>Tap play and type “we need milk”. If it asks to connect to this website, tap <b>Always Allow</b>.</li>
    </ol>
    <p class="hint"><b>Then:</b> say “Hey Siri, tell the family”, or tap Share on some words and pick it from the list. Letters and emails wait on Today for you to check. Nothing long goes in the calendar by itself.</p>
    <p class="hint">The key acts as you, so don’t share this shortcut. It’s only shown now. Anyone with your unlocked phone can use it.</p>
    <div class="row end"><button class="btn primary" data-action="quick-done">Done</button></div>`, { locked: true });
}

// ---------- Letters waiting to be checked ----------
const waiting = () => (store.state.items || []).filter((x) => x.kind === 'found' && x.by === store.state.meId).sort((a, b) => b.at - a.at);

export function foundCard() {
  const list = waiting();
  if (!list.length) return '';
  return `<div class="section"><h2>Dates to check</h2></div>
    <div class="card list">${list.slice(0, 5).map((x) => `<div class="list-item"><span class="tx"><b>${esc(x.title)}${x.n > 1 ? ` and ${x.n - 1} more` : ''}</b><span>You shared this ${esc(fmtAgo(x.at, now()))}</span></span>
      <button class="btn sm ghost" data-action="found-drop" data-id="${esc(x.id)}">Ignore</button><button class="btn sm primary" data-action="found-check" data-id="${esc(x.id)}">Check</button></div>`).join('')}</div>`;
}

export function dropFound(id) { store.state.items = store.state.items.filter((x) => x.id !== id); }

export function quickClick(action, el, id) {
  switch (action) {
    case 'quick-start':
      if (link?.on && !confirm('Make a new key? The shortcut you have now stops working until you paste the new key into it.')) return true;
      el.disabled = true;
      store.backend.newQuickKey().then((k) => { key = k; stepsSheet(); refresh(); }).catch((e) => { el.disabled = false; toast('Couldn’t make a key', e.message); });
      return true;
    case 'quick-copy': {
      const text = { url: `${location.origin}/api/say`, key }[el.dataset.what];
      Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(() => toast('Copied')).catch(() => prompt('Copy this', text));
      return true;
    }
    case 'quick-done': key = null; forceCloseSheet(); refresh(); return true;
    case 'quick-off':
      if (!confirm('Switch off Siri and Share? The shortcut stops working straight away.')) return true;
      store.backend.removeQuick().then(() => { toast('Switched off', 'You can delete the shortcut too.'); return refresh(); }).catch((e) => toast('Couldn’t switch it off', e.message));
      return true;
    case 'found-check': { const x = waiting().find((y) => y.id === id); if (x) open(x); return true; }
    case 'found-drop': markUndo(store.snapshot()); dropFound(id); store.save(); rerender(); toast('Ignored', '', { undo: true }); return true;
    default: return false;
  }
}
