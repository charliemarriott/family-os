// Everything about families: who's in one, who may see and change what, and
// swapping changes with phones. Every rule about privacy lives in this file.

import { randomBytes } from 'node:crypto';
import { query, transaction } from './db.js';
import { PARTS, same } from '../js/backend/sync.js';

export class Refused extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// ---------- What each table accepts from a phone ----------
const text = (max, { empty = false } = {}) => (v) => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const maybe = (check) => (v) => v === null || check(v);
const oneOf = (...xs) => (v) => xs.includes(v);
const bool = (v) => typeof v === 'boolean';
const time = (v) => typeof v === 'string' && v.length < 40 && !Number.isNaN(Date.parse(v)) && Math.abs(Date.parse(v)) < 2e14;
const id = (v) => typeof v === 'string' && /^[\w-]{1,60}$/.test(v);
const ids = (v) => Array.isArray(v) && v.length > 0 && v.length <= 50 && v.every(id);
const day = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const json = (max) => (v) => v !== null && typeof v === 'object' && JSON.stringify(v).length <= max;
const goodTimes = (v) => Array.isArray(v) && v.length <= 20 && v.every((w) => Array.isArray(w) && w.length === 2 && w.every((n) => Number.isInteger(n) && n >= 0 && n <= 1440));

// What saying yes to a message does. Other phones and assistants act on this, so check its shape.
const moment = (v) => Number.isFinite(v) && Math.abs(v) < 2e14;
const plan = (v) => json(4000)(v) && oneOf('lift', 'lifts', 'event')(v.type) && moment(v.start) && (v.end == null || moment(v.end))
  && (v.title == null || typeof v.title === 'string') && (v.event == null || id(v.event)) && (v.people == null || (Array.isArray(v.people) && v.people.every(id)))
  && (v.type !== 'lifts' || (Array.isArray(v.list) && v.list.length > 0 && v.list.length <= 30 && v.list.every((x) => id(x?.event) && moment(x.start))));

const TABLES = {
  people: {
    name: text(40), role: oneOf('parent', 'child'), colour: (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v),
    aliases: (v) => Array.isArray(v) && v.length <= 20 && v.every(text(40)), good_times: goodTimes, note: maybe(text(500)), birthday: maybe(day),
    independent: maybe(bool),
  },
  events: {
    title: text(200), people: ids, start_at: time, end_at: time, all_day: bool, location: maybe(text(200)), notes: maybe(text(4000)),
    source: maybe(text(20)), created_by: maybe(id), repeat: maybe(oneOf('day', 'weekday', 'week', 'fortnight', 'month', 'year')),
    repeat_until: maybe(time), skips: (v) => Array.isArray(v) && v.length <= 1000 && v.every(day),
  },
  relays: {
    from_person: id, to_person: id, kind: oneOf('ask', 'remind', 'tell'), text: text(2000), created_at: time, not_before: maybe(time),
    deliver_at: maybe(time), delivered_at: maybe(time), status: oneOf('queued', 'delivered', 'done'), reply: maybe(text(2000)), replied_at: maybe(time),
    chases: (v) => Number.isInteger(v) && v >= 0 && v < 10000, last_nudged_at: maybe(time), urgent: bool, self: bool,
    action: maybe(plan),
  },
  memories: { about: id, text: text(2000), private: bool, owner_person: maybe(id), source: text(20), created_at: time },
  items: { kind: oneOf('shop', 'meal', 'chore', 'countdown', 'lift', 'kit', 'renewal', 'gift', 'found', 'usuals', 'sorted'), data: json(20000) },
};
const NAMES = Object.keys(TABLES);
const JSONB = new Set(['good_times', 'data', 'action']);
// Added later, so a phone still on an older version of the app won't send them.
const OPTIONAL = new Set(['independent', 'action']);
// Set once, when the row is made.
// In a message to someone else, these belong to whoever got it, and these to whoever wrote it.
const ANSWER = ['reply', 'replied_at'];
const WORDING = ['kind', 'text', 'not_before', 'urgent'];
const FIXED = { relays: ['from_person', 'to_person', 'created_at', 'self', 'action'], memories: ['owner_person', 'created_at', 'private'] };

const value = (k, v) => (JSONB.has(k) && v !== null ? JSON.stringify(v) : v);

