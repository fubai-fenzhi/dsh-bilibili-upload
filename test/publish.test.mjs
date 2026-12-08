import assert from 'node:assert/strict';
import test from 'node:test';

import {
  PUBLISH_LEAD_MS,
  PublishAtError,
  buildUploadArgs,
  classifyPublishState,
  normalizeCopyright,
  normalizeMissionId,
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

test('omitting publishAt keeps immediate-publish behavior', () => {
  assert.equal(normalizePublishAt(undefined, NOW), undefined);
  assert.deepEqual(buildUploadArgs(base), [
    'upload', 'E:/v.mp4',
    '--title', 't',
    '--desc', '',
    '--tag', 'a',
    '--tid', '188',
    '--copyright', '1',
    '--no-reprint', '0',
    '--submit', 'web',
    '--is-only-self', '1',
  ]);
  assert.equal(buildUploadArgs(base).includes('--dtime'), false);
});

test('default tid is 21 and buildUploadArgs always passes --no-reprint 0', () => {
  const args = buildUploadArgs({ video: 'E:/v.mp4', title: 't' });
  assert.equal(args[args.indexOf('--tid') + 1], '21');
  assert.equal(args[args.indexOf('--no-reprint') + 1], '0');
});

test('classifyPublishState distinguishes scheduled / published / unknown', () => {
  const future = sec(NOW + 5 * 3600_000);
  assert.equal(classifyPublishState({ publishAt: future, output: `"dtime":${future}`, now: NOW }), 'scheduled');
  assert.equal(classifyPublishState({ output: '"state":0', now: NOW }), 'published');
  assert.equal(classifyPublishState({ publishAt: future, output: 'garbage', now: NOW }), 'unknown');
});

test('missionId is validated and forwarded as --mission-id', () => {
  assert.equal(normalizeMissionId('12345'), '12345');
  const args = buildUploadArgs({ ...base, missionId: '1234567890' });
  assert.equal(args[args.indexOf('--mission-id') + 1], '1234567890');
  assert.throws(() => normalizeMissionId('12a'), (error) => error.code === 'E_MISSION_FORMAT');
  assert.throws(() => normalizeMissionId('12345678901'), (error) => error.code === 'E_MISSION_FORMAT');
});

test('copyright defaults to 1 explicitly and accepts 2', () => {
  assert.equal(normalizeCopyright(undefined), '1');
  assert.equal(buildUploadArgs(base).includes('--copyright') && buildUploadArgs(base)[buildUploadArgs(base).indexOf('--copyright') + 1], '1');
  assert.equal(buildUploadArgs({ ...base, copyright: 2 })[buildUploadArgs({ ...base, copyright: 2 }).indexOf('--copyright') + 1], '2');
  assert.throws(() => normalizeCopyright(3), (error) => error.code === 'E_COPYRIGHT_FORMAT');
});

