// 调研 141 #3（MiMo a2ad358a，压缩终档可执行寻回锚）——ω-2b emergencyDrop
// 的终档从「裸丢弃 + count-marker」升级为「count-marker + 确定性兜底块」：
//   · 首尾窗口投影（头 6 条 + 尾 keepRecent 条的 role + 截断内容，条内帽 200 字）；
//   · 每条带 messageEntryId（既有身份体系——与 compact 边界指纹同口径）；
//   · 确定性文件清单（extractFileOps 折叠 write_file/edit/read_file 路径，
//     帽 30，复用夜移 030 台账）；
//   · 整块 8KB 帽——超了砍中间留首尾，绝不因兜底块自身超预算；
//   · 纯函数零模型调用（快照可重放——再推导不变量家族的通过前提）。
// 验收对齐任务书：marker 含兜底块（首尾投影 + id + 文件清单）；确定性（同输入
// 两跑字节相等 + 深拷贝值语义）；体积帽；纯函数；既有 emergencyDrop 家族回归
// （omega2b-emergency / compaction-rederivation-invariant 另文件钉）。
import { describe, it, expect } from "vitest";
import {
  emergencyAnchorBlock,
  emergencyDrop,
  estimateTokens,
  messageEntryId,
  EMERGENCY_ANCHOR_BLOCK_CAP,
  EMERGENCY_ANCHOR_ENTRY_CAP,
  EMERGENCY_ANCHOR_FILE_CAP,
  EMERGENCY_ANCHOR_HEAD_KEEP,
  EMERGENCY_DROP_PREFIX,
} from "../src/index.js";
import type { AgentMessage } from "../src/index.js";

const call = (id: string, name: string, args: Record<string, unknown>): AgentMessage => ({
  role: "assistant",
  content: "",
  toolCalls: [{ id, name, arguments: args }],
});
const result = (id: string, name: string, content: string): AgentMessage => ({
  role: "tool",
  toolCallId: id,
  name,
  content,
});

/** A 15-message session with file tool calls and long bodies. */
function salvagedHistory(): AgentMessage[] {
  return [
    { role: "user", content: "fix the login bug described in the onboarding doc" },
    call("c1", "read_file", { path: "src/auth/login.ts" }),
    result("c1", "read_file", "L".repeat(900)),
    call("c2", "write_file", { path: "src/auth/session.ts" }),
    result("c2", "write_file", "written"),
    { role: "assistant", content: "session guard patched" },
    call("c3", "edit", { path: "src/auth/login.ts" }),
    result("c3", "edit", "edited"),
    call("c4", "shell", { cmd: "npm test" }),
    result("c4", "shell", "3 passed"),
    { role: "assistant", content: "all green" },
    { role: "user", content: "now cover the logout path too" },
    call("c5", "read_file", { path: "docs/onboarding.md" }),
    result("c5", "read_file", "D".repeat(700)),
    { role: "assistant", content: "onboarding reread" },
  ];
}

