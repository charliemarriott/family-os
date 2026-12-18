// Demo mode backend: accounts and family data live in this browser only.
//
// It behaves like the real online backend (sign up, sign in, families, invite
// codes, private memories) so everything can be built and tried before any
// online service is set up. Passwords are hashed, but this is NOT real security:
// anyone with this device can read the data. It's for trying things out.

import { demoData, uid } from '../store.js';

const K = {
  accounts: 'familyos.v2.accounts',
  session: 'familyos.v2.session',
  family: (id) => `familyos.v2.family.${id}`,
  user: (id) => `familyos.v2.user.${id}`,
};

const read = (k, fallback = null) => {
  try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
};
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

async function hash(password, salt) {
  const data = new TextEncoder().encode(`${salt}:${password}`);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function inviteCode() {
  const words = ['APPLE', 'MAPLE', 'RIVER', 'OTTER', 'CEDAR', 'TULIP', 'ROBIN', 'HAZEL', 'BADGER', 'COMET'];
  return `${words[Math.floor(Math.random() * words.length)]}-${Math.floor(1000 + Math.random() * 9000)}`;
}

export function createLocalBackend() {
  let listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn());

  const accounts = () => read(K.accounts, []);
  const currentUser = () => {
    const s = read(K.session);
    return s ? accounts().find((a) => a.id === s.userId) || null : null;
  };
  const publicUser = (a) => a && ({ id: a.id, email: a.email, name: a.name, provider: a.provider || 'email', createdAt: a.createdAt });

  return {
    kind: 'local',
    isDemo: true,
    googleAvailable: false,
    label: 'Demo mode: saved on this device only',

    async init() {},

    onAuthChange(fn) { listeners.add(fn); },

    async getUser() {
      return publicUser(currentUser());
    },

    async signUp({ email, password, name }) {
      email = email.trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error('That email address doesn’t look right.');
      if ((password || '').length < 8) throw new Error('Use at least 8 characters for your password.');
      const list = accounts();
      if (list.some((a) => a.email === email)) throw new Error('There’s already an account with that email. Try signing in.');
      const salt = uid();
      const acct = { id: uid(), email, name: name?.trim() || email.split('@')[0], salt, pw: await hash(password, salt), createdAt: Date.now() };
      write(K.accounts, [...list, acct]);
      write(K.user(acct.id), { familyId: null, personId: null, prefs: {}, chat: [] });
      write(K.session, { userId: acct.id });
      emit();
      return publicUser(acct);
    },

    async signIn({ email, password }) {
      email = email.trim().toLowerCase();
      const acct = accounts().find((a) => a.email === email);
      if (!acct || acct.pw !== await hash(password, acct.salt)) throw new Error('Wrong email or password.');
      write(K.session, { userId: acct.id });
      emit();
      return publicUser(acct);
    },

    // One tap "look around" account, so nobody has to type anything to try it.
    async signInGuest() {
      const email = 'guest@demo.familyos';
      let acct = accounts().find((a) => a.email === email);
      if (!acct) {
        acct = { id: uid(), email, name: 'Guest', salt: '', pw: '', provider: 'guest', createdAt: Date.now() };
        write(K.accounts, [...accounts(), acct]);
        write(K.user(acct.id), { familyId: null, personId: null, prefs: {}, chat: [] });
      }
      write(K.session, { userId: acct.id });
      emit();
      return publicUser(acct);
    },

    async signInWithGoogle() {
      throw new Error('Google sign-in is switched on once the online database is set up. See Settings, Connection.');
    },

    async resetPassword() {
      throw new Error('In demo mode there’s no email to send a reset link to. Sign up again with another email, or reset demo data.');
    },

    async updatePassword(password) {
      const me = currentUser();
      if (!me) throw new Error('Not signed in.');
      if ((password || '').length < 8) throw new Error('Use at least 8 characters.');
      const list = accounts().map((a) => (a.id === me.id ? { ...a, salt: a.salt || uid() } : a));
      const a = list.find((x) => x.id === me.id);
      a.pw = await hash(password, a.salt);
      write(K.accounts, list);
    },

    async updateAccount({ name }) {
      const me = currentUser();
      write(K.accounts, accounts().map((a) => (a.id === me.id ? { ...a, name } : a)));
    },

    async signOut() {
      localStorage.removeItem(K.session);
      emit();
    },

    async deleteAccount() {
      const me = currentUser();
      if (!me) return;
      const u = read(K.user(me.id), {});
      if (u.familyId) {
        const fam = read(K.family(u.familyId));
        if (fam) {
          fam.people.forEach((p) => { if (p.userId === me.id) p.userId = null; });
          fam.memories = fam.memories.filter((m) => !(m.private && m.ownerUser === me.id));
          write(K.family(u.familyId), fam);
        }
      }
      localStorage.removeItem(K.user(me.id));
      write(K.accounts, accounts().filter((a) => a.id !== me.id));
      localStorage.removeItem(K.session);
      emit();
    },

    // ----- Families -----
    async loadFamily() {
      const me = currentUser();
      if (!me) return null;
      const u = read(K.user(me.id), {});
      if (!u.familyId) return { user: publicUser(me), family: null, prefs: u.prefs };
      const fam = read(K.family(u.familyId));
      if (!fam) return { user: publicUser(me), family: null, prefs: u.prefs };
      return {
        user: publicUser(me),
        family: fam.family,
        people: fam.people,
        events: fam.events,
        relays: fam.relays,
        items: fam.items || [],
        // Private memories only show to whoever saved them.
        memories: fam.memories.filter((m) => !m.private || m.ownerUser === me.id),
        chat: u.chat || [],
        personId: u.personId,
        prefs: u.prefs || {},
      };
    },

    async createFamily({ name, seedDemo, now }) {
      const me = currentUser();
      const id = uid();
      const data = seedDemo ? demoData(now) : { people: [], events: [], relays: [], memories: [], items: [] };
      const fam = { family: { id, name: name || 'Our family', inviteCode: inviteCode(), createdBy: me.id }, ...data };
      write(K.family(id), fam);
      const u = read(K.user(me.id), {});
      write(K.user(me.id), { ...u, familyId: id, personId: null });
      return fam.family;
    },

    async joinFamily(code) {
      const me = currentUser();
      code = code.trim().toUpperCase();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k.startsWith('familyos.v2.family.')) continue;
        const fam = read(k);
        if (fam?.family?.inviteCode === code) {
          const u = read(K.user(me.id), {});
          write(K.user(me.id), { ...u, familyId: fam.family.id, personId: null });
          return fam.family;
        }
      }
      throw new Error('No family with that code on this device. In demo mode, families only exist in this browser.');
    },

    // Link this account to a person in the family (or create a new person).
    async claimPerson(personId, newPerson) {
      const me = currentUser();
      const u = read(K.user(me.id), {});
      const fam = read(K.family(u.familyId));
      if (newPerson) fam.people.push({ ...newPerson, userId: me.id });
      const id = newPerson ? newPerson.id : personId;
      fam.people.forEach((p) => {
        if (p.userId === me.id && p.id !== id) p.userId = null;
        if (p.id === id) p.userId = me.id;
      });
      write(K.family(u.familyId), fam);
      write(K.user(me.id), { ...u, personId: id });
    },

    async leaveFamily() {
      const me = currentUser();
      const u = read(K.user(me.id), {});
      const fam = read(K.family(u.familyId));
      if (fam) {
        fam.people.forEach((p) => { if (p.userId === me.id) p.userId = null; });
        write(K.family(u.familyId), fam);
      }
      write(K.user(me.id), { ...u, familyId: null, personId: null });
    },

    async newInviteCode() {
      const me = currentUser();
      const u = read(K.user(me.id), {});
      const fam = read(K.family(u.familyId));
      fam.family.inviteCode = inviteCode();
      write(K.family(u.familyId), fam);
      return fam.family.inviteCode;
    },

    // ----- Saving -----
    save(state) {
      const me = currentUser();
      if (!me || !state.family) return;
      const key = K.family(state.family.id);
      const fam = read(key) || {};
      // Keep other people's private memories that this account can't see.
      const hidden = (fam.memories || []).filter((m) => m.private && m.ownerUser !== me.id);
      write(key, {
        family: { ...fam.family, name: state.family.name },
        people: state.people,
        events: state.events,
        relays: state.relays,
        items: state.items || [],
        memories: [...hidden, ...state.memories],
      });
      const u = read(K.user(me.id), {});
      write(K.user(me.id), { ...u, prefs: state.prefs, chat: state.chat.slice(-200) });
    },

    // Other tabs in the same browser count as "other devices" in demo mode.
    subscribe(onRemote) {
      window.addEventListener('storage', async (e) => {
        if (e.key && e.key.startsWith('familyos.v2.family.')) onRemote(await this.loadFamily());
      });
    },

    // ----- AI -----
    aiServer: null,
  };
}
