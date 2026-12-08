import { CONFIG } from './config.ts';

let b2Cache = null;

function fail(status, code) {
  const e = new Error(code);
  e.status = status;
  e.code = code;
  return e;
}

function json(status, body, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: Object.assign({ 'Content-Type': 'application/json' }, headers)
  });
}

function corsHeaders(req) {
  const origin = req.headers.get('origin') || '';
  const allow = CONFIG.origins.indexOf(origin) > -1 ? origin : CONFIG.origins[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin'
  };
}

function bearer(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') || '');
  return m ? m[1] : null;
}

function roomOk(v) {
  return (typeof v === 'string' || typeof v === 'number') && /^[A-Za-z0-9_-]{1,64}$/.test(String(v));
}

function fileExt(name) {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  return i < 0 ? '' : s.slice(i + 1).toLowerCase();
}

function safeStem(name) {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  const stem = (i < 0 ? s : s.slice(0, i)).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60);
  return stem || 'file';
}

export function createHandler(env, fetcher) {
  const supaUrl = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');

  async function verifyUser(token) {
    const res = await fetcher(supaUrl + '/auth/v1/user', {
      headers: { apikey: anon, Authorization: 'Bearer ' + token }
    });
    if (!res.ok) return null;
    const u = await res.json();
    return u && typeof u.id === 'string' ? u : null;
  }

  async function serviceGet(path) {
    const res = await fetcher(supaUrl + path, {
      headers: { apikey: service, Authorization: 'Bearer ' + service, Accept: 'application/json' }
    });
    if (!res.ok) throw fail(503, 'unavailable');
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  async function isMember(roomId, userId) {
    const rows = await serviceGet(
      '/rest/v1/members?select=room_id&room_id=eq.' + encodeURIComponent(String(roomId)) +
        '&user_id=eq.' + encodeURIComponent(userId) + '&limit=1'
    );
    return rows.length > 0;
  }

  async function loadMessage(id) {
    const rows = await serviceGet(
      '/rest/v1/messages?select=id,room_id,kind,file_path,deleted_at&id=eq.' + encodeURIComponent(String(id)) + '&limit=1'
    );
    return rows[0] || null;
  }

  async function b2Session() {
    if (b2Cache && b2Cache.exp > Date.now()) return b2Cache;
    const id = env(CONFIG.secretNames.keyId);
    const key = env(CONFIG.secretNames.keySecret);
    if (!id || !key) throw fail(503, 'unavailable');
    const res = await fetcher(CONFIG.b2AuthUrl, {
      headers: { Authorization: 'Basic ' + btoa(id + ':' + key) }
    });
    if (!res.ok) throw fail(503, 'unavailable');
    const d = await res.json();
    const s = (d.apiInfo && d.apiInfo.storageApi) || d;
    const allowed = d.allowed || {};
    const bucketId = s.bucketId || allowed.bucketId;
    const bucketName = s.bucketName || allowed.bucketName;
    if (!d.authorizationToken || !s.apiUrl || !s.downloadUrl || !bucketId || bucketName !== CONFIG.bucketName) {
      throw fail(503, 'unavailable');
    }
    b2Cache = {
      token: d.authorizationToken,
      apiUrl: s.apiUrl,
      downloadUrl: s.downloadUrl,
      bucketId,
      exp: Date.now() + CONFIG.b2CacheMs
    };
    return b2Cache;
  }

  async function b2Call(path, body) {
    const sess = await b2Session();
    const res = await fetcher(sess.apiUrl + '/b2api/v2/' + path, {
      method: 'POST',
      headers: { Authorization: sess.token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!res.ok) {
      if (res.status === 401) b2Cache = null;
      throw fail(503, 'unavailable');
    }
    return res.json();
  }

  async function prepareUpload(user, body) {
    if (!roomOk(body.room_id)) throw fail(400, 'bad_request');
    const ext = fileExt(body.file_name);
    if (!Object.prototype.hasOwnProperty.call(CONFIG.types, ext)) throw fail(400, 'bad_type');
    const size = body.file_size;
    if (!Number.isInteger(size) || size <= 0) throw fail(400, 'bad_request');
    if (size > CONFIG.maxBytes) throw fail(413, 'too_big');
    if (!(await isMember(body.room_id, user.id))) throw fail(403, 'forbidden');
    const sess = await b2Session();
    const up = await b2Call('b2_get_upload_url', { bucketId: sess.bucketId });
    if (!up.uploadUrl || !up.authorizationToken) throw fail(503, 'unavailable');
    const objectName = 'rooms/' + String(body.room_id) + '/' + crypto.randomUUID() + '-' + safeStem(body.file_name) + '.' + ext;
    return {
      upload_url: up.uploadUrl,
      upload_token: up.authorizationToken,
      object_name: objectName,
      content_type: CONFIG.types[ext]
    };
  }

  async function prepareDownload(user, body) {
    const id = Number(body.message_id);
    if (!Number.isInteger(id) || id <= 0) throw fail(400, 'bad_request');
    const row = await loadMessage(id);
    if (!row || row.kind !== 'file' || row.deleted_at || typeof row.file_path !== 'string') throw fail(404, 'not_found');
    const roomId = String(row.room_id);
    if (row.file_path.indexOf('rooms/' + roomId + '/') !== 0 || row.file_path.indexOf('..') > -1) throw fail(404, 'not_found');
    if (!(await isMember(row.room_id, user.id))) throw fail(403, 'forbidden');
    const sess = await b2Session();
    const auth = await b2Call('b2_get_download_authorization', {
      bucketId: sess.bucketId,
      fileNamePrefix: row.file_path,
      validDurationInSeconds: CONFIG.downloadSeconds
    });
    if (!auth.authorizationToken) throw fail(503, 'unavailable');
    const path = row.file_path.split('/').map(encodeURIComponent).join('/');
    return {
      url: sess.downloadUrl + '/file/' + CONFIG.bucketName + '/' + path + '?Authorization=' + encodeURIComponent(auth.authorizationToken),
      expires_in: CONFIG.downloadSeconds
    };
  }

  return async function handle(req) {
    const headers = corsHeaders(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (req.method !== 'POST') return json(405, { error: 'method' }, headers);
    const token = bearer(req);
    if (!token) return json(401, { error: 'unauthorized' }, headers);
    let body = null;
    try {
      body = await req.json();
    } catch (e) {
      body = null;
    }
    if (!body || typeof body !== 'object') return json(400, { error: 'bad_request' }, headers);
    try {
      const user = await verifyUser(token);
      if (!user) return json(401, { error: 'unauthorized' }, headers);
      if (body.action === 'upload') return json(200, await prepareUpload(user, body), headers);
      if (body.action === 'download') return json(200, await prepareDownload(user, body), headers);
      return json(400, { error: 'bad_request' }, headers);
    } catch (e) {
      if (e && e.status) return json(e.status, { error: e.code }, headers);
      console.error('chat-files: unexpected failure');
      return json(503, { error: 'unavailable' }, headers);
    }
  };
}

if (typeof Deno !== 'undefined') {
  Deno.serve(createHandler((k) => Deno.env.get(k) || '', (u, i) => fetch(u, i)));
}
