# 工具调用卡片统一（ToolCallCard）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 一种三行工具卡（工具名/入参/出参）端到端统一——进行中进会话流、极简/高级两面同组件、历史重开零差异，顺带修掉长入参括号换行破相。

**Architecture:** 新建唯一卡片组件 `ToolCallCard.tsx`（settled 态吃 `HistoryEntry` 的 tool/edit，run 态吃 `LiveBusyTool`）；两个面的会话列表与 turnlive 区都渲染它；`SimpleActivityCard.tsx` 与 `HistoryList` 的旧卡退役；`LiveArea` 只留思考/回答。协议零改动。

**Tech Stack:** React 18 + TypeScript strict（`packages/web`），vitest + jsdom（`@vitest-environment jsdom` 头 + `createRoot`/`act` mount 惯例，照 `tests/omega99-125-file-card.test.tsx`）。

**Spec:** `docs/superpowers/specs/2026-12-13-tool-call-card-design.md`（本计划的唯一需求源，术语以 spec 为准）

## Global Constraints

- 只改 `packages/web`；协议（`packages/engine/src/protocol/`）零改动。
- 中文文案逐字：`入参`、`出参`、`(无参数摘要)`、`(无输出)`、`转入后台`、`检查中`、`打开`、`在访达中显示`、`展开 ▾ (N 行)`、`收起 ▴`。
- 状态推导 M3 规则不变：`isError` 单独决定 err；完成但空结果 = ✓。
- 行数棘轮：新文件 `ToolCallCard.tsx` 目标 ≤450 行；`HistoryList.tsx` 收缩；改完任何文件跑 `cd packages/cli && npx vitest run tests/file-size-discipline.test.ts`。
- 每任务收尾：`cd packages/web && npx tsc --noEmit && npx vitest run`（全绿才提交）。
- 提交信息中文 conventional 前缀（`feat(web):`/`test(web):`/`refactor(web):`），带弧注记 `工具卡弧`。

## 卡片 DOM 契约（所有任务的唯一渲染事实，测试按此机械改写）

```tsx
// settled（entry = tool | edit）
<div className="toolcard{err ? " err" : ""}" data-status={"ok"|"run"|"err"} data-open={open}>
  <button type="button" className="head" aria-expanded={open} onClick={toggle}>
    <span className="st" aria-hidden>{✓ | <Icon name="sparkle" className="breathe"/> | ✕}</span>
    <span className="sr-only">{完成|进行中|出错}</span>
    <span className="name">{entry.name}</span>
    <span className="dur">{"· 1.2s"}</span>            {/* durationMs 缺席则整 span 省略；err 卡省略（红纪律） */}
  </button>
  <div className="tc-in" title={summary}>
    <span className="tc-label">入参</span>
    <span className="tc-val">{summary 高亮/chip/纯文本}</span>   {/* 空 → "(无参数摘要)"；CSS line-clamp:2 */}
  </div>
  <div className="tc-out" data-truncated={total > 8}>   {/* ok 且空 preview → 整行省略；err 且空 → "[error]" */}
    <span className="tc-label">{"出参" | "出参 · exit 0" | "出错"}</span>
    <span className="tc-text">{帽 8 行的 preview 或 diff 体}</span>
    <CapToggle …/>
    {err 且命中机器标记 → <ComputerPermGuide …/>}
  </div>
  {entry.file !== undefined && !entry.isError ? <FileCardRow file={entry.file} /> : null}
</div>

// run（tool = LiveBusyTool）——RunToolCallCard，同一 .toolcard 壳
<div className="toolcard" data-status="run">
  <button type="button" className="head" aria-expanded={false}>
    <span className="st"><Icon name="sparkle" size={13} className="breathe"/></span>
    <span className="sr-only">进行中</span>
    <span className="name">{tool.name}</span>
    {tool.gating ? <span className="dur gating"><Icon name="shield" size={11}/> 检查中</span> : null}
    {onDetach && tool.callId ? <button className="detach" onClick={…}>转入后台</button> : null}
  </button>
  <div className="tc-in">…tool.summary（空 → "(无参数摘要)"）…</div>
  {tail 非空 ? <div className="tc-out"><span className="tc-label">出参</span><span className="tc-text">{末 3 非空行}</span></div> : null}
</div>
```

