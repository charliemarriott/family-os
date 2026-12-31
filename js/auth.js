// Family OS: signing in, signing up, and setting up or joining a family.

import { $, esc, I } from './ui.js';
import { PERSON_COLOURS, DEFAULT_GOOD_TIMES, uid } from './store.js';

const screen = () => $('#auth');

function show(html) {
  const el = screen();
  el.innerHTML = `<div class="auth-card">
    <div class="auth-brand"><img src="icons/favicon.svg" alt="" width="44" height="44"><span>Family OS</span></div>
    ${html}
  </div>`;
  el.hidden = false;
  document.body.classList.add('auth-open');
}

export function hideAuth() {
  screen().hidden = true;
  screen().innerHTML = '';
  document.body.classList.remove('auth-open');
}

// Seeing what you typed saves a lot of failed sign-ins on a phone.
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-auth="show-pw"]');
  if (!b) return;
  const box = b.previousElementSibling;
  const showing = box.type === 'text';
  box.type = showing ? 'password' : 'text';
  b.textContent = showing ? 'Show' : 'Hide';
  b.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
});

function errorBox(msg) {
  const box = $('#authError');
  if (!box) return;
  box.textContent = msg || '';
  box.hidden = !msg;
}

function busy(form, on) {
  form.querySelectorAll('button, input').forEach((b) => { b.disabled = on; });
}

// ---------- Sign in / sign up ----------
// Invite links look like app.html#join=OTTER-ABCDE-FGHJK
export const inviteFromLink = () => sessionStorage.getItem('familyos.join') || '';
// The very first person gets a set-up link instead: app.html#join=SETUP-...
const isSetup = () => inviteFromLink().startsWith('SETUP-');

export function showSignIn(backend, { onSignedIn, mode = 'signin' }) {
  const isUp = mode === 'signup';
  const online = !backend.isDemo;
  const invite = inviteFromLink();
  show(`
    <h1>${isUp ? 'Create your account' : 'Welcome back'}</h1>
    <p class="sub">${isUp ? 'One place for the family’s calendar, messages and reminders.' : 'Sign in to see your family.'}</p>

    ${backend.googleAvailable ? `<button class="btn google" data-auth="google" type="button">${I.google}Continue with Google</button>
    <div class="or"><span>or with email</span></div>` : ''}

    <form id="authForm" class="auth-form" novalidate>
      ${isUp ? '<div class="field"><label for="aName">Your first name</label><input id="aName" name="name" autocomplete="given-name" required></div>' : ''}
      <div class="field"><label for="aEmail">Email</label><input id="aEmail" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off" required></div>
      <div class="field"><label for="aPw">Password</label><span class="pw"><input id="aPw" name="password" type="password" autocomplete="${isUp ? 'new-password' : 'current-password'}" minlength="8" required><button type="button" data-auth="show-pw" aria-label="Show password">Show</button></span>
        ${isUp ? '<p class="hint" style="margin:0">At least 8 characters.</p>' : ''}
      </div>
      ${isUp && online ? `<div class="field"><label for="aCode">Family invite code</label><input id="aCode" name="code" value="${esc(invite)}" placeholder="e.g. OTTER-7KM3P-X9QRA" autocapitalize="characters" autocomplete="off">
        <p class="hint" style="margin:0">${isSetup() ? 'This is your set-up code. You’ll start the family on the next page.' : 'Whoever set up the family can send you this.'}</p></div>` : ''}
      <p class="auth-error" id="authError" role="alert" hidden></p>
      <button class="btn primary wide" type="submit">${isUp ? 'Create account' : 'Sign in'}</button>
    </form>

    <div class="auth-links">
      ${isUp
        ? '<button class="link" data-auth="to-signin" type="button">Already have an account? Sign in</button>'
        : `<button class="link" data-auth="to-signup" type="button">New here? Create an account</button>
           <button class="link" data-auth="forgot" type="button">Forgot password?</button>`}
      ${online && isUp ? '<a class="link" href="guide.html">New to this? Read the family guide</a>' : ''}
      ${online ? '<a class="link" href="app.html?demo">Just looking? Open the demo family</a>' : ''}
    </div>

    ${backend.isDemo ? `
    <div class="demo-note">
      <b>Demo mode.</b> Accounts and data are saved in this browser only.${location.hostname.endsWith('.github.io') ? ' The real Family OS, shared between phones, is at <a href="https://family-os-ten-orpin.vercel.app/app.html">its own address</a>.' : ''}
      <button class="btn sm" data-auth="guest" type="button">Just look around</button>
    </div>` : ''}
  `);

  const el = screen();
  el.onclick = async (ev) => {
    const b = ev.target.closest('[data-auth]');
    if (!b) return;
    const a = b.dataset.auth;
    if (a === 'to-signup') showSignIn(backend, { onSignedIn, mode: 'signup' });
    if (a === 'to-signin') showSignIn(backend, { onSignedIn, mode: 'signin' });
    if (a === 'guest') { await backend.signInGuest(); onSignedIn(); }
    if (a === 'google') {
      try { await backend.signInWithGoogle(); } catch (e) { errorBox(e.message); }
    }
    if (a === 'forgot') {
      if (online) showRecover(backend, { onSignedIn });
      else errorBox('In demo mode there’s no way to reset a password. Sign up again with another email.');
    }
  };

  $('#authForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const email = f.email.value.trim();
    const password = f.password.value;
    if (!email || !password) { errorBox('Please fill in your email and password.'); return; }
    busy(f, true);
    errorBox('');
    try {
      const res = isUp ? await backend.signUp({ email, password, name: f.elements.name.value.trim(), code: f.code?.value.trim() }) : await backend.signIn({ email, password });
      if (!res) throw new Error('That didn’t work. Try again.');
      if (f.code?.value.trim()) sessionStorage.setItem('familyos.join', f.code.value.trim().toUpperCase());
      onSignedIn();
    } catch (e) {
      errorBox(e.message);
      busy(f, false);
    }
  };
}

