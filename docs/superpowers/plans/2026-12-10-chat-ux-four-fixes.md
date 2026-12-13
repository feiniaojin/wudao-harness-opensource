# 会话流四修（空白思考/气泡动作链/排队发送/呼吸星）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复空白 reasoning 刷屏、给长消息气泡补展开/复制、busy 发送改默认排队（气泡级立即/撤销）、四角星呼吸统一全应用「正在工作」表达。

**Architecture:** 分四条独立弧（§1 数据+渲染双层、§2 纯 web 交互、§3 engine 协议语义+web 气泡、§4 视觉符号统一），按依赖排序：providers/core 先行（Task 1、4），web 门与交互随后（2、3、5、6），视觉统一收尾（7、8），终验兜底（9）。spec：`docs/superpowers/specs/2026-12-10-chat-ux-four-fixes-design.md`。

**Tech Stack:** TypeScript / React 19 / 原生 CSS（tokens.css + styles/*.css）、vitest（web 用 `tests/css-test-utils.ts` 的 decl 钉范式）。

## Global Constraints

- **每 Task 收尾必跑双门**：`cd packages/web && npx vitest run --reporter=dot`（改 web 时）+ `cd packages/cli && npx vitest run tests/file-size-discipline.test.ts`（全仓行数棘轮——0.5.78 的教训）；改 engine/providers 的 Task 加跑 `cd packages/engine && npx vitest run`（或该包全量）。**跑 vitest 必须在对应包目录内**（`process.cwd()` 解析，从仓库根跑会全盘假红）。
- **改 engine 源码后先重建 dist** 再跑依赖它的包测试（`cd packages/engine && pnpm build`）。
- 四态纪律（.ctl 族）与令牌唯一事实源不破；styles/*.css 内 font-size px 字面值为 0（门测试强制）。
- 纯交互层改动不碰无关组件语义；§3 的提交语义变更是 spec 明确授权的例外。
- 提交信息带变更说明；涉及删除的带删除清单。
- 图标走 Icon 尺寸三档体系（16/13/11）；动效走 `--dur-*` 令牌，动效门白名单同步。

---

### Task 1: providers 空白 reasoning 归一（共享 helper 铺四出口）

**Files:**
- Create: `packages/providers/src/reasoning-blank.ts`
- Modify: `packages/providers/src/openai-engine.ts`（流式 `streamOnce` 末尾 ~524 `reasoning: reasoning ? … : undefined`、非流式 `generateOnce` ~178 `reasoning: reasoning || undefined`）
- Modify: `packages/providers/src/anthropic.ts`（两处 `reasoning !== ""` 判定，~207 与 ~536）
- Modify: `packages/providers/src/responses.ts`（~124 `reasoning !== ""` 判定）
- Test: `packages/providers/tests/reasoning-blank.test.ts`（新建）+ 各出口的既有测试随动

**Interfaces:**
- Produces: `normalizeReasoning(reasoning: string | undefined): string | undefined` —— 纯空白返回 `undefined`，否则原样返回。Task 2 的渲染门是独立层，不消费本函数。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/reasoning-blank.test.ts
import { describe, expect, it } from "vitest";
import { normalizeReasoning } from "../src/reasoning-blank.js";

describe("空白 reasoning 归一（spec §1：网关无思考轮回传的 \" \" 不是思考）", () => {
  it("纯空白（空串/单空格/换行混排）→ undefined", () => {
    expect(normalizeReasoning("")).toBeUndefined();
    expect(normalizeReasoning(" ")).toBeUndefined();
    expect(normalizeReasoning(" \n\t ")).toBeUndefined();
  });
  it("真内容原样返回（不 trim 值本身——字节稳定）", () => {
    expect(normalizeReasoning("先找文件。")).toBe("先找文件。");
    expect(normalizeReasoning(" 开头带空格的思考 ")).toBe(" 开头带空格的思考 ");
  });
  it("undefined 透传", () => {
    expect(normalizeReasoning(undefined)).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑确认失败** — `cd packages/providers && npx vitest run tests/reasoning-blank.test.ts`（模块不存在，FAIL）

- [ ] **Step 3: 实现 helper + 铺四出口**

```ts
// packages/providers/src/reasoning-blank.ts
/** 网关在无需思考的轮次会回传纯空白 reasoning_content（实测单空格 " "，
 *  workbuddy/deepseek-v4.1-flash 会话 01a25f3a 约七成条目）——它不是思考。
 *  判定用 trim，返回值不 trim（前缀缓存字节稳定：内容原样落盘）。 */
