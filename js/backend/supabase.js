// Online backend: real accounts (email or Google), a shared database so every
// phone sees the same family, and the assistant running on the server so the
// OpenRouter key is never in the app. Uses Supabase (free plan).

const iso = (ms) => (ms == null ? null : new Date(ms).toISOString());
const ms = (s) => (s == null ? null : Date.parse(s));

// How each table's rows map to what the app uses.
const TABLES = {
  people: {
    toRow: (p, fid) => ({
      family_id: fid, id: p.id, name: p.name, role: p.role, colour: p.colour, aliases: p.aliases || [],
      good_times: p.goodTimes || [], note: p.note || null, birthday: p.birthday || null, user_id: p.userId || null,
    }),
    fromRow: (r) => ({
      id: r.id, name: r.name, role: r.role, colour: r.colour, aliases: r.aliases || [], goodTimes: r.good_times || [],
      note: r.note || '', birthday: r.birthday || '', userId: r.user_id,
    }),
  },
  events: {
    toRow: (e, fid) => ({
      family_id: fid, id: e.id, title: e.title, people: e.people, start_at: iso(e.start), end_at: iso(e.end), all_day: !!e.allDay,
      location: e.location || null, notes: e.notes || null, source: e.source || null, created_by: e.createdBy || null,
    }),
    fromRow: (r) => ({
      id: r.id, title: r.title, people: r.people, start: ms(r.start_at), end: ms(r.end_at), allDay: r.all_day,
      location: r.location || '', notes: r.notes || '', source: r.source, createdBy: r.created_by,
    }),
  },
  relays: {
    toRow: (x, fid) => ({
      family_id: fid, id: x.id, from_person: x.from, to_person: x.to, kind: x.kind, text: x.text, created_at: iso(x.created),
      not_before: iso(x.notBefore), deliver_at: iso(x.deliverAt), delivered_at: iso(x.deliveredAt), status: x.status,
      reply: x.reply || null, replied_at: iso(x.repliedAt), chases: x.chases || 0, last_nudged_at: iso(x.lastNudgedAt),
      urgent: !!x.urgent, self: !!x.self,
    }),
    fromRow: (r) => ({
      id: r.id, from: r.from_person, to: r.to_person, kind: r.kind, text: r.text, created: ms(r.created_at),
      notBefore: ms(r.not_before), deliverAt: ms(r.deliver_at), deliveredAt: ms(r.delivered_at), status: r.status,
      reply: r.reply, repliedAt: ms(r.replied_at), chases: r.chases, lastNudgedAt: ms(r.last_nudged_at), urgent: r.urgent, self: r.self,
    }),
  },
  memories: {
    toRow: (m, fid) => ({
      family_id: fid, id: m.id, about: m.about || 'all', text: m.text, private: !!m.private, owner_user: m.ownerUser || null,
      owner_person: m.ownerPerson || null, source: m.source || 'user', created_at: iso(m.created),
    }),
    fromRow: (r) => ({
      id: r.id, about: r.about, text: r.text, private: r.private, ownerUser: r.owner_user, ownerPerson: r.owner_person,
      source: r.source, created: ms(r.created_at),
    }),
  },
  // Shopping, meals, chores and countdowns share one flexible table.
  items: {
    toRow: (x, fid) => {
      const { id, kind, ...data } = x;
      return { family_id: fid, id, kind, data };
    },
    fromRow: (r) => ({ ...(r.data || {}), id: r.id, kind: r.kind }),
  },
};