// ---------- Forgotten password ----------
function showRecover(backend, { onSignedIn }) {
  const email = $('#aEmail')?.value || '';
  show(`
    <h1>Forgotten your password?</h1>
    <p class="sub"><b>Easiest:</b> ask whoever set up the family. In Family they tap your name, then “Reset their password”, and give you a new one.</p>
    <p class="sub">Or use the recovery code you saved:</p>
    <form id="recForm" class="auth-form" novalidate>
      <div class="field"><label for="rEmail">Email</label><input id="rEmail" name="email" type="email" value="${esc(email)}" autocomplete="email" autocapitalize="off" required></div>
      <div class="field"><label for="rCode">Recovery code</label><input id="rCode" name="code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocapitalize="characters" autocomplete="off" spellcheck="false" required></div>
      <div class="field"><label for="rPw">New password</label><span class="pw"><input id="rPw" name="password" type="password" autocomplete="new-password" minlength="8" required><button type="button" data-auth="show-pw" aria-label="Show password">Show</button></span></div>
      <p class="auth-error" id="authError" role="alert" hidden></p>
      <button class="btn primary wide" type="submit">Change it and sign in</button>
    </form>
    <div class="auth-links"><button class="link" data-auth="back" type="button">Back to sign in</button></div>
  `);
  screen().onclick = (ev) => { if (ev.target.closest('[data-auth="back"]')) showSignIn(backend, { onSignedIn }); };
  $('#recForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const data = { email: f.email.value.trim(), code: f.code.value, password: f.password.value };
    busy(f, true); errorBox('');
    try { await backend.recover(data); onSignedIn(); } catch (e) { errorBox(e.message); busy(f, false); }
  };
}

