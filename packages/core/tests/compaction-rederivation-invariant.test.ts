// 调研 137 A2+B2 决策点 — 压缩「确定性再推导」显式不变量（test+docs 弧，零产品代码改动）。
//
// 【不变量】compaction-tiers.ts 的确定性压缩档是 (messages, options) 的纯函数：
// 投影永不落盘（engine/cli 的 selectMessagesToPersist 按标记前缀排除一切派生标记，
// 见 packages/engine/src/services/persist.ts），session JSONL 只存原始消息；冷恢复
// 从原始重推导，重建投影与关机前投影逐字节相等（canonicalJson——M24 唯一序列化器）。
// 对当前全确定性档，这与 omp shake-delta / qwen microcompaction-resume 的 delta
// 记录**等价且更强**（零额外记录：重推导即重放）。
//
// 【本文件钉三件事，对每个确定性档】
//   ① 纯函数性：同一输入两次投影字节相等；
//   ② 值语义：对输入的深度副本投影字节相等——不靠对象身份或隐匿可变状态成立
//      （冷恢复 load() 解析出的对象图正是这样一个深度副本）；
//   ③ 恢复等价（核心）：投影 → 只序列化原始消息（真 JSONL store 落盘）→ 冷恢复
//      （同目录新 store 实例 load，无内存共享）→ 同参重推导 → 与关机前投影逐字节
//      相等。这条钉死「无任何派生态被持久化也能无损重建」。
//
// 【守门——非确定性压缩档上线之日，本测试的通过前提消失】
// 一旦引入非确定性档（相关性排序剪枝、模型导向 microcompaction、omp shake 形态……），
// 「从原始重推导」不再重现关机前投影：重推导只能重放确定性部分，非确定性裁决丢失
// ——resume 会静默丢压缩效果（qwen microcompaction-resume 文档开篇故障：恢复后被清
// 结果回弹、下一轮请求超限）。届时必须**先**落 delta 记录通道（omp shake-delta /
// qwen microcompaction-resume 形）再改本测试：
//   · append-only 编辑日志：只改模型上下文投影，转录保留原始消息；
//   · 编辑按稳定身份寻址——entryId/callId（omp 原话 "Sparse edits address an
//     ancestor entry, never the transient message index"——永不按消息下标）；
//   · delta 边界对 prompt-cache 即前缀边界（与压缩分隔线同语义）；
//   · 冷恢复按转录顺序重放 delta 重建模型历史。
// 在那之前，本测试是「现有全确定性档 ⇒ 再推导 ≡ delta 记录」这一等价声明的守门钉。
// 决策文档：docs/superpowers/specs/2026-12-14-compaction-rederivation-invariant.md
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalJson,
  clearTier,
  createJsonlSessionStore,
  emergencyDrop,
  estimateTokens,
  microcompact,
  CLEARED_MARKER,
  COMPACTION_STUB_PREFIX,
  EMERGENCY_DROP_PREFIX,
  SKILL_PRUNED_PREFIX,
} from "../src/index.js";
import type { AgentMessage } from "../src/index.js";

// ---------------------------------------------------------------------------
// 夹具与助手
// ---------------------------------------------------------------------------

/** 逐字节断言的序列化面——M24 唯一 canonical 序列化器（不手搓第二个键序）。 */
const bytes = (ms: readonly AgentMessage[]): string => canonicalJson(ms);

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

const SKILL_PATH = "skills/audit/SKILL.md";
/** M48 §3 的已知技能读（c2）——清/桩时降级为 reload 标记而非裸标记。 */
const skillReads = (): Map<string, { name: string; path: string }> =>
  new Map([["c2", { name: "read_file", path: SKILL_PATH }]]);

/**
 * 一个混合形态的审计会话（11 条）：两个 30k+ 大结果（clear+stub 双格）、一个
 * 30k+ 的技能读（SKILL_PRUNED 格）、一个 1k+ 中结果（仅 stub 格）、一个小结果
 * 与收尾的 assistant/user（keepRecent 3 下均不可压——活工作集）。四个 tool 结果
 * 各走一条派生路径，非真空断言有抓手。
 */