export function normalizeReasoning(reasoning: string | undefined): string | undefined {
  return reasoning !== undefined && reasoning.trim() !== "" ? reasoning : undefined;
}
```

四处出口同款改造（以 openai-engine 流式为例，其余三处同理）：

```ts
// before:  reasoning: reasoning ? reasoning : undefined,   （或 reasoning || undefined）
// after:
import { normalizeReasoning } from "./reasoning-blank.js";
          reasoning: normalizeReasoning(reasoning),
// 展开形（anthropic/responses 的条件展开）：
// before:  ...(reasoning !== "" ? { reasoning } : {}),
// after:   ...(normalizeReasoning(reasoning) !== undefined ? { reasoning: normalizeReasoning(reasoning)! } : {}),
```

注意 anthropic/responses 的两处 `reasoning !== ""` 各自改为先 `const r = normalizeReasoning(reasoning);` 再 `...(r !== undefined ? { reasoning: r } : {})`，避免双调用。

- [ ] **Step 4: 跑测试绿 + 包全量** — `npx vitest run tests/reasoning-blank.test.ts` 绿；`npx vitest run` 全量绿（既有 reasoning 测试如有钉 `" "` 透传的，随动同步并注明 spec §1）
- [ ] **Step 5: 提交** — `fix(providers): 空白 reasoning 归一——共享 helper 铺四出口（spec §1）`

---

### Task 2: web 渲染门——空白 reasoning 不渲染、不进 thinking 相位

**Files:**
- Modify: `packages/web/src/components/LiveArea.tsx`（`ReasoningBlock` ~31-67；live 面板 `hasContent` 判定 ~144）
- Modify: `packages/web/src/components/SimpleTurnStatus.tsx`（`turnPhaseOf` ~28）
- Test: `packages/web/tests/ui-reasoning-blank.test.tsx`（新建，decl/渲染钉范式参照 `tests/css-test-utils.ts` 与既有组件测试）

**Interfaces:**
- Consumes: 无（渲染门独立于 Task 1；两Task可并行）。
- Produces: `ReasoningBlock` 对空白 text 返回 `null`；`turnPhaseOf(live)` 空白 reasoning 不返回 `"thinking"`。

- [ ] **Step 1: 写失败钉测试**（三条：组件渲染 null；turnPhaseOf 归 `working`；历史 `" "` 条目治愈——用 HistoryList/AssistantReply 挂 `" "` reasoning 的既有渲染路径，断言 DOM 无 `.reasoning` 块。用 `mount`/`createRoot` 范式抄 `tests/provider-draft-probe.test.tsx` 的 harness）
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 实现**——三处 trim 门：

```tsx
// ReasoningBlock 开头（组件体首行）：
if (text.trim() === "") return null; // spec §1 渲染门：空白思考（含存量 " " 脏数据）不渲染
// turnPhaseOf：
if (live.answer !== "") return "answering";
if (live.reasoning.trim() !== "") return "thinking"; // 空白不进 thinking 相位
// LiveArea hasContent（live 面板判定）：live.reasoning !== "" → live.reasoning.trim() !== ""
```

- [ ] **Step 4: 双门验证** — `cd packages/web && npx vitest run --reporter=dot` 全绿；`cd packages/cli && npx vitest run tests/file-size-discipline.test.ts` 绿（行数净增入棘轮预算）
- [ ] **Step 5: 提交** — `fix(web): 空白 reasoning 渲染门——块不渲染/不进 thinking/无空面板（spec §1）`

---

### Task 3: 长消息气泡尾部常显动作链（展开 · 复制 · 开新线）

**Files:**
- Modify: `packages/web/src/components/ContextMenu.tsx`（`copyToClipboard` ~25-32 加返回值）
- Modify: `packages/web/src/components/HistoryList.tsx`（用户气泡 ~96-110 区域；`firstLine` 引用 ~105）
- Modify: `packages/web/src/styles/00-base.css`（`.bub-acts` 动作链样式，D 语言对偶：caption 档 text-3，hover text-1；展开态 `white-space: pre-wrap`）
- Test: `packages/web/tests/ui-bubble-actions.test.tsx`（新建）

**Interfaces:**
- Consumes: `firstLine(text)`（`log.ts`，不变）；fork 动作 `onForkTurn`（既有 prop，迁移到动作链）。
- Produces: `copyToClipboard(text): Promise<boolean>`（成功 true；Task 5+ 不消费，独立）。

- [ ] **Step 1: 写失败测试**（用真 DOM harness：长文本两行 → 「展开」在，点击后 `.bub` 含第二行文本，再点收起；「复制」点击 → notify 回执「已复制」（mock clipboard 失败路径 → ⚠️ 回执）；短消息无「展开」但有「复制/开新线」；machinery 轮（`[` 开头）无 fork——不断言三件全在）
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 实现**

```ts
// ContextMenu.tsx —— 加返回值（既有调用点 `void copyToClipboard(x)` 形态不变）：
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard === undefined) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}
```

HistoryList 用户气泡改造（JSX 骨架；`useState` 展开态、动作链常显）：

```tsx
const [open, setOpen] = useState(false);   // 组件内（HistoryItem 级）
const truncated = entry.text.includes("\n");
<div className="bub" data-open={open || undefined}>
  {truncated ? (open ? entry.text : firstLine(entry.text)) : entry.text}