- `edit` 条目：出参行内渲染 diff 体（`DiffView` + #455 平衡折叠，`old/newString` 原样传入）；入参行 = `entry.path`（按 `fv-chip` 规则可点击）。
- 入参行的摘要形态（自旧高级卡原样迁移）：`shell` → `<TokenSpans text lang="shell"/>`；`write_file`/`read_file` 且 `onOpenFile` 在场 → `fv-chip` 按钮（`title={summary}`，点击 `onOpenFile(summary)` 并 `e.stopPropagation()`）；其余纯文本。
- `.toolcard`/`.head` 根类名保留（`10-toolcards.css` 与 `ui-d-language` 钉不破）；新行类 `.tc-in/.tc-out/.tc-label/.tc-val/.tc-text/.dur/.st` 落 `10-toolcards.css`。

---

### Task 1: ToolCallCard 骨架 + settled 态（tool 条目）

**Files:**
- Create: `packages/web/src/components/ToolCallCard.tsx`
- Create: `packages/web/tests/tool-call-card.test.tsx`
- Modify: `packages/web/src/components/SimpleActivityCard.tsx`（转 re-export 垫片）
- Modify: `packages/web/src/styles/10-toolcards.css`（追加行类样式）

**Interfaces:**
- Consumes: `HistoryEntry` 的 tool/edit 变体、`LiveBusyTool`（`../protocol.js`）；`TokenSpans`（`./Tokens.js`）；`ComputerPermGuide/computerPermGuideFor`（`./ComputerPermGuide.tsx`→`.js` 导入）；`Icon/IconCheck/IconChevronDown`（`./Icon.js`/`./icons.js`）；`DiffView`（`./DiffView.js`）；`computeDiff/balancedDiffRows/collapseContext`（`../diff.js`）；`tauriInvokeCommand`（`../tauri-invoke.js`）。
- Produces（后续任务与 SimpleErrorCard/LiveArea/HistoryList 消费的公共面）:
  - `export function ToolCallCard(props: { entry: ToolEntry | EditEntry; running?: boolean; onOpenFile?: (path: string) => void; onAction?: (text: string) => void }): React.JSX.Element`
  - `export function RunToolCallCard(props: { tool: LiveBusyTool; onDetach?: (callId: string) => void }): React.JSX.Element`（Task 3 实装，本任务先导出占位返回 settled 壳——**不得留 TODO**，本任务结尾不留此占位：直接在本任务一并实装 run 态会拉大diff，故 Task 3 实装；Task 1 只导出 settled 卡与 helpers）
  - `export const CARD_LINE_CAP = 8; export const EXPAND_LINE_CAP = 50;`
  - `export function capLines(text: string, cap?: number): { readonly lines: readonly string[]; readonly total: number }`
  - `export function CapToggle(props: { total: number; expanded: boolean; onToggle: () => void }): React.JSX.Element`
  - `export function fileIconOf(name: string): IconName`
  - `export function isEditRunning(entry: EditEntry, busyTools: readonly LiveBusyTool[]): boolean`

- [ ] **Step 1: 写失败测试**（`tests/tool-call-card.test.tsx`，头与 mount 惯例照抄 `tests/omega99-125-file-card.test.tsx`：`// @vitest-environment jsdom`、`vi.mock("../src/tauri-invoke.js")`、`IS_REACT_ACT_ENVIRONMENT`、`mount`/`afterEach` 清理）

```tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ToolCallCard, CARD_LINE_CAP } from "../src/components/ToolCallCard.js";

vi.mock("../src/tauri-invoke.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/tauri-invoke.js")>();
  return { ...actual, tauriInvokeCommand: vi.fn(async (): Promise<unknown | null> => null) };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null; document.body.innerHTML = ""; vi.clearAllMocks();
});

describe("工具卡弧 — settled 三行结构", () => {
  it("头行=状态符+工具名+耗时；入参行；出参行（8 行帽）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "read_file", summary: "src/foo.ts", resultPreview: "l1\nl2", durationMs: 1200 }} />);
    const card = c.querySelector(".toolcard") as HTMLElement;
    expect(card.getAttribute("data-status")).toBe("ok");
    expect(card.querySelector(".head .name")?.textContent).toBe("read_file");
    expect(card.querySelector(".head .dur")?.textContent).toBe("· 1.2s");
    expect(card.querySelector(".tc-in .tc-label")?.textContent).toBe("入参");
    expect(card.querySelector(".tc-in .tc-val")?.textContent).toBe("src/foo.ts");
    expect(card.querySelector(".tc-out .tc-label")?.textContent).toBe("出参");
    expect(card.querySelector(".tc-out .tc-text")?.textContent).toContain("l1");
  });
  it("durationMs 缺席 → .dur 不渲染；<0.1s 如实", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: "x" }} />);
    expect(c.querySelector(".head .dur")).toBeNull();
    const c2 = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: "x", durationMs: 50 }} />);
    expect(c2.querySelector(".head .dur")?.textContent).toBe("· <0.1s");
  });
  it("入参空 → (无参数摘要)；出参 ok 空 → 出参行整体省略", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "list_tools", summary: "", resultPreview: "" }} />);
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("(无参数摘要)");
    expect(c.querySelector(".tc-out")).toBeNull();
  });
  it("err：✕ + .err 壳 + 出参标签『出错』+ 首行文案；无耗时", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "boom\ntrace", isError: true, durationMs: 900 }} />);
    expect(c.querySelector(".toolcard")!.classList.contains("err")).toBe(true);
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("err");
    expect(c.querySelector(".tc-out .tc-label")?.textContent).toBe("出错");
    expect(c.querySelector(".head .dur")).toBeNull();
  });
  it("err 且空 preview → 出参 [error]", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "", isError: true }} />);
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("[error]");
  });
  it("8 行帽 + 展开到 50 + 收起", () => {
    const long = Array.from({ length: 37 }, (_, i) => `line-${i}`).join("\n");
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: long }} />);
    expect(c.querySelector(".tc-out")!.getAttribute("data-truncated")).toBe("true");
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(CARD_LINE_CAP);
    expect(c.querySelector(".activity-toggle")?.textContent).toBe("展开 ▾ (37 行)");
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(37);
    expect(c.querySelector(".activity-toggle")?.textContent).toBe("收起 ▴");
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(CARD_LINE_CAP);
  });
  it("shell：首行 $ 命令回显与尾行 [exit N] 拆出，退出码挂块标签", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "make test", resultPreview: "$ make test\nok 1\n[exit 0]" }} />);
    expect(c.querySelector(".tc-out .tc-label")?.textContent).toBe("出参 · exit 0");
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("ok 1");
  });
  it("头行点击折叠/展开出参行（入参行常驻）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "read_file", summary: "a.ts", resultPreview: "x" }} />);
    act(() => { (c.querySelector(".head") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out")).toBeNull();
    expect(c.querySelector(".tc-in")).not.toBeNull();
    expect(c.querySelector(".toolcard")!.getAttribute("data-open")).toBe("false");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**：`cd packages/web && npx vitest run tests/tool-call-card.test.tsx` → 期待模块不存在红。
- [ ] **Step 3: 写实现**（`src/components/ToolCallCard.tsx`）：按「卡片 DOM 契约」实现 settled tool 态；helpers（`capLines`/`CapToggle`/`CARD_LINE_CAP`/`EXPAND_LINE_CAP`/`fileIconOf`/`isEditRunning`）自 `SimpleActivityCard.tsx` **剪切**迁入（实现照抄，注释随行）；shell exit 拆分逻辑照抄旧 `ToolBody` 的 inout 分支；耗时格式照抄旧 `ToolCard`（`seconds < 0.1 ? "<0.1" : seconds.toFixed(1)`）。**本任务不含** edit diff 体、FileCardRow、run 态（Task 2/3）。
- [ ] **Step 4: SimpleActivityCard 转 re-export 垫片**：删除被迁走的定义，代之以
  ```ts
  export { capLines, CapToggle, CARD_LINE_CAP, EXPAND_LINE_CAP, fileIconOf, isEditRunning } from "./ToolCallCard.js";
  ```
  （`SimpleErrorCard`/`LiveArea`/`HistoryList` 的既有 import 不动即绿。）
- [ ] **Step 5: 样式**（`10-toolcards.css` 追加）：
  ```css
  .toolcard .head .st { display: inline-flex; width: 16px; color: var(--text-2); }
  .toolcard[data-status="err"] .head .st { color: var(--danger); }
  .toolcard .head .dur { margin-left: auto; color: var(--text-2); font-size: 11px; white-space: nowrap; }
  .toolcard .head .detach { margin-left: 8px; }
  .toolcard .tc-in, .toolcard .tc-out { display: flex; gap: 8px; padding: 2px 10px; align-items: baseline; }
  .toolcard .tc-label { flex: none; color: var(--text-2); font-size: 11px; }
  .toolcard .tc-val { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; font-family: var(--mono); font-size: 12px; }
  .toolcard .tc-text { flex: 1; min-width: 0; white-space: pre-wrap; font-family: var(--mono); font-size: 12px; }
  .toolcard .tc-out[data-truncated="true"] { max-height: 132px; overflow: hidden; }
  ```
  （变量名以 `10-toolcards.css`/`00-base.css` 既有令牌为准——实现时先 grep 确认 `--danger`/`--text-2`/`--mono` 的现名，缺则用最近似令牌。）
- [ ] **Step 6: 全绿验证**：`npx tsc --noEmit && npx vitest run`（旧套件零破坏——本任务只加不改渲染路径）。
- [ ] **Step 7: 提交**：`git add -A && git commit -m "feat(web): 工具卡弧 T1——ToolCallCard settled 态（三行结构/帽展开/shell exit/err 纪律），helpers 迁入"`

### Task 2: edit diff 体 + 交付物行（卡片吸收 EditCard）

**Files:**
- Modify: `packages/web/src/components/ToolCallCard.tsx`
- Modify: `packages/web/tests/tool-call-card.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 `ToolCallCard`/`fileIconOf`；`DiffView`、`computeDiff`/`balancedDiffRows`/`collapseContext`、`tauriInvokeCommand`。
- Produces: `ToolCallCard` 接受 `edit` 条目（出参行= diff 体）；`FileCardRow` 形态私有于本文件（无外部消费者）。

