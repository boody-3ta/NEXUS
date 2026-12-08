import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../index.ts';
import { CONFIG } from '../config.ts';

const MB = 1024 * 1024;
const SUPA = 'https://supa.example.test';
const B2_API = 'https://api005.example.test';
const B2_DL = 'https://f005.example.test';
const TOKENS = { 'tok-alice': 'u-alice', 'tok-bob': 'u-bob' };
const ENV = {
  SUPABASE_URL: SUPA,
  SUPABASE_ANON_KEY: 'anon-test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-test',
  B2_KEY_ID: 'id-test',
  B2_APPLICATION_KEY: 'secret-test'
};

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function world(files) {
  return {
    files,
    patches: [],
    storageDeletes: [],
    b2Deletes: []
  };
}

function fileRow(id, sender, size, path, name) {
  return { id, room_id: 'room1', kind: 'file', sender, file_size: size, file_path: path, file_name: name, deleted_at: null };
}

function supaRows(count, sizeEach, senderOf) {
  const rows = [];
  for (let i = 1; i <= count; i++) {
    rows.push(fileRow(i, senderOf(i), sizeEach, 'small/rooms/room1/f' + i + '.pdf', 'f' + i + '.pdf'));
  }
  return rows;
}

function makeFetch(w) {
  return async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const p = u.pathname;
    if (url === CONFIG.b2AuthUrl) {
      return reply({
        authorizationToken: 'b2-auth',
        apiInfo: { storageApi: { apiUrl: B2_API, downloadUrl: B2_DL, bucketId: 'bkt1', bucketName: CONFIG.bucketName } }
      });
    }
    if (p === '/auth/v1/user') {
      const tok = String((init.headers || {}).Authorization || '').replace('Bearer ', '');
      return TOKENS[tok] ? reply({ id: TOKENS[tok] }) : reply({}, 401);
    }
    if (p === '/rest/v1/members') {
      const member = (u.searchParams.get('user_id') === 'eq.u-alice' || u.searchParams.get('user_id') === 'eq.u-bob') && u.searchParams.get('room_id') === 'eq.room1';
      return reply(member ? [{ room_id: 'room1' }] : []);
    }
    if (p === '/rest/v1/messages' && method === 'PATCH') {
      const id = Number(u.searchParams.get('id').replace('eq.', ''));
      const body = JSON.parse(init.body);
      w.patches.push({ id, body });
      const row = w.files.find((r) => r.id === id);
      if (row) row.file_path = body.file_path;
      return new Response(null, { status: 204 });
    }
    if (p === '/rest/v1/messages') {
      if (u.searchParams.has('user_id')) return reply([]);
      if (u.searchParams.has('kind')) {
        const off = Number(u.searchParams.get('offset') || 0);
        const lim = Number(u.searchParams.get('limit') || 1000);
        const rows = w.files
          .filter((r) => r.kind === 'file' && r.file_path !== null)
          .sort((a, b) => a.id - b.id);
        return reply(rows.slice(off, off + lim));
      }
      const id = Number(u.searchParams.get('id').replace('eq.', ''));
      const row = w.files.find((r) => r.id === id);
      return reply(row ? [row] : []);
    }
    if (p === '/storage/v1/bucket') return reply({});
    if (p.indexOf('/storage/v1/object/upload/sign/') === 0) {
      const rest = p.slice('/storage/v1/object/upload/sign/'.length);
      return reply({ url: '/object/upload/sign/' + rest + '?token=t' });
    }
    if (p.indexOf('/storage/v1/object/sign/') === 0) {
      const rest = p.slice('/storage/v1/object/sign/'.length);
      return reply({ signedURL: '/object/sign/' + rest + '?token=t' });
    }
    if (p === '/storage/v1/object/' + CONFIG.smallBucket && method === 'DELETE') {
      w.storageDeletes.push(JSON.parse(init.body).prefixes[0]);
      return reply([]);
    }
    if (url.indexOf(B2_API + '/b2api/v2/') === 0) {
      const op = p.split('/').pop();
      const body = JSON.parse(init.body || '{}');
      if (op === 'b2_get_upload_url') return reply({ uploadUrl: 'https://upload.example.test/x', authorizationToken: 'up-tok' });
      if (op === 'b2_get_download_authorization') return reply({ authorizationToken: 'dl-tok' });
      if (op === 'b2_list_file_names') {
        const files = w.files
          .filter((r) => r.file_path && r.file_path.indexOf('small/') !== 0 && r.file_path.indexOf(body.prefix) === 0)
          .map((r) => ({ fileName: r.file_path, fileId: 'fid-' + r.id }));
        return reply({ files });
      }
      if (op === 'b2_delete_file_version') {
        w.b2Deletes.push(body);
        return reply({});
      }
    }
    return reply({ error: 'not_mocked' }, 404);
  };
}