// "Mum, Dad, Alex and Sam" becomes four people.
export function readPeople(text) {
  const out = [];
  for (const raw of text.split(/\s*(?:,|;|\n|\band\b|&)\s*/i)) {
    const name = raw.trim().slice(0, 40);
    if (!name || out.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
    const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
    const base = /^(mummy|mom|mommy|mam)$/.test(plain) ? 'mum' : plain === 'daddy' ? 'dad' : plain;
    let id = base; let n = 2;
    while (id === 'all' || out.some((p) => p.id === id)) id = base + n++;
    out.push({
      id, name: name[0].toUpperCase() + name.slice(1), role: ['mum', 'dad'].includes(base) ? 'parent' : 'child', aliases: [],
      colour: PERSON_COLOURS[out.length % PERSON_COLOURS.length], goodTimes: DEFAULT_GOOD_TIMES, note: '',
    });
  }
  return out;
}

// ---------- Family set-up ----------
export function showFamilySetup(backend, user, { onReady }) {
  show(`
    <h1>Hi${user?.name ? ` ${esc(user.name)}` : ''}. Set up your family</h1>
    <p class="sub">Start a new family, or join one someone has already set up.</p>

    <form id="createForm" class="auth-form">
      <div class="field"><label for="fName">Family name</label><input id="fName" name="name" placeholder="e.g. The Smiths" required></div>
      ${backend.isDemo
        ? '<label class="check"><input type="checkbox" name="demo" checked> Start with the demo family and a made-up week (Mum, Dad, Charlie, Harry and Monty). You can change or delete anything later.</label>'
        : `<div class="field"><label for="fPeople">Who’s in it?</label><input id="fPeople" name="people" placeholder="e.g. Mum, Dad, Alex, Sam" required>
          <p class="hint" style="margin:0">Include yourself. Use the names you’d say out loud, separated by commas.</p></div>`}
      <button class="btn primary wide" type="submit">Start a new family</button>
    </form>

    <div class="or"><span>or</span></div>

    <form id="joinForm" class="auth-form">
      <div class="field"><label for="jCode">Invite code</label><input id="jCode" name="code" value="${esc(isSetup() ? '' : inviteFromLink())}" placeholder="e.g. OTTER-7KM3P-X9QRA" autocapitalize="characters" autocomplete="off" required></div>
      <button class="btn wide" type="submit">Join a family</button>
      <p class="hint" style="margin:0">Whoever set up the family can find the code in Family.</p>
    </form>
    <p class="auth-error" id="authError" role="alert" hidden></p>
    <div class="auth-links"><button class="link" data-auth="signout" type="button">Sign out</button></div>
  `);

  screen().onclick = async (ev) => {
    if (ev.target.closest('[data-auth="signout"]')) { await backend.signOut({ force: true }); location.reload(); }
  };
  // They already typed the code when signing up, so don't ask twice.
  if (!backend.isDemo && inviteFromLink() && !isSetup()) setTimeout(() => $('#joinForm')?.requestSubmit(), 0);
  $('#createForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    busy(f, true);
    try {
      await backend.createFamily({
        name: f.elements.name.value.trim(), now: Date.now(), seedDemo: !!f.demo?.checked, members: f.people ? readPeople(f.people.value) : [], code: inviteFromLink(),
      });
      sessionStorage.removeItem('familyos.join');
      onReady();
    } catch (e) { errorBox(e.message); busy(f, false); }
  };
  $('#joinForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    busy(f, true);
    try {
      await backend.joinFamily(f.code.value);
      sessionStorage.removeItem('familyos.join');
      onReady();
    } catch (e) { sessionStorage.removeItem('familyos.join'); errorBox(e.message); busy(f, false); }
  };
}

// ---------- Which person are you? ----------
export function showPickPerson(backend, loaded, { onReady }) {
  const free = loaded.people.filter((p) => !p.userId || p.userId === loaded.user.id);
  const taken = loaded.people.filter((p) => p.userId && p.userId !== loaded.user.id);
  let sentTo = '';
  try { sentTo = decodeURIComponent(sessionStorage.getItem('familyos.joinAs') || ''); } catch { /* a broken link */ }
  const you = free.find((p) => p.id === sentTo);
  if (you) {
    show(`
      <h1>Are you ${esc(you.name)}?</h1>
      <p class="sub">So Family OS can show you your own day, messages and nudges in ${esc(loaded.family.name)}.</p>
      <div class="people-pick one"><span class="avatar lg" style="--c:${you.colour}">${esc(you.name.charAt(0))}</span></div>
      <button class="btn primary wide" data-pick="${esc(you.id)}" type="button">Yes, I’m ${esc(you.name)}</button>
      <button class="btn wide" data-auth="not-me" type="button" style="margin-top:10px">No, I’m someone else</button>
      <p class="auth-error" id="authError" role="alert" hidden></p>
    `);
  } else show(`
    <h1>Which one are you?</h1>
    <p class="sub">So Family OS can show you your own day, messages and nudges in ${esc(loaded.family.name)}.</p>
    <div class="people-pick">
      ${free.map((p) => `<button data-pick="${esc(p.id)}" type="button"><span class="avatar lg" style="--c:${p.colour}">${esc(p.name.charAt(0))}</span>${esc(p.name)}</button>`).join('')}
    </div>
    ${taken.length ? `<p class="hint center">Already signed up: ${taken.map((p) => esc(p.name)).join(', ')}</p>` : ''}

    <div class="or"><span>${free.length ? 'or, if you’re not listed' : 'Add yourself'}</span></div>
    <form id="newPerson" class="auth-form">
      <div class="field"><label for="npName">Your name in the family</label><input id="npName" name="name" value="${esc(loaded.user?.name || '')}" required></div>
      <div class="field"><label for="npRole">You are</label>
        <select id="npRole" name="role"><option value="parent">A parent</option><option value="child" selected>A son, daughter or someone else</option></select>
      </div>
      <button class="btn wide" type="submit">Add me</button>
    </form>
    <p class="auth-error" id="authError" role="alert" hidden></p>
  `);

  screen().onclick = async (ev) => {
    if (ev.target.closest('[data-auth="not-me"]')) { sessionStorage.removeItem('familyos.joinAs'); showPickPerson(backend, loaded, { onReady }); return; }
    const b = ev.target.closest('[data-pick]');
    if (!b) return;
    try { await backend.claimPerson(b.dataset.pick); sessionStorage.removeItem('familyos.joinAs'); onReady(); } catch (e) {
      // Someone else may have just picked them, so show who's left.
      const fresh = await backend.loadFamily().catch(() => null);
      if (fresh?.family) showPickPerson(backend, fresh, { onReady });
      errorBox(e.message);
    }
  };
  if (!you) $('#newPerson').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const name = f.elements.name.value.trim();
    if (!name) return;
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
    let id = base; let n = 2;
    while (id === 'all' || loaded.people.some((p) => p.id === id)) id = base + n++;
    const person = { id, name, role: f.role.value, aliases: [], colour: PERSON_COLOURS[loaded.people.length % PERSON_COLOURS.length], goodTimes: DEFAULT_GOOD_TIMES, note: '' };
    busy(f, true);
    try { await backend.claimPerson(null, person); onReady(); } catch (e) { errorBox(e.message); busy(f, false); }
  };
}

export function showLoading(text = 'Loading your family…', { retry = false } = {}) {
  show(`<p class="sub center" style="margin-top:24px">${esc(text)}</p>
    ${retry ? '<button class="btn primary wide" type="button" data-auth="retry">Try again</button>' : ''}`);
  screen().onclick = (ev) => { if (ev.target.closest('[data-auth="retry"]')) location.reload(); };
}