export async function createSupabaseBackend(config) {
  const { createClient } = await import('../vendor/supabase.js');
  const sb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });

  let familyId = null;
  let userId = null;
  const saved = { people: new Map(), events: new Map(), relays: new Map(), memories: new Map(), items: new Map() };
  const savedChat = new Set();
  let savedPrefs = '';
  let savedFamilyName = '';
  let saveTimer = null;
  let saving = Promise.resolve();
  let pendingState = null;

  const fail = (error) => { if (error) throw new Error(error.message || String(error)); };
  const publicUser = (u) => u && ({
    id: u.id, email: u.email, name: u.user_metadata?.full_name || u.user_metadata?.name || '',
    provider: u.app_metadata?.provider || 'email', createdAt: Date.parse(u.created_at), avatar: u.user_metadata?.avatar_url || '',
  });

  const remember = (table, rows) => {
    saved[table] = new Map(rows.map((r) => [r.id, JSON.stringify(TABLES[table].toRow(r, familyId))]));
  };

  async function flush() {
    const state = pendingState;
    pendingState = null;
    if (!state || !familyId) return;

    for (const table of Object.keys(TABLES)) {
      const now = new Map((state[table] || []).map((r) => [r.id, TABLES[table].toRow(r, familyId)]));
      const changed = [];
      for (const [id, row] of now) {
        const json = JSON.stringify(row);
        if (saved[table].get(id) !== json) changed.push(row);
      }
      const removed = [...saved[table].keys()].filter((id) => !now.has(id));
      if (changed.length) {
        const { error } = await sb.from(table).upsert(changed);
        if (error) { console.warn(`Saving ${table} failed`, error); continue; }
      }
      if (removed.length) {
        const { error } = await sb.from(table).delete().eq('family_id', familyId).in('id', removed);
        if (error) console.warn(`Deleting from ${table} failed`, error);
      }
      saved[table] = new Map([...now].map(([id, row]) => [id, JSON.stringify(row)]));
    }

    if (state.family && state.family.name !== savedFamilyName) {
      await sb.from('families').update({ name: state.family.name }).eq('id', familyId);
      savedFamilyName = state.family.name;
    }
    const prefs = JSON.stringify(state.prefs);
    if (prefs !== savedPrefs) {
      await sb.from('profiles').update({ prefs: state.prefs }).eq('user_id', userId);
      savedPrefs = prefs;
    }
    const newChat = state.chat.filter((m) => !savedChat.has(m.id));
    if (newChat.length) {
      const { error } = await sb.from('assistant_messages').insert(newChat.map((m) => ({
        user_id: userId, role: m.role, text: m.text, actions: m.actions || null, created_at: iso(m.at),
      })));
      if (!error) newChat.forEach((m) => savedChat.add(m.id));
    }
  }

  const listeners = new Set();
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_DELETED') listeners.forEach((fn) => fn(event));
  });

  return {
    kind: 'supabase',
    isDemo: false,
    googleAvailable: true,
    label: 'Online: shared with your family',
    client: sb,

    async init() {},
    onAuthChange(fn) { listeners.add(fn); },

    async getUser() {
      const { data } = await sb.auth.getSession();
      userId = data.session?.user?.id || null;
      return publicUser(data.session?.user);
    },

    async signUp({ email, password, name }) {
      const { data, error } = await sb.auth.signUp({
        email, password, options: { data: { full_name: name }, emailRedirectTo: location.origin + location.pathname },
      });
      fail(error);
      if (!data.session) return { needsConfirm: true };
      userId = data.user.id;
      return publicUser(data.user);
    },

    async signIn({ email, password }) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error && /confirm/i.test(error.message)) throw new Error('Check your email and tap the link to confirm your account first.');
      if (error) throw new Error('Wrong email or password.');
      userId = data.user.id;
      return publicUser(data.user);
    },

    async signInWithGoogle() {
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google', options: { redirectTo: location.origin + location.pathname },
      });
      fail(error); // On success the page goes to Google and comes back.
    },

    async resetPassword(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname + '#settings' });
      fail(error);
    },

    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      fail(error);
    },

    async updateAccount({ name }) {
      await sb.auth.updateUser({ data: { full_name: name } });
      await sb.from('profiles').update({ display_name: name }).eq('user_id', userId);
    },

    async signOut() {
      await sb.auth.signOut();
      familyId = null;
    },

    async deleteAccount() {
      const { error } = await sb.rpc('delete_my_account');
      fail(error);
      await sb.auth.signOut();
    },

    async loadFamily() {
      const { data: s } = await sb.auth.getSession();
      const user = s.session?.user;
      if (!user) return null;
      userId = user.id;
      const { data: profile, error } = await sb.from('profiles').select('*').eq('user_id', user.id).maybeSingle();
      fail(error);
      savedPrefs = JSON.stringify(profile?.prefs || {});
      if (!profile?.family_id) return { user: publicUser(user), family: null, prefs: profile?.prefs };
      familyId = profile.family_id;

      const q = (t) => sb.from(t).select('*').eq('family_id', familyId);
      const [fam, people, events, relays, memories, chat, items] = await Promise.all([
        sb.from('families').select('*').eq('id', familyId).single(),
        q('people'), q('events'), q('relays'), q('memories'),
        sb.from('assistant_messages').select('*').eq('user_id', user.id).order('created_at', { ascending: true }).limit(200),
        q('items'),
      ]);
      for (const r of [fam, people, events, relays, memories, chat]) fail(r.error);
      // The items table arrives with migration 0002; carry on without it if it isn't there yet.
      if (items.error) console.warn('Lists unavailable until migration 0002 is run', items.error);

      const out = {
        user: publicUser(user),
        family: { id: fam.data.id, name: fam.data.name, inviteCode: fam.data.invite_code, createdBy: fam.data.created_by },
        people: people.data.map(TABLES.people.fromRow),
        events: events.data.map(TABLES.events.fromRow),
        relays: relays.data.map(TABLES.relays.fromRow),
        memories: memories.data.map(TABLES.memories.fromRow),
        items: (items.data || []).map(TABLES.items.fromRow),
        chat: chat.data.map((m) => ({ id: m.id, role: m.role, text: m.text, actions: m.actions, at: ms(m.created_at) })),
        personId: profile.person_id,
        prefs: profile.prefs || {},
      };
      savedFamilyName = out.family.name;
      for (const t of Object.keys(TABLES)) remember(t, out[t]);
      savedChat.clear();
      out.chat.forEach((m) => savedChat.add(m.id));
      return out;
    },

    async createFamily({ name, seedDemo, now }) {
      const { data, error } = await sb.rpc('create_family', { family_name: name });
      fail(error);
      familyId = data.id;
      if (seedDemo) {
        const { demoData } = await import('../store.js');
        const d = demoData(now);
        for (const t of Object.keys(TABLES)) {
          saved[t] = new Map();
          if (d[t]?.length) {
            const { error: e2 } = await sb.from(t).insert(d[t].map((r) => TABLES[t].toRow(r, familyId)));
            fail(e2);
          }
        }
      }
      return { id: data.id, name: data.name, inviteCode: data.invite_code };
    },

    async joinFamily(code) {
      const { data, error } = await sb.rpc('join_family', { code });
      if (error) throw new Error(/No family/.test(error.message) ? 'No family with that code. Check it and try again.' : error.message);
      familyId = data.id;
      return { id: data.id, name: data.name, inviteCode: data.invite_code };
    },

    async claimPerson(personId, newPerson) {
      if (newPerson) {
        const { error } = await sb.from('people').insert(TABLES.people.toRow({ ...newPerson, userId }, familyId));
        fail(error);
      }
      const id = newPerson ? newPerson.id : personId;
      await sb.from('people').update({ user_id: null }).eq('family_id', familyId).eq('user_id', userId).neq('id', id);
      const { error } = await sb.from('people').update({ user_id: userId }).eq('family_id', familyId).eq('id', id);
      fail(error);
      const { error: e2 } = await sb.from('profiles').update({ person_id: id }).eq('user_id', userId);
      fail(e2);
    },

    async leaveFamily() {
      await sb.from('people').update({ user_id: null }).eq('family_id', familyId).eq('user_id', userId);
      await sb.from('profiles').update({ family_id: null, person_id: null }).eq('user_id', userId);
      familyId = null;
    },

    async newInviteCode() {
      const { data, error } = await sb.rpc('new_invite_code');
      fail(error);
      return data;
    },

    // Saves are batched: lots of quick changes become one trip to the database.
    save(state) {
      pendingState = state;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => { saving = saving.then(flush).catch((e) => console.warn('Save failed', e)); }, 400);
    },

    // Live updates: when someone else changes something, reload.
    subscribe(onRemote) {
      if (!familyId) return;
      let t = null;
      const reload = () => {
        clearTimeout(t);
        t = setTimeout(async () => {
          if (pendingState) return; // our own change is still being saved
          await saving;
          try { onRemote(await this.loadFamily()); } catch (e) { console.warn(e); }
        }, 800);
      };
      const ch = sb.channel(`family-${familyId}`);
      for (const table of ['people', 'events', 'relays', 'memories', 'items', 'families']) {
        ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: table === 'families' ? `id=eq.${familyId}` : `family_id=eq.${familyId}` }, reload);
      }
      ch.subscribe();
    },

    async clearChat() {
      await sb.from('assistant_messages').delete().eq('user_id', userId);
      savedChat.clear();
    },

    // The assistant runs on the server (supabase/functions/ai), which holds the key.
    async aiServer({ messages, model }) {
      const { data, error } = await sb.functions.invoke('ai', { body: { messages, model } });
      if (error) {
        let detail = error.message;
        try { detail = (await error.context?.json())?.error || detail; } catch { /* keep message */ }
        throw new Error(detail);
      }
      return data;
    },
  };
}
