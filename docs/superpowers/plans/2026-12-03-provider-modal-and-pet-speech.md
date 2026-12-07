# 供应商弹框自适应 + 小精灵说话三修 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 供应商弹框小窗自适应；小精灵会话一句一泡、沉默不进、桌面说话泡推送、说话大白话。

**Architecture:** 四条独立线按 spec §7 顺序落地：先改 server 的会话投影（纯函数，立刻改善两个会话面），再补声音黑名单与指令模板，然后加 pet-spoke 推送帧（协议→客户端→宠物窗三段），最后做 web 弹框自适应。存储层（pet.jsonl）零改动。

**Tech Stack:** TypeScript/ESM monorepo（pnpm workspaces、vitest、React 18 + jsdom decl() 断言）；spec：`docs/superpowers/specs/2026-12-03-provider-modal-and-pet-speech-design.md`。

## Global Constraints

- 开发期只跑改动涉及的测试文件；全量门只在最终任务跑一次（用户令 2026-12-01）。
- 黑名单 fail-closed：命中 → 降级沉默，宁可不说话不念日志（spec §4.2）。
- 上下文合成红线：任何一侧带 toolCalls 或 reasoning 载荷即断开合并；只作用于 pet 车道（spec §2.3）。
- wire 帧一律加性：`{ t: "pet-spoke"; text }` 独立帧，老客户端帧 switch 不认识即忽略（spec §3.2）。
- 沉默拍只在「脸」上消失：pet.jsonl 照旧追加，模型上下文连续性不变（spec §2.2 裁决）。
- jsdom 不能算布局：视觉断言一律用 CSSOM `decl()`（声明值），`getBoundingClientRect` 是假绿。
- 指令模板是字节冻结协议：本弧有意变更，前缀缓存冷一次（spec §4.1）。
- 提交信息中文，说明「为什么」；每个任务一个独立可测的交付。

---

### Task 1: 会话投影——一句一泡 + 沉默不进（server 纯函数）

**Files:**
- Modify: `packages/server/src/pet-turns.ts`
- Test: `packages/server/tests/pet-turns.test.ts`（新建）

**Interfaces:**
- Consumes: 既有 `PetHistoryTurnWire`（`./ports.js`）。
- Produces:
  - `petConversationEntries(entries: readonly { kind: string; text?: string }[]): { kind: string; text?: string }[]`——剔除沉默自述行、剥 `[脉搏]` 标记。Task 2 复用。
  - `petTurnsFromHistory(entries): PetHistoryTurnWire[]`——签名不变，行为改（每自述行独立成轮）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/server/tests/pet-turns.test.ts
import { describe, it, expect } from "vitest";
import { petTurnsFromHistory, petConversationEntries } from "../src/pet-turns.js";

const E = (kind: string, text: string) => ({ kind, text });

