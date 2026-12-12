import { existsSync } from 'node:fs';

import { classifyPublishState, normalizeCopyright, normalizeMissionId, normalizePublishAt, normalizeTags, resolveMissionId } from './lib/args.mjs';
import { normalizeConfig } from './lib/config.mjs';
import { descRiskLine, assertDescSafe, formatRiskHits } from './lib/desc-risk.mjs';
import { editArchive, readbackDescriptions, showArchive } from './lib/edit.mjs';
import { runBiliup, uploadVideo } from './lib/upload.mjs';
import { checkWebLogin, dryRunText, normalizeWebFields, readback as webReadback, uploadWeb } from './lib/web-upload.mjs';
import { SKILL_REGISTRATION } from './lib/skill.mjs';

export const name = 'dsh-bilibili-upload';
export const inject = ['tools'];

const textOutput = {
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: { text: { type: 'string' } },
  },
  render: (_args, value) => [{ type: 'text', text: value.text }],
};

const present = (title) => (args) => ({ card: 'generic', title, kind: 'other', rawInput: args });

function objectSchema(properties, required = []) {
  return { type: 'object', additionalProperties: false, properties, required };
}

function tail(text, lines = 30) {
  return String(text ?? '').trimEnd().split('\n').slice(-lines).join('\n');
}