function auditHistory(): AgentMessage[] {
  return [
    { role: "user", content: "audit the workspace" },
    call("c1", "shell", { cmd: "cat build.log" }),
    result("c1", "shell", "L".repeat(31_500)),
    call("c2", "read_file", { path: SKILL_PATH }),
    result("c2", "read_file", "S".repeat(31_200)),
    call("c3", "shell", { cmd: "dmesg" }),
    result("c3", "shell", "D".repeat(32_000)),
    call("c4", "grep", { pattern: "todo" }),
    result("c4", "grep", "G".repeat(1_600)),
    { role: "assistant", content: "analysis complete" },
    { role: "user", content: "go on" },
  ];
}

let dir: string;
let seq = 0;

/**
 * 冷恢复模拟——恢复等价测试的下半场。投影侧不写任何字节：JSONL 只收**原始**
 * 消息（生产路径上由 selectMessagesToPersist 保证——派生标记一律排除）。
 * 读侧用同目录的**新 store 实例**（无内存共享 = 冷进程语义），并就地断言
 * round-trip 未动原始字节（若此处红，病灶在序列化面而非压缩档）。
 */
async function coldResume(originals: readonly AgentMessage[]): Promise<AgentMessage[]> {
  seq += 1;
  const sid = `rederive-${seq}`;
  const writer = createJsonlSessionStore(dir);
  for (const m of originals) await writer.append(sid, m);
  const reader = createJsonlSessionStore(dir);
  const loaded = await reader.load(sid);
  expect(loaded, "round-trip 空载——测试真空假绿").not.toHaveLength(0);
  expect(bytes(loaded)).toBe(bytes(originals));
  return loaded;
}

/** 每档的三连钉：纯函数性 + 值语义 + 恢复等价（核心）。 */
async function pinRederivation(
  name: string,
  project: (messages: readonly AgentMessage[]) => readonly AgentMessage[] | null,
): Promise<void> {
  const originals = auditHistory();
  const pre = project(originals);
  expect(pre, `${name}: 非真空前提——夹具必须真的触发该档`).not.toBeNull();
  // ① 纯函数性：同一输入两次投影。
  expect(bytes(project(originals)!), `${name}: 纯函数性（同输入两次）`).toBe(bytes(pre!));
  // ② 值语义：深度副本（= 冷恢复解析出的对象图）不改变投影字节。
  expect(bytes(project(structuredClone(originals))!), `${name}: 值语义（深度副本）`).toBe(bytes(pre!));
  // ③ 恢复等价：只序列化原始 → 冷恢复 → 同参重推导 ≡ 关机前投影（逐字节）。
  const rederived = project(await coldResume(originals));
  expect(rederived, `${name}: 冷恢复重推导不得变空`).not.toBeNull();
  expect(bytes(rederived!), `${name}: 恢复等价——重推导 ≡ 关机前投影`).toBe(bytes(pre!));
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "wudao-rederive-"));
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// 确定性档盘点（按 compaction-tiers.ts 实际导出面）：tier-0 clearTier、
// tier-1 microcompact、ω-2b emergencyDrop。（简报里的 "snip" 档在本仓不存在
// ——以导出面为准；elideReasoning 在 compaction-reasoning.ts，同为确定性
// request-only 投影，其「持久化逐字节不动」钉测见
// omp-r7-output-budget-reasoning.test.ts。tier-2 LLM 摘要是**非**确定性档，
// 不在本不变量范围内——它的恢复形态是事件时落盘的 SUMMARY_MARKER 本身。）
// ---------------------------------------------------------------------------

describe("tier-0 clearTier — 确定性再推导", () => {
  it("非真空：三个 30k+ 结果被清（2 裸标记 + 1 技能 reload 标记），尾部小结果原样", () => {
    const h = auditHistory();
    const out = clearTier(h, { keepRecent: 3, skillReads: skillReads() });
    expect(out.cleared).toBe(3);
    const tools = out.messages.filter((m) => m.role === "tool");
    expect(tools.filter((m) => m.content.startsWith(CLEARED_MARKER))).toHaveLength(2);
    expect(tools.filter((m) => m.content.startsWith(SKILL_PRUNED_PREFIX))).toHaveLength(1);
    expect(out.messages[8]).toBe(h[8]); // 小结果：活工作集，逐字节原样（同引用）
  });

  it("恢复等价：重推导 ≡ 关机前投影（逐字节）", async () => {
    await pinRederivation("clearTier", (ms) => clearTier(ms, { keepRecent: 3, skillReads: skillReads() }).messages);
  });
});

