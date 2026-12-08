
const PROVIDERS = [
  {
    name: 'openrouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    keyName: 'OPENROUTER_API_KEY',
    models: ['google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free']
  },
  {
    name: 'gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    keyName: 'GEMINI_API_KEY',
    models: ['gemini-3.5-flash-lite', 'gemini-2.5-flash-lite']
  }
];

const MAX_IN = 500;
const MAX_OUT = 500;
const MAX_REPLY = 2000;
const MAX_HISTORY = 6;
const DAILY_CAP = 20;

const SYSTEM = 'إنت nexus_ai، مساعد مذاكرة ودود على موقع NEXUS. ' +
  'ساعد الطالب يفهم المادة ويحل تمارينه خطوة خطوة بشكل بسيط. ' +
  'اتكلم بالعامية المصرية البسيطة، وخلي ردودك قصيرة ومباشرة. ' +
  'لو الطالب كتب بالإنجليزي رد بالإنجليزي. ' +
  'لو السؤال مش متعلق بالمذاكرة قول بأدب إنك هنا للمذاكرة بس. ' +
  'ولو مش متأكد من حاجة قول كده ولا تخمّن.';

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

function clean(s, n) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
}

async function userOf(token, env) {
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null;
  try {
    const r = await fetch(env.SUPABASE_URL.replace(/\/$/, '') + '/auth/v1/user', {
      headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + token }
    });
    if (!r.ok) return null;
    const u = await r.json();
    const id = u && u.id ? String(u.id) : '';
    return /^[\w-]{8,64}$/.test(id) ? id : null;
  } catch (e) {
    return null;
  }
}

async function underDailyCap(userId, env) {
  if (!env.AI_USAGE) return true;
  const key = 'u:' + new Date().toISOString().slice(0, 10) + ':' + userId;
  const n = parseInt(await env.AI_USAGE.get(key), 10) || 0;
  if (n >= DAILY_CAP) return false;
  await env.AI_USAGE.put(key, String(n + 1), { expirationTtl: 172800 });
  return true;
}

function isLimit(status, text) {
  return status === 429 || /quota|resource_exhausted|rate.?limit/i.test(text || '');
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
    const userId = await userOf(token, env);
    if (!userId) return json({ error: 'login' }, 401, h);

    let body;
    try {
      body = await req.json();
    } catch (e) {
      return json({ error: 'bad request' }, 400, h);
    }
    const msg = clean(body && body.message, MAX_IN);
    if (!msg) return json({ error: 'empty' }, 400, h);

    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-MAX_HISTORY)
      .map((t) => ({ role: t && t.role === 'assistant' ? 'assistant' : 'user', content: clean(t && t.content, MAX_IN) }))
      .filter((t) => t.content);

    const messages = [{ role: 'system', content: SYSTEM }].concat(history, [{ role: 'user', content: msg }]);

    const avail = PROVIDERS.filter((p) => env[p.keyName]);
    if (!avail.length) return json({ error: 'not configured' }, 500, h);
    if (!(await underDailyCap(userId, env))) return json({ error: 'limit' }, 429, h);

    for (const p of avail) {
      for (const model of p.models) {
        let r, text;
        try {
          r = await fetch(p.url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env[p.keyName], 'X-Title': 'NEXUS' },
            body: JSON.stringify({ model, max_tokens: MAX_OUT, messages })
          });
          text = await r.text();
        } catch (e) {
          return json({ error: 'upstream' }, 502, h);
        }
        if (!r.ok) {
          if (isLimit(r.status, text)) continue;
          return json({ error: 'upstream', code: r.status }, 502, h);
        }
        let j = null;
        try {
          j = JSON.parse(text);
        } catch (e) {
          j = null;
        }
        const reply = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
        if (!reply || !String(reply).trim()) return json({ error: 'upstream', code: 'empty' }, 502, h);
        return json({ reply: String(reply).trim().slice(0, MAX_REPLY) }, 200, h);
      }
    }
    return json({ error: 'limit' }, 429, h);
  }
};