</div>
<div className="bub-acts">
  {truncated ? <button type="button" className="ctl bub-act" onClick={() => setOpen(!open)}>{open ? "收起" : "展开"}</button> : null}
  <button type="button" className="ctl bub-act" onClick={async () => {
    notify((await copyToClipboard(entry.text)) ? "已复制" : "⚠️ 剪贴板不可用");
  }}>复制</button>
  {fork != null ? <button type="button" className="ctl bub-act" onClick={() => onForkTurn(forkN)} title="原文带回输入框，可改后发送">开新线</button> : null}
</div>
```

既有 ⑂ 图标钮随迁动作链后删除（JSX 里原 fork-act 钮退役，onForkTurn 语义零改动）。

- [ ] **Step 4: 双门验证 + 既有 fork/气泡测试同步**（grep `fork-act` in tests 同步）
- [ ] **Step 5: 提交**（含删除清单：fork-act 图标钮）

---

### Task 4: engine steer 语义——queue/now 档 + steerNow op + 内部调用方随迁

**Files:**
- Modify: `packages/engine/src/driver/agent-driver.ts`（submitCore busy 臂 ~3453-3490；`submit` 签名 contract ~355；新增 `steerNow` 方法；`recallSteer` ~5328 参照）
- Modify: `packages/engine/src/driver/contract.ts`（`submit` opts 加 `steer?: "queue" | "now"`；`steerNow(index: number, text: string): boolean`）
- Modify: `packages/engine/src/protocol/ops.ts`（submit envelope 字段 + 新 op `steerNow: { index: number; text: string }`）
- Modify: `packages/server/src/index.ts`（~675 `case "submit"` 透传 steer；新增 `case "steerNow"`）
- Modify: `packages/engine/src/transport/driver-port.ts` + `packages/engine/src/transport/http-sse-client.ts`（client 侧 `steerNow`）
- Test: `packages/engine/tests/steer-semantics.test.ts`（新建，假流范式抄 `tests/draft-probe.test.ts`）

**Interfaces:**
- Produces（Task 5 消费）: `client.submit(text, opts)` 的 `opts.steer?: "queue" | "now"`（缺省 queue）；`client.steerNow(index: number, text: string): Promise<boolean>`——CAS 命中触发抢占返回 true，miss 返回 false。

- [ ] **Step 1: 写失败测试**（engine 级四条）：
  1. busy-submit（不带 steer）→ 在飞假流**跑到自然结束**（不被 AbortError 砍），队列文本在 settle 后成为下一条 user 消息。
  2. busy-submit `{steer: "now"}` → 在飞流被抢占（现状语义，`stream_preempted` 审计路径照旧）。
  3. `steerNow(index, text)` 命中 → 抢占触发 + 返回 true；`steerNow(0, "错误文本")` → 返回 false、不触发抢占。
  4. 老客户端不带 steer 字段经 server → 等价 queue（协议缺省测试）。
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 实现**

```ts
// agent-driver.ts submitCore busy 臂（~3481-3488）：
// before: streamPreemptRef.current?.request();
// after（spec §3：缺省排队，显式立即）：
if (opts?.steer === "now") streamPreemptRef.current?.request();

