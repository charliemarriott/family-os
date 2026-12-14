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
export function showSignIn(backend, { onSignedIn, mode = 'signin' }) {
  const isUp = mode === 'signup';
  show(`
    <h1>${isUp ? 'Create your account' : 'Welcome back'}</h1>
    <p class="sub">${isUp ? 'One place for the family’s calendar, messages and reminders.' : 'Sign in to see your family.'}</p>

    <button class="btn google" data-auth="google" type="button">${I.google}Continue with Google</button>
    ${backend.googleAvailable ? '' : '<p class="hint center">Google sign-in switches on when the online database is connected.</p>'}

    <div class="or"><span>or with email</span></div>

    <form id="authForm" class="auth-form" novalidate>
      ${isUp ? '<div class="field"><label for="aName">Your first name</label><input id="aName" name="name" autocomplete="given-name" required></div>' : ''}
      <div class="field"><label for="aEmail">Email</label><input id="aEmail" name="email" type="email" autocomplete="email" inputmode="email" autocapitalize="off" required></div>
      <div class="field"><label for="aPw">Password</label><input id="aPw" name="password" type="password" autocomplete="${isUp ? 'new-password' : 'current-password'}" minlength="8" required>
        ${isUp ? '<p class="hint" style="margin:0">At least 8 characters.</p>' : ''}
      </div>
      <p class="auth-error" id="authError" role="alert" hidden></p>
      <button class="btn primary wide" type="submit">${isUp ? 'Create account' : 'Sign in'}</button>
    </form>

    <div class="auth-links">
      ${isUp
        ? '<button class="link" data-auth="to-signin" type="button">Already have an account? Sign in</button>'
        : `<button class="link" data-auth="to-signup" type="button">New here? Create an account</button>
           <button class="link" data-auth="forgot" type="button">Forgot password?</button>`}
    </div>

    ${backend.isDemo ? `
    <div class="demo-note">
      <b>Demo mode.</b> Accounts and data are saved in this browser only, so nothing is shared between phones yet.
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
      const email = $('#aEmail').value.trim();
      if (!email) { errorBox('Type your email above first, then tap “Forgot password?” again.'); return; }
      try { await backend.resetPassword(email); errorBox(''); alert('Check your email for a link to set a new password.'); } catch (e) { errorBox(e.message); }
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
      const res = isUp ? await backend.signUp({ email, password, name: f.name.value.trim() }) : await backend.signIn({ email, password });
      if (res?.needsConfirm) {
        show(`<h1>Check your email</h1>
          <p class="sub">We’ve sent a link to <b>${esc(email)}</b>. Tap it to confirm your account, then come back here and sign in.</p>
          <button class="btn primary wide" data-auth="to-signin" type="button">Back to sign in</button>`);
        screen().onclick = (e2) => { if (e2.target.closest('[data-auth="to-signin"]')) showSignIn(backend, { onSignedIn }); };
        return;
      }
      onSignedIn();
    } catch (e) {
      errorBox(e.message);
      busy(f, false);
    }
  };
}

// ---------- Family set-up ----------
export function showFamilySetup(backend, user, { onReady }) {
  show(`
    <h1>Hi${user?.name ? ` ${esc(user.name)}` : ''}. Set up your family</h1>
    <p class="sub">Start a new family, or join one someone has already set up.</p>

    <form id="createForm" class="auth-form">
      <div class="field"><label for="fName">Family name</label><input id="fName" name="name" placeholder="e.g. The Marriotts" required></div>
      <label class="check"><input type="checkbox" name="demo" checked> Start with the demo family and a made-up week (Mum, Dad, Charlie, Harry and Monty). You can change or delete anything later.</label>
      <button class="btn primary wide" type="submit">Start a new family</button>
    </form>

    <div class="or"><span>or</span></div>

    <form id="joinForm" class="auth-form">
      <div class="field"><label for="jCode">Invite code</label><input id="jCode" name="code" placeholder="e.g. OTTER-4821" autocapitalize="characters" required></div>
      <button class="btn wide" type="submit">Join a family</button>
      <p class="hint" style="margin:0">Whoever set up the family can find the code in Family.</p>
    </form>
    <p class="auth-error" id="authError" role="alert" hidden></p>
    <div class="auth-links"><button class="link" data-auth="signout" type="button">Sign out</button></div>
  `);

  screen().onclick = async (ev) => {
    if (ev.target.closest('[data-auth="signout"]')) { await backend.signOut(); location.reload(); }
  };
  $('#createForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    busy(f, true);
    try {
      await backend.createFamily({ name: f.name.value.trim(), seedDemo: f.demo.checked, now: Date.now() });
      onReady();
    } catch (e) { errorBox(e.message); busy(f, false); }
  };
  $('#joinForm').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    busy(f, true);
    try {
      await backend.joinFamily(f.code.value);
      onReady();
    } catch (e) { errorBox(e.message); busy(f, false); }
  };
}

// ---------- Which person are you? ----------
export function showPickPerson(backend, loaded, { onReady }) {
  const free = loaded.people.filter((p) => !p.userId || p.userId === loaded.user.id);
  const taken = loaded.people.filter((p) => p.userId && p.userId !== loaded.user.id);
  show(`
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
    const b = ev.target.closest('[data-pick]');
    if (!b) return;
    try { await backend.claimPerson(b.dataset.pick); onReady(); } catch (e) { errorBox(e.message); }
  };
  $('#newPerson').onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    const name = f.name.value.trim();
    if (!name) return;
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '') || 'person';
    let id = base; let n = 2;
    while (loaded.people.some((p) => p.id === id)) id = base + n++;
    const person = { id, name, role: f.role.value, aliases: [], colour: PERSON_COLOURS[loaded.people.length % PERSON_COLOURS.length], goodTimes: DEFAULT_GOOD_TIMES, note: '' };
    busy(f, true);
    try { await backend.claimPerson(null, person); onReady(); } catch (e) { errorBox(e.message); busy(f, false); }
  };
}

export function showLoading(text = 'Loading your family…') {
  show(`<p class="sub center" style="margin-top:24px">${esc(text)}</p>`);
}

