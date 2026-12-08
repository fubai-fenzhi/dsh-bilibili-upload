import assert from 'node:assert/strict';
import test from 'node:test';

import { DESC_RISK_WORDS, assertDescSafe, descRiskLine, formatRiskHits, scanDescRisk } from '../lib/desc-risk.mjs';

test('clean capability description has no risk hits', () => {
  const result = scanDescRisk('用 DeepSeek Harness 管邮箱，按分类给摘要，只读不动信。');
  assert.equal(result.safe, true);
  assert.deepEqual(result.hits, []);
  assert.equal(descRiskLine('正常简介'), '简介风险词：RISK_HITS=[]');
});

test('off-site entry words are all detected', () => {
  const text = '入口就两个：npm 搜索、GitHub 主页回链；加我微信，公众号同名，链接在简介，QQ 群见 http 地址';
  const words = new Set(scanDescRisk(text).hits.map((hit) => hit.word));
  for (const word of ['入口', 'npm', '搜索', 'GitHub', '回链', '加我', '微信', '公众号', '链接', 'QQ', 'http']) {
    assert.ok(words.has(word), `missing risk word ${word}`);
  }
});

test('matching is case-insensitive and reports every occurrence', () => {
  const hits = scanDescRisk('NPM 和 npm 都算').hits;
  assert.equal(hits.filter((hit) => hit.word === 'npm').length, 2);
  assert.equal(formatRiskHits(hits), 'RISK_HITS=[npm]');
});

test('assertDescSafe returns the scan for safe text and throws E_DESC_RISK otherwise', () => {
  assert.equal(assertDescSafe('纯能力说明').safe, true);
  assert.throws(
    () => assertDescSafe('去 GitHub 主页搜'),
    (error) => error.code === 'E_DESC_RISK' && error.hits.length > 0 && String(error.message).includes('E_DESC_RISK'),
  );
});

test('risk word list is the documented one', () => {
  assert.deepEqual(DESC_RISK_WORDS, ['微信', 'QQ', '公众号', '链接', '搜索', '回链', '入口', '加我', 'npm', 'GitHub', 'http']);
});
