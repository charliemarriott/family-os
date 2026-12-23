// Signing in, using the Better Auth library: it stores passwords safely, keeps
// sessions in secure cookies, slows down password guessing and handles Google.

import { betterAuth } from 'better-auth';
import { database, signingKey } from './db.js';

const byOrigin = new Map();
export const googleOn = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

// The addresses this site really lives at. A request claiming any other is refused.
export function allowedOrigin(origin) {
  const hosts = [process.env.VERCEL_PROJECT_PRODUCTION_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL, ...(process.env.APP_HOSTS || '').split(',')]
    .filter(Boolean).map((h) => `https://${h.trim()}`);
  return hosts.includes(origin) || (!process.env.VERCEL && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin));
}

// The site's main address. Sign-ins belong to one address, so everyone uses this one.
export const homeOrigin = () => (process.env.VERCEL_ENV === 'production' && process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null);

export async function authFor(origin) {
  if (byOrigin.has(origin)) return byOrigin.get(origin);
  const db = await database();
  const auth = betterAuth({
    appName: 'Family OS',
    database: db,
    baseURL: origin,
    basePath: '/api/auth',
    secret: signingKey('sessions'),
    trustedOrigins: [origin],
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128, revokeSessionsOnPasswordReset: true },
    socialProviders: googleOn() ? { google: { clientId: process.env.GOOGLE_CLIENT_ID, clientSecret: process.env.GOOGLE_CLIENT_SECRET, prompt: 'select_account' } } : {},
    // Phones stay signed in: 90 days, renewed as they're used.
    session: { expiresIn: 90 * 86400, updateAge: 86400 },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 100, customRules: { '/sign-in/email': { window: 300, max: 10 }, '/change-password': { window: 300, max: 10 } } },
    advanced: { ipAddress: { ipAddressHeaders: ['x-vercel-forwarded-for', 'x-real-ip'] } },
    telemetry: { enabled: false },
    logger: { level: 'warn' },
  });
  byOrigin.set(origin, auth);
  return auth;
}