describe("emergencyAnchorBlock — the deterministic salvage block (调研 141 #3)", () => {
  it("renders the head/tail window projection, every line carrying its messageEntryId", () => {
    const messages = salvagedHistory(); // 15 messages
    const block = emergencyAnchorBlock(messages, { tailKeep: 6 });
    // Head window: the first 6 messages, each line anchored by its ledger id.
    expect(block).toContain("head (first 6 of 15)");
    expect(block).toContain(`#0 [${messageEntryId(messages[0]!)}] user: fix the login bug`);
    expect(block).toContain(`#1 [${messageEntryId(messages[1]!)}] assistant: [calls: read_file c1]`);
    expect(block).toContain(`#2 [${messageEntryId(messages[2]!)}] tool(read_file c1):`);
    // Tail window: the last 6 (keepRecent).
    expect(block).toContain("tail (last 6 of 15)");
    expect(block).toContain(`#14 [${messageEntryId(messages[14]!)}] assistant: onboarding reread`);
    expect(block).toContain(`#9 [${messageEntryId(messages[9]!)}] tool(shell c4): 3 passed`);
    // The middle is honestly NOT projected (no c3's edit result line).
    expect(block).not.toContain("tool(edit c3)");
  });

  it("caps each entry's preview at the entry cap", () => {
    const messages = salvagedHistory();
    const block = emergencyAnchorBlock(messages, { tailKeep: 6 });
    // c1's result body is 900 chars → the preview line carries ≤ cap + "…".
    const line = block.split("\n").find((l) => l.includes("tool(read_file c1)"))!;
    const preview = line.slice(line.indexOf("): ") + 3);
    expect(preview.length).toBeLessThanOrEqual(EMERGENCY_ANCHOR_ENTRY_CAP);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("folds the deterministic file list from tool calls (deduped, capped)", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "touch many files" },
      ...Array.from({ length: 40 }, (_, i): AgentMessage[] => [
        call(`w${i}`, "write_file", { path: `src/gen/f${i}.ts` }),
        result(`w${i}`, "write_file", "ok"),
      ]).flat(),
      { role: "user", content: "go" },
    ];
    const block = emergencyAnchorBlock(messages, { tailKeep: 3 });
    // Modified set deduped and capped at 30 — the omission is declared.
    const fileLines = block.split("\n").filter((l) => l.trim().startsWith("src/gen/"));
    expect(fileLines).toHaveLength(EMERGENCY_ANCHOR_FILE_CAP);
    expect(block).toMatch(/files-touched \(30 of 40/);
    // Non-path tools never leak into the list.
    expect(block).not.toContain("shell");
  });

  it("extractFileOps reuse: write_file/edit land modified-first, reads after, deduped across kinds", () => {
    const block = emergencyAnchorBlock(salvagedHistory(), { tailKeep: 6 });
    const files = block.split("\n").filter((l) => /^\s{2}(src|docs)\//.test(l)).map((l) => l.trim());
    // login.ts touched by read_file AND edit → once, as modified; session.ts
    // modified; onboarding.md read. Modified entries precede reads.
    expect(files).toEqual(["src/auth/session.ts", "src/auth/login.ts", "docs/onboarding.md"]);
  });

  it("deterministic: two runs and a deep copy produce byte-identical blocks", () => {
    const messages = salvagedHistory();
    const a = emergencyAnchorBlock(messages, { tailKeep: 6 });
    const b = emergencyAnchorBlock(messages, { tailKeep: 6 });
    const c = emergencyAnchorBlock(structuredClone(messages), { tailKeep: 6 });
    expect(b).toBe(a);
    expect(c).toBe(a);
  });

  it("block cap: adversarial inputs stay under 8KB with head-first/tail-last kept", () => {
    // Pathological: huge distinct paths (long path strings) + long bodies.
    const messages: AgentMessage[] = [
      { role: "user", content: "u".repeat(5_000) },
      ...Array.from({ length: 60 }, (_, i): AgentMessage[] => [
        call(`w${i}`, "write_file", { path: `src/${"p".repeat(300)}/f${i}.ts` }),
        result(`w${i}`, "write_file", "x".repeat(5_000)),
      ]).flat(),
      { role: "assistant", content: "tail anchor " + "t".repeat(5_000) },
    ];
    const block = emergencyAnchorBlock(messages, { tailKeep: 6 });
    expect(block.length).toBeLessThanOrEqual(EMERGENCY_ANCHOR_BLOCK_CAP);
    // 砍中间留首尾：the OUTERMOST entries survive (the task head, the tail end).
    expect(block).toContain("#0 [");
    expect(block).toContain("#121 ["); // the very last message line survives
    // The shed middle is declared, never silent.
    expect(block).toMatch(/shed to fit/);
  });

  it("pure: the block is a function of messages alone — no options required", () => {
    // Structural purity: default options render fine and the same input
    // twice is byte-equal (the zero-model-call property is structural — the
    // function takes no model, no clock, no IO).
    const block = emergencyAnchorBlock(salvagedHistory());
    expect(block).toContain("head (first 6 of 15)");
    expect(emergencyAnchorBlock(salvagedHistory())).toBe(block);
  });
});

describe("emergencyDrop — the terminal-tier marker carries the salvage block", () => {
  const dropOpts = (messages: readonly AgentMessage[]) => {
    // Marker-overhead-aware budget (the salvage block rides the marker now):
    // probe once at infinite budget, measure the marker's estimate, budget
    // = minimal + slack + that estimate.
    const probe = emergencyDrop(messages, { fitsTokens: Number.POSITIVE_INFINITY, systemPrompt: "s", tools: [] });
    const markerTokens = probe === null
      ? 0
      : estimateTokens("s", [], probe.messages.filter((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX)));
    const minimal = estimateTokens("s", [], [messages[0]!, ...messages.slice(-6)]);
    return { fitsTokens: minimal + 100 + markerTokens, systemPrompt: "s", tools: [] as const };
  };

  it("the spliced marker keeps the count line and appends the salvage block", () => {
    const messages = salvagedHistory();
    const res = emergencyDrop(messages, dropOpts(messages));
    expect(res).not.toBeNull();
    const marker = res!.messages.find((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))!;
    // Count-marker semantics first line, verbatim shape.
    expect(marker.content.startsWith(`${EMERGENCY_DROP_PREFIX} `)).toBe(true);
    expect(marker.content).toMatch(/oldest messages were removed to fit the context window/);
    // The salvage block rides the same message from the second line on.
    const block = marker.content.split("\n").slice(1).join("\n");
    expect(block).toBe(emergencyAnchorBlock(messages, { tailKeep: 6 }));
    // The anchors are the ORIGINALS' ledger ids (recoverable via the ledger face).
    expect(block).toContain(`[${messageEntryId(messages[0]!)}]`);
    // The recovery instruction names the executable faces.
    expect(block).toContain("search_history");
    expect(block).toContain("session_result");
  });

  it("head/tail defaults: head 6, tail = the drop's keepRecent", () => {
    const messages = salvagedHistory();
    const res = emergencyDrop(messages, { ...dropOpts(messages), keepRecent: 4 });
    expect(res).not.toBeNull();
    const marker = res!.messages.find((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))!;
    expect(marker.content).toContain("head (first 6 of 15)");
    expect(marker.content).toContain("tail (last 4 of 15)");
  });

  it("regression guards unchanged: idempotence still disarms, tiny lists still null", () => {
    const messages = salvagedHistory();
    const once = emergencyDrop(messages, dropOpts(messages))!;
    expect(emergencyDrop(once.messages, dropOpts(messages))).toBeNull();
    expect(emergencyDrop([{ role: "user", content: "a" }], { fitsTokens: 100, systemPrompt: "s", tools: [] })).toBeNull();
  });

  it("the salvage block never grows past its cap inside a real drop", () => {
    const messages: AgentMessage[] = [
      { role: "user", content: "u".repeat(5_000) },
      ...Array.from({ length: 60 }, (_, i): AgentMessage[] => [
        call(`w${i}`, "write_file", { path: `src/${"p".repeat(300)}/f${i}.ts` }),
        result(`w${i}`, "write_file", "x".repeat(5_000)),
      ]).flat(),
      { role: "assistant", content: "tail anchor " + "t".repeat(5_000) },
    ];
    const res = emergencyDrop(messages, { fitsTokens: Number.POSITIVE_INFINITY, systemPrompt: "s", tools: [] });
    expect(res).not.toBeNull();
    const marker = res!.messages.find((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))!;
    // Count line + block, whole message bounded by the block cap + the count line.
    expect(marker.content.length).toBeLessThanOrEqual(EMERGENCY_ANCHOR_BLOCK_CAP + 300);
  });
});

// Head-keep default export sanity (the task's N=6).
describe("anchor constants", () => {
  it("defaults match the frozen contract", () => {
    expect(EMERGENCY_ANCHOR_HEAD_KEEP).toBe(6);
    expect(EMERGENCY_ANCHOR_ENTRY_CAP).toBe(200);
    expect(EMERGENCY_ANCHOR_FILE_CAP).toBe(30);
    expect(EMERGENCY_ANCHOR_BLOCK_CAP).toBe(8_192);
  });
});
