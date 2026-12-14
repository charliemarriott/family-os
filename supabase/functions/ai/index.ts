// Family OS assistant, running on Supabase's servers (an "Edge Function").
//
// The app sends the conversation here; this adds the OpenRouter key (kept as a
// secret on the server, never in the app or the repo) and passes it on.
//
// Secrets to set in Supabase (Edge Functions, Secrets):
//   OPENROUTER_API_KEY   your key from openrouter.ai/keys
//   OPENROUTER_MODEL     optional, defaults to "openrouter/free" (free models only)
//   ALLOW_PAID_MODELS    optional, set to "true" only if you've agreed to pay for a paid model

import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);

  const key = Deno.env.get('OPENROUTER_API_KEY');
  if (!key) return json({ error: 'The assistant isn’t set up yet: add OPENROUTER_API_KEY in Supabase, Edge Functions, Secrets.' }, 503);

  // Only signed-in members of a family can use it.
  const auth = req.headers.get('Authorization') ?? '';
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
  });
  const { data: userData } = await sb.auth.getUser();
  if (!userData?.user) return json({ error: 'Please sign in again.' }, 401);
  const { data: profile } = await sb.from('profiles').select('family_id').eq('user_id', userData.user.id).maybeSingle();
  if (!profile?.family_id) return json({ error: 'Join or create a family first.' }, 403);

  let body: { messages?: { role: string; content: string }[]; model?: string };
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const messages = (body.messages ?? [])
    .filter((m) => ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .slice(-30)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 20000) }));
  if (!messages.length) return json({ error: 'Nothing to send' }, 400);

  // Never spend money by accident: unless paid models are allowed, only free ones are used.
  const fallback = Deno.env.get('OPENROUTER_MODEL') || 'openrouter/free';
  const allowPaid = Deno.env.get('ALLOW_PAID_MODELS') === 'true';
  let model = (body.model || '').trim() || fallback;
  if (!allowPaid && model !== 'openrouter/free' && !model.endsWith(':free')) model = fallback;

  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'X-Title': 'Family OS',
    },
    body: JSON.stringify({ model, messages, max_tokens: 900, temperature: 0.3 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `OpenRouter said ${res.status}`;
    return json({ error: res.status === 429 ? 'The free AI allowance for today is used up. It resets tomorrow.' : msg }, 502);
  }
  return json({ text: data.choices?.[0]?.message?.content ?? '', model: data.model ?? model });
});
