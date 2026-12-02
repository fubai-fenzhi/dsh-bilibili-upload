import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PUBLISH_LEAD_MS,
  PublishAtError,
  buildUploadArgs,
  classifyPublishState,
  normalizePublishAt,
} from '../lib/args.mjs';

const base = { video: 'E:/v.mp4', title: 't', tags: ['a'], tid: 188, submit: 'web' };
const NOW = 1_800_000_000_000;
const sec = (ms) => Math.floor(ms / 1000);

test('normal publishAt passes and upload args include --dtime', () => {
  const timestamp = sec(NOW + PUBLISH_LEAD_MS + 60_000);
  assert.equal(normalizePublishAt(timestamp, NOW), timestamp);
  const args = buildUploadArgs({ ...base, publishAt: timestamp });
  assert.equal(args[args.indexOf('--dtime') + 1], String(timestamp));
});

test('past publishAt is rejected with E_PUBLISH_PAST', () => {
  assert.throws(() => normalizePublishAt(sec(NOW - 3_600_000), NOW), (error) => error instanceof PublishAtError && error.code === 'E_PUBLISH_PAST');
});

test('publishAt under 4 hours is rejected with E_PUBLISH_TOO_SOON and earliest ISO', () => {
  assert.throws(() => normalizePublishAt(sec(NOW + 3_600_000), NOW), (error) => {
    assert.equal(error.code, 'E_PUBLISH_TOO_SOON');
    assert.ok(error.message.includes(new Date(NOW + PUBLISH_LEAD_MS).toISOString()));
    return true;
  });
});

test('non 10-digit publishAt is rejected with E_PUBLISH_FORMAT', () => {
  for (const value of ['2026-12-02', '12345', 'abc', 123]) {
    assert.throws(() => normalizePublishAt(value, NOW), (error) => error.code === 'E_PUBLISH_FORMAT');
  }
});

test('omitting publishAt keeps 0.3.x behavior exactly', () => {
  assert.equal(normalizePublishAt(undefined, NOW), undefined);
  assert.deepEqual(buildUploadArgs(base), [
    'upload', 'E:/v.mp4',
    '--title', 't',
    '--desc', '',
    '--tag', 'a',
    '--tid', '188',
    '--copyright', '1',
    '--submit', 'web',
    '--is-only-self', '1',
  ]);
  assert.equal(buildUploadArgs(base).includes('--dtime'), false);
});

test('classifyPublishState distinguishes scheduled / published / unknown', () => {
  const future = sec(NOW + 5 * 3600_000);
  assert.equal(classifyPublishState({ publishAt: future, output: `"dtime":${future}`, now: NOW }), 'scheduled');
  assert.equal(classifyPublishState({ output: '"state":0', now: NOW }), 'published');
  assert.equal(classifyPublishState({ publishAt: future, output: 'garbage', now: NOW }), 'unknown');
});
