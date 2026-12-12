export const DEFAULT_TID = 21;
/** biliup requires the scheduled time to be at least 4 hours in the future. */
export const PUBLISH_LEAD_MS = 4 * 60 * 60 * 1000;

export class PublishAtError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PublishAtError';
    this.code = code;
  }
}

/**
 * Validate and normalize publishAt (10-digit Unix seconds, or numeric string).
 * Returns the numeric timestamp; throws PublishAtError with one of three fixed codes.
 */
export function normalizePublishAt(value, now = Date.now()) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (!/^\d{10}$/.test(text)) {
    throw new PublishAtError('E_PUBLISH_FORMAT', `publishAt 必须是 10 位 Unix 秒时间戳，收到 "${text}"`);
  }
  const timestamp = Number(text);
  const seconds = Math.floor(now / 1000);
  if (timestamp <= seconds) {
    throw new PublishAtError('E_PUBLISH_PAST', `publishAt 是过去时间（${new Date(timestamp * 1000).toISOString()}），请给未来时间`);
  }
  const earliest = new Date(now + PUBLISH_LEAD_MS).toISOString();
  if (timestamp * 1000 < now + PUBLISH_LEAD_MS) {
    throw new PublishAtError('E_PUBLISH_TOO_SOON', `publishAt 距离现在不足 4 小时；最早可定到 ${earliest}`);
  }
  return timestamp;
}


/** Normalize tags: accept array or comma separated string, trim, drop empty, dedupe. */
export function normalizeTags(tags) {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === 'string'
      ? tags.split(',')
      : [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const tag = String(item ?? '').trim();
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
  }
  return out.join(',');
}

/** Validate optional Bilibili mission (activity topic) id: digits only, up to 10 chars. */
export function normalizeMissionId(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const text = String(value).trim();
  if (!/^\d{1,10}$/.test(text)) {
    const error = new Error(`missionId 必须是 10 位以内数字，收到 "${text}"`);
    error.code = 'E_MISSION_FORMAT';
    throw error;
  }
  return text;
}

/** 显式 missionId 优先；否则用配置 defaultMissionId（默认空 = 不带）。 */
export function resolveMissionId(explicit, fallback) {
  const chosen = normalizeMissionId(explicit) ?? normalizeMissionId(fallback);
  return chosen;
}

/** Validate copyright: 1 = 自制/原创 (default), 2 = 转载. */
export function normalizeCopyright(value) {
  if (value === undefined || value === null || value === '') return '1';
  const text = String(value).trim();
  if (text !== '1' && text !== '2') {
    const error = new Error(`copyright 只能是 1（自制/原创）或 2（转载），收到 "${text}"`);
    error.code = 'E_COPYRIGHT_FORMAT';
    throw error;
  }
  return text;
}

/** Build `biliup upload` arguments. Keep this pure so it is unit-testable. */
export function buildUploadArgs({ video, title, desc = '', tags = [], tid = DEFAULT_TID, cover = '', onlySelf = true, submit = 'app', publishAt, missionId, copyright }) {
  if (!video) throw new Error('video is required');
  if (!title) throw new Error('title is required');
  const args = [
    'upload', video,
    '--title', String(title),
    '--desc', String(desc),
    '--tag', normalizeTags(tags),
    '--tid', String(tid),
    '--copyright', normalizeCopyright(copyright),
    '--no-reprint', '0',
    '--submit', String(submit),
  ];
  if (cover) args.push('--cover', String(cover));
  if (onlySelf) args.push('--is-only-self', '1');
  if (publishAt !== undefined && publishAt !== null && publishAt !== '') args.push('--dtime', String(publishAt));
  const mission = normalizeMissionId(missionId);
  if (mission !== undefined) args.push('--mission-id', mission);
  return args;
}

/** Read the upload/show output back into a three-state publish status. */
export function classifyPublishState({ publishAt, output = '', now = Date.now() } = {}) {
  const text = String(output ?? '');
  const dtimeRaw = /"dtime"\s*:\s*(\d{10})/.exec(text)?.[1];
  if (dtimeRaw) {
    return Number(dtimeRaw) * 1000 > now ? 'scheduled' : 'published';
  }
  if (publishAt !== undefined && publishAt !== null && publishAt !== '') return 'unknown';
  if (/"state"\s*:\s*-30\b/.test(text) || /"state"\s*:\s*0\b/.test(text)) return 'published';
  return 'unknown';
}


/** Parse bvid/aid from biliup output. */
export function parseUploadResult(output) {
  const text = String(output ?? '');
  const bvid =
    /"bvid"\s*:\s*(?:String\()?"([^"]+)"/.exec(text)?.[1] ??
    /\b(BV[0-9A-Za-z]{10})\b/.exec(text)?.[1] ??
    null;
  const aidRaw = /"aid"\s*:\s*(?:Number\()?(\d+)/.exec(text)?.[1] ?? null;
  return { bvid, aid: aidRaw ? Number(aidRaw) : null };
}
