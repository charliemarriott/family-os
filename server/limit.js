// Slows down anyone trying something over and over: guessing codes, or a
// script stuck in a loop. Counted in the database, in the sign-in library's own
// table, so it works however many copies of the server are running.

import { randomUUID } from 'node:crypto';
import { query } from './db.js';
import { Refused } from './family.js';

const MIN = 60e3;
// Vercel sets these itself, so a visitor can't make them up.
export const addressOf = (req) => (req.headers.get('x-vercel-forwarded-for') || req.headers.get('x-real-ip') || 'unknown').split(',')[0].trim().slice(0, 60);

// Lets `max` through in each `minutes`, then refuses until the time is up.
export async function limit(what, who, max, minutes, now = Date.now()) {
  const [{ count }] = await query(
    `insert into "rateLimit" as r ("id", "key", "count", "lastRequest") values ($1, $2, 1, $3)
     on conflict ("key") do update set
       "count" = case when r."lastRequest" <= $4 then 1 else r."count" + 1 end,
       "lastRequest" = case when r."lastRequest" <= $4 then excluded."lastRequest" else r."lastRequest" end
     returning "count"`, [randomUUID(), `family-os:${what}:${who}`, now, now - minutes * MIN]);
  if (count === 1) await query('delete from "rateLimit" where "lastRequest" < $1', [now - 2 * 864e5]); // tidy up old ones
  if (count > max) throw new Refused('Too many tries. Wait a few minutes and try again.', 429);
}
