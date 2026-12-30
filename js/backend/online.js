// Online backend: real accounts and one shared set of family data, kept in a
// Neon database that only our own server can reach (see server/api.js).
//
// Everything works from a copy on this phone, so it opens and can be changed
// with no signal. Changes are sent a moment later and mixed with everyone else's.

import { diff, merge, same, byId, PARTS } from './sync.js';

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const ms = (s) => (s == null ? null : Date.parse(s));

// How each table's rows map to what the app uses.
const TABLES = {
  people: {
    toRow: (p) => ({
      id: p.id, name: p.name, role: p.role, colour: p.colour, aliases: p.aliases || [],
      good_times: p.goodTimes || [], note: p.note || null, birthday: p.birthday || null, independent: p.independent || null,
    }),
    fromRow: (r) => ({
      id: r.id, name: r.name, role: r.role, colour: r.colour, aliases: r.aliases || [], goodTimes: r.good_times || [],
      note: r.note || '', birthday: r.birthday || '', independent: !!r.independent,
    }),
  },
  events: {
    toRow: (e) => ({
      id: e.id, title: e.title, people: e.people, start_at: iso(e.start), end_at: iso(e.end), all_day: !!e.allDay,
      location: e.location || null, notes: e.notes || null, source: e.source || null, created_by: e.createdBy || null,
      repeat: e.repeat || null, repeat_until: iso(e.repeatUntil), skips: e.skips || [],
    }),
    fromRow: (r) => ({
      id: r.id, title: r.title, people: r.people, start: ms(r.start_at), end: ms(r.end_at), allDay: r.all_day,
      location: r.location || '', notes: r.notes || '', source: r.source, createdBy: r.created_by,
      repeat: r.repeat || null, repeatUntil: ms(r.repeat_until), skips: r.skips || [],
    }),
  },
  relays: {
    toRow: (x) => ({
      id: x.id, from_person: x.from, to_person: x.to, kind: x.kind, text: x.text, created_at: iso(x.created),
      not_before: iso(x.notBefore), deliver_at: iso(x.deliverAt), delivered_at: iso(x.deliveredAt), status: x.status,
      reply: x.reply || null, replied_at: iso(x.repliedAt), chases: x.chases || 0, last_nudged_at: iso(x.lastNudgedAt),
      urgent: !!x.urgent, self: !!x.self, action: x.action || null,
    }),
    fromRow: (r) => ({
      id: r.id, from: r.from_person, to: r.to_person, kind: r.kind, text: r.text, created: ms(r.created_at),
      notBefore: ms(r.not_before), deliverAt: ms(r.deliver_at), deliveredAt: ms(r.delivered_at), status: r.status,
      reply: r.reply, repliedAt: ms(r.replied_at), chases: r.chases, lastNudgedAt: ms(r.last_nudged_at), urgent: r.urgent, self: r.self, action: r.action || null,
    }),
  },
  memories: {
    toRow: (m) => ({
      id: m.id, about: m.about || 'all', text: m.text, private: !!m.private,
      owner_person: m.ownerPerson || null, source: m.source || 'user', created_at: iso(m.created),
    }),
    fromRow: (r) => ({
      id: r.id, about: r.about, text: r.text, private: r.private, ownerPerson: r.owner_person,
      source: r.source, created: ms(r.created_at),
    }),
  },
  // Shopping, meals, chores and countdowns share one flexible table.
  items: {
    toRow: (x) => {
      const { id, kind, ...data } = x;
      return { id, kind, data };
    },
    fromRow: (r) => ({ ...(r.data || {}), id: r.id, kind: r.kind }),
  },
};

const NAMES = Object.keys(TABLES);
const COPY = 'familyos.online.copy';

class Offline extends Error {}