function setup(files) {
  const w = world(files);
  const h = createHandler((k) => ENV[k] || '', makeFetch(w));
  return { w, h };
}

async function call(h, token, body) {
  const req = new Request(SUPA + '/functions/v1/chat-files', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', origin: 'https://boody-3ta.github.io' },
    body: JSON.stringify(body)
  });
  const res = await h(req);
  return { status: res.status, body: await res.json() };
}

function upload(h, token, size, extra) {
  return call(h, token, Object.assign({ action: 'upload', room_id: 'room1', file_name: 'report.pdf', file_size: size }, extra || {}));
}

test('a file over 800 MB is refused', async () => {
  const { h } = setup([]);
  const r = await upload(h, 'tok-alice', CONFIG.maxBytes + 1);
  assert.equal(r.status, 413);
  assert.equal(r.body.error, 'too_big');
});

test('a file of exactly 800 MB is accepted and goes to Backblaze', async () => {
  const { h } = setup([]);
  const r = await upload(h, 'tok-alice', CONFIG.maxBytes, { file_name: 'movie.mp4' });
  assert.equal(r.status, 200);
  assert.equal(r.body.upload_url, 'https://upload.example.test/x');
  assert.equal(r.body.method, 'POST');
});

test('50 MB boundary: up to 50 MB goes to Supabase, above goes to Backblaze', async () => {
  const { h } = setup([]);
  const small = await upload(h, 'tok-alice', CONFIG.smallMaxBytes, { file_name: 'small.pdf' });
  assert.equal(small.status, 200);
  assert.equal(small.body.method, 'PUT');
  assert.ok(small.body.object_name.indexOf('small/rooms/room1/') === 0);
  assert.ok(small.body.upload_url.indexOf(SUPA + '/storage/v1/object/upload/sign/' + CONFIG.smallBucket + '/small/rooms/room1/') === 0);
  const big = await upload(h, 'tok-alice', CONFIG.smallMaxBytes + 1, { file_name: 'big.pdf' });
  assert.equal(big.status, 200);
  assert.equal(big.body.method, 'POST');
  assert.equal(big.body.upload_url, 'https://upload.example.test/x');
  assert.ok(big.body.object_name.indexOf('rooms/room1/') === 0);
});

test('Supabase store full: the uploader oldest file goes first, with a notice before removal', async () => {
  const rows = supaRows(20, 50 * MB, (i) => (i === 2 ? 'u-alice' : 'u-bob'));
  const { h, w } = setup(rows);
  const first = await upload(h, 'tok-alice', 50 * MB);
  assert.equal(first.status, 200);
  assert.equal(first.body.needs_room, true);
  assert.deepEqual(first.body.victims, [{ message_id: 2, scope: 'own', file_name: 'f2.pdf' }]);
  assert.equal(w.storageDeletes.length, 0);
  assert.equal(w.patches.length, 0);
  const second = await upload(h, 'tok-alice', 50 * MB, { confirm_ids: [2] });
  assert.equal(second.status, 200);
  assert.equal(second.body.needs_room, undefined);
  assert.ok(second.body.upload_url.indexOf(SUPA) === 0);
  assert.deepEqual(w.storageDeletes, ['small/rooms/room1/f2.pdf']);
  assert.deepEqual(w.patches, [{ id: 2, body: { file_path: null } }]);
  assert.equal(rows[1].file_path, null);
  assert.equal(rows[0].file_path, 'small/rooms/room1/f1.pdf');
});

test('Supabase store full and uploader has no files: the site oldest file goes, name not shown', async () => {
  const rows = supaRows(20, 50 * MB, () => 'u-bob');
  const { h, w } = setup(rows);
  const first = await upload(h, 'tok-alice', 50 * MB);
  assert.equal(first.body.needs_room, true);
  assert.deepEqual(first.body.victims, [{ message_id: 1, scope: 'site', file_name: '' }]);
  const second = await upload(h, 'tok-alice', 50 * MB, { confirm_ids: [1] });
  assert.equal(second.status, 200);
  assert.deepEqual(w.storageDeletes, ['small/rooms/room1/f1.pdf']);
  assert.deepEqual(w.patches, [{ id: 1, body: { file_path: null } }]);
});

