// nexus_ai reply proxy (Cloudflare Worker). Owner deploys this; the page never holds the AI key.
//
// Settings the owner sets in the Worker (not in the repo):
//   Secret  AI_API_KEY       the key of the chosen free AI service
//   Var     AI_URL           an OpenAI-style chat completions URL, e.g. https://openrouter.ai/api/v1/chat/completions
//   Var     AI_MODEL         the model id from that service's free list
//   Var     ALLOWED_ORIGIN   https://boody-3ta.github.io
//   Var     SUPABASE_URL     same value as in assets/js/chat-config.js
//   Var     SUPABASE_ANON_KEY  same public value as in assets/js/chat-config.js
//
// Only signed-in NEXUS users (a valid Supabase session token) get a reply.

const MAX_IN = 500;
const MAX_OUT = 400;
const SYSTEM = 'You are nexus_ai, a friendly study assistant on the NEXUS site. Reply in the language the user writes in. Keep answers short and helpful.';

function headers(origin, env) {
  const allowed = env.ALLOWED_ORIGIN || '';
  return {
    'Access-Control-Allow-Origin': allowed && origin === allowed ? allowed : 'null',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin',
    'Content-Type': 'application/json'
  };
}

function json(obj, status, h) {
  return new Response(JSON.stringify(obj), { status, headers: h });
}

async function signedIn(token, env) {
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return false;
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/user', {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token }
    });
    return r.ok;
  } catch (e) {
    return false;
  }
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const h = headers(origin, env);
    if (req.method === 'OPTIONS') return new Response(null, { headers: h });
    if (req.method !== 'POST' || !env.ALLOWED_ORIGIN || origin !== env.ALLOWED_ORIGIN) {
      return json({ error: 'forbidden' }, 403, h);
    }
    const auth = req.headers.get('Authorization') || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    if (!(await signedIn(token, env))) return json({ error: 'login' }, 401, h);
    if (!env.AI_API_KEY || !env.AI_URL || !env.AI_MODEL) return json({ error: 'not configured' }, 500, h);

    let body;
    try {
      body = await req.json();
    } catch (e) {
      return json({ error: 'bad request' }, 400, h);
    }
    const msg = String((body && body.message) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_IN);
    if (!msg) return json({ error: 'empty' }, 400, h);

    try {
      const r = await fetch(env.AI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.AI_API_KEY },
        body: JSON.stringify({
          model: env.AI_MODEL,
          max_tokens: MAX_OUT,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: msg }
          ]
        })
      });
      if (!r.ok) return json({ error: 'upstream' }, 502, h);
      const j = await r.json();
      const reply = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      return json({ reply: String(reply || '').slice(0, 2000) }, 200, h);
    } catch (e) {
      return json({ error: 'upstream' }, 502, h);
    }
  }
};
