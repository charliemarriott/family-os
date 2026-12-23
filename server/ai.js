// The assistant. Adds the OpenRouter key, which never leaves the server, and
// passes the conversation on. Only free models, so it can't cost anything.

import { query, getSecret, setSecret } from './db.js';
import { Refused } from './family.js';

const DAILY = 100; // questions per person per day
const API = 'https://openrouter.ai/api/v1';
const FREE = 'openrouter/free';

const key = async () => process.env.OPENROUTER_API_KEY || getSecret('openrouter');
const off = () => Object.assign(new Refused('The assistant’s AI isn’t switched on yet.', 503), { off: true });

export const aiStatus = async () => !!(await key());

export async function aiSetKey(me, value) {
  if (!me.isOwner) throw new Refused('Only the person who set up the family can change this.', 403);
  if (!value) { await setSecret('openrouter', null); return aiStatus(); }
  if (typeof value !== 'string' || !/^sk-or-[\w-]{20,200}$/.test(value.trim())) throw new Refused('That doesn’t look like an OpenRouter key. They start with sk-or-');
  const res = await fetch(`${API}/key`, { headers: { Authorization: `Bearer ${value.trim()}` }, signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!res) throw new Refused('Couldn’t reach OpenRouter to check the key. Try again in a minute.', 502);
  if (!res.ok) throw new Refused('OpenRouter didn’t accept that key. Copy it again and check nothing’s missing.');
  await setSecret('openrouter', value.trim());
  return true;
}

export function pickModel(asked) {
  const model = String(asked || '').trim() || process.env.OPENROUTER_MODEL || FREE;
  return process.env.ALLOW_PAID_MODELS === 'true' || model === FREE || model.endsWith(':free') ? model : FREE;
}

export async function aiAsk(me, body) {
  if (!me.familyId) throw new Refused('Join a family first.', 403);
  const secret = await key();
  if (!secret) throw off();
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => ['system', 'user', 'assistant'].includes(m?.role) && typeof m.content === 'string')
    .slice(-30).map((m) => ({ role: m.role, content: m.content.slice(0, 40000) }));
  if (!messages.length) throw new Refused('Nothing to send.');
  const [use] = await query('insert into ai_usage (user_id) values ($1) on conflict (user_id, day) do update set n = ai_usage.n + 1 returning n', [me.userId]);
  if (use.n >= DAILY) throw new Refused('You’ve used today’s AI allowance. It starts again tomorrow.', 429);

  let res;
  try {
    res = await fetch(`${API}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: pickModel(body.model), messages, max_tokens: 1500, temperature: 0.3 }),
      signal: AbortSignal.timeout(50000),
    });
  } catch { throw new Refused('The AI took too long. Try again.', 504); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) throw new Refused('The free AI is busy or used up for today. Try again later.', 429);
  if (res.status === 401) throw new Refused('The OpenRouter key has stopped working. Add a new one in Settings.', 502);
  if (!res.ok) { console.warn('openrouter', res.status, data?.error?.message); throw new Refused('The AI had a problem. Try again in a minute.', 502); }
  return { text: data.choices?.[0]?.message?.content ?? '' };
}
