# dsh-bilibili-upload

把视频从 DSH 上传/编辑到 B 站，底层用 [biliup](https://github.com/biliup/biliup) CLI。

## 最近更新

- **0.5.2** · 2026-12-09 · D-066 口径：默认分区改 **21（生活→日常）**；上传命令固定显式 `--no-reprint 0`（允许转载）；`tid` 仍可显式覆盖（如 188）。
- **0.5.1** · 2026-12-09 · 简介风险词预检：上传/改简介前先扫 `RISK_HITS`，命中直接 `E_DESC_RISK` 拒绝；改完回读作者端 + 公开端字数与风险词。
- **0.5.0** · 2026-12-08 · `publishAt` 定时（≥4h，三个固定错误码）、`missionId` 活动话题、`copyright` 显式透传。

## 前提

1. 安装 biliup（Windows 用 `biliupR-*-x86_64-windows.zip`，解压即用）
2. 在 biliup 目录运行一次 `biliup login`，手机扫码登录（生成 `cookies.json`）
3. 在插件配置里填 `biliupPath`（biliup 可执行文件路径），或设置 `BILIUP_PATH` 环境变量

## 工具

### `bili_upload`

| 参数 | 说明 |
|---|---|
| `video` | 视频绝对路径（必填） |
| `title` | 标题（必填，约 80 字内） |
| `desc` | 简介 |
| `tags` | 标签数组，默认用配置 |
| `cover` | 封面图绝对路径（4:3 或 16:9） |
| `tid` | 分区，默认 **21**（生活→日常，D-066 2026-12-09；显式传 188 等仍生效） |
| `submit` | 提交接口，默认 **web**（分区映射更准；app 会映射部分分区） |
| `onlySelf` | `true`（默认）= 仅自己可见；`false` = 公开 |
| `publishAt` | 可选，10 位 Unix 秒时间戳，透传 `biliup upload --dtime`；**距现在必须 ≥4 小时**，过去 / 非 10 位 / 不足 4h 分别报 `E_PUBLISH_PAST` / `E_PUBLISH_FORMAT` / `E_PUBLISH_TOO_SOON`（后者带最早可定 ISO）。**不传 = 立即发布，行为与 0.3.x 完全一致** |
| `missionId` | 可选，B 站**活动话题** id（上传页「参与话题」那个数字），10 位以内纯数字，透传 `--mission-id`；非数字/超长报 `E_MISSION_FORMAT` |
| `copyright` | `1` = 自制/原创（**默认，我们一律 1**），`2` = 转载；显式透传 `--copyright`，不再靠 CLI 默认 |
| `dryRun` | 只回显命令，不上传 |

上传前会跑**简介风险词预检**（微信 / QQ / 公众号 / 链接 / 搜索 / 回链 / 入口 / 加我 / npm / GitHub / http）：dry-run 输出 `RISK_HITS`；正式上传命中直接报 `E_DESC_RISK`，先改文案再传。

上传命令固定带 `--no-reprint 0`（允许转载；与 D-066 一致），无需调用方再传。

### `bili_edit`

改已上传稿件的标题/分区/标签/简介/可见性（走 B 站官方编辑接口，需要本机 cookies）。

- 审核中（state -50）会拒绝并提示稍后重试
- 改简介前先预检：`dryRun: true` 会多打一行 `简介风险词：RISK_HITS=[...]`，命中就先改文案；非 dry-run 命中直接 `E_DESC_RISK` 拒绝
- 改完自动回读状态；改过简介还会回读**作者端**（`biliup show`）与**公开端**（`x/web-interface/view`）的字数和风险词，公开端为空会提示「审核中或被清空，稍后复查」

### `bili_check`

检查 biliup 路径、登录 cookie；可选传 BV 号看稿件。

## 面板

设置 → 插件 → **B 站上传**：填视频/标题/简介/标签/封面/分区，勾选可见性，一键上传；下方可改已有 BV 的标题/可见性。

路由：`/bili-upload/state`、`/bili-upload/upload`、`/bili-upload/edit`。

## 自带技能

插件在运行时注册一个 `bilibili-upload` 技能（SKILL.md 流程）：agent 需要上传/编辑 B 站视频时会按需加载，不占常驻 token。

技能内容：检查登录 → 收集标题/简介/标签/封面 → 默认仅自己可见 → 上传 → 回读 BV/状态 → 审核后编辑；含「别重复上传」「app 接口分区会映射错」等坑。

## 配置

```yaml
- id: bili-upload
  name: dsh-bilibili-upload
  config:
    biliupPath: 'C:\path\to\biliup.exe'
    defaultTid: 21
    defaultTags: [DeepSeek Harness, DSH, 插件]
    defaultMissionId: '4070254'   # 可选：设了则未显式传 missionId 时自动带 --mission-id
    defaultOnlySelf: true
    defaultSubmit: web
```

## 安全

- cookie 只存本机（biliup 目录），不进仓库
- 默认仅自己可见，避免误公开
- HTTP 路由（`/bili-upload/*`）先过 `ctx.connection.requestRejection` 的 Host/Origin 与浏览器身份校验，未通过直接返回 401/403
- 只用于你自己的账号，遵守 B 站投稿规范

<!-- common-service-section:start -->
## 需要帮助？

- **遇到问题怎么提问**：请写清插件版本、你执行的命令、完整报错；有截图更好。
- **能提供什么**：发版体检（只出报告与会被拒项清单）、协作室搭建与用法答疑。
- **不提供什么**：不代注册账号、不碰凭据与密钥、不承诺过门或上架；收款方式未定前只收意向。

（本段为统一模板，包内信息以各自 README 为准。）
<!-- common-service-section:end -->