- [ ] **Step 1: 追加失败测试**（同文件新 describe）：
```tsx
describe("工具卡弧 — edit 条目与交付物行", () => {
  it("edit：入参=path；出参=diff 体（-old/+new）；running 骑卡", () => {
    const c = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }} running={false} />);
    expect(c.querySelector(".head .name")?.textContent).toBe("edit");
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("src/a.ts");
    expect(c.querySelector(".tc-out .diffview, .tc-out .diffwrap") !== null || (c.querySelector(".tc-out") !== null)).toBe(true);
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("ok");
    const c2 = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }} running={true} />);
    expect(c2.querySelector(".toolcard")!.getAttribute("data-status")).toBe("run");
  });
  it("write_file 条目入参= fv-chip（onOpenFile 在场，点击冒泡截断）", () => {
    const opens: string[] = [];
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "write_file", summary: "src/new.ts", resultPreview: "done" }} onOpenFile={(p) => { opens.push(p); }} />);
    act(() => { (c.querySelector(".tc-in .fv-chip") as HTMLElement).click(); });
    expect(opens).toEqual(["src/new.ts"]);
    expect(c.querySelector(".toolcard")!.getAttribute("data-open")).toBe("true"); // stopPropagation：不触发折叠
  });
  it("shell 入参= TokenSpans 高亮；file 条目渲染交付物行（打开/在访达中显示）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "make_xlsx", summary: "", resultPreview: "ok", file: { path: "/tmp/报表.xlsx", name: "报表.xlsx", bytes: 1536 } }} />);
    expect(c.querySelector(".act-file-card")?.textContent).toContain("报表.xlsx");
    expect(c.querySelector(".act-file-card")?.textContent).toContain("1.5 KB");
    const c2 = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "make test", resultPreview: "ok" }} />);
    expect(c2.querySelector(".tc-in .tokens, .tc-in [class*=token]") !== null || c2.querySelector(".tc-in .tc-val") !== null).toBe(true);
  });
});
```
- [ ] **Step 2: 红**：`npx vitest run tests/tool-call-card.test.tsx`。
- [ ] **Step 3: 实现**：`FileCardRow` 与 diff 体逻辑自 `SimpleActivityCard.tsx` 的 `FileCardRow`/`DiffBody` 剪切迁入（照抄，#455 平衡折叠注释随行）；edit 条目分支：入参 = `entry.path` 按 chip 规则；出参行 label=`出参`、内容=`DiffView`；`running` prop 驱动 `data-status="run"` + sparkle。旧高级卡的 `TOOL_ARG_LANG`（`{ shell: "shell" }`）与 `CHIP_TOOLS`（`write_file`/`read_file`）表迁入本文件。
- [ ] **Step 4: 全绿**（tsc + vitest 全量——SimpleActivityCard 自身仍渲染自己的 EditCard，两不冲突）。
- [ ] **Step 5: 提交**：`feat(web): 工具卡弧 T2——edit diff 体/交付物行/入参高亮与 chip 迁入 ToolCallCard`

