export const SKILL_NAME = 'bilibili-upload';

export const SKILL_DESCRIPTION = 'Upload a Bilibili video from DSH through the pure-Node web API (no biliup binary): check login, pick title/desc/tags/cover/partition, default to private, verify the BV id; biliup is an optional fallback.';

export const SKILL_CONTENT = `# Bilibili upload workflow

Use this skill when the user asks to upload, publish, edit, or check a Bilibili video from this machine.

## Preconditions

- The uploader is **pure Node**; no \`biliup\` binary is required. It reads \`SESSDATA\` + \`bili_jct\` from \`cookiePath\` (a biliup \`cookies.json\` can be reused) or \`BILI_COOKIE_FILE\`.
- \`biliup\` is only an optional fallback: config \`uploader: "biliup"\` + \`biliupPath\`.
- Never print, copy, or send the cookie values.

## Steps

1. Run \`bili_check\`. If cookies are missing, tell the user what is missing and stop; do not try to log in on their behalf.
2. Collect metadata:
   - title: at most about 80 chars, descriptive, no clickbait that the video does not deliver.
   - desc: reuse the prepared description text if the user has one.
   - tags: 5-10 comma-separated tags.
   - cover: prefer a 4:3 image; a 16:9 one also works.
   - missionId: optional activity topic id from the upload page's 「参与话题」; digits only, up to 10 chars, forwarded as \`--mission-id\`. Omit when the user did not name a topic; if the plugin config sets \`defaultMissionId\`, it is used automatically.
   - copyright: keep 1 (自制/原创); use 2 (转载) only when the user says the video is a repost.
3. Choose the partition. Default \`tid\` is **21 (生活→日常, D-066 2026-12-09)**; an explicit \`tid\` still wins. The web path always uses \`add/v3\` and sends \`no_reprint=0\` (reprints allowed) plus \`is_only_self\`.
4. **Description precheck (required)**: before an upload or an edit that changes \`desc\`, run the same call with \`dryRun: true\` and read the \`简介风险词：RISK_HITS=[...]\` line. If any word is hit (微信 / QQ / 公众号 / 链接 / 搜索 / 回链 / 入口 / 加我 / npm / GitHub / http), rewrite the description until \`RISK_HITS=[]\`. A real upload or edit with a risky description is refused with \`E_DESC_RISK\`.
5. Upload with \`bili_upload\`. Keep \`onlySelf\` at its default (true) unless the user explicitly asked for a public video in this conversation. Run with \`dryRun: true\` first when the command looks risky.
6. Verify: call \`bili_check\` with the returned BV id. Report the state and whether the video is public or private.
7. Visibility or metadata fixes: \`bili_edit\` currently uses the optional biliup fallback (requires \`biliupPath\`); if biliup is not configured, ask the user to change it in the Bilibili creator center. It refuses while the archive is still under review (state -50), so wait for the review to finish and retry.
8. Deleting an archive requires the Bilibili web UI's captcha; ask the user to delete it manually.

## Pitfalls

- Off-site entry words in a description (npm search / GitHub homepage / 搜索 / 入口) get the **public** description cleared after review while the author side still shows the old text. Scan first, write once; do not "fix it by appealing" without changing the text.
- The legacy \`tid\` field can look wrong (for example 21) while the real new partition is \`tid_v2\`. Report both before claiming a partition is wrong.
- A private archive can sit in review for hours; do not re-upload the same video repeatedly.
- Never upload the same video twice to fix metadata; use \`bili_edit\` after review.
- Editing the description is rate-limited (Bilibili 21601): write it once, and stop retrying if 21601 appears.
`;

export const SKILL_REGISTRATION = {
  name: SKILL_NAME,
  description: SKILL_DESCRIPTION,
  whenToUse: 'when the user asks to upload, publish, edit, or check a Bilibili video',
  source: 'custom',
  content: SKILL_CONTENT,
};