// 新方法（与 recallSteer 同款 CAS 寻址——队列是 string[]，存储不改）：
steerNow(index: number, text: string): boolean {
  if (queueRef.current[index] !== text) return false; // 已 drain/撤销/移位
  streamPreemptRef.current?.request();
  return true;
}
```

内部调用方（/review 自动提示 ~4046、plan 执行 ~4354 与修订 ~4358、skill 替换 ~4301、@-mention 展开 ~4400/4410）**零代码改动**——它们不带 steer 即获得排队语义（spec 波及声明）；相关既有测试若钉「busy 抢占注入」的，随迁为「busy 排队、settle 后注入」并注明 spec §3。

- [ ] **Step 4: 重建 dist + 包全量** — `cd packages/engine && pnpm build && npx vitest run`；`cd packages/server && npx vitest run`（server 新 case 测试）
- [ ] **Step 5: 提交** — `feat(engine): busy 提交缺省排队——steer 档 + steerNow 按条抢占（spec §3）`

---

### Task 5: web ⏳ 排队气泡 + 立即/撤销接线

**Files:**
- Modify: `packages/web/src/protocol.ts`（薄壳透传 `steerNow`，范式照抄同文件既有 op 透传）
- Modify: `packages/web/src/components/App.tsx`（`onSteerNow` 回调 ~787 附近，与既有 `onRecallSteer` 同位；把 `queued` 传入聊天列）
- Modify: `packages/web/src/components/HistoryList.tsx`（或 ChatColumn——以 `queued` 实际消费面为准，grep `status.queued`）尾部渲染排队气泡 + 动作
- Modify: `packages/web/src/styles/00-base.css`（⏳ 气泡样式：复用 `.bub` 语言 + `data-queued` 状态角标；动作链复用 Task 3 的 `.bub-acts`）
- Test: `packages/web/tests/ui-queue-bubble.test.tsx`（新建）

**Interfaces:**
- Consumes: Task 4 的 `client.steerNow(index, text)` 与既有 `recallSteer`；`queued: readonly string[]`（DriverStatus/车道快照既有字段）。
- Produces: 排队气泡组件（HistoryList 尾部，`(index, text)` 复合 key）；「立即发送/撤销」动作 → 布尔回包驱动 UI（false → 通知「该消息已在处理/已撤销」后由快照收敛）。

- [ ] **Step 1: 写失败测试**（busy + queued 两条 → 尾部两枚 ⏳ 气泡各带「立即发送 · 撤销」；点撤销 → recallSteer 调用、气泡消失；点立即 → steerNow 调用、返回 false 时通知；老 server 类型化拒绝（mock 拒绝回包）→ 通知不静默）
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 实现**（JSX 骨架）：

```tsx
{queued.map((text, i) => (
  <div key={`${i}-${text}`} className="msg-user" data-queued>
    <div className="bub">{firstLine(text)}</div>
    <div className="bub-acts">
      <button type="button" className="ctl bub-act" onClick={() => void onSteerNow(i, text)}>立即发送</button>
      <button type="button" className="ctl bub-act" onClick={() => void onRecallSteer(i, text)}>撤销</button>
    </div>
  </div>
))}
```

App 侧 `onSteerNow`：`client.steerNow(i, text).then(ok => { if (!ok) notify("该消息已在处理或已撤销"); })`；drain 后气泡随 `queued` 快照自然消失（一帧隙容忍，spec §3.2）。

- [ ] **Step 4: 双门验证 + engine dist 已重建前提下全量绿**
- [ ] **Step 5: 提交** — `feat(web): 排队消息气泡化——立即发送/撤销长在气泡（spec §3）`

---

### Task 6: 退役本地排队与重复展示（退役统一拍板）

**Files:**
- Modify: `packages/web/src/components/SimpleMode.tsx`（~150-172 lane 路由退役——`submitRouted` 直通 `onSubmit`；busy 时提交走 Task 4 缺省排队）
- Modify: `packages/web/src/components/SimpleComposer.tsx`（lane chips ~24-127 与 parked chips ~128-135 退役）
- Modify: `packages/web/src/components/App.tsx`（`useParkedQueue` 挂接 ~769 退役；busy + 附件维持拒绝通知——驱动既有行为，补一条 web 侧兜底通知如驱动拒绝回包不可达）
- Modify: `packages/web/src/components/LiveArea.tsx`（~166-175 `.steer` 注入行退役）
- Modify: `packages/web/src/components/SimpleTurnStatus.tsx`（queue-lines ~120-127 退役）
- Test: 既有 parked/lane/queue-line 测试随迁删除 + `packages/web/tests/ui-queue-bubble.test.tsx` 补防复活钉（源码零 `useParkedQueue`/`SendLane`/`.steer` 行消费）

**Interfaces:**
- Consumes: Task 5 气泡（唯一排队展示面）。
- Produces: 排队展示面唯一化（一条消息同屏一次，0.3.81 去重裁决同向）。

- [ ] **Step 1: 先改测试**（grep `parked\|SendLane\|注入当前轮\|steer` in `packages/web/tests/` 列出随动清单；删除性同步 + 防复活钉写进 ui-queue-batch 测试）
- [ ] **Step 2: 跑确认红绿符合预期**
- [ ] **Step 3: 实现退役**（逐文件删，保持 `submit` 的 images/files 拒绝通知迁移到直通路径上——简洁面 busy + 附件的通知语义不丢）
- [ ] **Step 4: 双门验证 + 全量**
- [ ] **Step 5: 提交**（删除清单：lane chips、parked chips、useParkedQueue 挂接、LiveArea .steer 行、SimpleTurnStatus queue-lines）

---

### Task 7: sparkle 四角星 + 呼吸动画（符号与门）

**Files:**
- Create: `packages/web/src/assets/icons/sparkle.svg`（四角星单色 `currentColor`，Gemini 风格：四条凹边星形，参照 star.svg 的线宽/24 viewBox 范式）
- Modify: `packages/web/src/components/Icon.tsx` + `packages/web/src/components/icons.tsx`（`sparkle` 入表，尺寸三档 16/13/11 由类型系统强制）
- Modify: `packages/web/src/tokens.css`（`--dur-breathe` 长周期档，如 `3200ms`——动效门/时长档测试同步：`inkline-tokens.test.ts` 的 dur 档钉）
- Modify: `packages/web/src/styles/30-activity.css`（`.breathe` 呼吸动画，`.spin` 本 Task 不动——Task 8 迁完才退役）
- Test: `packages/web/tests/ui-sparkle.test.tsx`（新建）

**Interfaces:**
- Produces（Task 8 消费）: `<Icon name="sparkle" size={13|16} className="breathe" />`；CSS 类 `.breathe`。

- [ ] **Step 1: 写失败钉**（sparkle 在 Icon 名表；`.breathe` 存在于 30-activity 且 keyframes 用 transform+opacity；`--dur-breathe` 在 tokens 且两主题对偶；`prefers-reduced-motion: reduce` 下 `.breathe { animation: none }`；图标门：sparkle.svg 进 vendor-icons 清单如需）
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 实现**

```css
/* 30-activity.css —— 四角星呼吸（spec §4）：工作指示是「脉动」不是「旋转」 */
.breathe { animation: breathe var(--dur-breathe) ease-in-out infinite; transform-origin: center; }
@keyframes breathe {
  0%, 100% { opacity: .35; transform: scale(.85); }
  50%      { opacity: 1;   transform: scale(1.08); }
}
@media (prefers-reduced-motion: reduce) {
  .breathe { animation: none; opacity: .7; }
}
```

- [ ] **Step 4: 双门验证 + 动效门/时长档/图标门同步绿**
- [ ] **Step 5: 提交** — `feat(web): sparkle 四角星 + 呼吸动画——全应用工作符号地基（spec §4）`

---

### Task 8: 全 .spin 消费点迁移 + 发送钮忙碌态 + .spin 退役

**Files:**
- Modify: `packages/web/src/components/SimpleActivityCard.tsx`（~143）、`LiveArea.tsx`（~31 `Spinner()`）、`ConnectScreen.tsx`（~44）、`SessionSidebar.tsx`（~529）、`app-consts.tsx`/`app-panels.tsx`（~97 导入面）——IconSpinner+`.spin` → `<Icon name="sparkle" size={13} className="breathe" />`
- Modify: `packages/web/src/components/InputBox.tsx`（发送钮 ~867-878：忙碌态换呼吸星 + 双 aria——有输入 `aria-label="排队发送"` 可点，无输入 `aria-label="正在处理"` 纯指示不再 `.off` 死灰）
- Modify: `packages/web/src/styles/30-activity.css`（`.spin` keyframes 与 `IconSpinner` 退役）
- Test: `packages/web/tests/ui-sparkle.test.tsx` 补 `.spin`/IconSpinner 源码零消费防复活钉；既有 spinner 钉测试随动

**Interfaces:**
- Consumes: Task 7 的 sparkle/.breathe；Task 4/5 的排队语义（发送钮忙碌可点=排队）。
- Produces: 全应用唯一工作符号；`.spin` 退役。

- [ ] **Step 1: 先改测试**（grep `spin\|IconSpinner` in tests 列随动清单 + 写零消费钉）
- [ ] **Step 2: 跑确认失败**
- [ ] **Step 3: 逐消费点迁移**（每处一行换形；发送钮双态 aria 落地；`.tree-spin` 不动——树局部脉冲，spec §4 明示不纳入）
- [ ] **Step 4: 双门验证 + 全量绿**
- [ ] **Step 5: 提交**（删除清单：.spin keyframes、IconSpinner、各消费点旋转类）

---

### Task 9: 终验

- [ ] **Step 1: 跑齐门** — web 全量 + `packages/cli` 全量（不只棘轮单测——本弧改了 engine 协议）+ `packages/engine`/`packages/providers`/`packages/server` 全量 + `pnpm check` exit 0。
- [ ] **Step 2: 真机包 + 四景截图**（空白思考会话回放 / 长消息动作链 / busy 排队气泡+呼吸星 / 连接中星）——`pnpm desktop:build`，dmg 归位 `wudao-pack/0.5.79/`（版本位 15 处 +1，含仓外 companion 两位），截图存 `docs/superpowers/sdd/`（gitignore 工作区）。
- [ ] **Step 3: 终验空提交**（正文贴验收九条结果）。

## Self-Review

**1. Spec coverage**：§1 → Task 1+2（写入四出口/渲染三处门/存量治愈验收）；§2 → Task 3（常显动作链/复制 helper/短消息口径）；§3 → Task 4+5+6（queue/now+steerNow CAS/波及声明+气泡面+退役统一去重）；§4 → Task 7+8（符号+门+全消费点+发送钮双态+退役钉）；全局双门约束 → Global Constraints 与 Task 9。无缺口。
**2. Placeholder scan**：无 TBD；「以 grep 实测定位置」仅用于行号漂移防御（锚点均已给实测行号），代码骨架完整可落笔。
**3. Type consistency**：`normalizeReasoning`（Task 1 独立）、`copyToClipboard → Promise<boolean>`（Task 3）、`steer?: "queue"|"now"` 与 `steerNow(index, text): boolean|Promise<boolean>`（Task 4 定义、Task 5 消费一致）、`.breathe`/`sparkle`（Task 7 定义、Task 8 消费一致）、`(index, text)` 复合 key 贯穿 Task 5/6。
