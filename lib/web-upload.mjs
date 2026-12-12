/**
 * Pure-Node Bilibili web uploader (no binary).
 *
 * Flow: nav check -> preupload -> UPOS init/parts/finish -> cover -> add/v3 -> readback.
 * Cookie source: biliup cookies.json (cookie_info.cookies) or {SESSDATA,bili_jct}.
 * Never log cookie values.
 */
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs';

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
export const REFERER = 'https://member.bilibili.com/platform/upload/video/frame';
export const API = 'https://member.bilibili.com';
export const PROFILE = 'ugcfx/bup';

export class WebUploadError extends Error {
  constructor(code, message, detail = undefined) {
    super(message);
    this.name = 'WebUploadError';
    this.code = code;
    this.detail = detail;
  }
}

function stop(code, message, detail) {
  throw new WebUploadError(code, message, detail);
}

/** Read a biliup cookies.json or a plain {SESSDATA,bili_jct} object. */
export function loadCookies(cookiePath) {
  if (!cookiePath) stop('E_COOKIE_PATH', '未配置 cookiePath（biliup cookies.json 或 BILI_COOKIE_FILE）');
  let raw;
  try { raw = JSON.parse(readFileSync(cookiePath, 'utf8')); } catch (error) {
    stop('E_COOKIE_READ', `读取 cookies 失败：${cookiePath}（${error.message}）`);
  }
  const list = Array.isArray(raw?.cookie_info?.cookies) ? raw.cookie_info.cookies
    : Array.isArray(raw?.cookies) ? raw.cookies
      : Array.isArray(raw) ? raw
        : null;
  const jar = list
    ? Object.fromEntries(list.filter((c) => c && c.name).map((c) => [String(c.name), String(c.value ?? '')]))
    : Object.fromEntries(Object.entries(raw ?? {}).filter(([, v]) => typeof v === 'string'));
  if (!jar.SESSDATA || !jar.bili_jct) stop('E_COOKIE_FIELDS', 'cookies 缺 SESSDATA 或 bili_jct');
  return {
    jar,
    header: Object.entries(jar).map(([name, value]) => `${name}=${value}`).join('; '),
  };
}