function clean(table, row, { partial = false } = {}) {
  const out = {};
  if (!row || typeof row !== 'object') throw new Refused(`${table}: nothing sent`);
  for (const [k, check] of Object.entries(TABLES[table])) {
    if (!(k in row)) { if (partial || OPTIONAL.has(k)) continue; throw new Refused(`${table}: missing ${k}`); }
    if (partial && FIXED[table]?.includes(k)) continue;
    if (!check(row[k])) throw new Refused(`${table}: bad ${k}`);
    out[k] = row[k];
  }
  return out;
}

// ---------- Codes ----------
const pick = (letters, n) => Array.from(randomBytes(n), (b) => letters[b % letters.length]).join('');
export function inviteCode() {
  const words = ['APPLE', 'MAPLE', 'RIVER', 'OTTER', 'CEDAR', 'TULIP', 'ROBIN', 'HAZEL'];
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L mix-ups
  return `${words[randomBytes(1)[0] % words.length]}-${pick(letters, 5)}-${pick(letters, 5)}`;
}

// ---------- Joining ----------
export async function findInvite(code) {
  if (typeof code !== 'string' || code.length > 40) return null;
  return (await query('select id from families where invite_code = $1', [code.trim().toUpperCase()]))[0]?.id ?? null;
}

// One family unless MAX_FAMILIES says otherwise, so strangers who find the
// website can't use this database.
export async function roomForFamily(db = { query: async (q) => ({ rows: await query(q) }) }) {
  const { rows } = await db.query('select count(*)::int as n from families');
  return rows[0].n < (+process.env.MAX_FAMILIES || 1);
}

// Until the first family exists, SETUP_CODE stops a stranger getting there first.
export const setupCodeOk = (code) => !process.env.SETUP_CODE || String(code || '').trim().toUpperCase() === process.env.SETUP_CODE.toUpperCase();

export async function membership(userId) {
  const [p] = await query('select p.family_id, p.person_id, f.owner = p.user_id as is_owner from profiles p left join families f on f.id = p.family_id where p.user_id = $1', [userId]);
  return { userId, familyId: p?.family_id ?? null, personId: p?.person_id ?? null, isOwner: !!p?.is_owner };
}

const setFamily = (c, userId, familyId) => c.query(
  'insert into profiles (user_id, family_id) values ($1, $2) on conflict (user_id) do update set family_id = $2, person_id = null, joined_at = now()', [userId, familyId]);

export function createFamily(me, { name, members = [], code }) {
  if (me.familyId) throw new Refused('You’re already in a family.');
  if (!setupCodeOk(code)) throw new Refused('To start the family here, open the private set-up link first.', 403);
  if (!text(60)(name)) throw new Refused('Give the family a name.');
  if (!Array.isArray(members) || members.length > 30) throw new Refused('That’s too many people.');
  return transaction(async (c) => {
    await c.query('select pg_advisory_xact_lock(4200002)');
    if (!await roomForFamily(c)) throw new Refused('A family is already set up here. Ask them for the invite code.', 403);
    const { rows: [f] } = await c.query('insert into families (name, invite_code, owner) values ($1, $2, $3) returning id', [name.trim(), inviteCode(), me.userId]);
    for (const m of members) {
      if (!id(m.id) || m.id === 'all') throw new Refused('That name won’t work.');
      await insert(c, 'people', f.id, m.id, clean('people', m));
    }
    await setFamily(c, me.userId, f.id);
  });
}

export async function joinFamily(me, code) {
  if (me.familyId) throw new Refused('You’re already in a family.');
  const fid = await findInvite(code);
  if (!fid) throw new Refused('No family with that code. Check it and try again.', 404);
  await transaction((c) => setFamily(c, me.userId, fid));
}