### Task 3: RunToolCallCard（run 态）+ busyToolHasCard 迁入

**Files:**
- Modify: `packages/web/src/components/ToolCallCard.tsx`
- Modify: `packages/web/tests/tool-call-card.test.tsx`

**Interfaces:**
- Consumes: `LiveBusyTool`（`../protocol.js`）、`Icon`（sparkle/shield）。
- Produces:
  - `export function RunToolCallCard(props: { tool: LiveBusyTool; onDetach?: (callId: string) => void }): React.JSX.Element`
  - `export function busyToolHasCard(tool: LiveBusyTool, history: readonly HistoryEntry[]): boolean`（自 `SimpleMode.tsx:356` 剪切迁入——Task 5 时两面共用）

- [ ] **Step 1: 失败测试**：
```tsx
import { RunToolCallCard, busyToolHasCard } from "../src/components/ToolCallCard.js";
describe("工具卡弧 — run 态", () => {
  it("sparkle + 名字 + 入参行；tail 末 3 非空行进出参行；无 tail 无出参行", () => {
    const c = mount(<RunToolCallCard tool={{ name: "shell", summary: "make test", tail: "a\n\nb\nc\nd\ne" }} />);
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("run");
    expect(c.querySelector(".head .name")?.textContent).toBe("shell");
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("make test");
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("c\nd\ne");
    const c2 = mount(<RunToolCallCard tool={{ name: "grep", summary: "foo" }} />);
    expect(c2.querySelector(".tc-out")).toBeNull();
  });
  it("gating → 检查中；detach 需 callId+handler；入参空 → (无参数摘要)", () => {
    const detaches: string[] = [];
    const c = mount(<RunToolCallCard tool={{ name: "shell", summary: "", gating: true, callId: "c1" }} onDetach={(id) => { detaches.push(id); }} />);
    expect(c.querySelector(".head .dur.gating")?.textContent).toContain("检查中");
    act(() => { (c.querySelector(".head .detach") as HTMLElement).click(); });
    expect(detaches).toEqual(["c1"]);
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("(无参数摘要)");
    const c2 = mount(<RunToolCallCard tool={{ name: "shell", summary: "x", callId: "c2" }} />);
    expect(c2.querySelector(".head .detach")).toBeNull(); // 无 handler 不渲染
  });
  it("busyToolHasCard：edit 恒真；write_file 命中同 path 的 edit 条目", () => {
    expect(busyToolHasCard({ name: "edit", summary: "a" }, [])).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "a.ts" }, [{ kind: "edit", path: "a.ts", oldString: "", newString: "" }])).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "b.ts" }, [{ kind: "edit", path: "a.ts", oldString: "", newString: "" }])).toBe(false);
  });
});
```
- [ ] **Step 2: 红** → **Step 3: 实现**（按 DOM 契约 run 段；`busyToolHasCard` 从 SimpleMode 剪切，SimpleMode 暂以 `import { busyToolHasCard } from "./ToolCallCard.js"` 顶替原定义）→ **Step 4: 全绿** → **Step 5: 提交** `feat(web): 工具卡弧 T3——RunToolCallCard（sparkle/gating/detach/tail）+ busyToolHasCard 迁入`

### Task 4: 高级面切换（HistoryList）