async function fetchJson(fetchImpl, url, options = {}) {
  const response = await fetchImpl(url, {
    ...options,
    headers: { 'User-Agent': UA, Referer: REFERER, ...(options.headers || {}) },
    redirect: 'follow',
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { _raw: text.slice(0, 400) }; }
  return { status: response.status, body };
}

export function mask(value) {
  if (!value) return '(empty)';
  return `${value.slice(0, 3)}…${value.slice(-4)} len=${value.length}`;
}

export function normalizeWebFields({ video, title, desc = '', tags = [], tid = 21, cover = '', onlySelf = true, publishAt, missionId, copyright = 1 } = {}) {
  if (!video) stop('E_VIDEO', 'video 不能为空');
  let size;
  try { size = statSync(video).size; } catch { stop('E_VIDEO_MISSING', `视频不存在：${video}`); }
  if (!size) stop('E_VIDEO_EMPTY', `视频为空：${video}`);
  if (!title) stop('E_TITLE', 'title 不能为空');
  if (String(title).length > 80) stop('E_TITLE_LEN', `标题 ${String(title).length} 字符 > 80`);
  if (String(desc).length > 2000) stop('E_DESC_LEN', `简介 ${String(desc).length} 字符 > 2000`);
  const tag = Array.isArray(tags) ? tags.filter(Boolean).map(String).join(',') : String(tags || '');
  if (!tag) stop('E_TAGS', 'tags 不能为空');
  if (!Number.isInteger(Number(tid))) stop('E_TID', 'tid 必须是整数');
  if (![1, 2].includes(Number(copyright))) stop('E_COPYRIGHT', 'copyright 只能是 1 / 2');
  const noReprint = 0;
  const dtime = Number(publishAt ?? 0) || 0;
  if (dtime && (String(dtime).length !== 10 || !Number.isInteger(dtime))) stop('E_DTIME', 'dtime 必须是 10 位秒或 0');
  if (dtime && dtime * 1000 < Date.now() + 4 * 3600 * 1000) stop('E_DTIME_SOON', 'dtime 距现在不足 4 小时');
  const missionText = missionId === undefined || missionId === null || missionId === '' ? '' : String(missionId).trim();
  if (missionText && !/^\d{1,10}$/.test(missionText)) stop('E_MISSION', 'missionId 必须是 10 位以内数字');
  const mission = missionText ? Number(missionText) : 0;
  if (cover) {
    try { if (!statSync(cover).isFile()) throw new Error('not file'); } catch { stop('E_COVER', `封面不存在：${cover}`); }
  }
  return { video, size, filename: video.replace(/^.*[\\/]/, ''), title: String(title), tags: tag, desc: String(desc), tid: Number(tid), cover: cover || '', onlySelf: onlySelf !== false, publishAt: dtime, missionId: mission || 0, copyright: Number(copyright), noReprint };
}

export async function checkWebLogin({ cookiePath, fetchImpl = fetch } = {}) {
  const { jar, header } = loadCookies(cookiePath);
  const nav = await fetchJson(fetchImpl, 'https://api.bilibili.com/x/web-interface/nav', {
    headers: { Cookie: header, Referer: 'https://www.bilibili.com/' },
  });
  if (nav.body.code !== 0 || !nav.body.data?.isLogin) {
    stop('E_NOT_LOGGED_IN', `B 站未登录（code=${nav.body.code}）`, nav.body);
  }
  return { jar, header, nav: nav.body.data, cookiePath };
}

async function preupload(fields, header, fetchImpl) {
  const query = new URLSearchParams({
    profile: PROFILE, name: fields.filename, size: String(fields.size), r: 'upos', ssl: '0', version: '2.14.0', build: '2100400',
  });
  const { status, body } = await fetchJson(fetchImpl, `${API}/preupload?${query}`, { headers: { Cookie: header } });
  if (body.OK !== 1) stop('E_PREUPLOAD', `preupload 失败 status=${status}`, body);
  if (!body.endpoint || !body.upos_uri) stop('E_PREUPLOAD_FIELDS', 'preupload 缺 endpoint/upos_uri');
  if (!body.biz_id) stop('E_PREUPLOAD_BIZ', 'preupload 未返回 biz_id');
  return body;
}

function readChunk(fd, size, position) {
  const buffer = Buffer.alloc(size);
  const read = readSync(fd, buffer, 0, size, position);
  return buffer.subarray(0, read);
}

async function uploadChunks(fields, pre, header, fetchImpl, onLog = () => {}) {
  const endpoint = String(pre.endpoint).startsWith('//') ? `https:${pre.endpoint}` : pre.endpoint;
  const path = String(pre.upos_uri).replace(/^upos:\/\//, '/');
  const chunkSize = Number(pre.chunk_size);
  if (!chunkSize) stop('E_CHUNK_SIZE', 'preupload 未返回 chunk_size（不写死默认值）');
  const auth = { 'x-upos-auth': pre.auth };
  const bizId = String(pre.biz_id);
  const total = Math.ceil(fields.size / chunkSize);
  const initQuery = new URLSearchParams({ uploads: '', output: 'json', profile: PROFILE, filesize: String(fields.size), partsize: String(chunkSize), biz_id: bizId });
  const init = await fetchJson(fetchImpl, `${endpoint}${path}?${initQuery}`, { method: 'POST', headers: { ...auth } });
  if (!init.body || init.body.OK !== 1 || !init.body.upload_id) stop('E_INIT', 'UPOS init 失败', init.body);
  const uploadId = String(init.body.upload_id);
  onLog(`init ok: uploadId=${uploadId.slice(0, 8)}… chunk=${chunkSize} parts=${total} biz_id=${bizId}`);

  const fd = openSync(fields.video, 'r');
  try {
    for (let index = 1; index <= total; index += 1) {
      const start = (index - 1) * chunkSize;
      const end = Math.min(start + chunkSize, fields.size);
      const chunk = readChunk(fd, end - start, start);
      const query = new URLSearchParams({
        partNumber: String(index), uploadId, chunk: String(index - 1), chunks: String(total), size: String(chunk.length), start: String(start), end: String(end), total: String(fields.size),
      });
      const response = await fetchImpl(`${endpoint}${path}?${query}`, {
        method: 'PUT',
        headers: { 'User-Agent': UA, ...auth, 'Content-Type': 'application/octet-stream' },
        body: chunk,
      });
      const text = await response.text();
      if (!response.ok) stop('E_PART', `part ${index}/${total} 失败 HTTP ${response.status} ${text.slice(0, 120)}`);
      if (text !== 'MULTIPART_PUT_SUCCESS' && text !== '') stop('E_PART_BODY', `part ${index}/${total} 返回异常: ${text.slice(0, 120)}`);
      onLog(`part ${index}/${total} ${chunk.length} bytes ok`);
    }
  } finally {
    closeSync(fd);
  }

  const finishQuery = new URLSearchParams({ output: 'json', name: fields.filename, profile: PROFILE, uploadId, biz_id: bizId });
  const parts = Array.from({ length: total }, (_, k) => ({ partNumber: k + 1, eTag: 'etag' }));
  const finish = await fetchImpl(`${endpoint}${path}?${finishQuery}`, {
    method: 'POST',
    headers: { 'User-Agent': UA, ...auth, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ parts }),
  });
  const finishBody = await finish.json().catch(() => ({}));
  if (finishBody.OK !== 1) stop('E_FINISH', `finish 失败 HTTP ${finish.status}`, finishBody);
  const key = String(finishBody.key || '').replace(/^\//, '');
  if (!key) stop('E_FINISH_KEY', 'finish 未返回 key');
  const filename = key.replace(/\.[^.]+$/, '');
  onLog(`finish ok: key=${key} fileId=${filename}`);
  return { filename, cid: Number(bizId), key };
}

async function uploadCover(fields, jar, header, fetchImpl) {
  if (!fields.cover) return '';
  const bytes = readFileSync(fields.cover);
  const response = await fetchImpl(`${API}/x/vu/web/cover/up?csrf=${encodeURIComponent(jar.bili_jct)}`, {
    method: 'POST',
    headers: { 'User-Agent': UA, Cookie: header, Referer: REFERER, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ cover: `data:image/png;base64,${bytes.toString('base64')}` }),
  });
  const body = await response.json().catch(() => ({}));
  if (body.code !== 0 || !body.data?.url) stop('E_COVER_UPLOAD', `封面失败 HTTP ${response.status} code=${body.code}`, body);
  return body.data.url;
}

async function submit(fields, upload, coverUrl, jar, header, fetchImpl) {
  const payload = {
    copyright: fields.copyright,
    source: '',
    tid: fields.tid,
    cover: coverUrl,
    title: fields.title,
    no_reprint: fields.noReprint,
    desc: fields.desc,
    tag: fields.tags,
    videos: [{ title: fields.title, desc: '', filename: upload.filename, cid: upload.cid }],
    dtime: fields.publishAt,
    is_only_self: fields.onlySelf ? 1 : 0,
  };
  if (fields.missionId) payload.mission_id = fields.missionId;
  const query = new URLSearchParams({ csrf: String(jar.bili_jct), t: String(Date.now()) });
  const { status, body } = await fetchJson(fetchImpl, `${API}/x/vu/web/add/v3?${query}`, {
    method: 'POST',
    headers: { Cookie: header, 'Content-Type': 'application/json', Referer: 'https://member.bilibili.com/platform/upload-manager/article' },
    body: JSON.stringify(payload),
  });
  if (body.code !== 0 || !body.data?.bvid) stop('E_SUBMIT', `add/v3 失败 status=${status} code=${body.code} ${body.message || ''}`, body);
  return body.data;
}

export async function readback(bvid, header, fetchImpl = fetch) {
  const response = await fetchJson(fetchImpl, `${API}/x/web/archives?status=is_pubing,pubed,not_pubed&pn=1&ps=30&coop=1`, { headers: { Cookie: header } });
  if (response.body.code !== 0) stop('E_READBACK', 'archives 读取失败', response.body);
  const list = response.body.data?.arc_audits ?? [];
  const hit = list.map((item) => item.Archive ?? item).find((item) => item.bvid === bvid);
  if (!hit) return { found: false };
  return {
    found: true, bvid: hit.bvid, aid: hit.aid, title: hit.title, state: hit.state, state_desc: hit.state_desc,
    dtime: hit.dtime, ptime: hit.ptime, tid: hit.tid, copyright: hit.copyright, mission_id: hit.mission_id, is_only_self: hit.is_only_self,
  };
}

/** Upload one video through the web API. Returns bvid + readback; throws on any hard failure. */
export async function uploadWeb({ cookiePath, fetchImpl = fetch, onLog = () => {}, ...input } = {}) {
  const fields = normalizeWebFields(input);
  const { jar, header } = await checkWebLogin({ cookiePath, fetchImpl });
  const pre = await preupload(fields, header, fetchImpl);
  onLog(`preupload ok: ${pre.endpoint} ${pre.upos_uri} chunk_size=${pre.chunk_size}`);
  const upload = await uploadChunks(fields, pre, header, fetchImpl, onLog);
  const coverUrl = await uploadCover(fields, jar, header, fetchImpl);
  const data = await submit(fields, upload, coverUrl, jar, header, fetchImpl);
  onLog(`SUBMITTED ${JSON.stringify(data)}`);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  let rb = { found: false };
  try { rb = await readback(data.bvid, header, fetchImpl); } catch (error) { onLog(`WARN 回读失败（投稿已成功，别重跑）: ${error.message}`); }
  return { ok: true, bvid: data.bvid, aid: data.aid ?? null, cid: upload.cid, fields, readback: rb };
}

export async function listArchives({ cookiePath, keyword = '', fetchImpl = fetch } = {}) {
  const { header } = loadCookies(cookiePath);
  const response = await fetchJson(fetchImpl, `${API}/x/web/archives?status=is_pubing,pubed,not_pubed&pn=1&ps=50&coop=1`, { headers: { Cookie: header } });
  if (response.body.code !== 0) stop('E_LIST', 'archives 读取失败', response.body);
  const list = (response.body.data?.arc_audits ?? []).map((item) => item.Archive ?? item);
  return keyword ? list.filter((item) => String(item.title || '').includes(keyword)) : list;
}

export function dryRunText(fields) {
  return [
    '===== DRYRUN 字段（一字一字核） =====',
    `file      : ${fields.video}`,
    `size      : ${fields.size} bytes (${(fields.size / 1024 / 1024).toFixed(2)} MiB)`,
    `title     : ${fields.title}   [${fields.title.length} 字符]`,
    `tid       : ${fields.tid}`,
    `tag       : ${fields.tags}`,
    `copyright : ${fields.copyright} (1=自制/原创)`,
    `no_reprint: ${fields.noReprint} (0=允许转载 / 1=禁止转载)`,
    `dtime     : ${fields.publishAt} ${fields.publishAt ? new Date(fields.publishAt * 1000).toISOString() : '(立即发布)'}`,
    `mission_id: ${fields.missionId || '(不挂)'}`,
    `cover     : ${fields.cover || '(不传，平台自截)'}`,
    `only_self : ${fields.onlySelf ? '是' : '否'}`,
    'desc(全文)↓',
    '---',
    fields.desc,
    '---',
    '===== END DRYRUN =====',
  ].join('\n');
}
