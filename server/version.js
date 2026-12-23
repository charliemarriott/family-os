// "Has anything changed?" Phones ask this every few seconds while open, so it's
// answered from Vercel's cache without waking the database.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { getCache } from '@vercel/functions';
import { query, signingKey } from './db.js';

const cache = () => getCache({ namespace: 'family-os' });
const HOUR = 3600;

export async function setRev(familyId, rev) {
  if (rev == null) return;
  try { await cache().set(`rev-${familyId}`, String(rev), { ttl: HOUR }); } catch (e) { console.warn('cache', e.message); }
}

// A pass that lets a phone ask about its own family and nothing else.
const sign = (familyId) => createHmac('sha256', signingKey('watch')).update(familyId).digest('base64url');
export const watchPass = (familyId) => `${familyId}.${sign(familyId)}`;
export function readPass(pass) {
  const [familyId, mac] = String(pass || '').split('.');
  const real = Buffer.from(sign(familyId || ''));
  const given = Buffer.from(mac || '');
  return familyId && real.length === given.length && timingSafeEqual(real, given) ? familyId : null;
}

export async function getRev(familyId) {
  let rev = null;
  try { rev = await cache().get(`rev-${familyId}`); } catch { /* ask the database instead */ }
  if (rev != null) return String(rev);
  const [f] = await query('select rev from families where id = $1', [familyId]);
  if (!f) return null;
  await setRev(familyId, f.rev);
  return String(f.rev);
}