// Say which person you are. Someone else's person can't be taken.
export function claimPerson(me, { personId, person }) {
  if (!me.familyId) throw new Refused('Join a family first.');
  return transaction(async (c) => {
    await lock(c, me.familyId);
    // Swapping would show you messages meant for the other person.
    const { rows: [already] } = await c.query('select id from people where family_id = $1 and user_id = $2', [me.familyId, me.userId]);
    if (already && already.id !== (person ? person.id : personId)) throw new Refused('You’ve already said who you are. To change it, leave the family and join again.', 409);
    if (person) {
      if (!id(person.id) || person.id === 'all') throw new Refused('That name won’t work.');
      if (!await insert(c, 'people', me.familyId, person.id, clean('people', person))) throw new Refused('Someone with that name was just added. Pick them from the list.');
    }
    const pid = person ? person.id : personId;
    const { rows: [p] } = await c.query('select user_id from people where family_id = $1 and id = $2', [me.familyId, pid]);
    if (!p) throw new Refused('That person isn’t in the family any more.', 404);
    if (p.user_id && p.user_id !== me.userId) throw new Refused('Someone has already signed up as that person.', 409);
    await c.query('update people set user_id = case when id = $3 then $2 end where family_id = $1 and (id = $3 or user_id = $2)', [me.familyId, me.userId, pid]);
    await c.query('update profiles set person_id = $2 where user_id = $1', [me.userId, pid]);
    await bump(c, me.familyId);
  });
}

export async function leaveFamily(me, { deleteAccount = false } = {}) {
  await transaction(async (c) => {
    if (me.familyId) {
      await lock(c, me.familyId);
      await c.query('update people set user_id = null where family_id = $1 and user_id = $2', [me.familyId, me.userId]);
      await c.query('delete from memories where family_id = $1 and private and owner_user = $2', [me.familyId, me.userId]);
      await c.query('delete from trash where family_id = $1 and owner_user = $2', [me.familyId, me.userId]);
      // Someone else could sign up as this person later, and mustn't find their messages.
      if (me.personId) await c.query('delete from relays where family_id = $1 and $2 in (from_person, to_person)', [me.familyId, me.personId]);
      // Calendars they linked go with them.
      await c.query(`delete from events where family_id = $1 and source in (select 'feed:' || id from feeds where family_id = $1 and added_by = $2)`, [me.familyId, me.userId]);
      await c.query('delete from feeds where family_id = $1 and added_by = $2', [me.familyId, me.userId]);
      await c.query('update memories set owner_user = null where family_id = $1 and owner_user = $2', [me.familyId, me.userId]);
      await c.query('update profiles set family_id = null, person_id = null where user_id = $1', [me.userId]);
      // If the owner goes, a parent with an account takes over, or whoever's been here longest.
      await c.query(`update families f set owner = (
          select p.user_id from profiles p left join people x on x.family_id = p.family_id and x.id = p.person_id
          where p.family_id = f.id order by (x.role = 'parent') desc nulls last, p.joined_at limit 1)
        where f.id = $1 and f.owner = $2`, [me.familyId, me.userId]);
      // Nobody left to look after it or see it: delete the lot.
      await c.query('delete from families f where f.id = $1 and not exists (select 1 from profiles p where p.family_id = f.id)', [me.familyId]);
      await bump(c, me.familyId);
    }
    await c.query('delete from push_subscriptions where user_id = $1', [me.userId]);
    await c.query('delete from assistant_keys where user_id = $1', [me.userId]);
    await c.query('delete from quick_keys where user_id = $1', [me.userId]);
    if (deleteAccount) await c.query('delete from "user" where id = $1', [me.userId]);
  });
}

export async function newInvite(me) {
  if (!me.isOwner) throw new Refused('Only the person who set up the family can change the code.', 403);
  const code = inviteCode();
  await query('update families set invite_code = $2, rev = rev + 1 where id = $1', [me.familyId, code]);
  return code;
}

// Takes away someone's way in, for a stranger who got the code or someone who
// shouldn't be here any more. They stay in the list, without an account. The
// code and the calendar link change too, because they knew both.
export async function removeAccount(me, personId) {
  if (!me.isOwner) throw new Refused('Only the person who set up the family can do this.', 403);
  const [them] = await query('select user_id from people where family_id = $1 and id = $2 and user_id is not null', [me.familyId, String(personId)]);
  if (!them) throw new Refused('They don’t have an account here.', 404);
  if (them.user_id === me.userId) throw new Refused('To leave the family yourself, use Settings.');
  await leaveFamily({ userId: them.user_id, familyId: me.familyId, personId: String(personId) });
  await query('update profiles set family_id = null where family_id = $1 and person_id is null', [me.familyId]); // anyone who used the code and went no further
  await calendarLink(me, false);
  return newInvite(me);
}