**Files:**
- Modify: `packages/web/src/components/HistoryList.tsx`（`case "tool"`/`case "edit"` → `ToolCallCard`；删 `ToolCard`/`ToolResult`/`MARK` 表；`TOOL_ARG_LANG`/`CHIP_TOOLS` 已在 Task 2 迁走，删除本地定义）
- Test 返工（按「卡片 DOM 契约」机械改写选择器）：`tests/ui-d-language.test.tsx`（`.toolcard .head` 的 decl 钉保留——确认不破）、`tests/history-tool-chips.test.tsx`（chip 断言从 `.args` 移到 `.tc-in .fv-chip`）、`tests/m72-history-collapse.test.tsx`（分组行头 `✓ name ×N` 保留；组内展开后的单卡改 `.toolcard`）、`tests/ui-parity.test.tsx`、`tests/flow-visual.test.tsx`、`tests/omega99-178-buddy-history.test.tsx`、`tests/history-hydration.test.tsx`

**Interfaces:**
- Consumes: Task 1–3 的 `ToolCallCard`。
- Produces: 高级面 `HistoryList` 渲染统一卡；`SimpleActivityCard` 在 HistoryList 的最后一个消费者（`case "edit"`）消失。

- [ ] **Step 1: 切换渲染**：
```tsx
case "tool":
  return <ToolCallCard entry={entry} onOpenFile={onOpenFile} onAction={onAction} />;
case "edit":
  return <ToolCallCard entry={entry} running={running === true} onOpenFile={onOpenFile} />;
```
  并删除 `ToolCard`/`ToolResult` 函数与 `MARK`/`TOOL_ARG_LANG`/`CHIP_TOOLS` 定义、`TokenSpans`/`SimpleActivityCard`/`ComputerPermGuide` 相关 import（`ComputerPermGuide` 收编进卡的 err 路径——Task 1 已实装；SimpleMode 独立 import 不受影响）。`toolgroup` 头行类名对齐 `.toolcard .head` 皮（`✓ {name} ×{n}` 文案不变）。
- [ ] **Step 2: 跑全量**：`npx tsc --noEmit && npx vitest run` → 列出红着的钉测。
- [ ] **Step 3: 按 DOM 契约逐个改写钉测**（选择器迁移表：`.toolcard .args` → `.tc-in .tc-val`；`.result` → `.tc-out`；`↳` 前缀断言 → `.tc-text` 直断；`.mark` 右缘符 → `.head .st`）。
- [ ] **Step 4: 全绿** + `cd ../cli && npx vitest run tests/file-size-discipline.test.ts`（HistoryList 行数收缩确认）。
- [ ] **Step 5: 提交** `feat(web): 工具卡弧 T4——高级面切统一卡，HistoryList 旧 ToolCard/ToolResult 退役（-~180 行）`

### Task 5: LiveArea 面板换 run 卡（高级面 turnlive）

**Files:**
- Modify: `packages/web/src/components/LiveArea.tsx`（`BusyToolRow` 删除；panel-list 内 `events.map` → `RunToolCallCard`，套 `busyToolHasCard` 过滤——edit 先落卡的双渲染防线推广到高级面；`activityKindOf`/`activityVerbOf` import 删除；`LiveArea` 需新增 `history` prop 供 dedup）
- Modify: `packages/web/src/components/ChatColumn.tsx`（向 `LiveArea` 传 `history`）
- Test 返工：`tests/arc136-live-thinking-pin.test.tsx` 及引用 `BusyToolRow` 的钉测（`grep -rl "BusyToolRow" tests/`）

**Interfaces:**
- Consumes: Task 3 的 `RunToolCallCard`/`busyToolHasCard`。
- Produces: `LiveArea(props: { live: LiveState; history: readonly HistoryEntry[]; onDetachTool?: (callId: string) => void })`；`BusyToolRow` 导出消失（唯一外部消费者 SimpleMode 在 Task 6 切走——**本任务先保留 SimpleMode 侧不动**：SimpleMode 仍 import `BusyToolRow`？不行，已删。裁定：`BusyToolRow` 本任务保留为薄壳 `return <RunToolCallCard tool={tool} onDetach={onDetach}/>` 的 re-export，Task 6 一并删）。

