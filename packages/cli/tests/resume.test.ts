// M25 §A1: resumeEntries — the pure AgentMessage[] → HistoryEntry[] projection
// behind the TUI's resumed view. The resumed view is an INDEX, not a replay:
// tool turns fold to one line, marker/system messages drop, a divider heads it.
import { describe, it, expect } from "vitest";
import type { AgentMessage } from "@wudao-org/core";
import { resumeEntries, resumeEntriesAnchored, receiptAnchorsFromEntries } from "../src/tui/resume.js";
import { skillCatalogEntryText, skillCatalogDeltaText } from "../src/skill-catalog.js";
import type { LoadedSkill } from "@wudao-org/engine/services/skills";

const SESSION = "wudao-mfoobar-abcdef12";

const u = (content: string): AgentMessage => ({ role: "user", content });
const a = (content: string): AgentMessage => ({ role: "assistant", content });
const toolTurn = (
  calls: { id: string; name: string; arguments?: Record<string, unknown> }[],
  results: string[],
): AgentMessage[] => [
  {
    role: "assistant",
    content: "",
    toolCalls: calls.map((c) => ({ id: c.id, name: c.name, arguments: c.arguments ?? {} })),
  },
  ...results.map((content, i) => ({
    role: "tool" as const,
    toolCallId: calls[i]?.id ?? "c",
    name: calls[i]?.name ?? "tool",
    content,
  })),
];

describe("Plan8.6 — 伴侣轮（[脉搏·显化]）在恢复投影里不透念头", () => {
  const DIRECTIVE = "[脉搏·显化] 你心里有个念头在长大：\n- 念头：drive:first-contact:news";

  it("指令行本身不投影（重启后不会把念头渲染成「用户提问」）", () => {
    const entries = resumeEntries([u("真人说的"), a("真人答的"), u(DIRECTIVE), a("（沉淀）")], SESSION);
    const texts = entries.filter((e) => e.kind === "user").map((e) => (e as { text: string }).text);
    expect(texts).toEqual(["真人说的"]);
  });

  it("静默档产出丢弃、说出档剥掉 [脉搏] 标记后成行", () => {
    const entries = resumeEntries([
      u(DIRECTIVE),
      a("（沉淀：记下了）"),
      u(DIRECTIVE + "#2"),
      a("[脉搏] 今天有条新闻，说给你听。"),
      u("真人的下一问"),
      a("真人下一轮的回答"),
    ], SESSION);
    const answers = entries.filter((e) => e.kind === "assistant").map((e) => (e as { text: string }).text);
    expect(answers).toEqual(["今天有条新闻，说给你听。", "真人下一轮的回答"]);
  });
});