export async function calendarLink(me, on) {
  if (!me.familyId) throw new Refused('Join a family first.');
  if (on === undefined) return (await query('select calendar_token from families where id = $1', [me.familyId]))[0]?.calendar_token ?? null;
  const token = on ? randomBytes(24).toString('hex') : null;
  await query('update families set calendar_token = $2 where id = $1', [me.familyId, token]);
  return token;
}

// ---------- Swapping changes ----------
const lock = (c, fid) => c.query('select 1 from families where id = $1 for update', [fid]);
const bump = async (c, fid) => (await c.query('update families set rev = rev + 1 where id = $1 returning rev', [fid])).rows[0]?.rev;

async function insert(c, table, fid, rowId, cols) {
  const keys = Object.keys(cols);
  const { rowCount } = await c.query(
    `insert into ${table} (family_id, id, ${keys.join(', ')}) values ($1, $2, ${keys.map((_, i) => `$${i + 3}`).join(', ')}) on conflict do nothing`,
    [fid, rowId, ...keys.map((k) => value(k, cols[k]))]);
  return rowCount;
}

// Which rows of a table this person may see ($1 family, $2 user, $3 person).
const SEE = {
  people: 'family_id = $1', events: 'family_id = $1',
  // Present ideas are hidden from whoever they're for.
  // A letter someone shared is theirs until they've checked it.
  items: `family_id = $1 and (kind <> 'gift' or data->>'for' is distinct from $3) and (kind <> 'found' or data->>'by' = $3)`,
  relays: 'family_id = $1 and $3 in (from_person, to_person)',
  memories: 'family_id = $1 and (not private or owner_user = $2)',
};
// Events from a linked calendar are changed where they came from, not here.
const NOT_LINKED = `coalesce(source, '') not like 'feed:%'`;
// Extra limits on what they may remove.
const REMOVE = { people: 'and user_id is null', relays: 'and from_person = $3', events: `and ${NOT_LINKED}` };
const uses = (sql, n) => (sql.includes(`$${n}`) ? '' : ` and $${n}::text is not distinct from $${n}::text`);

