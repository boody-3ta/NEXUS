import { CONFIG } from './config.ts';

let b2Cache = null;
let smallReady = false;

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

function hasOwn(o, k) {
  return Object.prototype.hasOwnProperty.call(o, k);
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

function encodePath(p) {
  return String(p).split('/').map(encodeURIComponent).join('/');
}

function storeOf(path) {
  return String(path).indexOf(CONFIG.smallPrefix) === 0 ? 'supabase' : 'b2';
}

function storeCap(store) {
  return store === 'supabase' ? CONFIG.supabaseCapBytes : CONFIG.b2CapBytes;
}

function roomPrefix(store, roomId) {
  return (store === 'supabase' ? CONFIG.smallPrefix : '') + 'rooms/' + roomId + '/';
}

function sizeOf(r) {
  return Number(r.file_size) || 0;
}

export function planRoom(rows, store, size, userId) {
  const cap = storeCap(store);
  const left = rows
    .filter((r) => storeOf(r.file_path) === store)
    .sort((a, b) => Number(a.id) - Number(b.id));
  let used = left.reduce((n, r) => n + sizeOf(r), 0);
  const victims = [];
  while (used + size > cap && left.length) {
    let i = left.findIndex((r) => r.sender === userId);
    const own = i > -1;
    if (!own) i = 0;
    const r = left.splice(i, 1)[0];
    used -= sizeOf(r);
    victims.push({ id: Number(r.id), path: String(r.file_path), name: String(r.file_name || ''), own });
  }
  return victims;
}

function publicVictims(victims) {
  return victims.map((v) => ({
    message_id: v.id,
    scope: v.own ? 'own' : 'site',
    file_name: v.own ? v.name : ''
  }));
}

function sameIds(list, victims) {
  if (!Array.isArray(list) || list.length !== victims.length) return false;
  return victims.every((v, i) => Number(list[i]) === v.id);
}

export function createHandler(env, fetcher) {
  const supaUrl = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const service = env('SUPABASE_SERVICE_ROLE_KEY');
  const serviceHeaders = { apikey: service, Authorization: 'Bearer ' + service };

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
      headers: Object.assign({ Accept: 'application/json' }, serviceHeaders)
    });
    if (!res.ok) throw fail(503, 'unavailable');
    const rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }

  async function servicePatch(path, body) {
    const res = await fetcher(supaUrl + path, {
      method: 'PATCH',
      headers: Object.assign({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }, serviceHeaders),
      body: JSON.stringify(body)
    });
    if (!res.ok) throw fail(503, 'unavailable');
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
      '/rest/v1/messages?select=id,room_id,kind,file_path,file_size,deleted_at&id=eq.' + encodeURIComponent(String(id)) + '&limit=1'
    );
    return rows[0] || null;
  }

  async function fileRows() {
    const rows = [];
    for (let off = 0; ; off += 1000) {
      const page = await serviceGet(
        '/rest/v1/messages?select=id,room_id,sender,file_path,file_name,file_size&kind=eq.file&file_path=not.is.null&order=id.asc&limit=1000&offset=' + off
      );
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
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

  async function ensureSmallBucket() {
    if (smallReady) return;
    smallReady = true;
    try {
      await fetcher(supaUrl + '/storage/v1/bucket', {
        method: 'POST',
        headers: Object.assign({ 'Content-Type': 'application/json' }, serviceHeaders),
        body: JSON.stringify({
          id: CONFIG.smallBucket,
          name: CONFIG.smallBucket,
          public: false,
          file_size_limit: CONFIG.smallMaxBytes
        })
      });
    } catch (e) {
    }
  }

  async function smallUploadUrl(path) {
    await ensureSmallBucket();
    const res = await fetcher(supaUrl + '/storage/v1/object/upload/sign/' + CONFIG.smallBucket + '/' + encodePath(path), {
      method: 'POST',
      headers: serviceHeaders
    });
    if (!res.ok) throw fail(503, 'unavailable');
    const d = await res.json();
    if (!d || typeof d.url !== 'string' || d.url.charAt(0) !== '/') throw fail(503, 'unavailable');
    return supaUrl + '/storage/v1' + d.url;
  }

  async function smallDownloadUrl(path) {
    const res = await fetcher(supaUrl + '/storage/v1/object/sign/' + CONFIG.smallBucket + '/' + encodePath(path), {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, serviceHeaders),
      body: JSON.stringify({ expiresIn: CONFIG.downloadSeconds })
    });
    if (!res.ok) throw fail(503, 'unavailable');
    const d = await res.json();
    const s = d && (d.signedURL || d.signedUrl);
    if (typeof s !== 'string' || s.charAt(0) !== '/') throw fail(503, 'unavailable');
    return supaUrl + '/storage/v1' + s;
  }

  async function smallRemove(path) {
    const res = await fetcher(supaUrl + '/storage/v1/object/' + CONFIG.smallBucket, {
      method: 'DELETE',
      headers: Object.assign({ 'Content-Type': 'application/json' }, serviceHeaders),
      body: JSON.stringify({ prefixes: [path] })
    });
    if (!res.ok) throw fail(503, 'unavailable');
  }

  async function b2Remove(path) {
    const list = await b2Call('b2_list_file_names', {
      bucketId: (await b2Session()).bucketId,
      startFileName: path,
      maxFileCount: 1,
      prefix: path
    });
    const hit = (list.files || []).find((f) => f.fileName === path);
    if (!hit) return;
    await b2Call('b2_delete_file_version', { fileId: hit.fileId, fileName: path });
  }

  async function evict(v) {
    if (storeOf(v.path) === 'supabase') await smallRemove(v.path);
    else await b2Remove(v.path);
    await servicePatch('/rest/v1/messages?id=eq.' + encodeURIComponent(String(v.id)), { file_path: null });
  }

  async function prepareUpload(user, body) {
    if (!roomOk(body.room_id)) throw fail(400, 'bad_request');
    const ext = fileExt(body.file_name).replace(/[^a-z0-9]/g, '').slice(0, 16);
    const size = body.file_size;
    if (!Number.isInteger(size) || size <= 0) throw fail(400, 'bad_request');
    if (size > CONFIG.maxBytes) throw fail(413, 'too_big');
    if (!(await isMember(body.room_id, user.id))) throw fail(403, 'forbidden');
    const store = size <= CONFIG.smallMaxBytes ? 'supabase' : 'b2';
    if (size > storeCap(store)) throw fail(413, 'too_big');
    const victims = planRoom(await fileRows(), store, size, user.id);
    if (victims.length) {
      if (!sameIds(body.confirm_ids, victims)) return { needs_room: true, victims: publicVictims(victims) };
      for (const v of victims) await evict(v);
    }
    const name = 'rooms/' + String(body.room_id) + '/' + crypto.randomUUID() + '-' + safeStem(body.file_name) + (ext ? '.' + ext : '');
    const content_type = hasOwn(CONFIG.types, ext) ? CONFIG.types[ext] : 'application/octet-stream';
    if (store === 'supabase') {
      const objectName = CONFIG.smallPrefix + name;
      return { method: 'PUT', object_name: objectName, content_type, upload_url: await smallUploadUrl(objectName) };
    }
    const sess = await b2Session();
    const up = await b2Call('b2_get_upload_url', { bucketId: sess.bucketId });
    if (!up.uploadUrl || !up.authorizationToken) throw fail(503, 'unavailable');
    return {
      method: 'POST',
      object_name: name,
      content_type,
      upload_url: up.uploadUrl,
      upload_token: up.authorizationToken
    };
  }

  async function prepareDownload(user, body) {
    const id = Number(body.message_id);
    if (!Number.isInteger(id) || id <= 0) throw fail(400, 'bad_request');
    const row = await loadMessage(id);
    if (!row || row.kind !== 'file' || row.deleted_at || typeof row.file_path !== 'string') throw fail(404, 'not_found');
    const store = storeOf(row.file_path);
    if (row.file_path.indexOf(roomPrefix(store, String(row.room_id))) !== 0 || row.file_path.indexOf('..') > -1) throw fail(404, 'not_found');
    if (!(await isMember(row.room_id, user.id))) throw fail(403, 'forbidden');
    if (store === 'supabase') {
      return { url: await smallDownloadUrl(row.file_path), expires_in: CONFIG.downloadSeconds };
    }
    const sess = await b2Session();
    const auth = await b2Call('b2_get_download_authorization', {
      bucketId: sess.bucketId,
      fileNamePrefix: row.file_path,
      validDurationInSeconds: CONFIG.downloadSeconds
    });
    if (!auth.authorizationToken) throw fail(503, 'unavailable');
    return {
      url: sess.downloadUrl + '/file/' + CONFIG.bucketName + '/' + encodePath(row.file_path) + '?Authorization=' + encodeURIComponent(auth.authorizationToken),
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
