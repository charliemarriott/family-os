// Adding things without opening the app: an iPhone Shortcut sends one sentence,
// or a whole letter, to /api/say and gets one sentence back for Siri to read out.
//
// It runs the same code as the text box in the app (js/understand.js, js/act.js),
// so it understands the same things and saves through the same rules.

import { createHash, randomBytes } from 'node:crypto';
import { query } from './db.js';
import { limit, addressOf } from './limit.js';
import { Refused, loadFamily, membership, saveChanges } from './family.js';
import { TABLES, NAMES } from '../js/backend/rows.js';
import { diff, byId } from '../js/backend/sync.js';
import { store } from '../js/store.js';
import { parseLetter } from '../js/parser.js';
import { demoAnswer, applyActions } from '../js/ai.js';
import { fmtDay, fmtTime } from '../js/brain.js';

// The app's code reads the phone's own clock. Here, that clock is the family's.
process.env.TZ = 'Europe/London';

const LONG = 160;     // anything longer is a letter, not something said
const MAX = 15000;

// ---------- Keys ----------
const scramble = (key) => createHash('sha256').update(`family-os:quick:${key}`).digest('hex');

export async function quickStatus(userId) {
  const [k] = await query('select created_at, last_used_at from quick_keys where user_id = $1', [userId]);
  return { on: !!k, lastUsedAt: k?.last_used_at ? +k.last_used_at : null };
}

export async function newQuickKey(me) {
  const key = `fq_${randomBytes(24).toString('hex')}`;
  await query(`insert into quick_keys (user_id, hash) values ($1, $2)
    on conflict (user_id) do update set hash = excluded.hash, created_at = now(), last_used_at = null`, [me.userId, scramble(key)]);
  return key;
}

export const removeQuickKey = (userId) => query('delete from quick_keys where user_id = $1', [userId]);

async function whose(key) {
  const k = String(key || '').trim().toLowerCase();
  if (!/^fq_[0-9a-f]{48}$/.test(k)) return null;
  const [row] = await query('update quick_keys set last_used_at = now() where hash = $1 returning user_id', [scramble(k)]);
  const me = row && await membership(row.user_id);
  return me?.familyId && me.personId ? me : null;
}

// ---------- Doing it ----------
const rowsOf = (state) => Object.fromEntries(NAMES.map((t) => [t, byId(JSON.parse(JSON.stringify(state[t].map(TABLES[t].toRow))))]));

// The app keeps one family open at a time in `store`. Nothing in `work` waits for
// anything, so two people talking at once can't end up in each other's.
function withFamily(data, me, work) {
  const { tables } = data;
  const state = Object.fromEntries(NAMES.map((t) => [t, tables[t].filter((r) => !r.private).map((r) => TABLES[t].fromRow(JSON.parse(JSON.stringify(r))))]));
  const before = rowsOf(state);
  store.state = { ...state, family: data.family, chat: [], user: { id: me.userId }, myPersonId: me.personId, meId: me.personId, prefs: data.prefs || {}, device: { clockOffset: 0 }, settings: { clockOffset: 0 } };
  try {
    const say = work(store.state);
    const after = rowsOf(store.state);
    const changes = {};
    for (const t of NAMES) {
      const { inserts, updates, removes } = diff(before[t], after[t]);
      changes[t] = [
        ...inserts.map(({ id, ...row }) => ({ op: 'insert', id, row })),
        ...updates.map(({ id, patch, old }) => ({ op: 'update', id, patch, was: old.status })),
        ...removes.map((id) => ({ op: 'remove', id })),
      ];
    }
    return { say, changes };
  } finally { store.state = null; }
}

const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

// One thing said, or a few.
function said(text) {
  const out = demoAnswer(text);
  const did = [...(out.did || []), ...applyActions(out.actions || [], 'voice')];
  if (out.choices?.some((c) => c.event)) return [...did, 'Moving things and taking them out needs a quick check, so do that one in the app.'].join('. ');
  if (out.choices?.length && out.choices.every((c) => out.reply.includes(c.label))) return [...did, `${out.reply} Say it again with that in.`].join('. ');
  if (out.choices?.length) return [...did, `${out.reply} ${capital(list(out.choices.map((c) => c.label)).replace(/ and ([^,]*)$/, ' or $1'))}? Say it again with that in.`].join('. ');
  const reply = out.reply === 'Done.' || !out.reply || /^Got it\. I’ll remember/.test(out.reply) ? '' : out.reply;
  return [...did.map((d) => d.replace(/\.$/, '')), reply].filter(Boolean).join('. ') || 'I didn’t catch that. Try something like “Harry dentist Thursday 3pm”.';
}
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// A letter or an email: keep it for them to check, because nobody has looked at it yet.
function letter(text, state, now) {
  const found = parseLetter(text, { people: state.people, meId: state.meId, now });
  if (!found.length) return 'I couldn’t find a date in that, so nothing’s been added.';
  const fresh = found.filter((r) => !state.events.some((e) => e.start === r.start && e.title.toLowerCase() === r.title.toLowerCase()));
  if (!fresh.length) return found.length === 1 ? 'That’s already in the calendar.' : 'Those are all in the calendar already.';
  const id = `found-${createHash('sha256').update(`${state.meId}:${text.replace(/\s+/g, ' ').trim()}`).digest('hex').slice(0, 24)}`;
  if (state.items.some((x) => x.id === id)) return 'You’ve already shared that one. It’s waiting for you in Family OS.';
  state.items.push({ id, kind: 'found', by: state.meId, text, title: fresh[0].title, n: fresh.length, at: now });
  const what = fresh.slice(0, 3).map((r) => `${r.title}, ${fmtDay(r.start, now)}${r.allDay ? '' : ` at ${fmtTime(r.start)}`}`);
  return `Found ${fresh.length === 1 ? 'one thing' : `${fresh.length} things`}: ${what.join('; ')}${fresh.length > 3 ? '; and more' : ''}. Open Family OS to check ${fresh.length === 1 ? 'it' : 'them'} and add ${fresh.length === 1 ? 'it' : 'them'}.`;
}

export const isLetter = (text) => text.length > LONG || text.trim().split(/\n+/).length > 3;

const plain = (text, status = 200) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });

export async function serveQuick(req, readBody, changed) {
  try {
    const { key, text } = await readBody(req);
    await limit('say-from', addressOf(req), 120, 10);
    const me = await whose(key);
    if (!me) return plain('Family OS didn’t recognise the key in this shortcut. Make a new one in Family OS, Settings, Siri and Share.', 401);
    await limit('say', me.userId, 60, 10);
    if (typeof text !== 'string' || !text.trim()) return plain('There was nothing in that to read.');
    if (text.length > MAX) return plain('That’s too long for me to read. Share just the part with the dates.');
    const now = Date.now();
    const data = await loadFamily(me);
    const { say, changes } = withFamily(data, me, (state) => (isLetter(text) ? letter(text.trim(), state, now) : said(text.trim())));
    if (Object.values(changes).some((x) => x.length)) {
      const { refused, changed: did } = await saveChanges(me, { changes });
      if (refused || !did) return plain('Family OS couldn’t save that. Try it in the app.', 500);
      await changed(me.familyId);
    }
    return plain(say);
  } catch (e) {
    if (e instanceof Refused) return plain(e.message, e.status);
    console.error('quick add failed', e);
    return plain('Something went wrong in Family OS. Try again in a minute.', 500);
  }
}