export function apply(ctx, config) {
  const cfg = normalizeConfig(config);

  ctx.tools.register({
    name: 'bili_upload',
    description: 'Upload a video to Bilibili through the pure-Node web API (no biliup binary required). Defaults to private (仅自己可见); pass onlySelf=false to publish publicly. Optional biliup fallback only when config uploader="biliup". Returns the BV id on success.',
    parameters: objectSchema({
      video: { type: 'string', description: 'Absolute path to the video file.' },
      title: { type: 'string', description: 'Video title (Bilibili limit about 80 chars).' },
      desc: { type: 'string', description: 'Video description.' },
      tags: { type: 'array', items: { type: 'string' }, description: 'Tags; defaults to the configured defaultTags.' },
      cover: { type: 'string', description: 'Optional absolute cover image path (4:3 or 16:9).' },
      tid: { type: 'integer', description: 'Partition id; default 21 (生活 → 日常, D-066 2026-12-09).' },
      submit: { type: 'string', enum: ['app', 'web', 'b-cut-android'], description: 'Only used by the optional biliup fallback; the web uploader always uses add/v3.' },
      onlySelf: { type: 'boolean', description: 'true (default) keeps it private (仅自己可见); false publishes publicly.' },
      publishAt: { type: 'integer', description: 'Optional 10-digit Unix seconds; at least 4 hours in the future. Omit = publish immediately.' },
      missionId: { type: 'string', description: 'Optional Bilibili mission (活动话题) id: digits only, up to 10 chars.' },
      copyright: { type: 'integer', description: '1 = 自制/原创 (default), 2 = 转载.' },
      dryRun: { type: 'boolean', description: 'Only return the resolved path, fields and desc risk; do not upload.' },
    }, ['video', 'title']),
    output: textOutput,
    async execute(args) {
      const video = typeof args.video === 'string' ? args.video.trim() : '';
      if (!video) throw new Error('video 不能为空');
      if (!existsSync(video)) throw new Error(`视频不存在：${video}`);
      const cover = typeof args.cover === 'string' && args.cover.trim() ? args.cover.trim() : '';
      if (cover && !existsSync(cover)) throw new Error(`封面不存在：${cover}`);

      const onlySelf = args.onlySelf ?? cfg.defaultOnlySelf;
      const tags = normalizeTags(args.tags && args.tags.length ? args.tags : cfg.defaultTags);
      const submit = args.submit ?? cfg.defaultSubmit;
      const publishAt = normalizePublishAt(args.publishAt);
      const publishIso = publishAt ? new Date(publishAt * 1000).toISOString() : '';
      const missionId = resolveMissionId(args.missionId, cfg.defaultMissionId);
      const copyright = normalizeCopyright(args.copyright);
      const desc = args.desc ?? '';
      const fields = normalizeWebFields({
        video, title: args.title, desc, tags, cover, tid: args.tid ?? cfg.defaultTid, onlySelf, publishAt, missionId, copyright,
      });

      if (args.dryRun) {
        return {
          text: [
            `uploader: ${cfg.uploader}${cfg.uploader === 'biliup' ? `（${cfg.biliupPath || '未配置 biliupPath'}）` : '（pure Node，无二进制）'}`,
            `cookie: ${cfg.cookiePath || '未配置 cookiePath'}`,
            descRiskLine(desc),
            dryRunText(fields),
            cfg.uploader === 'biliup' && publishAt ? `biliup dtime: ${publishAt}（定时 ${publishIso}）` : '',
          ].filter(Boolean).join('\n'),
        };
      }

      // Precheck: a description that points readers to npm/GitHub or an off-site
      // entry gets the public description cleared after review. Refuse and ask
      // the caller to change it before uploading.
      assertDescSafe(desc);

      if (cfg.uploader === 'biliup') {
        if (!cfg.biliupPath) throw new Error('uploader=biliup 但未配置 biliupPath；可改为 uploader=web 或设置 BILIUP_PATH');
        if (!existsSync(cfg.biliupPath)) throw new Error(`找不到 biliup：${cfg.biliupPath}`);
        if (!cfg.cookiePath || !existsSync(cfg.cookiePath)) throw new Error(`未登录：找不到 ${cfg.cookiePath}。请先运行 biliup login 扫码`);
        const result = await uploadVideo({
          biliupPath: cfg.biliupPath, video, title: args.title, desc, tags, cover,
          tid: args.tid ?? cfg.defaultTid, onlySelf, submit, publishAt, missionId, copyright, timeoutMs: cfg.timeoutMs,
        });
        const state = classifyPublishState({ publishAt, output: `${result.stdout}\n${result.stderr}` });
        const lines = [
          result.ok ? `上传成功：${result.bvid}${result.aid ? `（aid ${result.aid}）` : ''}` : `上传失败（exit ${result.code}）`,
          `可见性：${onlySelf ? '仅自己可见（去创作中心改公开，或用 bili_edit）' : '公开'}`,
          `原创：copyright=${copyright}（${copyright === '2' ? '转载' : '自制/原创'}）`,
        ];
        if (missionId) lines.push(`活动话题：missionId=${missionId}`);
        if (publishAt) lines.push(`发布状态：${state === 'scheduled' ? `已定时 ${publishIso}` : state === 'published' ? '已发布（公开）' : '未知（回读失败，不假装成功）'}`);
        if (!result.ok) lines.push('--- stdout ---', tail(result.stdout), '--- stderr ---', tail(result.stderr));
        return { text: lines.join('\n') };
      }

      if (!cfg.cookiePath) throw new Error('未配置 cookiePath：填 biliup cookies.json 路径，或设置 BILI_COOKIE_FILE');
      if (!existsSync(cfg.cookiePath)) throw new Error(`cookies 不存在：${cfg.cookiePath}（可复用 biliup 的 cookies.json，不需要 biliup 二进制）`);
      const result = await uploadWeb({
        cookiePath: cfg.cookiePath,
        video, title: args.title, desc, tags, cover,
        tid: args.tid ?? cfg.defaultTid, onlySelf, publishAt, missionId, copyright,
      });
      const rb = result.readback || { found: false };
      const lines = [
        `上传成功：${result.bvid}${result.aid ? `（aid ${result.aid}）` : ''}`,
        `上传路径：web（pure Node，无二进制）`,
        `可见性：${onlySelf ? '仅自己可见（is_only_self=1）' : '公开'}`,
        `原创：copyright=${copyright}（${copyright === '2' ? '转载' : '自制/原创'}）`,
      ];
      if (missionId) lines.push(`活动话题：missionId=${missionId}`);
      if (publishAt) lines.push(`定时：${publishIso}（dtime=${publishAt}）`);
      if (rb.found) {
        lines.push(`回读：bvid=${rb.bvid} state=${rb.state} dtime=${rb.dtime} is_only_self=${rb.is_only_self}`);
        if (publishAt && Number(rb.dtime) !== Number(publishAt)) lines.push(`注意：回读 dtime=${rb.dtime} 与请求 ${publishAt} 不一致，去创作中心核`);
      } else {
        lines.push('回读：暂未出现在稿件列表（刚提交可能延迟；别重复上传）');
      }
      return { text: lines.join('\n') };
    },
    presentCall: present('上传视频到 B 站'),
  });

  ctx.tools.register({
    name: 'bili_edit',
    description: 'Edit an uploaded video title, partition, tags, description or visibility through the Bilibili web API (requires biliup login cookies). Refuses while the submission is still under review.',
    parameters: objectSchema({
      bvid: { type: 'string', description: 'BV id of the archive to edit.' },
      title: { type: 'string', description: 'New title; omit to keep.' },
      tid: { type: 'integer', description: 'New partition id; omit to keep.' },
      tag: { type: 'string', description: 'New comma-separated tags; omit to keep.' },
      desc: { type: 'string', description: 'New description; omit to keep.' },
      onlySelf: { type: 'boolean', description: 'true = 仅自己可见; false = 公开; omit to keep current.' },
      dryRun: { type: 'boolean', description: 'Only report current state and planned changes.' },
    }, ['bvid']),
    output: textOutput,
    async execute(args) {
      const bvid = typeof args.bvid === 'string' ? args.bvid.trim() : '';
      if (!bvid) throw new Error('bvid 不能为空');
      if (!cfg.biliupPath) throw new Error('未配置 biliupPath：请在插件配置里填写 biliup 可执行文件路径，或设置 BILIUP_PATH 环境变量');
      if (!existsSync(cfg.biliupPath)) throw new Error(`找不到 biliup：${cfg.biliupPath}`);
      if (!existsSync(cfg.cookiePath)) throw new Error(`未登录：找不到 ${cfg.cookiePath}`);

      const overrides = {};
      if (typeof args.title === 'string') overrides.title = args.title;
      if (Number.isInteger(args.tid)) overrides.tid = args.tid;
      if (typeof args.tag === 'string') overrides.tag = args.tag;
      if (typeof args.desc === 'string') overrides.desc = args.desc;
      if (typeof args.onlySelf === 'boolean') overrides.onlySelf = args.onlySelf;

      if (args.dryRun) {
        const data = await showArchive({ biliupPath: cfg.biliupPath, bvid });
        const archive = data.archive ?? {};
        return {
          text: [
            `当前：state=${archive.state} title=${archive.title} tid=${archive.tid} is_only_self=${archive.is_only_self}`,
            `计划：${Object.entries(overrides).map(([key, value]) => `${key}=${value}`).join(' ') || '（无变更）'}`,
            ...(typeof overrides.desc === 'string' ? [descRiskLine(overrides.desc)] : []),
          ].join('\n'),
        };
      }

      // Precheck the new description before touching the archive; the public
      // description has been cleared before for off-site entry words.
      if (typeof overrides.desc === 'string') assertDescSafe(overrides.desc);

      const result = await editArchive({ biliupPath: cfg.biliupPath, cookiePath: cfg.cookiePath, bvid, overrides });
      if (result.state === 'reviewing') return { text: `${bvid} 审核中（state=-30），B 站不接受修改；审核结束后再试。` };
      if (result.state === 'private-passed') {
        return { text: `${bvid} 仅自己可见（state=-50，已过审）：编辑接口对此状态返回 -400/21001，改不了；请在创作中心手动改可见性。` };
      }

      const ok = result.code === 0;
      const lines = [ok ? `${bvid} 修改成功` : `${bvid} 修改失败（code ${result.code}：${result.message ?? ''}）`];
      if (ok) {
        try {
          const after = await showArchive({ biliupPath: cfg.biliupPath, bvid });
          const archive = after.archive ?? {};
          lines.push(`改后：state=${archive.state} title=${archive.title} tid=${archive.tid} is_only_self=${archive.is_only_self}`);
          if (typeof overrides.desc === 'string') {
            const rb = await readbackDescriptions({ authorDesc: archive.desc, bvid });
            lines.push(
              `简介回读：作者端 ${rb.authorDesc.length} 字 / 公开端 ${rb.publicDesc === null ? '不可读' : `${rb.publicDesc.length} 字`}`,
              `简介风险词：作者端 ${formatRiskHits(rb.authorRisk)} / 公开端 ${rb.publicRisk === null ? '不可读' : formatRiskHits(rb.publicRisk)}`,
            );
            if (rb.publicDesc === '') lines.push('公开端简介为空：可能仍在审核或被清空，稍后复查');
            if (rb.publicError) lines.push(`公开端回读失败：${rb.publicError}`);
          }
        } catch {
          lines.push('修改已提交，回读状态失败（稍等几秒再看）');
        }
      }
      return { text: lines.join('\n') };
    },
    presentCall: present('编辑 B 站稿件'),
  });

  ctx.tools.register({
    name: 'bili_check',
    description: 'Check Bilibili login (pure-Node web API) and optionally read back a BV id. biliup is optional; no binary is required for upload/check.',
    parameters: objectSchema({
      bvid: { type: 'string', description: 'Optional BV id to read back.' },
    }, []),
    output: textOutput,
    async execute(args) {
      const lines = [
        `uploader: ${cfg.uploader}（web=pure Node；biliup=可选 fallback）`,
        `biliup: ${cfg.biliupPath ? (existsSync(cfg.biliupPath) ? cfg.biliupPath : `MISSING（${cfg.biliupPath}）`) : '未配置（web 主路径不需要）'}`,
        `cookies: ${cfg.cookiePath ? (existsSync(cfg.cookiePath) ? cfg.cookiePath : `MISSING（${cfg.cookiePath}）`) : '未配置 cookiePath'}`,
      ];
      if (cfg.cookiePath && existsSync(cfg.cookiePath)) {
        try {
          const session = await checkWebLogin({ cookiePath: cfg.cookiePath });
          lines.push(`web 登录：OK（${session.nav.uname || ''} / mid ${session.nav.mid || ''}）`);
          if (args.bvid) {
            const rb = await webReadback(args.bvid, session.header);
            lines.push(`回读：${JSON.stringify(rb)}`);
          }
        } catch (error) {
          lines.push(`web 登录：FAIL（${error.code || error.name}：${error.message}）`);
        }
      }
      if (args.bvid && cfg.biliupPath && existsSync(cfg.biliupPath)) {
        const result = await runBiliup(cfg.biliupPath, ['show', args.bvid], {
          cwd: cfg.biliupPath.replace(/[\\/][^\\/]+$/, ''),
          timeoutMs: 120000,
        });
        lines.push(`--- biliup show ${args.bvid}（exit ${result.code}） ---`, tail(result.stdout, 40), tail(result.stderr, 15));
      }
      return { text: lines.join('\n') };
    },
    presentCall: present('检查 B 站登录状态'),
  });

  const skills = ctx.get('skills');
  if (skills) ctx.effect(() => skills.register(SKILL_REGISTRATION));
}