// Calls our server. Throws Offline when it's worth trying again later.
async function call(path, body, { timeout = 20000 } = {}) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch { throw new Offline('Couldn’t reach the server. Check your signal and try again.'); }
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  // The assistant's "the AI is busy" answers aren't the same as having no signal.
  const E = !data || (res.status >= 500 && !path.startsWith('ai') && !path.startsWith('push')) ? Offline : Error;
  throw Object.assign(new E(data?.error || data?.message || 'The server had a problem. Try again in a minute.'), { off: !!data?.off, status: res.status, code: data?.code, signedOut: !!data?.signedOut });
}

export function createOnlineBackend({ google = false } = {}) {
  let user = null;
  let family = null;    // as last seen on the server
  let prefs = {};       // likewise
  let state = null;     // the app's live data (store.state)
  let base = empty();   // the server's rows, last time we looked
  let savedChat = new Set();
  let rev = null;
  let watch = null;
  let onRemote = () => {};
  let onStatus = () => {};
  let online = true;
  let dirty = false;
  let timer = null;
  let retry = null;
  let wait = 5000;
  let queue = Promise.resolve();
  const listeners = new Set();
  const emit = (event) => setTimeout(() => listeners.forEach((fn) => fn(event)), 0);

  function empty() { return Object.fromEntries(NAMES.map((t) => [t, new Map()])); }
  // Through text and back, so nothing here changes when the app changes its copy.
  const rowsOf = (from) => Object.fromEntries(NAMES.map((t) => [t, byId(JSON.parse(JSON.stringify((from[t] || []).map(TABLES[t].toRow))))]));
  const status = (extra) => onStatus({ online, pending: dirty, ...extra });
  function setOnline(v) {
    clearTimeout(retry);
    if (v) wait = 5000;
    else { retry = setTimeout(() => backend.refresh(), wait); wait = Math.min(wait * 2, 120e3); }
    if (online !== v) { online = v; status(); }
  }
  // One at a time, in order.
  const serial = (fn) => { const run = queue.then(fn); queue = run.catch(() => {}); return run; };

  // ---------- The copy on this phone ----------
  function writeCopy() {
    if (!state || !family) return;
    try {
      const rows = rowsOf(state);
      localStorage.setItem(COPY, JSON.stringify({
        user, family, prefs, rev, watch, dirty, savedChat: [...savedChat].slice(-300),
        base: Object.fromEntries(NAMES.map((t) => [t, [...base[t].values()]])),
        now: { name: state.family.name, personId: state.myPersonId, prefs: state.prefs, chat: state.chat.slice(-60), accounts: accountsOf(state.people), rows: Object.fromEntries(NAMES.map((t) => [t, [...rows[t].values()]])) },
      }));
    } catch (e) { console.warn('Could not keep an offline copy', e); }
  }
  const readCopy = () => { try { return JSON.parse(localStorage.getItem(COPY)); } catch { return null; } };
  const dropCopy = () => localStorage.removeItem(COPY);
  const accountsOf = (people) => Object.fromEntries((people || []).filter((p) => p.userId).map((p) => [p.id, p.userId]));

  function openCopy(copy) {
    ({ user, family, prefs, rev, watch, dirty } = copy);
    savedChat = new Set(copy.savedChat);
    base = Object.fromEntries(NAMES.map((t) => [t, byId(copy.base[t] || [])]));
    const { name, personId, prefs: myPrefs, chat, accounts, rows } = copy.now;
    const out = Object.fromEntries(NAMES.map((t) => [t, (rows[t] || []).map(TABLES[t].fromRow)]));
    out.people.forEach((p) => { p.userId = accounts[p.id] || null; });
    return { ...out, user, family: { ...family, name }, personId, prefs: myPrefs, chat };
  }

  // ---------- Swapping changes ----------
  const unsaved = () => state.chat.filter((m) => !savedChat.has(m.id));

  // What's different here from what the server last told us.
  function changes(rows) {
    const out = {};
    for (const t of NAMES) {
      const { inserts, updates, removes } = diff(base[t], rows[t]);
      const list = [
        ...inserts.map(({ id, ...row }) => ({ op: 'insert', id, row })),
        ...updates.map(({ id, patch, old }) => ({ op: 'update', id, patch, was: old.status, from: Object.fromEntries(Object.keys(patch).filter((k) => PARTS[k]).map((k) => [k, old[k]])) })),
        ...removes.map((id) => ({ op: 'remove', id })),
      ];
      if (list.length) out[t] = list;
    }
    return out;
  }

  // Takes in the server's answer. `sent` is what we had when we asked, so
  // anything changed here since then is kept and goes next time.
  function take(data, sent, sentName) {
    const now = rowsOf(state);
    const out = {};
    for (const t of NAMES) {
      const remote = byId(JSON.parse(JSON.stringify(data.tables[t].map((r) => TABLES[t].toRow(TABLES[t].fromRow(r))))));
      // A separate copy: if the app's data shared lists with `base`, adding to one
      // would change both, and it would look like there was nothing to send.
      out[t] = JSON.parse(JSON.stringify([...merge(sent[t], now[t], remote).values()])).map(TABLES[t].fromRow);
      base[t] = remote;
    }
    // Who has an account isn't something the app can change, so it isn't synced.
    const accounts = new Map(data.tables.people.map((r) => [r.id, r.user_id]));
    out.people.forEach((p) => { p.userId = accounts.get(p.id) || null; });
    family = data.family;
    out.family = { ...family, name: state.family.name !== sentName ? state.family.name : family.name };
    ({ rev, watch } = data);
    return out;
  }

  async function swap() {
    if (!state || !family) return;
    clearTimeout(timer); timer = null;
    const sent = rowsOf(state);
    const chat = unsaved();
    const name = state.family.name;
    const myPrefs = JSON.parse(JSON.stringify(state.prefs));
    const answer = await call('sync', {
      familyId: family.id, rev, changes: changes(sent),
      ...(name !== family.name ? { familyName: name } : {}),
      ...(same(myPrefs, prefs) ? {} : { prefs: myPrefs }),
      ...(chat.length ? { chat: chat.map((m) => ({ id: m.id, role: m.role, text: m.text, actions: m.actions || null, at: iso(m.at) })) } : {}),
    });
    if (!state) return;
    if (answer.left) { dropCopy(); state = null; location.reload(); return; }
    prefs = myPrefs;
    chat.forEach((m) => savedChat.add(m.id));
    if (!answer.same) {
      const fresh = take(answer, sent, name);
      onRemote(fresh);
    }
    dirty = !!timer; // changed again while that was going
    writeCopy();
    status(answer.refused ? { refused: answer.refused } : {});
  }

  const guard = async (fn) => {
    try { await fn(); setOnline(true); } catch (e) {
      if (e instanceof Offline) setOnline(false);
      else if (e.signedOut) {
        // Signed out from somewhere else, perhaps because this phone is lost. Only keep what was never sent.
        if (dirty) writeCopy(); else { dropCopy(); state = null; }
        emit('SIGNED_OUT'); }
      else { console.error('Sync problem', e); setOnline(false); }
    }
  };

  // ---------- Noticing other people's changes ----------
  // Asking is cheap: the answer comes from a cache, not the database.
  let lastTouch = Date.now();
  function poll() {
    const kitchen = location.hash.startsWith('#kitchen');
    const gap = kitchen ? 60e3 : Date.now() - lastTouch < 120e3 ? 10e3 : 30e3;
    setTimeout(async () => {
      if (state && online && watch && document.visibilityState === 'visible') {
        try { if ((await call(`version?watch=${encodeURIComponent(watch)}`)).rev !== rev) await backend.refresh(); } catch (e) { if (e instanceof Offline) setOnline(false); }
      }
      poll();
    }, gap);
  }

  const wrongPassword = 'Wrong email or password.';
  async function signedIn() { const s = await call('load'); user = s.user; return user; }

  const backend = {
    kind: 'online',
    isDemo: false,
    googleAvailable: google,
    label: 'Online: shared with your family',

    async init() {},
    onAuthChange(fn) { listeners.add(fn); },
    onStatus(fn) { onStatus = fn; },

    // ---------- Accounts ----------
    async getUser() {
      const copy = readCopy();
      try {
        this.loaded = await call('load', undefined, { timeout: copy ? 8000 : 25000 });
        user = this.loaded.user;
        return user;
      } catch (e) {
        if (e.signedOut) { if (copy && !copy.dirty) dropCopy(); return null; }
        if (e instanceof Offline && copy) { this.noSignal = true; user = copy.user; return user; }
        throw e;
      }
    },

    async signUp({ email, password, name, code }) {
      await call('signup', { email, password, name, code });
      return signedIn();
    },

    async signIn({ email, password }) {
      try { await call('auth/sign-in/email', { email, password }); } catch (e) {
        if (e.status === 429) throw new Error('Too many tries. Wait five minutes and try again.');
        throw e.status === 401 || e.status === 400 ? new Error(wrongPassword) : e;
      }
      return signedIn();
    },

    async signInWithGoogle() {
      const { url } = await call('auth/sign-in/social', { provider: 'google', callbackURL: '/app.html', errorCallbackURL: '/app.html' });
      location.href = url;
    },

    async updatePassword(password, current) {
      if (user.provider === 'google') { await call('account/password', { password }); user.provider = 'email'; return; }
      try { await call('auth/change-password', { currentPassword: current, newPassword: password, revokeOtherSessions: true }); } catch (e) {
        throw e.code === 'INVALID_PASSWORD' ? new Error('That isn’t your current password.') : e;
      }
      this.renewPush().catch(() => {}); // the server forgot every phone, including this one
    },

    resetMember: async (personId) => (await call('family/reset', { personId })).password,
    removeAccount: async (personId) => { family.inviteCode = (await call('family/remove', { personId })).code; await backend.refresh(); },
    updateAccount: ({ name }) => call('auth/update-user', { name }),

    // Resolves to false if there are changes that couldn't be sent first.
    async signOut({ force = false } = {}) {
      if (dirty && !force) { await this.flush(); if (dirty) return false; }
      await call('auth/sign-out', {});
      state = null; family = null; dirty = false;
      dropCopy();
      return true;
    },

    async deleteAccount() {
      await call('account/delete', {});
      state = null; family = null; dirty = false;
      dropCopy();
    },

    // ---------- The family ----------
    async loadFamily() {
      const copy = readCopy();
      const mine = copy && copy.user?.id === user?.id && copy.family ? copy : null;
      // We've only just tried and got nowhere, so open the saved copy rather than wait again.
      const noSignal = this.noSignal; this.noSignal = false;
      try {
        if (noSignal && mine) throw new Offline();
        const data = this.loaded || await call('load');
        this.loaded = null;
        user = data.user;
        if (!data.family) { dropCopy(); return { user, family: null, prefs: data.prefs }; }

        let sent = empty();
        let name = data.family.name;
        let left = [];
        let myPrefs = data.prefs;
        state = { family: { name }, chat: [], prefs: data.prefs };
        if (mine?.dirty && mine.family.id === data.family.id) {
          // Changes from last time that never got sent: keep them on top, and send them soon.
          state = openCopy(mine);
          sent = base; name = family.name;
          left = unsaved();
          if (!same(state.prefs, prefs)) myPrefs = state.prefs;
        }
        const out = take(data, sent, name);
        prefs = data.prefs;
        savedChat = new Set(data.chat.map((m) => m.id));
        left = left.filter((m) => !savedChat.has(m.id));
        dirty = !!mine?.dirty;
        state = null;
        return { ...out, user, personId: data.personId, prefs: myPrefs, chat: [...data.chat.map((m) => ({ id: m.id, role: m.role, text: m.text, actions: m.actions, at: ms(m.created_at) })), ...left] };
      } catch (e) {
        if (!mine || !(e instanceof Offline)) throw e;
        online = false;
        return { ...openCopy(mine), offline: true };
      }
    },

    async createFamily({ name, members = [], code }) {
      await call('family/create', { name, code, members: members.map(TABLES.people.toRow) });
    },
    joinFamily: (code) => call('family/join', { code }),
    claimPerson: (personId, person) => call('family/claim', person ? { person: TABLES.people.toRow(person) } : { personId }),
    async leaveFamily() {
      await this.flush();
      await call('family/leave', {});
      state = null; family = null; dirty = false;
      dropCopy();
    },
    async newInviteCode() { family.inviteCode = (await call('family/invite', {})).code; return family.inviteCode; },

    // ---------- Saving ----------
    // Kept on this phone at once, sent a moment later. Lots of quick changes go together.
    save(next) {
      state = next;
      lastTouch = Date.now();
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => { writeCopy(); this.flush(); }, 300);
    },
    flush: () => serial(() => guard(swap)),
    refresh: () => serial(() => guard(swap)),

    subscribe(fn, live) {
      onRemote = fn;
      state = live;
      writeCopy();
      if (!online) setOnline(false); // starts trying again
      status();
      if (dirty) this.flush();
      window.addEventListener('online', () => this.refresh());
      window.addEventListener('offline', () => setOnline(false));
      window.addEventListener('pointerdown', () => { lastTouch = Date.now(); }, { passive: true });
      // Closing the app: keep unsent changes on the phone, ready for next time.
      window.addEventListener('pagehide', () => { if (dirty) writeCopy(); });
      poll();
    },

    async clearChat() { await call('chat/clear', {}); },

    // ---------- Assistant (server/ai.js holds the key) ----------
    aiServer: ({ messages, model }) => call('ai/ask', { messages, model }, { timeout: 60000 }),
    aiStatus: async () => (await call('ai')).on,
    aiSetKey: async (key) => (await call('ai/key', { key })).on,

    // ---------- Notifications on this phone ----------
    async pushOn() {
      const reg = await navigator.serviceWorker.ready;
      return !!(await reg.pushManager?.getSubscription());
    },
    // Tells the server about this phone again, in case it was forgotten when a password changed.
    async renewPush() {
      const reg = await navigator.serviceWorker?.ready;
      const sub = await reg?.pushManager?.getSubscription();
      if (!sub) return false;
      if (Notification.permission === 'granted') await call('push/save', sub.toJSON()).catch((e) => console.warn('notifications', e.message));
      return true;
    },
    async enablePush() {
      const reg = await navigator.serviceWorker.ready;
      const { key } = await call('push');
      const bytes = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
      try { await call('push/save', sub.toJSON()); } catch (e) { await sub.unsubscribe(); throw e; }
    },
    async disablePush() {
      const reg = await navigator.serviceWorker?.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (!sub) return;
      await call('push/remove', { endpoint: sub.endpoint });
      await sub.unsubscribe();
    },
    testPush: () => call('push/test', {}),

    // ---------- Linked calendars, deleted things, recovery codes ----------
    feeds: async () => (await call('feeds')).feeds,
    addFeed: (feed) => call('feeds/add', feed, { timeout: 40000 }),
    removeFeed: (id) => call('feeds/remove', { id }),
    trash: async () => (await call('trash')).trash,
    restore: ({ kind, id }) => call('trash/restore', { kind, id }),
    hasRecovery: async () => (await call('recovery')).on,
    newRecovery: async (password) => (await call('recovery/new', { password })).code,
    async recover({ email, code, password }) { await call('recover', { email, code, password }); return this.signIn({ email, password }); },

    // ---------- The link for someone's own assistant ----------
    assistant: () => call('assistant'),
    newAssistantKey: async (canChange) => (await call('assistant/new', { canChange })).key,
    removeAssistant: () => call('assistant/remove', {}),

    // ---------- Private calendar link ----------
    calendarLink: async () => (await call('calendar-link')).url,
    setCalendarLink: async (on) => (await call('calendar-link', { on })).url,
  };
  return backend;
}
