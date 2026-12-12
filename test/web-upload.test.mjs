import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { WebUploadError, normalizeWebFields, uploadWeb } from '../lib/web-upload.mjs';

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'bili-web-'));
  const video = join(dir, 'v.mp4');
  writeFileSync(video, Buffer.from('0123456789'));
  const cookies = join(dir, 'cookies.json');
  writeFileSync(cookies, JSON.stringify({ cookie_info: { cookies: [{ name: 'SESSDATA', value: 's' }, { name: 'bili_jct', value: 'j' }, { name: 'DedeUserID', value: '1' }] } }), 'utf8');
  return { dir, video, cookies };
}

function mockFetch({ record } = {}) {
  const requests = [];
  const impl = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    const u = String(url);
    if (u.includes('/x/web-interface/nav')) return new Response(JSON.stringify({ code: 0, data: { isLogin: true, uname: 'tester', mid: 1 } }), { status: 200 });
    if (u.includes('/preupload?')) return new Response(JSON.stringify({ OK: 1, endpoint: '//up.example', upos_uri: 'upos://x/y', chunk_size: 4, biz_id: 123, auth: 'auth' }), { status: 200 });
    if (u.includes('uploads=')) return new Response(JSON.stringify({ OK: 1, upload_id: 'upload-1' }), { status: 200 });
    if (options.method === 'PUT') return new Response('MULTIPART_PUT_SUCCESS', { status: 200 });
    if (u.includes('output=json')) return new Response(JSON.stringify({ OK: 1, key: 'x/y.mp4' }), { status: 200 });
    if (u.includes('/cover/up')) return new Response(JSON.stringify({ code: 0, data: { url: 'https://i0.hdslb.com/cover.jpg' } }), { status: 200 });
    if (u.includes('/add/v3')) return new Response(JSON.stringify({ code: 0, data: { bvid: 'BV1xx411c7mD', aid: 42 } }), { status: 200 });
    if (u.includes('/x/web/archives')) return new Response(JSON.stringify({ code: 0, data: { arc_audits: [{ bvid: 'BV1xx411c7mD', aid: 42, state: -50, dtime: 0, is_only_self: 1, title: 'T' }] } }), { status: 200 });
    throw new Error('unexpected url ' + u);
  };
  return { impl, requests, ...(record || {}) };
}

test('normalizeWebFields validates and normalizes metadata', () => {
  const { video } = tempDir();
  const fields = normalizeWebFields({ video, title: '标题', desc: '简介', tags: ['a', 'b'], tid: 21, onlySelf: true, copyright: 1 });
  assert.equal(fields.tags, 'a,b');
  assert.equal(fields.onlySelf, true);
  assert.equal(fields.publishAt, 0);
  assert.equal(fields.copyright, 1);
  assert.throws(() => normalizeWebFields({ video, title: '', tags: ['a'] }), (e) => e instanceof WebUploadError && e.code === 'E_TITLE');
  assert.throws(() => normalizeWebFields({ video, title: 'x', tags: [] }), (e) => e.code === 'E_TAGS');
  assert.throws(() => normalizeWebFields({ video, title: 'x', tags: ['a'], missionId: 'abc' }), (e) => e.code === 'E_MISSION');
});

test('uploadWeb runs preupload -> chunks -> cover -> add/v3 -> readback without a binary', async () => {
  const { video, cookies, dir } = tempDir();
  const { impl, requests } = mockFetch();
  const result = await uploadWeb({
    cookiePath: cookies, fetchImpl: impl,
    video, title: 'T', desc: 'D', tags: ['a', 'b'], tid: 21, onlySelf: true, copyright: 1,
    cover: (() => { const p = join(dir, 'cover.png'); writeFileSync(p, Buffer.from('png')); return p; })(),
  });
  assert.equal(result.ok, true);
  assert.equal(result.bvid, 'BV1xx411c7mD');
  assert.equal(result.readback.found, true);
  const add = requests.find((r) => r.url.includes('/add/v3'));
  assert.ok(add, 'add/v3 called');
  const payload = JSON.parse(add.options.body);
  assert.equal(payload.is_only_self, 1);
  assert.equal(payload.title, 'T');
  assert.equal(payload.tag, 'a,b');
  assert.equal(payload.videos[0].filename, 'x/y');
  assert.equal(payload.videos[0].cid, 123);
  const parts = requests.filter((r) => r.options.method === 'PUT').map((r) => r.options.body.toString()).join('');
  assert.equal(parts, '0123456789');
});

test('uploadWeb refuses cookies without SESSDATA/bili_jct', async () => {
  const { video, dir } = tempDir();
  const cookies = join(dir, 'bad.json');
  writeFileSync(cookies, JSON.stringify({ SESSDATA: 's' }), 'utf8');
  await assert.rejects(
    uploadWeb({ cookiePath: cookies, fetchImpl: mockFetch().impl, video, title: 'T', tags: ['a'] }),
    (e) => e instanceof WebUploadError && e.code === 'E_COOKIE_FIELDS',
  );
});