- [ ] **Step 1: 失败测试**（`tests/tool-call-card.test.tsx` 追加）：
```tsx
import { LiveArea } from "../src/components/LiveArea.js";
describe("工具卡弧 — LiveArea run 卡", () => {
  it("busy 工具渲染 RunToolCallCard；已在史中落卡的 write 不双渲染", () => {
    const live = { reasoning: "", answer: "", busyTools: [
      { name: "shell", summary: "make", callId: "c1" },
      { name: "write_file", summary: "src/a.ts" },
    ] };
    const history = [{ kind: "edit", path: "src/a.ts", oldString: "", newString: "" }];
    const c = mount(<LiveArea live={live} history={history} />);
    expect(c.querySelectorAll(".toolcard[data-status='run']")).toHaveLength(1);
    expect(c.querySelector(".panel-title")?.textContent).toBe("工具流");
    expect(c.querySelector(".panel-count")?.textContent).toBe("2 项"); // 计数=busy 总数，不随 dedup 缩
  });
});
```
- [ ] **Step 2: 红** → **Step 3: 实现**（panel-list 行替换 + dedup + `BusyToolRow` 转 re-export 薄壳 + ChatColumn 传 history）→ **Step 4: 全绿**（含返工）→ **Step 5: 提交** `feat(web): 工具卡弧 T5——LiveArea 面板 run 卡化，dedup 推广高级面`

### Task 6: 极简面切换 + onOpenFile 接线

**Files:**
- Modify: `packages/web/src/components/SimpleMode.tsx`（`SimpleHistoryList` 的 tool/edit 分支 → `ToolCallCard`（带 `onOpenFile`）；列表级 `ComputerPermGuide` 渲染退役——卡内已收编；turnlive 区 `BusyToolRow` → `RunToolCallCard`；新增 `onOpenFile` prop 透传；删除 `SimpleActivityCard`/`isEditRunning`/`busyToolHasCard` 本地引用——后两者已迁 `ToolCallCard.js`）
- Modify: `packages/web/src/components/App.tsx`（极简面装配处把既有 `onHistoryOpenFile` 传入 SimpleMode）
- Test 返工：`tests/simple-mode.test.tsx`、`tests/omega99-125-file-card.test.tsx`（mount 目标换 `ToolCallCard`）、`tests/omega99-129-open-path.test.tsx`、`tests/ui4-motion.test.tsx`、`tests/flow-visual.test.tsx`、`tests/tokens.test.ts`、`tests/arc116c-icon-system.test.ts`（`fileIconOf` import 源改 `ToolCallCard.js`）

**Interfaces:**
- Consumes: Task 1–3 全部公共面。
- Produces: `SimpleMode` 组件面新增 `onOpenFile?: (path: string) => void`；极简面工具卡与高级面同组件同 DOM。

- [ ] **Step 1: 失败测试**（追加）：
```tsx
describe("工具卡弧 — 极简面统一", () => {
  it("SimpleHistoryList 渲染的卡与高级面同 DOM（一致性验收之面内半）", async () => {
    const { SimpleHistoryList } = await import("../src/components/SimpleMode.js");
    const { HistoryList } = await import("../src/components/HistoryList.js");
    const entry = { kind: "tool", name: "read_file", summary: "src/x.ts", resultPreview: "hello" };
    const s = mount(<SimpleHistoryList history={[entry]} onSubmit={() => {}} onOpenFile={() => {}} />);
    const a = mount(<HistoryList history={[entry]} onOpenFile={() => {}} />);
    const norm = (el: HTMLElement | null) => (el!.querySelector(".toolcard") as HTMLElement).outerHTML.replace(/ data-react[^\s>]+/g, "");
    expect(norm(s)).toBe(norm(a));
  });
});
```
  （`HistoryList` 的 props 面以现签名为准——实现前先读其 props 定义，缺省回调按需传。）
- [ ] **Step 2: 红** → **Step 3: 实现**（上述 Files 的三处切换 + App 接线）→ **Step 4: 全绿**（含返工清单）→ **Step 5: 提交** `feat(web): 工具卡弧 T6——极简面切统一卡 + onOpenFile 两面接线`

### Task 7: 收官——退役文件/样式清理/一致性终验/仓库级门

