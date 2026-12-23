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
  const hash = await tools.hash(password);
  const [r] = await query('delete from recovery r using "user" u where r.hash = $1 and u.id = r.user_id and u.email = $2 returning r.user_id', [scramble(code), email.trim().toLowerCase()]);
  if (!r) throw wrong;
  const [login] = await query(`select 1 from account where "userId" = $1 and "providerId" = 'credential'`, [r.user_id]);
  if (login) await internalAdapter.updatePassword(r.user_id, hash);
  else await internalAdapter.linkAccount({ userId: r.user_id, providerId: 'credential', accountId: r.user_id, password: hash });
  await internalAdapter.deleteUserSessions(r.user_id);
}