describe("tier-1 microcompact — 确定性再推导", () => {
  // headKeep 3（KV 缓存弧）：idx 0-2 头部冻结——c1 大结果不桩化（保前缀），
  // 其余三个结果走派生（c2 技能 reload 标记，c3/c4 桩 + ω-2b I3 恢复指针）。
  const project = (ms: readonly AgentMessage[]): AgentMessage[] =>
    microcompact(ms, { keepRecent: 3, minChars: 1000, headKeep: 3, skillReads: skillReads() });

  it("非真空：头冻结 1 个大结果，技能 reload 1 个，桩 2 个（恢复指针随桩）", () => {
    const h = auditHistory();
    const out = project(h);
    expect(out[2]).toBe(h[2]); // headKeep 冻结——c1 逐字节原样（同引用）
    const tools = out.filter((m) => m.role === "tool");
    expect(tools.filter((m) => m.content.startsWith(COMPACTION_STUB_PREFIX))).toHaveLength(2);
    expect(tools.filter((m) => m.content.startsWith(SKILL_PRUNED_PREFIX))).toHaveLength(1);
    expect(tools.some((m) => m.content.includes('recover with session_result(tool_call_id="c3"'))).toBe(true);
  });

  it("恢复等价：重推导 ≡ 关机前投影（逐字节）", async () => {
    await pinRederivation("microcompact", project);
  });
});

describe("ω-2b emergencyDrop — 确定性再推导", () => {
  // omega2b 家族惯例：预算 = 最小安全结果 + 余量，逼出 20% 地板之外的扩展相。
  // 调研 141 #3：marker 现携确定性兜底块（首尾投影+entryId+文件清单），其
  // 字节本身计入「最小安全结果」——从探针 drop 实测，不硬编码。
  const drop = (ms: readonly AgentMessage[]) =>
    emergencyDrop(ms, (() => {
      const minimal = estimateTokens("s", [], [ms[0]!, ...ms.slice(9)]);
      const probe = emergencyDrop(ms, {
        fitsTokens: Number.POSITIVE_INFINITY, systemPrompt: "s", tools: [] as const, keepRecent: 3,
      });
      const markerTokens = probe === null
        ? 0
        : estimateTokens("s", [], probe.messages.filter((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX)));
      return { fitsTokens: minimal + 120 + markerTokens, systemPrompt: "s", tools: [] as const, keepRecent: 3 };
    })());
  const project = (ms: readonly AgentMessage[]): readonly AgentMessage[] | null => {
    const r = drop(ms);
    return r === null ? null : r.messages;
  };

  it("非真空：真实丢弃 + 恰一枚冻结计数标记 + 头锚不动", () => {
    const h = auditHistory();
    const res = drop(h);
    expect(res).not.toBeNull();
    expect(res!.dropped).toBeGreaterThanOrEqual(3);
    expect(res!.messages.filter((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))).toHaveLength(1);
    expect(res!.messages[0]?.content.startsWith(EMERGENCY_DROP_PREFIX)).toBe(true); // 2026-12-25 头钉退役——marker 打头
  });

  it("运行内幂等：投影里已有标记 ⇒ 再投为 null——这正是标记绝不能落盘的原因（落盘即永久解除本档武装）", () => {
    const pre = drop(auditHistory())!;
    expect(drop(pre.messages)).toBeNull();
  });

  it("恢复等价：重推导 ≡ 关机前投影（逐字节）", async () => {
    await pinRederivation("emergencyDrop", project);
  });
});

describe("链式投影（loop 的实际序列 clear → microcompact）— 确定性再推导", () => {
  const project = (ms: readonly AgentMessage[]): AgentMessage[] =>
    microcompact(
      clearTier(ms, { keepRecent: 3, skillReads: skillReads() }).messages,
      { keepRecent: 3, minChars: 1000, headKeep: 3, skillReads: skillReads() },
    );

  it("非真空：清过的结果不再桩化（幂等），未清到的中结果补桩", () => {
    const out = project(auditHistory());
    const tools = out.filter((m) => m.role === "tool");
    expect(tools.filter((m) => m.content.startsWith(CLEARED_MARKER) || m.content.startsWith(SKILL_PRUNED_PREFIX))).toHaveLength(3);
    expect(tools.filter((m) => m.content.startsWith(COMPACTION_STUB_PREFIX))).toHaveLength(1); // c4
  });

  it("恢复等价：重推导 ≡ 关机前投影（逐字节）", async () => {
    await pinRederivation("chained clear→microcompact", project);
  });
});