async function apply(c, me, table, change) {
  const who = [me.familyId, me.userId, me.personId];
  if (!id(change.id)) throw new Refused('bad id');
  if (change.op === 'insert') {
    const cols = clean(table, change.row);
    if (table === 'events' && cols.source?.startsWith('feed:')) throw new Refused('Linked calendars are added by the server.');
    if (change.id === 'all') throw new Refused('bad id');
    if (table === 'relays' && cols.from_person !== me.personId) throw new Refused('You can only send messages as yourself.', 403);
    // Nobody can write the other person's answer for them.
    if (table === 'relays' && cols.to_person !== me.personId) {
      cols.self = false; cols.reply = null; cols.replied_at = null;
      if (cols.status === 'done') cols.status = 'delivered';
    }
    if (table === 'items' && cols.kind === 'found') cols.data = { ...cols.data, by: me.personId };
    if (table === 'memories') { cols.owner_user = me.userId; cols.owner_person = me.personId; }
    if (!await insert(c, table, me.familyId, change.id, cols) && cols.kind === 'meal') {
      // Two people planned the same night. The first one stays, and the second is told.
      const { rows: [m] } = await c.query('select data from items where family_id = $1 and id = $2', [me.familyId, change.id]);
      if (m && !same(m.data, cols.data)) throw new Refused('Someone has already planned that dinner.');
    }
    // Undoing a delete puts the same thing back, so it's not deleted any more.
    await c.query('delete from trash where family_id = $1 and kind = $2 and id = $3 and (owner_user is null or owner_user = $4)', [me.familyId, table, change.id, me.userId]);
  } else if (change.op === 'update') {
    const cols = clean(table, change.patch, { partial: true });
    if (table === 'relays') {
      const { rows: [r] } = await c.query('select from_person, to_person from relays where family_id = $1 and id = $2 and $3 in (from_person, to_person)', [me.familyId, change.id, me.personId]);
      if (!r) return;
      if (r.to_person !== me.personId) {
        if (cols.status === 'done') throw new Refused('Only the person asked can answer.', 403);
        for (const k of ANSWER) delete cols[k];
      }
      if (r.from_person !== me.personId) for (const k of WORDING) delete cols[k];
    }
    // Phones say what they changed it from, so someone else's change to another part is kept.
    const parts = Object.keys(cols).filter((k) => PARTS[k] && change.from?.[k] && typeof change.from[k] === 'object');
    if (parts.length) {
      const { rows: [now] } = await c.query(`select ${parts.join(', ')} from ${table} where ${SEE[table]}${uses(SEE[table], 2)}${uses(SEE[table], 3)} and id = $4`, [...who, change.id]);
      if (!now) return;
      for (const k of parts) {
        cols[k] = PARTS[k](change.from[k], cols[k], now[k]);
        if (!TABLES[table][k](cols[k])) throw new Refused(`${table}: bad ${k}`);
      }
    }
    const keys = Object.keys(cols);
    if (!keys.length) return;
    const params = [...who, change.id, ...keys.map((k) => value(k, cols[k]))];
    let where = `${SEE[table]}${uses(SEE[table], 2)}${uses(SEE[table], 3)} and id = $4`;
    if (table === 'events') where += ` and ${NOT_LINKED}`;
    // Don't reopen a message someone answered in the meantime.
    if (table === 'relays' && 'status' in cols) { params.push(String(change.was)); where += ` and status = $${params.length}`; }
    // Nothing matching means someone else got there first. The phone is about to be sent how things stand.
    await c.query(`update ${table} set ${keys.map((k, i) => `${k} = $${i + 5}`).join(', ')}${table === 'events' ? ', updated_at = now()' : ''} where ${where}`, params);
  } else if (change.op === 'remove') {
    const where = `${SEE[table]} ${REMOVE[table] || ''}`;
    const { rowCount, rows } = await c.query(`delete from ${table} as x where ${where}${uses(where, 2)}${uses(where, 3)} and id = $4 returning to_jsonb(x) as data`, [...who, change.id]);
    if (rowCount && table !== 'relays' && !['shop', 'lift', 'found', 'usuals', 'sorted'].includes(rows[0].data.kind)) {
      const { data } = rows[0];
      await c.query(`insert into trash (family_id, kind, id, data, owner_user, deleted_by) values ($1, $2, $3, $4, $5, $6)
        on conflict (family_id, kind, id) do update set data = excluded.data, owner_user = excluded.owner_user, deleted_by = excluded.deleted_by, deleted_at = now()`,
      [me.familyId, table, change.id, JSON.stringify(data), data.private ? me.userId : null, me.personId]);
      await c.query("delete from trash where family_id = $1 and deleted_at < now() - interval '30 days'", [me.familyId]);
    }
    if (table === 'people' && rowCount) {
      await c.query('delete from relays where family_id = $1 and $2 in (from_person, to_person)', [me.familyId, change.id]);
    }
  } else throw new Refused('unknown change');
}

const badData = (e) => e instanceof Refused || /^2[23]/.test(e.code || '');

// Saves what a phone changed. Changes that aren't allowed are skipped and
// counted, so one bad change never blocks the rest.
export async function saveChanges(me, body) {
  if (!me.familyId || !me.personId) throw new Refused('Join a family first.', 403);
  const changes = NAMES.flatMap((t) => (Array.isArray(body.changes?.[t]) ? body.changes[t] : []).map((ch) => [t, ch]));
  if (changes.length > 5000) throw new Refused('That’s too many changes at once.', 413);
  let refused = 0; let changed = false;
  await transaction(async (c) => {
    await lock(c, me.familyId);
    const attempt = async (what, fn) => {
      await c.query('savepoint one');
      try { await fn(); return true; } catch (e) {
        if (!badData(e)) throw e;
        await c.query('rollback to savepoint one');
        console.warn('change refused:', what, e instanceof Refused ? e.message : e.code);
        refused++;
        return false;
      }
    };
    for (const [table, ch] of changes) if (await attempt(`${table} ${ch?.op}`, () => apply(c, me, table, ch || {}))) changed = true;
    if (body.familyName !== undefined && text(60)(body.familyName)) {
      await c.query('update families set name = $2 where id = $1', [me.familyId, body.familyName.trim()]);
      changed = true;
    }
    if (body.prefs !== undefined && json(5000)(body.prefs)) {
      await attempt('prefs', () => c.query('update profiles set prefs = $2 where user_id = $1', [me.userId, JSON.stringify(body.prefs)]));
    }
    for (const m of Array.isArray(body.chat) ? body.chat.slice(-200) : []) {
      if (!id(m?.id) || !oneOf('user', 'assistant')(m.role) || !text(20000)(m.text) || !time(m.at)) continue;
      const actions = m.actions && json(20000)(m.actions) ? JSON.stringify(m.actions) : null;
      await attempt('chat', () => c.query('insert into chat (user_id, id, role, text, actions, created_at) values ($1, $2, $3, $4, $5, $6) on conflict do nothing',
        [me.userId, m.id, m.role, m.text, actions, m.at]));
    }
    if (changed) await bump(c, me.familyId);
  });
  return { refused, changed };
}

