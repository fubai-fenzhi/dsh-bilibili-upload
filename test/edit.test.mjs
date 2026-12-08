import assert from 'node:assert/strict';
import test from 'node:test';

import { buildEditPayload, classifyArchiveState, parseShowOutput, readbackDescriptions } from '../lib/edit.mjs';

const SHOW_OUTPUT = `2026-11-26 22:34:29  INFO biliup_cli::uploader: user: someone
{
  "archive": {
    "aid": 117683177718178,
    "bvid": "BV1Lz1Jz7Edf",
    "title": "old title",
    "tid": 21,
    "tag": "a,b",
    "desc": "old desc",
    "copyright": 1,
    "cover": "http://example/cover.png",
    "desc_format_id": 9999,
    "no_reprint": 0,
    "open_elec": 0,
    "source": "",
    "is_only_self": 1,
    "state": -50
  },
  "videos": [
    { "filename": "fn1", "title": "p1", "cid": 43946938201, "desc": "" }
  ]
}`;

test('parseShowOutput skips the log line and parses JSON', () => {
  const data = parseShowOutput(SHOW_OUTPUT);
  assert.equal(data.archive.bvid, 'BV1Lz1Jz7Edf');
  assert.equal(data.videos[0].filename, 'fn1');
});

test('buildEditPayload keeps required fields and applies overrides', () => {
  const data = parseShowOutput(SHOW_OUTPUT);
  const payload = buildEditPayload(data.archive, data.videos, {
    title: 'new "title"',
    tid: 188,
    onlySelf: false,
  });
  assert.equal(payload.title, 'new "title"');
  assert.equal(payload.tid, 188);
  assert.equal(payload.is_only_self, 0);
  assert.equal(payload.desc, 'old desc');
  assert.equal(payload.tag, 'a,b');
  assert.equal(payload.cover, 'http://example/cover.png');
  assert.deepEqual(payload.videos, [{ filename: 'fn1', title: 'p1', cid: 43946938201, desc: '' }]);
});

test('buildEditPayload keeps visibility when onlySelf is omitted', () => {
  const data = parseShowOutput(SHOW_OUTPUT);
  const payload = buildEditPayload(data.archive, data.videos, { title: 'x' });
  assert.equal(payload.is_only_self, 1);
});

test('classifyArchiveState: -50 是仅自己可见（已过审），不是可编辑态', () => {
  const info = classifyArchiveState(-50);
  assert.equal(info.kind, 'private-passed');
  assert.equal(info.editable, false);
  assert.match(info.hint, /创作中心/);
});

test('classifyArchiveState: -30 是审核中，不是已退回', () => {
  const info = classifyArchiveState(-30);
  assert.equal(info.kind, 'reviewing');
  assert.equal(info.editable, false);
});

test('classifyArchiveState: 其他 state 仍可编辑', () => {
  assert.equal(classifyArchiveState(0).editable, true);
});

test('readbackDescriptions reads both sides and flags risk words', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { json: async () => ({ code: 0, data: { desc: '公开端干净简介' } }) };
  };
  const rb = await readbackDescriptions({ authorDesc: '作者端旧简介 npm', bvid: 'BV1Lz1Jz7Edf', fetchImpl });
  assert.match(calls[0], /web-interface\/view\?bvid=BV1Lz1Jz7Edf/);
  assert.equal(rb.authorDesc, '作者端旧简介 npm');
  assert.equal(rb.publicDesc, '公开端干净简介');
  assert.deepEqual(rb.authorRisk.map((hit) => hit.word), ['npm']);
  assert.deepEqual(rb.publicRisk, []);
  assert.equal(rb.publicError, '');
});

test('readbackDescriptions reports an unreadable public side instead of faking empty', async () => {
  const rb = await readbackDescriptions({
    authorDesc: '干净',
    bvid: 'BV1Lz1Jz7Edf',
    fetchImpl: async () => ({ json: async () => ({ code: -404, message: '啥都木有' }) }),
  });
  assert.equal(rb.publicDesc, null);
  assert.match(rb.publicError, /-404/);
  assert.equal(rb.publicRisk, null);
});

test('readbackDescriptions survives a thrown fetch', async () => {
  const rb = await readbackDescriptions({
    authorDesc: '干净',
    bvid: 'BV1Lz1Jz7Edf',
    fetchImpl: async () => {
      throw new Error('network down');
    },
  });
  assert.equal(rb.publicDesc, null);
  assert.match(rb.publicError, /network down/);
});