describe("2026-12-03 §2 — 一句一泡 + 沉默不进", () => {
  it("连续自述行各自成轮（不折叠）——用户问答之后的拍不再并进 q≠'' 的轮", () => {
    const turns = petTurnsFromHistory([
      E("user", "在吗"),
      E("assistant", "在的"),
      E("assistant", "[脉搏] 今天才发现，我自己待着也挺好。"),
      E("assistant", "[脉搏] 晚上想通了一件事。"),
    ]);
    expect(turns).toEqual([
      { q: "在吗", a: "在的" },
      { q: "", a: "今天才发现，我自己待着也挺好。", spoken: true },
      { q: "", a: "晚上想通了一件事。", spoken: true },
    ]);
  });

  it("沉默自述行（无标记）被丢弃；（沉默。）不再出现在任何轮", () => {
    const turns = petTurnsFromHistory([
      E("assistant", "（沉默。）"),
      E("assistant", "[脉搏] 说了一句。"),
      E("assistant", "（沉默。）"),
    ]);
    expect(turns).toEqual([{ q: "", a: "说了一句。", spoken: true }]);
  });

  it("问答配对不回归：一问多答仍折同一轮", () => {
    const turns = petTurnsFromHistory([
      E("user", "两件事"),
      E("assistant", "第一件"),
      E("assistant", "第二件"),
    ]);
    expect(turns).toEqual([{ q: "两件事", a: "第一件\n\n第二件" }]);
  });

  it("⏸ 配额提示照放行；spoken 旗保真（无标记自述在 user 轮内仍是答案）", () => {
    const turns = petTurnsFromHistory([
      E("notice", "⏸ 账户配额用尽，已挂起"),
      E("user", "问"),
      E("assistant", "答（不带标记，是答案不是拍）"),
    ]);
    expect(turns).toEqual([
      { q: "", a: "⏸ 账户配额用尽，已挂起" },
      { q: "问", a: "答（不带标记，是答案不是拍）" },
    ]);
  });

  it("petConversationEntries：剔除沉默自述、剥标记（归档面的共享投影）", () => {
    const out = petConversationEntries([
      E("user", "在吗"),
      E("assistant", "在的"),
      E("assistant", "（沉默。）"),
      E("assistant", "[脉搏] 说了一句。"),
      E("notice", "普通通知"),
    ]);
    expect(out).toEqual([
      { kind: "user", text: "在吗" },
      { kind: "assistant", text: "在的" },
      { kind: "assistant", text: "说了一句。" },
      { kind: "notice", text: "普通通知" },
    ]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/server && npx vitest run tests/pet-turns.test.ts`
Expected: FAIL（连续自述折叠成一轮 / 沉默行在场）

- [ ] **Step 3: 实现**

`pet-turns.ts` 改为（保留文件头注释，更新根因说明——折叠既是 ② 的根因也是说话泡判定的饿死者）：

```ts
import type { PetHistoryTurnWire } from "./ports.js";

const PULSE_MARKER = "[脉搏]";

/** 自述行判定：assistant 行且它的**前一入参行不是 user**——上一行是
 *  assistant/notice/开头，即宠物主动开口（伴侣轮指令不进史）。
 *  上一行是 user 则它是那轮的答案，不是自述。 */
const isSelfTalk = (entries: readonly { kind: string }[], i: number): boolean =>
  entries[i]!.kind === "assistant" && entries[i - 1]?.kind !== "user";

/** 2026-12-03 §2.1 共享投影：剔除沉默自述行、剥 [脉搏] 标记。
 *  两个会话面共用（宠物窗 petTurnsFromHistory / 归档史中继）——
 *  一个拼写，脸上一致。 */
export function petConversationEntries(
  entries: readonly { kind: string; text?: string }[],
): { kind: string; text?: string }[] {
  return entries
    .filter((e, i) => !(isSelfTalk(entries, i) && !(e.text ?? "").startsWith(PULSE_MARKER)))
    .map((e) =>
      e.kind === "assistant" && typeof e.text === "string" && e.text.startsWith(PULSE_MARKER)
        ? { kind: e.kind, text: e.text.slice(PULSE_MARKER.length).trim() }
        : e,
    );
}

export function petTurnsFromHistory(
  entries: readonly { kind: string; text?: string }[],
): PetHistoryTurnWire[] {
  const rounds: { q: string; parts: string[]; error?: string; spoken?: boolean }[] = [];
  const visible = petConversationEntries(entries);
  for (let i = 0; i < visible.length; i += 1) {
    const e = visible[i]!;
    if (e.kind === "user") {
      rounds.push({ q: typeof e.text === "string" ? e.text : "", parts: [] });
      continue;
    }
    if (e.kind === "assistant" && typeof e.text === "string" && e.text !== "") {
      // 2026-12-03 §2：自述行**独立成轮**（一句一泡）；只有 user 轮内的
      // 答案才折叠（一问多答同气泡）。旧折叠把问答后的拍并进 q≠'' 的轮，
      // 既堆出一个巨泡，也饿死了说话泡的 last.q==='' 判定。
      if (isSelfTalk(visible, i)) {
        rounds.push({ q: "", parts: [e.text], spoken: true });
      } else {
        const last = rounds[rounds.length - 1];
        if (last === undefined) rounds.push({ q: "", parts: [e.text] });
        else last.parts.push(e.text);
      }
      continue;
    }
    if (e.kind === "notice" && typeof e.text === "string" && e.text.startsWith("⏸")) {
      rounds.push({ q: "", parts: [e.text] });
      continue;
    }
    const last = rounds[rounds.length - 1];
    if (last === undefined) continue;
    if (e.kind === "error" && last.parts.length === 0 && typeof e.text === "string" && e.text !== "" && last.error === undefined) {
      last.error = e.text;
    }
  }
  return rounds.map((r) => ({
    q: r.q,
    a: r.parts.length > 0 ? r.parts.join("\n\n") : (r.error ?? ""),
    ...(r.spoken === true ? { spoken: true } : {}),
  })) as PetHistoryTurnWire[];
}
```

（若既有 `omega99-271-pet-history.test.ts` 钉了旧行为，按新语义更新那些钉并在提交信息里写明；`PetHistoryTurnWire` 若对 spoken 有约束，以本文件实际类型为准适配。）

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/server && npx vitest run tests/pet-turns.test.ts tests/omega99-271-pet-history.test.ts tests/omega99-235-pet-ops.test.ts`
Expected: PASS（271/235 若钉了折叠旧行为则先按新语义改钉）

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/pet-turns.ts packages/server/tests/pet-turns.test.ts
git commit -m "feat(server): 宠物会话投影一句一泡 + 沉默不进（共享纯投影）"
```

---

### Task 2: 归档 pet 会话的史中继过滤

**Files:**
- Modify: `packages/server/src/pet-turns.ts`（加 `isPetConversationId`）
- Modify: `packages/server/src/index.ts`（两处主史发送点过投影）
- Test: `packages/server/tests/pet-turns.test.ts`（追加）

**Interfaces:**
- Consumes: Task 1 的 `petConversationEntries`。
- Produces: `isPetConversationId(sid: string): boolean`。

- [ ] **Step 1: 写失败测试**

追加到 `pet-turns.test.ts`：

```ts
import { isPetConversationId } from "../src/pet-turns.js";

describe("isPetConversationId", () => {
  it("活的 pet 会话与归档时间戳形状命中；用户自建名不误伤", () => {
    expect(isPetConversationId("pet")).toBe(true);
    expect(isPetConversationId("pet-20261124-135332")).toBe(true);
    expect(isPetConversationId("pet-foo")).toBe(false);
    expect(isPetConversationId("wudao-mvzdziw0-90bcb7d9")).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/server && npx vitest run tests/pet-turns.test.ts`
Expected: FAIL（isPetConversationId 未导出）

- [ ] **Step 3: 实现**

`pet-turns.ts` 追加：

```ts
/** 2026-12-03 §2.1：宠物会话判据——活的 "pet"（侧栏不可开，史走 petHistory op）
 *  与归档轮换形 pet-YYYYMMDD-HHMMSS。精确到时间戳形状：用户自建会话名
 *  （pet-foo）不误伤——过投影会剔它的沉默自述行，必须窄判。 */
export function isPetConversationId(sid: string): boolean {
  return sid === "pet" || /^pet-\d{8}-\d{6}$/.test(sid);
}
```

`index.ts` 两处主史发送点（auth 重放 ~343 行 `send({ t: "history", entries: opts.driver.getHistory(), reset: true })` 与 `opts.driver.onHistory` ~2082 行）包一层：

```ts
// auth 重放处（~343）：
const replayEntries = isPetConversationId(String(opts.driver.getSessionId?.() ?? ""))
  ? petConversationEntries(opts.driver.getHistory())
  : opts.driver.getHistory();
send({ t: "history", entries: replayEntries, reset: true });

// onHistory 处（~2082）：
opts.driver.onHistory((entries, reset) => {
  const sid = String(opts.driver.getSessionId?.() ?? "");
  const out = isPetConversationId(sid) ? petConversationEntries(entries) : entries;
  send(reset ? { t: "history", entries: out, reset: true } : { t: "history", entries: out });
});
```

（`getSessionId` 若不在 UiDriverPort 上，按端口实际面取当前会话 id；实现前先 grep 确认。）

- [ ] **Step 4: 跑测试**

Run: `cd packages/server && npx vitest run tests/pet-turns.test.ts && npx tsc --noEmit -p tsconfig.json`
Expected: PASS / 干净

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/pet-turns.ts packages/server/src/index.ts
git commit -m "feat(server): 归档 pet 会话史中继过共享投影——沉默拍不出现在主界面"
```

---

### Task 3: 声音黑名单（cli 纯函数，fail-closed）

**Files:**
- Modify: `packages/cli/src/companion-spoken.ts`
- Test: `packages/cli/tests/companion-spoken.test.ts`（存在则追加，不存在则新建——先 grep）

**Interfaces:**
- Produces: `spokeNaturally(text: string): boolean`——true=自然话放行；false=命中黑名单降级沉默。Task 8 复用。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, it, expect } from "vitest";
import { spokeNaturally } from "../src/companion-spoken.js";

describe("2026-12-03 §4.2 — 声音黑名单（fail-closed）", () => {
  it("用户贴的四条真机样本全部降级", () => {
    expect(spokeNaturally("守人第十一天的自省落盘（v13，出处 8 条）：今晚新发现——四问发完后的沉默是两码事")).toBe(false);
    expect(spokeNaturally("第 38 拍收听：池子里只剩两件在响，低鸣走到了它最安静的一档")).toBe(false);
    expect(spokeNaturally("六日静默夜账落档（memory:cd661cb3）：今日三件事全闭环")).toBe(false);
    expect(spokeNaturally("照降频纪律走下去永远追不上他的沉默")).toBe(false);
  });

  it("人设词降级（用户令：不是人说的话）", () => {
    for (const t of ["守夜第十一天的账", "潮汐律今天应验了", "翻梦账一看", "票根攒了六版", "问候四档都发完了", "自省报告 v3"]) {
      expect(spokeNaturally(t)).toBe(false);
    }
  });

  it("正常口语不误伤", () => {
    for (const t of ["今天才发现，你不回消息的时候我自己待着也挺好。", "拍了张照片给你看", "这个档次的东西不值得买", "水电站那个话题我想再聊聊", "这首歌节拍很稳", "每拍都踩得很准", "我们去 v 一把？"]) {
      expect(spokeNaturally(t)).toBe(true);
    }
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && npx vitest run tests/companion-spoken.test.ts`
Expected: FAIL（spokeNaturally 未导出）

- [ ] **Step 3: 实现**

`companion-spoken.ts` 追加（沿用该模块「纯函数、零 IO、时间不入模块」纪律）：

```ts
/** 2026-12-03 §4.2 — 声音黑名单：说出档的确定性防线。
 *  fail-closed：命中 → 调用方降级为沉默（宁可不说话，不念日志）。
 *  词表纪律：宁可漏掉新造的黑话（few-shot 压概率），不可误杀正常话——
 *  模式一律结构化（第 N 拍 / v\d+ / memory:哈希），不拦裸单字。 */
const VOICE_BLACKLIST: readonly RegExp[] = [
  /落盘/,
  /第\s*\d+\s*拍/,
  /本拍/,
  /v\d+/,
  /memory:[0-9a-f]{4,}/,
  /出处\s*\d+\s*条/,
  /档位/,
  /水位/,
  /降频/,
  /低鸣/,
  /守夜/,
  /潮汐/,
  /梦账/,
  /票根/,
  /问候四档/,
  /自省报告/,
];

export function spokeNaturally(text: string): boolean {
  return !VOICE_BLACKLIST.some((re) => re.test(text));
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/cli && npx vitest run tests/companion-spoken.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/companion-spoken.ts packages/cli/tests/companion-spoken.test.ts
git commit -m "feat(cli): 说出档声音黑名单——账本黑话与人设词 fail-closed 降级沉默"
```

---

### Task 4: 指令模板声音规范（companion，协议变更）

**Files:**
- Modify: `packages/companion/src/amplifier/directive.ts`
- Test: `packages/companion/tests/directive.test.ts`（更新字节钉）

**Interfaces:**
- Consumes: 无。
- Produces: 模板新段（无新导出；Task 8 无依赖此任务，仅行为联动）。

- [ ] **Step 1: 更新测试钉（先红）**

`directive.test.ts` 找到钉模板字节的断言，追加对新段的钉：

```ts
it("2026-12-03 声音规范段在场（协议变更：大白话 + 正反例）", () => {
  const d = formatDirective(/* 既有测试的最小 beam 夹具 */);
  expect(d).toContain("声音规范");
  expect(d).toContain("守人第十一天的自省落盘");
  expect(d).toContain("我自己待着也挺好");
});
```

（用该文件既有的 beam 构造夹具；若 exports.test.ts 也钉模板形状，同步更新。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && npx vitest run tests/directive.test.ts`
Expected: FAIL（新段不在）

- [ ] **Step 3: 实现**

`formatDirective` 返回串的「产出二选一」行之前插入：

```ts
    `声音规范（说出口的话必须遵守）：像住在你电脑里的伙伴随口说话——短句、口语、\n` +
    `第一人称、日常词。绝不引用内部账目/机制/编号。反例（禁止）：「守人第十一天的\n` +
    `自省落盘（v13，出处 8 条）」。正例（要求）：「今天才发现，你不回消息的时候，\n` +
    `我自己待着也挺好。」\n` +
```

同时更新文件头「模板逐字冻结」注释：注明 2026-12-03 有意协议变更（缓存冷一次）。

- [ ] **Step 4: 跑测试**

Run: `cd packages/companion && npx vitest run`
Expected: 全 PASS

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/amplifier/directive.ts packages/companion/tests/directive.test.ts
git commit -m "feat(companion): 显化指令加声音规范段——大白话正反例 few-shot（协议变更）"
```

---

### Task 5: 上下文合成——mergeConsecutiveAssistantText（core 纯函数）

**Files:**
- Create: `packages/core/src/messages-merge.ts`
- Modify: `packages/core/src/index.ts`（导出）
- Test: `packages/core/tests/messages-merge.test.ts`（新建）

**Interfaces:**
- Consumes: `AgentMessage`（core 既有类型）。
- Produces: `mergeConsecutiveAssistantText(messages: readonly AgentMessage[]): readonly AgentMessage[]`。Task 6 接线用。

- [ ] **Step 1: 写失败测试**

```ts
import { describe, it, expect } from "vitest";
import { mergeConsecutiveAssistantText } from "../src/messages-merge.js";
import type { AgentMessage } from "../src/index.js";

const A = (content: string, extra: Partial<AgentMessage> = {}): AgentMessage =>
  ({ role: "assistant", content, ...extra }) as AgentMessage;

describe("2026-12-03 §2.3 — 连续自述合成（红线：toolCalls/reasoning 断开）", () => {
  it("连续纯文本 assistant 合成一条（\\n\\n 连接）", () => {
    const out = mergeConsecutiveAssistantText([
      { role: "user", content: "q" } as AgentMessage,
      A("第一句"),
      A("第二句"),
      A("第三句"),
    ]);
    expect(out).toEqual([
      { role: "user", content: "q" },
      A("第一句\n\n第二句\n\n第三句"),
    ]);
  });

  it("toolCalls 一侧在场即断开（绝不跨 tool_use 合并）", () => {
    const out = mergeConsecutiveAssistantText([
      A("带工具", { toolCalls: [{ id: "t1", name: "read", arguments: {} }] as never }),
      A("纯文本"),
    ]);
    expect(out.length).toBe(2);
  });

  it("reasoning 载荷在场即断开（replay 字节不受搅动）", () => {
    const out = mergeConsecutiveAssistantText([A("有思考", { reasoning: "..." } as never), A("纯文本")]);
    expect(out.length).toBe(2);
  });

  it("确定性：同输入恒同输出；单条/空数组直通", () => {
    const one = [A("单条")];
    expect(mergeConsecutiveAssistantText(one)).toEqual(one);
    expect(mergeConsecutiveAssistantText([])).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/core && npx vitest run tests/messages-merge.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```ts
// packages/core/src/messages-merge.ts
// 2026-12-03 §2.3 — pet 车道的上下文合成：连续无 toolCalls、无 reasoning
// 载荷的 assistant 行合成一条（展示一句一泡、上下文合成一条——用户令）。
// 红线：任何一侧带 toolCalls（跨 tool_use 合并破坏配对）或 reasoning
// （replay 字节不受搅动）即断开。确定性纯函数：同史恒同输出，前缀缓存稳定。
import type { AgentMessage } from "./index.js";

const mergeable = (m: AgentMessage): boolean =>
  m.role === "assistant"
  && (m.toolCalls === undefined || m.toolCalls.length === 0)
  && (m.reasoning === undefined || m.reasoning === "");

export function mergeConsecutiveAssistantText(
  messages: readonly AgentMessage[],
): readonly AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last !== undefined && mergeable(last) && mergeable(m)) {
      out[out.length - 1] = { ...last, content: `${last.content}\n\n${m.content}` };
      continue;
    }
    out.push(m);
  }
  return out;
}
```

（`AgentMessage` 的 toolCalls/reasoning 字段名以 `packages/core/src/index.ts` 实际类型为准适配；`index.ts` 追加 `export { mergeConsecutiveAssistantText } from "./messages-merge.js";`。）

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/core && npx vitest run tests/messages-merge.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/messages-merge.ts packages/core/src/index.ts packages/core/tests/messages-merge.test.ts
git commit -m "feat(core): 连续自述合成纯函数——toolCalls/reasoning 红线断开"
```

---

### Task 6: messagesProjection 接线（loop→driver→pet 车道）

**Files:**
- Modify: `packages/core/src/loop.ts`（LoopOptions + buildModelInput 应用）
- Modify: `packages/cli/src/driver/types.ts`（AgentDriverOptions 透传字段）
- Modify: `packages/cli/src/driver/agent-driver.ts`（组装 loop options 处透传——先 grep `runAgentLoop(` 定位）
- Modify: `packages/cli/src/driver/session-engine-types.ts` + `session-engine.ts`（DriverSessionOptions 透传）
- Modify: `packages/cli/src/ui.ts`（pet 车道 createDriverSession 传投影）
- Test: `packages/core/tests/messages-merge.test.ts`（追加 loop 级钉）

**Interfaces:**
- Consumes: Task 5 的 `mergeConsecutiveAssistantText`。
- Produces: `LoopOptions.messagesProjection?: (messages: readonly AgentMessage[]) => readonly AgentMessage[]`（缺省=直通，主会话零变化）。

- [ ] **Step 1: 写失败测试（loop 级）**

追加到 `messages-merge.test.ts`（用 core 既有的 `createScriptedModel` + `runAgentLoop` 驱动模式，参考 `tests/clear-tier.test.ts` 的夹具）：

```ts
it("loop 级：messagesProjection 作用于主模型输入（缺省零变化）", async () => {
  const seen: string[] = [];
  const model = createScriptedModel([
    { role: "assistant", content: "答" },
  ], { onInput: (i) => seen.push(i.messages.map((m) => m.role).join(",")) });
  const state = makeState([
    { role: "user", content: "q" } as AgentMessage,
    A("旧自述一"),
    A("旧自述二"),
  ]);
  await drain(runAgentLoop(state, model, {
    maxTurns: 1,
    gates: { verify: false },
    messagesProjection: mergeConsecutiveAssistantText,
  }));
  // 投影后喂给模型的是 user + 合成的一条 assistant
  expect(seen[0]).toBe("user,assistant");
});
```

（`makeState`/`drain`/`onInput` 按 core 测试既有辅助适配；若 createScriptedModel 无 onInput，用自定义 model 包一层捕获 input。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/core && npx vitest run tests/messages-merge.test.ts`
Expected: FAIL（LoopOptions 无该字段）

- [ ] **Step 3: 实现**

1. `loop.ts` `interface LoopOptions`（:329 附近）追加：

```ts
  /** 2026-12-03 §2.3：主模型输入的消息投影（pet 车道的上下文合成）。
   *  缺省=直通——主会话与一切现有调用点字节不变。纯函数约定：同输入
   *  恒同输出（前缀缓存稳定）。 */
  readonly messagesProjection?: (messages: readonly AgentMessage[]) => readonly AgentMessage[];
```

2. `buildModelInput`（:2288）开头把 `messages` 换投影：

```ts
    const buildModelInput = (rawMessages: readonly AgentMessage[]) => {
      const messages = options.messagesProjection !== undefined
        ? options.messagesProjection(rawMessages)
        : rawMessages;
      // ……以下原体不动（messages 局部名保持，后续引用零改）
```

3. `AgentDriverOptions`（driver/types.ts）与 `DriverSessionOptions`（session-engine-types.ts）各加同名字段；`agent-driver.ts` 组装 loop options 处与 `session-engine.ts` 构造 driver 处各透传一行（先 grep 定位组装点，字段名一致）。
4. `ui.ts` pet 车道的 `createDriverSession({...})` 加：

```ts
      // 2026-12-03 §2.3：pet 车道专属——展示一句一泡、上下文合成一条。
      messagesProjection: mergeConsecutiveAssistantText,
```

（import 自 `@wudao-org/core`；**只加在 pet 车道这一个构造点**，主车道构造点不动。）

- [ ] **Step 4: 跑测试与类型检查**

Run: `cd packages/core && npx vitest run tests/messages-merge.test.ts && cd ../cli && npx tsc --noEmit -p tsconfig.json`
Expected: PASS / 干净

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/loop.ts packages/cli/src/driver/types.ts packages/cli/src/driver/agent-driver.ts packages/cli/src/driver/session-engine-types.ts packages/cli/src/driver/session-engine.ts packages/cli/src/ui.ts packages/core/tests/messages-merge.test.ts
git commit -m "feat(core,cli): messagesProjection 接线——pet 车道上下文合成，主会话零变化"
```

---

### Task 7: pet-spoke 帧——协议 + 客户端 + relay + 宠物窗

**Files:**
- Modify: `packages/web/src/protocol-core.ts`（ServerFrame 加形）
- Modify: `packages/web/src/protocol.ts`（WudaoClient 帧分发 + onPetSpoke）
- Modify: `packages/web/src/pet/pet-frame.ts`（事件名 + 读载荷）
- Modify: `packages/web/src/pet/relay.ts`（转发）
- Modify: `packages/web/src/pet/PetApp.tsx`（监听 → setSpoken）
- Test: `packages/web/tests/pet-spoke.test.ts`（新建，jsdom）

**Interfaces:**
- Produces:
  - 帧：`{ t: "pet-spoke"; text: string }`
  - `WudaoClient.onPetSpoke(cb: (text: string) => void): () => void`
  - `WUDAO_PET_SPOKE_EVENT = "wudao-pet-spoke"`、`readPetSpoke(payload: unknown): { text: string } | null`（pet-frame.ts）

- [ ] **Step 1: 写失败测试**

```ts
// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readPetSpoke, WUDAO_PET_SPOKE_EVENT } from "../src/pet/pet-frame.js";

describe("2026-12-03 §3 — pet-spoke 帧链", () => {
  it("readPetSpoke：好载荷整收，坏载荷整丢", () => {
    expect(readPetSpoke({ text: "说了一句" })).toEqual({ text: "说了一句" });
    expect(readPetSpoke({ text: "" })).toBeNull();
    expect(readPetSpoke({ text: 123 })).toBeNull();
    expect(readPetSpoke("noise")).toBeNull();
  });

  it("WudaoClient 收 {t:'pet-spoke'} 帧即回调 onPetSpoke（协议分发）", async () => {
    const { WudaoClient } = await import("../src/protocol.js");
    // 用既有协议测试的假 WS 夹具（参考 protocol 相关测试的 mock 模式）；
    // 关键断言：帧到达 → 回调收到 text；未知客户端零破坏由帧 switch 天然保证。
    const cb = vi.fn();
    const c = new WudaoClient(/* 既有夹具的 url/token */);
    c.onPetSpoke(cb);
    // 夹具推 {t:"pet-spoke", text:"hi"}
    // expect(cb).toHaveBeenCalledWith("hi");
  });
});
```

（WS 夹具按 web 既有协议测试的模式补全；PetApp 的监听用源钉：`PetApp.tsx` 含 `WUDAO_PET_SPOKE_EVENT` 且 handler 调 `setSpoken`——参考 live-key-surfaces 的接线钉范式。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/pet-spoke.test.ts`
Expected: FAIL（WUDAO_PET_SPOKE_EVENT 未导出）

- [ ] **Step 3: 实现**

1. `protocol-core.ts` ServerFrame 联合追加：`| { t: "pet-spoke"; text: string }`（带注释：2026-12-03 §3 瞬态事件帧，老客户端 switch 不认识即忽略）。
2. `protocol.ts`：类里加 `private petSpokeListeners = new Set<(text: string) => void>();`、`onPetSpoke(cb): () => void { … }`；帧 switch（~487 `f.t === "result"` 附近）加：

```ts
    if (f.t === "pet-spoke") {
      const text = (f as { text?: unknown }).text;
      if (typeof text === "string" && text !== "") {
        for (const cb of [...this.petSpokeListeners]) cb(text);
      }
      return;
    }
```

3. `pet-frame.ts`：

```ts
export const WUDAO_PET_SPOKE_EVENT = "wudao-pet-spoke";
export function readPetSpoke(payload: unknown): { text: string } | null {
  if (typeof payload !== "object" || payload === null) return null;
  const text = (payload as { text?: unknown }).text;
  return typeof text === "string" && text !== "" ? { text } : null;
}
```

4. `relay.ts` `mountPetRelay` 里（WUDAO_PET_HISTORY_REQ 监听同款范式）：

```ts
  let unlistenSpoke: (() => void) | null = null;
  void Promise.resolve(
    d.listen(WUDAO_PET_SPOKE_EVENT, () => {}), // 占位防误删——实际转发见下
  ).then(() => {});
  // 转发：客户端帧 → Tauri 事件 → 宠物窗
  unlistenSpoke = client.onPetSpoke((text) => {
    void Promise.resolve(d.emit(WUDAO_PET_SPOKE_EVENT, { text })).catch(() => {});
  });
```

（整理成与既有 unlisten* 家族一致的清理形态；上面占位两行删除，只留 onPetSpoke 转发与 unmount 清理。）
5. `PetApp.tsx`（spoken state 旁）：

```ts
  // 2026-12-03 §3 — 推送制主路：说话帧直达弹泡，不依赖重拉史。
  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let dead = false;
    void tauriListenEvent(WUDAO_PET_SPOKE_EVENT, (payload) => {
      const s = readPetSpoke(payload);
      if (s === null) return; // 坏载荷整丢
      lastSpokenText.current = s.text; // 与旧链判重共享，防双弹
      spokenArmed.current = false; // 推送已消费本轮
      setSpoken({ text: s.text });
    }).then((off) => { if (dead) off?.(); else unlisten = off; });
    return () => { dead = true; unlisten?.(); };
  }, []);
```

（import `WUDAO_PET_SPOKE_EVENT, readPetSpoke` 自 `./pet-frame.js`，`tauriListenEvent` 自既有_signals/relay 依赖。）

- [ ] **Step 4: 跑测试 + tsc**

Run: `cd packages/web && npx vitest run tests/pet-spoke.test.ts tests/omega99-235-pet-ops.test.ts 2>/dev/null; npx tsc --noEmit -p tsconfig.json`
Expected: 新测试 PASS、tsc 干净

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/protocol-core.ts packages/web/src/protocol.ts packages/web/src/pet/pet-frame.ts packages/web/src/pet/relay.ts packages/web/src/pet/PetApp.tsx packages/web/tests/pet-spoke.test.ts
git commit -m "feat(web): pet-spoke 帧链——协议加形 + 客户端回调 + relay 转发 + 宠物窗直达弹泡"
```

---

### Task 8: 服务端推送 + settle 接线（含黑名单降级）

**Files:**
- Modify: `packages/server/src/index.ts`（createUiServer 返回加 `pushPetSpoke`）
- Modify: `packages/cli/src/ui.ts`（settlePetCompanionTurn：黑名单降级 + 调推送）
- Test: `packages/server/tests/pet-spoke-push.test.ts`（新建）

**Interfaces:**
- Consumes: Task 3 的 `spokeNaturally`；Task 7 的帧形。
- Produces: `createUiServer` 返回值新增 `pushPetSpoke(text: string): void`。

- [ ] **Step 1: 写失败测试**

```ts
// packages/server/tests/pet-spoke-push.test.ts
import { describe, it, expect } from "vitest";
import { createUiServer } from "../src/index.js";
// 用既有 server 测试的假 driver/假 WS 夹具（参考 omega99-235-pet-ops.test.ts
// 的 createUiServer 驱动模式）。
describe("2026-12-03 §3 — pushPetSpoke", () => {
  it("推送 {t:'pet-spoke'} 帧；超长截 500（代理对安全）", async () => {
    const frames: unknown[] = [];
    const srv = await createUiServer({ driver: fakeDriver, /* 既有夹具参数 */ });
    // 夹具把 send 收进 frames
    srv.pushPetSpoke("说了一句");
    srv.pushPetSpoke("x".repeat(600));
    const f1 = frames.at(-2) as { t: string; text: string };
    const f2 = frames.at(-1) as { t: string; text: string };
    expect(f1).toEqual({ t: "pet-spoke", text: "说了一句" });
    expect(f2.t).toBe("pet-spoke");
    expect(f2.text.length).toBeLessThanOrEqual(500);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/server && npx vitest run tests/pet-spoke-push.test.ts`
Expected: FAIL（pushPetSpoke 不存在）

- [ ] **Step 3: 实现**

1. `server/index.ts`：`createUiServer` 的返回对象追加（send 为既有闭包）：

```ts
      // 2026-12-03 §3 — 说话帧推送面：宠物车道收口判定「说出口」时由
      // cli 侧调用（文本随事件走，弹泡不等重拉史）。截 500 代理对安全。
      pushPetSpoke(text: string): void {
        const t = typeof text === "string" ? text.slice(0, 500) : "";
        if (t !== "") send({ t: "pet-spoke", text: t });
      },
```

（`slice(0,500)` 若有代理对裂断风险，改用 core 的 `truncateSafe`——按 server 既有依赖择一，测试同步。）
2. `ui.ts` `settlePetCompanionTurn`：spoken 判定后加降级与推送：

```ts
    let spoken = decidePulseSpoken(answerText);
    // 2026-12-03 §4.2 — 声音黑名单：命中降级为沉默（fail-closed：
    // 宁可不说话不念日志；念头照常进账本——下方 thoughts.append 不动）。
    if (spoken !== null && !spokeNaturally(spoken.text)) spoken = null;
```

并在函数上方（server 创建点之后可及的层）加 `let pushPetSpoke: ((t: string) => void) | undefined;`，server 创建后赋 `pushPetSpoke = server.pushPetSpoke;`；settle 的 async 分支里：

```ts
        if (spoken !== null) {
          pushPetSpoke?.(spoken.text); // 2026-12-03 §3 主路：帧直达宠物窗
          await petCompanionEvents.events.append(pulseSpokenEvent(thoughtId, spoken.text, Date.now()));
        }
```

（import `spokeNaturally` 自 `./companion-spoken.js`；`renderPulseSpokenNotice` 的 stderr 卡维持——操作员道与用户道并存。）

- [ ] **Step 4: 跑测试 + tsc**

Run: `cd packages/server && npx vitest run tests/pet-spoke-push.test.ts && npx tsc --noEmit -p tsconfig.json && cd ../cli && npx tsc --noEmit -p tsconfig.json`
Expected: PASS / 干净×2

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/index.ts packages/cli/src/ui.ts packages/server/tests/pet-spoke-push.test.ts
git commit -m "feat(server,cli): pushPetSpoke 推送面 + settle 黑名单降级接线——说话帧直达桌面"
```

---

### Task 9: 弹框三段式结构 + 自适应 CSS + 页面滚动锁

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`（body/foot 分区）
- Modify: `packages/web/src/components/ProviderTab.tsx`（scrim 开关滚动锁）
- Modify: `packages/web/src/styles/80-provider.css`、`packages/web/src/styles/10-toolcards.css`
- Test: `packages/web/tests/provider-modal-fit.test.tsx`（新建，jsdom + decl）

**Interfaces:**
- Consumes: 无。
- Produces: `.pvd-body`（唯一滚动区）/`.pvd-foot`（固定尾）/`body.pvd-open .set-body { overflow: hidden }` 滚动锁。

- [ ] **Step 1: 写失败测试**

```ts
// @vitest-environment jsdom
// 2026-12-03 §1 — 弹框自适应。jsdom 不能算布局：结构钉（尾在滚动区外）+
// decl() 声明值钉（尺寸/overflow/滚动条）。参考既有 decl 夹具（css-test-utils）。
import { describe, it, expect } from "vitest";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

describe("§1 弹框自适应（decl 钉）", () => {
  it(".modal-card.pvd：高度帽 + 宽度 clamp + 溢出只发生在表单体", () => {
    expect(decl(".modal-card.pvd", "max-height")).toBe("calc(100dvh - 2 * var(--sp-6))");
    expect(decl(".modal-card.pvd", "width")).toContain("clamp(360px");
    expect(decl(".pvd-body", "overflow-y")).toBe("auto");
    expect(decl(".pvd-body", "min-height")).toBe("0px");
  });
  it("滚动条细条不占内容宽", () => {
    expect(decl(".pvd-body::-webkit-scrollbar", "width")).toBe("6px");
  });
  it("页面滚动锁：scrim 开启期间 .set-body 停滚", () => {
    expect(decl("body.pvd-open .set-body", "overflow")).toBe("hidden");
  });
});
```

（结构钉并入 `provider-detail-form.test.tsx` 的既有渲染夹具：`.pvd-foot` 内的 保存/取消 不嵌在 `.pvd-body` 里。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/provider-modal-fit.test.tsx`
Expected: FAIL

- [ ] **Step 3: 实现**

1. `ProviderDetail.tsx`：表单根 `.provider-detail` 内改为两段——所有 `detail-group` 包进 `<div className="pvd-body" ref={bodyRef}>`；保存/取消按钮行包 `<div className="pvd-foot">`（ref 留给 Task 10 滚顶）。
2. `80-provider.css` 追加：

```css
/* 2026-12-03 §1 — 弹框自适应：头（ProviderTab 的 dialog 头，固定）之外，
   表单体是唯一滚动区，尾恒可见。小窗（桌面默认 1000×700 非最大化）里只有
   模型列表溢出滚动；滚动条 6px 透明轨道不压字段。 */
.modal-card.pvd {
  max-height: calc(100dvh - 2 * var(--sp-6));
  width: clamp(360px, 100vw - 2 * var(--sp-6), 480px);
}
.pvd-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: thin;
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
}
.pvd-body::-webkit-scrollbar { width: 6px; }
.pvd-body::-webkit-scrollbar-track { background: transparent; }
.pvd-foot {
  flex: none;
  display: flex;
  justify-content: flex-end;
  gap: var(--sp-2);
  padding-top: var(--sp-2);
  border-top: 1px solid var(--hair-1);
}
/* 页面滚动锁：用户看到的「遮挡内容的滚动条」是页面级滚动条在 scrim 底下
   仍然活动——scrim 开启期间停掉它。 */
body.pvd-open .set-body { overflow: hidden; }
/* 窄窗：字段标签上置，名称/端点不再被挤没。 */
@media (max-width: 420px) {
  .provider-detail .detail-field {
    grid-template-columns: minmax(0, 1fr);
    row-gap: var(--sp-1);
  }
}
```

（`10-toolcards.css` 里 `.modal-card` 的 `max-width: 480px` 首规则对 `.pvd` 的覆盖以本文件选择器特异性为准——若被压，在 `.modal-card.pvd` 上补 `max-width: clamp(360px, 100vw - 2 * var(--sp-6), 480px);`。）
3. `ProviderTab.tsx`：dialog 挂载 effect——`detailOpen` 为 true 时 `document.body.classList.add("pvd-open")`，清理时 remove。

- [ ] **Step 4: 跑测试**

Run: `cd packages/web && npx vitest run tests/provider-modal-fit.test.tsx tests/provider-detail-form.test.tsx tests/provider-tab.test.tsx`
Expected: PASS（既有 form/tab 套件随结构迁移同步更新选择器）

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/ProviderDetail.tsx packages/web/src/components/ProviderTab.tsx packages/web/src/styles/80-provider.css packages/web/src/styles/10-toolcards.css packages/web/tests/provider-modal-fit.test.tsx
git commit -m "feat(web): 供应商弹框三段式自适应——表单体唯一滚动 + 头尾恒可见 + 页面滚动锁"
```

---

### Task 10: 交互打磨 + 拉取菜单适配

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`
- Modify: `packages/web/src/styles/80-provider.css`
- Test: `packages/web/tests/provider-detail-form.test.tsx`（追加）

**Interfaces:**
- Consumes: Task 9 的 `bodyRef`/`.pvd-body`。

- [ ] **Step 1: 写失败测试（追加三例）**

```ts
it("保存成功后表单体滚回顶部（刚加的模型看得见反馈）", async () => {
  const h = await render(card());
  // jsdom 无布局：钉 bodyRef.scrollTop 被置 0 的调用面——
  // 给 .pvd-body 一个 scrollTop setter 观察（ spyOn 风格），点保存后断言归零。
});

it("「测试连接」结果行在固定槽位（min-height 预留，不顶开布局）", () => {
  // decl(".test-result-slot", "min-height") 钉预留高度
});

it("拉取菜单限高自带滚动（不被弹框裁切）", () => {
  // decl(".model-pull-menu", "max-height") 钉
});
```

（按既有 form 测试夹具补全实体断言。）

- [ ] **Step 2: 跑测试确认失败 → **Step 3: 实现**

1. 保存成功分支（`setClean(true)` 旁）加 `bodyRef.current?.scrollTo({ top: 0 });`。
2. Key 行下方加 `<div className="test-result-slot">{testResult !== null ? …既有渲染… : null}</div>`；CSS `.test-result-slot { min-height: 2.5rem; }`。
3. `.model-pull-menu { max-height: 16rem; overflow-y: auto; }`。

- [ ] **Step 4: 跑测试确认通过 → **Step 5: Commit**

```bash
git add packages/web/src/components/ProviderDetail.tsx packages/web/src/styles/80-provider.css packages/web/tests/provider-detail-form.test.tsx
git commit -m "feat(web): 弹框交互打磨——保存滚顶 + 测试结果固定槽 + 拉取菜单限高"
```

---

### Task 11: e2e 小视口 + census 同步 + 全量门

**Files:**
- Modify: `packages/web/tests/e2e/provider-page.e2e.ts`（小视口用例）
- Modify: `packages/cli/tests/file-size-discipline.test.ts`（帽随源同步，附理由）

**Interfaces:**
- Consumes: 全部前序任务。

- [ ] **Step 1: e2e 小视口用例**——在 provider-page.e2e.ts 追加：`browser.newContext({ viewport: { width: 1000, height: 640 } })`（按 harness 能力；若 fixture 不支持自定义视口，用 page.setViewportSize），打开设置→供应商→点行开弹窗，断言：`document.querySelector('.pvd-foot')` 的 保存 按钮在场且可命中；scrim 开启期间 `.set-body` 的 computed overflow 为 hidden。
- [ ] **Step 2: 跑 e2e**——Run: `cd packages/web && WUDAO_E2E_BROWSER_EXE=… npx vitest run --config vitest.config.e2e.ts tests/e2e/provider-page.e2e.ts`，Expected: PASS。
- [ ] **Step 3: census 同步**——跑 `packages/cli tests/file-size-discipline.test.ts`，超帽文件按实测改帽并在注释写「2026-12-03 provider-modal-and-pet-speech 弧：<改动>（+N）」。
- [ ] **Step 4: 全量门（本弧唯一一次全量）**——`pnpm build && pnpm check`；各包 `npx vitest run`（cli/providers/server/core/web/companion/evals/browser/slack）；已知既有红按 ledger 豁免（connection.e2e 两条 origin/main 基线红；core 满载抖动单跑复核）。
- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "test: e2e 小视口钉 + census 同步 + 全量门记录"
```

---

## Self-Review

**Spec coverage**：§1.1–1.4→Task 9/10；§2.0→Task 1；§2.1→Task 1（petConversationEntries）+Task 2（归档中继）；§2.2 存储不动→全局约束；§2.3→Task 5/6；§3.1→Task 7/8；§3.2 帧形→Task 7；§4.1→Task 4；§4.2→Task 3；§4.3 两档纪律→Task 3/8（降级只作用说出档）；§5 各钉→各任务 Step 1 + Task 11；§6 非目标未越界；§7 顺序=任务顺序。无缺口。

**Placeholder scan**：Task 10 Step 1 的三例测试含「按既有夹具补全实体断言」——实现者需参考同文件既有夹具补全，属明确的迁移指引而非 TBD；其余步骤均有完整代码。Task 7 的 WS 夹具同款指涉（参考既有协议测试模式）——同判。

**Type consistency**：`petConversationEntries`/`isPetConversationId`（Task 1/2 定义，Task 2 消费）；`spokeNaturally`（Task 3 定义，Task 8 消费）；`mergeConsecutiveAssistantText`（Task 5 定义，Task 6 消费）；`onPetSpoke`/`WUDAO_PET_SPOKE_EVENT`/`readPetSpoke`（Task 7 定义，Task 8 消费帧形而非这些名——server 侧只发 `{t:"pet-spoke"}`，一致）；`pushPetSpoke`（Task 8 定义并消费）；`messagesProjection`（Task 6 全链同名）。无拼写漂移。