test('a changed removal list is not applied without a new notice', async () => {
  const rows = supaRows(20, 50 * MB, () => 'u-bob');
  const { h, w } = setup(rows);
  const r = await upload(h, 'tok-alice', 50 * MB, { confirm_ids: [5] });
  assert.equal(r.body.needs_room, true);
  assert.deepEqual(r.body.victims, [{ message_id: 1, scope: 'site', file_name: '' }]);
  assert.equal(w.storageDeletes.length, 0);
  assert.equal(w.patches.length, 0);
});

test('Backblaze store full: the oldest file is removed from the bucket and marked removed', async () => {
  const rows = [];
  for (let i = 1; i <= 12; i++) {
    rows.push(fileRow(i, 'u-bob', 800 * MB, 'rooms/room1/b' + i + '.mp4', 'b' + i + '.mp4'));
  }
  const { h, w } = setup(rows);
  const first = await upload(h, 'tok-alice', 800 * MB, { file_name: 'movie.mp4' });
  assert.equal(first.body.needs_room, true);
  assert.deepEqual(first.body.victims, [{ message_id: 1, scope: 'site', file_name: '' }]);
  const second = await upload(h, 'tok-alice', 800 * MB, { file_name: 'movie.mp4', confirm_ids: [1] });
  assert.equal(second.status, 200);
  assert.equal(second.body.upload_url, 'https://upload.example.test/x');
  assert.deepEqual(w.b2Deletes, [{ fileId: 'fid-1', fileName: 'rooms/room1/b1.mp4' }]);
  assert.deepEqual(w.patches, [{ id: 1, body: { file_path: null } }]);
});

test('download of a removed file is refused, a live one gets a link', async () => {
  const rows = [
    fileRow(1, 'u-bob', 1 * MB, 'small/rooms/room1/a.pdf', 'a.pdf'),
    fileRow(2, 'u-bob', 1 * MB, 'rooms/room1/b.mp4', 'b.mp4')
  ];
  rows[0].file_path = null;
  const { h } = setup(rows);
  const gone = await call(h, 'tok-alice', { action: 'download', message_id: 1 });
  assert.equal(gone.status, 404);
  const live = await call(h, 'tok-alice', { action: 'download', message_id: 2 });
  assert.equal(live.status, 200);
  assert.ok(live.body.url.indexOf(B2_DL + '/file/' + CONFIG.bucketName + '/rooms/room1/b.mp4?Authorization=') === 0);
  const sup = await setup([fileRow(3, 'u-bob', 1 * MB, 'small/rooms/room1/c.pdf', 'c.pdf')]);
  const s = await call(sup.h, 'tok-alice', { action: 'download', message_id: 3 });
  assert.equal(s.status, 200);
  assert.ok(s.body.url.indexOf(SUPA + '/storage/v1/object/sign/' + CONFIG.smallBucket + '/small/rooms/room1/c.pdf?token=') === 0);
});

test('any file type is accepted; unknown types are stored as a plain download', async () => {
  const { h } = setup([]);
  const zip = await upload(h, 'tok-alice', 1 * MB, { file_name: 'project.zip' });
  assert.equal(zip.status, 200);
  assert.equal(zip.body.content_type, 'application/octet-stream');
  assert.ok(zip.body.object_name.endsWith('.zip'));
  const py = await upload(h, 'tok-alice', 1 * MB, { file_name: 'script.PY' });
  assert.equal(py.status, 200);
  assert.equal(py.body.content_type, 'application/octet-stream');
  assert.ok(py.body.object_name.endsWith('.py'));
  const html = await upload(h, 'tok-alice', 1 * MB, { file_name: 'page.html' });
  assert.equal(html.body.content_type, 'application/octet-stream');
  const proto = await upload(h, 'tok-alice', 1 * MB, { file_name: 'weird.constructor' });
  assert.equal(proto.status, 200);
  assert.equal(proto.body.content_type, 'application/octet-stream');
});

test('known types keep their own content type, and a name without an extension is accepted', async () => {
  const { h } = setup([]);
  const photo = await upload(h, 'tok-alice', 1 * MB, { file_name: 'photo.PNG' });
  assert.equal(photo.body.content_type, 'image/png');
  const clip = await upload(h, 'tok-alice', 1 * MB, { file_name: 'clip.mp4' });
  assert.equal(clip.body.content_type, 'video/mp4');
  const bare = await upload(h, 'tok-alice', 1 * MB, { file_name: 'README' });
  assert.equal(bare.status, 200);
  assert.equal(bare.body.content_type, 'application/octet-stream');
  assert.ok(/-README$/.test(bare.body.object_name));
});

test('a user outside the room cannot upload', async () => {
  const { h } = setup([]);
  const r = await call(h, 'tok-alice', { action: 'upload', room_id: 'room2', file_name: 'a.pdf', file_size: 10 });
  assert.equal(r.status, 403);
});