describe("resumeEntries", () => {
  it("empty history → no entries (no divider for a fresh session)", () => {
    expect(resumeEntries([], SESSION)).toEqual([]);
  });

  it("heads the list with a divider: resumed <id8> · N messages", () => {
    const messages = [u("hi"), a("hello")];
    const entries = resumeEntries(messages, SESSION);
    expect(entries[0]).toEqual({ kind: "divider", text: "已恢复 wudao-mf · 2 条消息" }); // ω99-172: 钉随源演进（漏判钉——brief §二未列，全量红集定位）
    expect(entries).toHaveLength(3);
  });

  it("maps plain user and assistant messages 1:1", () => {
    const entries = resumeEntries([u("fix the bug"), a("fixed it")], SESSION);
    expect(entries.slice(1)).toEqual([
      { kind: "user", text: "fix the bug" },
      { kind: "assistant", text: "fixed it" },
    ]);
  });

  // M79b: a user turn's image refs survive the projection (the web's resumed
  // bubbles re-render from the pointers); a text-only turn stays keyless.
  it("projects a user turn's image refs; text-only turns omit the field", () => {
    const block = { kind: "image" as const, ref: { attachmentId: "att-1", mediaType: "image/png", byteLength: 3 } };
    const messages: AgentMessage[] = [
      { role: "user", content: "see this", images: [block] },
      { role: "user", content: "no image" },
    ];
    const entries = resumeEntries(messages, SESSION);
    expect(entries.slice(1)).toEqual([
      { kind: "user", text: "see this", images: [block] },
      { kind: "user", text: "no image" },
    ]);
  });

  // 用户报障 12-17（工具卡入参展示错误）：恢复后的工具卡「入参」槽曾显示
  // 「1 个工具：shell」计数句（ω99-176 的折叠摘要进了参区）。修后契约：
  // 每调用一条目，summary = 与 live 路径同源的 summarizeToolCall 真实入参
  // （shell → 命令全文）；「N 个工具」组头语言归渲染面的折叠组头，不进参区。
  it("single shell tool turn → 入参是真实命令全文（不是「1 个工具：shell」摘要句）", () => {
    const messages: AgentMessage[] = [
      u("看看状态"),
      ...toolTurn([{ id: "c1", name: "shell", arguments: { command: "git status --short" } }], [
        "$ git status --short\n M src/a.ts\n[exit 0]",
      ]),
      a("改了一处"),
    ];
    const entries = resumeEntries(messages, SESSION).slice(1);
    expect(entries.filter((e) => e.kind === "tool")).toEqual([
      {
        kind: "tool",
        name: "shell",
        summary: "git status --short", // 真实入参——与 live 路径同源（summarizeToolCall）
        resultPreview: "$ git status --short\n M src/a.ts\n[exit 0]",
      },
    ]);
    expect(entries.some((e) => (e as { summary?: string }).summary?.includes("个工具"))).toBe(false);
  });

  it("multi-call turn → one entry per call, each carrying its OWN real summary + matched result", () => {
    const longResult = "R".repeat(200);
    const messages: AgentMessage[] = [
      u("go"),
      ...toolTurn(
        [
          { id: "c1", name: "read_file", arguments: { path: "a" } },
          { id: "c2", name: "grep", arguments: { pattern: "b" } },
          { id: "c3", name: "read_file", arguments: { path: "c" } },
        ],
        ["result-a", "result-b", longResult],
      ),
      a("done"),
    ];
    const entries = resumeEntries(messages, SESSION);
    // divider + user + 每调用一条（3）+ assistant。
    expect(entries).toHaveLength(6);
    expect(entries.slice(2, 5)).toEqual([
      { kind: "tool", name: "read_file", summary: "a", resultPreview: "result-a" },
      { kind: "tool", name: "grep", summary: "b", resultPreview: "result-b" },
      { kind: "tool", name: "read_file", summary: "c", resultPreview: "R".repeat(200) }, // 审计完整性（09-16）：resume 重建带全文——显示层（web 卡 8/50 行帽/TUI 单行截断）做披露
    ]);
    expect(entries[5]).toEqual({ kind: "assistant", text: "done" });
  });

  it("失败调用如实失败：matched result 带 isError → 条目镜像 isError（live 卡 ✕，恢复视图不说谎）", () => {
    const messages: AgentMessage[] = [
      u("跑测试"),
      {
        role: "assistant", content: "",
        toolCalls: [{ id: "c1", name: "shell", arguments: { command: "vitest run x" } }],
      },
      { role: "tool", toolCallId: "c1", name: "shell", content: "FAIL tests/x.test.ts", isError: true },
      a("看了下"),
    ];
    const tool = resumeEntries(messages, SESSION).find((e) => e.kind === "tool") as { isError?: boolean };
    expect(tool.isError).toBe(true);
  });

  it("folds consecutive multi-call turns separately (one entry per turn)", () => {
    const messages: AgentMessage[] = [
      u("go"),
      ...toolTurn([{ id: "c1", name: "read_file", arguments: { path: "first" } }], ["first result"]),
      ...toolTurn([{ id: "c2", name: "grep", arguments: { pattern: "second" } }], ["second result"]),
      a("done"),
    ];
    const entries = resumeEntries(messages, SESSION).slice(1);
    expect(entries.filter((e) => e.kind === "tool")).toEqual([
      { kind: "tool", name: "read_file", summary: "first", resultPreview: "first result" },
      { kind: "tool", name: "grep", summary: "second", resultPreview: "second result" },
    ]);
  });

  it("renders a standalone todo_write turn as a board entry (existing renderer)", () => {
    const board = "[todo board 2/3 done]\n☑ read the spec\n☑ write the code\n◐ verify it";
    const messages: AgentMessage[] = [
      u("plan it"),
      ...toolTurn([{ id: "c1", name: "todo_write" }], [board]),
      a("planned"),
    ];
    const entries = resumeEntries(messages, SESSION);
    expect(entries).toContainEqual({
      kind: "board",
      done: 2,
      total: 3,
      lines: ["☑ read the spec", "☑ write the code", "◐ verify it"],
    });
    expect(entries.some((e) => e.kind === "tool")).toBe(false);
  });

  it("skips [system note:], [compacted summary], and restored [todo board user markers", () => {
    const messages: AgentMessage[] = [
      u("[system note: todo board has 1 incomplete item(s) — continue working]"),
      u("[compacted summary] The user asked to fix auth…\n[system note: context was compacted to fit]"),
      u("[todo board 2/3 done](restored)\n☑ read the spec\n◐ verify it"),
      u("real prompt"),
      a("real answer"),
    ];
    const entries = resumeEntries(messages, SESSION);
    expect(entries.slice(1)).toEqual([
      { kind: "user", text: "real prompt" },
      { kind: "assistant", text: "real answer" },
    ]);
  });

  it("orphan tool results (no call in view) fold into nothing", () => {
    const messages: AgentMessage[] = [
      { role: "tool", toolCallId: "orphan", name: "read_file", content: "stray" },
      a("answer"),
    ];
    const entries = resumeEntries(messages, SESSION);
    expect(entries.slice(1)).toEqual([{ kind: "assistant", text: "answer" }]);
  });

  // 用户报障（0.5.5）：点开历史会话看不到 thinking —— JSONL 里存了
  // （0.3.8 起 append-only），但 resume 投影整字段丢弃，UI 的 ReasoningBlock
  // 拿不到值。同形状透传，空串/缺席不产生噪音字段。
  it("carries reasoning from the persisted message into the history entry", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "修个 bug" },
      { role: "assistant", content: "修好了", reasoning: "先看日志，再定位到竞态…" },
      { role: "assistant", content: "无思考的一轮" },
    ];
    const entries = resumeEntries(messages, SESSION)
      .slice(1) // 跳过 "已恢复…" divider
      .filter((e) => e.kind === "assistant");
    expect(entries[0]).toEqual({
      kind: "assistant",
      text: "修好了",
      reasoning: "先看日志，再定位到竞态…",
    });
    // 缺席者零噪音：不产生 reasoning 键（老 JSONL / 非推理模型）。
    expect(entries[1]).toEqual({ kind: "assistant", text: "无思考的一轮" });
    expect("reasoning" in (entries[1] as object)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 用户报障 12-18（skill_catalog 条目泄漏 + 回合总结卡排在回复之前）
// ---------------------------------------------------------------------------
// 实录（wudao-mxr33yna 形）：散文轮的文件序是 user → run_stats_receipt →
// [language]/[reasoning-language]/[skill_catalog entry] 帧 → assistant——收据在
// 驱动收束缝落盘，本回合消息由宿主 onRunComplete 尾随落盘。旧投影把帧当
// 真人 user 行整块直出，收据按裸文件位号插到回复之前。修后契约：
//   ① skill_catalog entry/delta 帧不进可见历史（模型面 state.messages 保留）；
//   ② 收据读侧重建——锚点吞并同回合尾随行，归位到回复之后。
const sk = (name: string): LoadedSkill => ({
  name,
  description: `${name} does things`,
  filePath: `/ws/.claude/skills/${name}/SKILL.md`,
  relPath: `.claude/skills/${name}/SKILL.md`,
  content: `---\nname: ${name}\ndescription: ${name} does things\n---\nbody`,
});

describe("用户报障 12-18 —— skill_catalog 帧不进恢复视图；收据归位到回合尾", () => {
  it("entry/delta 帧按不可见元数据滤除（流里零 skill-catalog-state/available_skills 文本）", () => {
    const messages = [
      u("你好"),
      u(skillCatalogEntryText([sk("humanize-zh")])!),
      a("你好！我在这儿。"),
      u("再来一次"),
      u(skillCatalogDeltaText({ added: [sk("short-drama")], removed: ["humanize-zh"] })!),
      a("好的。"),
    ];
    const flat = JSON.stringify(resumeEntries(messages, SESSION));
    expect(flat.includes("skill-catalog-state")).toBe(false);
    expect(flat.includes("<available_skills>")).toBe(false);
    expect(flat.includes("[skill_catalog entry]")).toBe(false);
    expect(flat.includes("[skill_catalog delta]")).toBe(false);
    // 真人轮与回复 1:1 保留。
    expect(JSON.parse(JSON.stringify(resumeEntries(messages, SESSION))).slice(1)).toEqual([
      { kind: "user", text: "你好" },
      { kind: "assistant", text: "你好！我在这儿。" },
      { kind: "user", text: "再来一次" },
      { kind: "assistant", text: "好的。" },
    ]);
  });

  it("帧不拆工具轮：帧后的工具卡照常渲染（入参 + 配对结果预览）", () => {
    const messages: AgentMessage[] = [
      u("看看状态"),
      u(skillCatalogEntryText([sk("humanize-zh")])!),
      {
        role: "assistant", content: "",
        toolCalls: [{ id: "c1", name: "shell", arguments: { command: "git status --short" } }],
      },
      { role: "tool", toolCallId: "c1", name: "shell", content: "$ git status --short\n M a.ts\n[exit 0]" },
      a("改了一处"),
    ];
    const tools = resumeEntries(messages, SESSION).filter((e) => e.kind === "tool");
    expect(tools).toEqual([{
      kind: "tool",
      name: "shell",
      summary: "git status --short",
      resultPreview: "$ git status --short\n M a.ts\n[exit 0]",
    }]);
  });
});

describe("用户报障 12-18 —— 收据锚点读侧重建（总结卡排在回复之前）", () => {
  // 用户实录文件形（散文轮）：收据先落，帧与回复尾随。
  const proseTurnFile = () => [
    { type: "wudao_meta", data: { formatVersion: 1 } },
    u("你好"),
    { type: "run_stats_receipt", data: { text: "耗时 1.6s · 模型 1.5s" } },
    u("[language: respond in Chinese]"),
    u("[reasoning-language: 全部思考文本从第一个字起使用简体中文]"),
    u(skillCatalogEntryText([sk("humanize-zh")])!),
    a("你好！我在这儿。"),
    { type: "change_manifest", data: { head: "abc" } },
  ];

  it("resume 后视图序 = user → assistant → 总结卡（收据吞并同回合尾随行）", () => {
    const file = proseTurnFile();
    const messages = file.filter((e): e is AgentMessage => "role" in e);
    const anchors = receiptAnchorsFromEntries(file as never[]);
    const out = resumeEntriesAnchored(messages, SESSION, anchors);
    expect(out.map((e) => e.kind)).toEqual(["divider", "user", "assistant", "notice"]);
    expect((out[3] as { text: string }).text).toBe("耗时 1.6s · 模型 1.5s");
    expect(JSON.stringify(out).includes("skill-catalog-state")).toBe(false);
  });

  it("已按序落盘的文件（工具轮屏障形）锚点不变——读侧重建零回归", () => {
    const file = [
      u("跑一下"),
      {
        role: "assistant" as const, content: "",
        toolCalls: [{ id: "c1", name: "shell", arguments: { command: "echo hi" } }],
      },
      { role: "tool" as const, toolCallId: "c1", name: "shell", content: "hi\n[exit 0]" },
      a("跑完了"),
      { type: "run_stats_receipt", data: { text: "耗时 2s" } },
      u("下一问"),
      a("下一答"),
    ];
    const messages = file.filter((e): e is AgentMessage => "role" in e);
    const anchors = receiptAnchorsFromEntries(file as never[]);
    const out = resumeEntriesAnchored(messages, SESSION, anchors);
    // 收据仍在它自己的回合尾（跑完了一答之后、下一问之前），不被后续轮吞并。
    expect(out.map((e) => e.kind)).toEqual(["divider", "user", "tool", "assistant", "notice", "user", "assistant"]);
  });
});