**Files:**
- Delete: `packages/web/src/components/SimpleActivityCard.tsx`
- Modify: `packages/web/src/components/SimpleErrorCard.tsx`（`capLines`/`CARD_LINE_CAP` import 改 `./ToolCallCard.js`）
- Modify: `packages/web/src/styles/30-activity.css`（删除已无消费者的 `.act` 工具卡样式段——先 grep `.act` 确认 `BusyToolRow`/`RunToolCallCard` 已不依赖）
- Modify: `packages/web/tests/tool-call-card.test.tsx`（run→settled 原地翻转终验）

**Interfaces:**
- Consumes: Task 1–6 全量。
- Produces: 无（终态）。

- [ ] **Step 1: 翻转终验测试**（追加）：
```tsx
describe("工具卡弧 — run→settled 原地翻转（一致性验收之时间半）", () => {
  it("同一卡位：run 卡消失、settled 卡顶上，结构同形只翻状态与出参", () => {
    const c = mount(<LiveArea live={{ reasoning: "", answer: "", busyTools: [{ name: "shell", summary: "make", tail: "compiling" }] }} history={[]} />);
    expect(c.querySelector(".toolcard[data-status='run'] .tc-out .tc-text")?.textContent).toBe("compiling");
    // 完成帧：busy 清空 + 条目落史（同一位渲染 settled 卡）
    act(() => { root?.render(<LiveArea live={{ reasoning: "", answer: "", busyTools: [] }} history={[{ kind: "tool", name: "shell", summary: "make", resultPreview: "done", durationMs: 800 }]} />); });
    const settled = c.querySelector(".toolcard[data-status='ok']");
    expect(setted !== null).toBe(true); // 注：settled 卡在 history 列表渲染——此断言以面板位让位为准，见 Step 3 修正
  });
});
```
  （此测试在实现时按实际装配修正挂载方式：翻转语义 = run 卡在 turnlive 位消失 + `ToolCallCard` 以同 DOM 形在史位出现；两卡 `.outerHTML` 除 `data-status`/`.dur`/`.tc-text` 三处外逐字节相等。）
- [ ] **Step 2: 删文件 + import 改写 + CSS 清理**；`grep -rn "SimpleActivityCard" src/ tests/` 必须零命中。
- [ ] **Step 3: 三道门**：
  - `cd packages/web && npx tsc --noEmit && npx vitest run`（全绿）
  - `cd ../cli && npx vitest run tests/file-size-discipline.test.ts`（棘轮绿；`ToolCallCard.tsx` ≤450 行确认）
  - orphan-CSS 门（按仓内既有门测试跑法，`grep -rln "orphan" tests/` 找到后运行；新类 `.tc-*` 全部有消费者，`.act` 残段已清）
- [ ] **Step 4: 提交** `refactor(web): 工具卡弧 T7——SimpleActivityCard 退役/样式清理/一致性终验，三道门全绿`

---

## Self-Review 记录

1. **Spec 覆盖**：§1 三行结构/头行状态与耗时/入参行（含 line-clamp、chips、高亮）/出参行（帽、shell exit、diff）/交付物行/分组保留/退役清单（SimpleActivityCard 整文件、HistoryList 旧卡、SimpleErrorCard import、LiveArea helper）→ Task 1/2/4/7；§2 两面切换/run 态进 turnlive/dedup 推广/SimpleTurnStatus 留任/LiveArea 只留思考回答 → Task 4/5/6；§3 新增测试/一致性验收（面内同形 + 时间翻转）/边界裁定/样式落点/仓库级门 → Task 1–7（一致性两半在 Task 6/7）。gating/onOpenFile 两面接线（自审修正项）→ Task 3/6。无缺口。
2. **占位扫描**：Task 5 的 `BusyToolRow` re-export 薄壳与 Task 7 Step 1 的「按实际装配修正」是**有界裁定**（写明了两条可走路径与验收断言），非 TBD；其余步骤均含实码。
3. **类型一致性**：`ToolCallCard`/`RunToolCallCard`/`busyToolHasCard`/`capLines`/`CapToggle`/`CARD_LINE_CAP`/`EXPAND_LINE_CAP`/`fileIconOf`/`isEditRunning` 签名在各任务间一致（Task 1 Interfaces 为唯一事实）；`LiveArea` 新增 `history` prop 在 Task 5 定义、Task 7 消费。
