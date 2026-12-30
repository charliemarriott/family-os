// Recovery codes. We have no email service to send "forgot password" links, so
// each person can keep a code somewhere safe that lets them choose a new password.

import { createHash, randomBytes } from 'node:crypto';
import { query } from './db.js';
import { Refused } from './family.js';

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const tidy = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// The code is long and random, so a plain hash is enough: there's nothing to guess.
const scramble = (code) => createHash('sha256').update(`family-os:recovery:${tidy(code)}`).digest('hex');

export const hasRecoveryCode = async (userId) => (await query('select 1 from recovery where user_id = $1', [userId])).length > 0;

export async function newRecoveryCode(userId) {
  const code = Array.from({ length: 4 }, () => Array.from(randomBytes(5), (b) => LETTERS[b % LETTERS.length]).join('')).join('-');
  await query('insert into recovery (user_id, hash) values ($1, $2) on conflict (user_id) do update set hash = excluded.hash, created_at = now()', [userId, scramble(code)]);
  return code;
}

// Works once. Everyone signed in as them is signed out.
export async function recover(auth, { email, code, password }) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) throw new Refused('Use at least 8 characters for your new password.');
  const wrong = new Refused('That email and recovery code don’t go together. Check them and try again.', 403);
  if (typeof email !== 'string' || tidy(code).length !== 20) throw wrong;
  const { password: tools, internalAdapter } = await auth.$context;
  // Look before scrambling the password, which is slow on purpose.
  const [found] = await query('select 1 from recovery r join "user" u on u.id = r.user_id where r.hash = $1 and u.email = $2', [scramble(code), email.trim().toLowerCase()]);
  if (!found) throw wrong;
  const hash = await tools.hash(password);
  const [r] = await query('delete from recovery r using "user" u where r.hash = $1 and u.id = r.user_id and u.email = $2 returning r.user_id', [scramble(code), email.trim().toLowerCase()]);
  if (!r) throw wrong;
  const [login] = await query(`select 1 from account where "userId" = $1 and "providerId" = 'credential'`, [r.user_id]);
  if (login) await internalAdapter.updatePassword(r.user_id, hash);
  else await internalAdapter.linkAccount({ userId: r.user_id, providerId: 'credential', accountId: r.user_id, password: hash });
  await internalAdapter.deleteUserSessions(r.user_id);
  await cutOff(r.user_id);
}

// After a password changes, a lost phone or a copied key must stop working too:
// no more notifications there, no assistant and no Siri. Their own phone signs itself
// back up for notifications next time it opens.
export async function cutOff(userId) {
  await query('delete from push_subscriptions where user_id = $1', [userId]);
  await query('delete from assistant_keys where user_id = $1', [userId]);
  await query('delete from quick_keys where user_id = $1', [userId]);
}

// A recovery code opens the whole account, so making one needs the password.
// Otherwise a minute with someone's unlocked phone would be enough to take it over.
export async function checkPassword(auth, userId, password) {
  const [login] = await query(`select password from account where "userId" = $1 and "providerId" = 'credential'`, [userId]);
  if (!login) return; // signs in with Google
  if (typeof password !== 'string' || !password) throw new Refused('Type your password first. If you weren’t asked for it, close Family OS and open it again.', 403);
  const { password: tools } = await auth.$context;
  if (password.length > 128 || !await tools.verify({ hash: login.password, password })) throw new Refused('That isn’t your password.', 403);
}
