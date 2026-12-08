/**
 * Bilibili description risk words.
 *
 * 2026-12-09: a public description was cleared after review because it pointed
 * readers to npm / GitHub ("入口就两个…"). Scan before writing or editing a
 * description, change the text until RISK_HITS is empty, then write once.
 */
export const DESC_RISK_WORDS = ['微信', 'QQ', '公众号', '链接', '搜索', '回链', '入口', '加我', 'npm', 'GitHub', 'http'];

/** Find risk words in a description. Case-insensitive; returns every hit. */
export function scanDescRisk(text) {
  const source = String(text ?? '');
  const lower = source.toLowerCase();
  const hits = [];
  for (const word of DESC_RISK_WORDS) {
    const needle = word.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const at = lower.indexOf(needle, from);
      if (at < 0) break;
      hits.push({
        word,
        index: at,
        context: source.slice(Math.max(0, at - 12), Math.min(source.length, at + word.length + 12)),
      });
      from = at + needle.length;
    }
  }
  return { safe: hits.length === 0, hits };
}

/** Render hits as a compact RISK_HITS=[...] token for tool output. */
export function formatRiskHits(hits = []) {
  return `RISK_HITS=[${[...new Set(hits.map((hit) => hit.word))].join(', ')}]`;
}

/** One-line precheck report: `简介风险词：RISK_HITS=[...]`. */
export function descRiskLine(text) {
  return `简介风险词：${formatRiskHits(scanDescRisk(text).hits)}`;
}

/** Refuse a description that still contains risk words; throws code E_DESC_RISK. */
export function assertDescSafe(text) {
  const result = scanDescRisk(text);
  if (result.safe) return result;
  const words = [...new Set(result.hits.map((hit) => hit.word))].join('、');
  const error = new Error(
    `E_DESC_RISK：简介含导流风险词（${words}），B 站审核会清空公开简介。先删站外入口/搜索引导句，再提交；${formatRiskHits(result.hits)}`,
  );
  error.code = 'E_DESC_RISK';
  error.hits = result.hits;
  throw error;
}
