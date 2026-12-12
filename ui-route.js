import { existsSync } from 'node:fs';

import { normalizeConfig } from './lib/config.mjs';
import { editArchive } from './lib/edit.mjs';
import { routeRejection } from './lib/guard.mjs';
import { uploadVideo } from './lib/upload.mjs';
import { normalizeWebFields, uploadWeb } from './lib/web-upload.mjs';

export const name = 'dsh-bilibili-upload-ui';
export const inject = ['webServer'];

export function apply(ctx) {
  const cfg = normalizeConfig();

  // These routes act with the owner's Bilibili cookies, so every request must
  // pass the Connection Host/Origin and browser-authentication checks.
  function denied(request) {
    const status = routeRejection(ctx.get('connection'), request);
    if (!status) return null;
    return new Response(JSON.stringify({ error: '请求来源校验未通过' }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/bili-upload/state',
    resource: async (request) => {
      const blocked = denied(request);
      if (blocked) return blocked;
      return Response.json({
        uploader: cfg.uploader,
        biliup: Boolean(cfg.biliupPath) && existsSync(cfg.biliupPath),
        cookies: Boolean(cfg.cookiePath) && existsSync(cfg.cookiePath),
        cookiePath: cfg.cookiePath,
        biliupPath: cfg.biliupPath,
      });
    },
  }));

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/bili-upload/upload',
    resource: async (request) => {
      const blocked = denied(request);
      if (blocked) return blocked;
      if (request.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
      try {
        const body = await request.json();
        if (!body.video || !body.title) return Response.json({ error: 'video/title required' }, { status: 400 });
        if (!existsSync(body.video)) return Response.json({ error: `视频不存在：${body.video}` }, { status: 400 });
        if (body.cover && !existsSync(body.cover)) return Response.json({ error: `封面不存在：${body.cover}` }, { status: 400 });
        if (cfg.uploader === 'web') {
          if (!cfg.cookiePath || !existsSync(cfg.cookiePath)) return Response.json({ error: '未配置 cookiePath（插件配置或 BILI_COOKIE_FILE）' }, { status: 400 });
          const fields = normalizeWebFields({
            video: body.video,
            title: body.title,
            desc: body.desc ?? '',
            tags: body.tags ?? cfg.defaultTags,
            cover: body.cover ?? '',
            tid: Number.isInteger(body.tid) ? body.tid : cfg.defaultTid,
            onlySelf: typeof body.onlySelf === 'boolean' ? body.onlySelf : cfg.defaultOnlySelf,
            publishAt: body.publishAt,
            missionId: body.missionId,
            copyright: body.copyright ?? 1,
          });
          const result = await uploadWeb({ cookiePath: cfg.cookiePath, ...fields });
          return Response.json({ ok: true, uploader: 'web', bvid: result.bvid, aid: result.aid, readback: result.readback });
        }
        if (!cfg.biliupPath) return Response.json({ error: 'uploader=biliup 但未配置 biliupPath' }, { status: 400 });
        const result = await uploadVideo({
          biliupPath: cfg.biliupPath,
          video: body.video,
          title: body.title,
          desc: body.desc ?? '',
          tags: body.tags ?? cfg.defaultTags,
          cover: body.cover ?? '',
          tid: Number.isInteger(body.tid) ? body.tid : cfg.defaultTid,
          onlySelf: typeof body.onlySelf === 'boolean' ? body.onlySelf : cfg.defaultOnlySelf,
          submit: body.submit ?? cfg.defaultSubmit,
          timeoutMs: cfg.timeoutMs,
        });
        return Response.json({
          ok: result.ok,
          bvid: result.bvid,
          aid: result.aid,
          code: result.code,
          stderr: result.stderr.slice(-600),
        });
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 500 });
      }
    },
  }));

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/bili-upload/edit',
    resource: async (request) => {
      const blocked = denied(request);
      if (blocked) return blocked;
      if (request.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405 });
      try {
        const body = await request.json();
        if (!body.bvid) return Response.json({ error: 'bvid required' }, { status: 400 });
        const overrides = {};
        for (const key of ['title', 'tid', 'tag', 'desc']) {
          if (body[key] !== undefined) overrides[key] = body[key];
        }
        if (typeof body.onlySelf === 'boolean') overrides.onlySelf = body.onlySelf;
        const result = await editArchive({
          biliupPath: cfg.biliupPath,
          cookiePath: cfg.cookiePath,
          bvid: body.bvid,
          overrides,
        });
        return Response.json(result);
      } catch (error) {
        return Response.json({ error: String(error) }, { status: 500 });
      }
    },
  }));
}