// ---------- Recently deleted ----------
export async function listTrash(me) {
  if (!me.familyId) throw new Refused('Join a family first.', 403);
  const rows = await query(`select t.kind, t.id, t.data, t.deleted_at, x.name as by from trash t left join people x on x.family_id = t.family_id and x.id = t.deleted_by
    where t.family_id = $1 and (t.owner_user is null or t.owner_user = $2)
    and (t.data->>'kind' is distinct from 'gift' or t.data->'data'->>'for' is distinct from $3) and t.deleted_at > now() - interval '30 days' order by t.deleted_at desc limit 100`, [me.familyId, me.userId, me.personId]);
  return rows.map(({ kind, id, data, deleted_at: at, by }) => ({
    kind, id, by, at: +at, what: { events: 'event', memories: 'memory', people: 'person' }[kind] || data.kind,
    title: data.title || data.text || data.name || data.data?.title || 'Untitled', start: data.start_at ? Date.parse(data.start_at) : null, allDay: !!data.all_day,
  }));
}

export function restore(me, { kind, id: rowId }) {
  if (!['events', 'items', 'memories', 'people'].includes(kind)) throw new Refused('Bad request.');
  return transaction(async (c) => {
    await lock(c, me.familyId);
    const { rows: [t] } = await c.query(`delete from trash where family_id = $1 and kind = $2 and id = $3 and (owner_user is null or owner_user = $4) and (data->>'kind' is distinct from 'gift' or data->'data'->>'for' is distinct from $5) returning data`, [me.familyId, kind, String(rowId), me.userId, me.personId]);
    if (!t) throw new Refused('That’s already been brought back, or it’s been more than 30 days.', 404);
    // Whoever saved a shared memory may have left since.
    if (t.data.owner_user && !(await c.query('select 1 from profiles where user_id = $1 and family_id = $2', [t.data.owner_user, me.familyId])).rowCount) t.data.owner_user = null;
    await c.query(`insert into ${kind} select * from jsonb_populate_record(null::${kind}, $1) on conflict do nothing`, [JSON.stringify(t.data)]);
    return bump(c, me.familyId);
  });
}

// Everything this person may see.
export async function loadFamily(me, { chat = false } = {}) {
  const [profile] = await query('select prefs from profiles where user_id = $1', [me.userId]);
  const out = { personId: me.personId, prefs: profile?.prefs ?? {}, family: null };
  if (!me.familyId) return out;
  await transaction(async (c) => {
    await c.query('set transaction isolation level repeatable read, read only');
    const { rows: [f] } = await c.query('select id, name, invite_code, owner, rev from families where id = $1', [me.familyId]);
    out.family = { id: f.id, name: f.name, inviteCode: f.invite_code, createdBy: f.owner };
    out.rev = String(f.rev);
    out.tables = {};
    for (const t of NAMES) {
      // Until someone says who they are, nobody can see they've joined, so they
      // get the list of names to pick from and nothing else.
      if (!me.personId && t !== 'people') { out.tables[t] = []; continue; }
      const where = `${SEE[t]}${uses(SEE[t], 2)}${uses(SEE[t], 3)}`;
      const { rows } = await c.query(`select * from ${t} where ${where} order by id`, [me.familyId, me.userId, me.personId]);
      out.tables[t] = rows;
    }
    if (chat) {
      const { rows } = await c.query('select id, role, text, actions, created_at from chat where user_id = $1 order by created_at desc limit 200', [me.userId]);
      out.chat = rows.reverse();
    }
  });
  return out;
}
