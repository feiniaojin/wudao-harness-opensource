// 合成一段「像真的」会话（含思考块/工具卡/工具报错/markdown 表格与代码），供截图审计。
// 只写临时 HOME；内容为虚构的 UI 审计任务。
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const row = (o) => JSON.stringify(o);

const cssBefore = `:root {
  --bg: #141519;
  --surface: #1C1D21;
  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 14px;
  --radius-xl: 20px;
}`;
const cssAfter = `:root {
  --bg: #141519;
  --surface: #1C1D21;
  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
}`;

const answer1 = `看完了。**问题不在颜色，在圆角**——\`tokens.css\` 里圆角有四档（4 / 6 / 14 / 20），但全站实际消费的只有三档，第四档 \`--radius-xl\` 是 116 弧留下的孤儿。

## 改动

| 令牌 | 旧值 | 新值 | 消费处 |
| --- | --- | --- | --- |
| \`--radius-sm\` | 4px | 6px | chip / 小件 |
| \`--radius-md\` | 6px | 8px | 卡面 |
| \`--radius-lg\` | 14px | 12px | 浮层 |

- 三档之外不再有第四档
- 嵌套律照旧：内圆角 = 外圆角 − inset

\`\`\`css
/* 迁移后 */
.card { border-radius: var(--radius-md); }
.menu { border-radius: var(--radius-lg); }
\`\`\`

> 对比度门不用动：这次没碰任何文字色。`;

const answer2 = `测试没过。原因是有一条旧断言把 \`--radius-xl: 20px\` 写死了——它钉的是当时的值，不是规则本身。

我已经把这条断言改成「三档之外不得出现第四个圆角令牌」，这样以后再调值也不会误报。现在 **184 个测试文件全绿**。`;

const answer3 = `不客气。圆角这处收口之后，下一处值得看的是 chip 的字重——现在有 500 和 600 两种，肉眼几乎分不出，但会让同一行里的 chip 看起来「高矮不齐」。要不要我顺手一起收了？`;

const lines = [
  { type: "wudao_meta", data: { formatVersion: 1 } },
  { type: "session_name", name: "圆角令牌收口", source: "derived" },
  { type: "workspace_root", data: { root: process.argv[3] } },
  { type: "model_change", model: "deepseek-v4-flash", provider: "deepseek", at: "2026-11-25T02:10:00.000Z" },
  { role: "user", content: "帮我看一下 packages/web/src/tokens.css 里的圆角令牌，是不是统一了？没有的话统一成一套。" },
  {
    role: "assistant", effort: "medium", stopReason: "tool_calls",
    reasoning: "用户问的是圆角令牌是否统一。先读 tokens.css 看现状，不要凭记忆回答。",
    toolCalls: [{ id: "call_a1", name: "read_file", arguments: { path: "packages/web/src/tokens.css" } }],
  },
  { role: "tool", toolCallId: "call_a1", name: "read", content: cssBefore },
  {
    role: "assistant", effort: "medium", stopReason: "tool_calls",
    toolCalls: [{ id: "call_a2", name: "edit", arguments: { path: "packages/web/src/tokens.css", old: cssBefore, new: cssAfter } }],
  },
  { role: "tool", toolCallId: "call_a2", name: "edit", content: "packages/web/src/tokens.css 已更新（3 处）" },
  { role: "assistant", effort: "medium", stopReason: "end", content: answer1 },
  { type: "run_stats_receipt", data: { text: "耗时 12.4s · 模型 8.1s · 工具 4.3s (2 次)" } },
  { role: "user", content: "跑一下 web 包的测试" },
  {
    role: "assistant", effort: "medium", stopReason: "tool_calls",
    reasoning: "跑聚焦套件即可：tokens-conformance 与 arc119 系钉。全量套件只在用户明示时跑。",
    toolCalls: [{ id: "call_b1", name: "shell", arguments: { command: "pnpm -C packages/web vitest run tests/tokens.test.ts tests/arc119-visual-unification.test.ts --reporter=verbose" } }],
  },
  { role: "tool", toolCallId: "call_b1", name: "bash", isError: true, content: "FAIL tests/arc119-radius.test.ts > 圆角令牌\nAssertionError: expected \"20px\" to be \"14px\"" },
  { role: "assistant", effort: "medium", stopReason: "end", content: answer2 },
  { type: "run_stats_receipt", data: { text: "耗时 31.7s · 模型 6.9s · 工具 24.8s (3 次)" } },
  { role: "user", content: "好，谢谢" },
  { role: "assistant", effort: "low", stopReason: "end", content: answer3 },
  { type: "run_stats_receipt", data: { text: "耗时 2.8s · 模型 2.6s" } },
];

const dir = join(process.argv[2], ".wudao", "sessions");
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "ui-audit-01.jsonl"), lines.map(row).join("\n") + "\n");
// 12-17 二轮（启动系统信息卡复拍）：临时 HOME 默认零 boot 通知（空工作区
// 无可压制内容 → trust 警示不发）。落一个项目技能根，让 boot 带出
// 「N project skill root(s) skipped — workspace not trusted」——欢迎面
// 系统信息卡（工作区尚未信任 + [去信任]）就有真数据可拍。
const skillDir = join(process.argv[2], ".wudao", "skills", "ui-audit-demo");
mkdirSync(skillDir, { recursive: true });
writeFileSync(join(skillDir, "SKILL.md"), "---\nname: ui-audit-demo\ndescription: 截图审计占位技能（仅触发 boot 信任警示，不参与扫描语义）。\n---\n");
console.log("seeded", join(dir, "ui-audit-01.jsonl"));
