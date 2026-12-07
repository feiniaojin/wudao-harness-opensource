# 工作区解耦 + 桌面窗口 UX — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修好三处 Tauri invoke 脆弱点；工作区切换与会话解耦（panelRoot 立即 / agent 根确认+排队）；顶栏双击最大化。

**Architecture:** web 一个共享 `tauriInvoke` 三层解析器替换全部 `__TAURI__` 直连；server/driver 双根状态（`panelRoot` 只管文件面板 op；agent 工作根=driver 的工具边界/监视/hooks 根，经 `agentRootSwitch` 空闲立即、busy 排队到 run settle，`<workspace_changed>` 注记走 metaNotes 通道、绝不改系统提示）；顶栏拖拽区 dblclick → `plugin:window|toggle_maximize`。

**Tech Stack:** TypeScript/ESM strict、React web、vitest、Tauri v2（withGlobalTauri + capabilities）。

**Spec:** `docs/superpowers/specs/2026-08-21-workspace-window-ux-design.md`（权威；本计划与其冲突时以 spec 为准并回报）。

## Global Constraints

- 颜色只用 tokens.css 的 `var(--*)`；图标沿用现有 SVG 集（currentColor/1.75/24）。
- 中文文案跟随「⚠️ 运行中无法 X（任务进行中）」家族（P1 统一后）。
- **M24 缓存不变量**：任何改动不得中途改写系统提示字节；agent 根切换的模型感知只走 metaNotes 的 `<workspace_changed path="…">` 注记。
- 会话 JSONL 永锚进程启动目录；append-only 不变。
- 每任务收尾跑所属包测试；批次收尾跑 `pnpm -r build && pnpm -r test`。**绝不 `git add -A`**。
- Worktree 纪律：只在指定 worktree 提交；完成后主检出 `git status` 必须无跟踪文件改动。

---

## Batch A — tauriInvoke 三层解析器（独立热修，先行单独并）

### Task A1: `tauri-invoke.ts` 模块

**Files:**
- Create: `packages/web/src/tauri-invoke.ts`
- Test: `packages/web/tests/tauri-invoke.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type TauriInvoke = (cmd: string, args?: unknown) => Promise<unknown>;
  /** 三层解析：__TAURI_INTERNALS__.invoke → __TAURI__.core.invoke → undefined。 */
  export function resolveTauriInvoke(): TauriInvoke | undefined;
  /** 目录选择（原生框）；非 Tauri 环境 → null（调用方走浏览器回退）。 */
  export async function tauriPickDirectory(): Promise<string | null>;
  /** 完成通知；非 Tauri → false。 */
  export async function tauriNotify(title: string): Promise<boolean>;
  /** 拖拽启动兜底；非 Tauri → false。 */
  export async function tauriStartDrag(): Promise<boolean>;
  ```

- [ ] **Step 1: 写失败测试**（jsdom；`beforeEach` 清 `window.__TAURI_INTERNALS__`/`__TAURI__`）

```ts
import { describe, it, expect, beforeEach, vi } from "vitest";
import { resolveTauriInvoke, tauriPickDirectory, tauriNotify, tauriStartDrag } from "../src/tauri-invoke.js";

type W = typeof window & { __TAURI_INTERNALS__?: { invoke?: unknown }; __TAURI__?: { core?: { invoke?: unknown } } };
const w = window as W;

describe("tauri-invoke 三层解析", () => {
  beforeEach(() => { delete w.__TAURI_INTERNALS__; delete w.__TAURI__; });

  it("首选 __TAURI_INTERNALS__.invoke", () => {
    const internals = vi.fn(async (cmd: string) => `internals:${cmd}`);
    const bundle = vi.fn(async (cmd: string) => `bundle:${cmd}`);
    w.__TAURI_INTERNALS__ = { invoke: internals }; w.__TAURI__ = { core: { invoke: bundle } };
    expect(resolveTauriInvoke()!("x")).resolves.toBe("internals:x");
    expect(bundle).not.toHaveBeenCalled();
  });
  it("次选 __TAURI__.core.invoke（无 internals 时）", () => {
    const bundle = vi.fn(async () => "b");
    w.__TAURI__ = { core: { invoke: bundle } };
    expect(resolveTauriInvoke()!("x")).resolves.toBe("b");
  });
  it("两者皆无 → undefined（调用方走浏览器回退）", () => {
    expect(resolveTauriInvoke()).toBeUndefined();
  });
  it("tauriPickDirectory 走 plugin:dialog|open + directory:true；取消(null/空串/数组)归一为 null", async () => {
    w.__TAURI_INTERNALS__ = { invoke: vi.fn(async (_c: string, a: unknown) => (a as { options: { directory: boolean } }).options.directory ? "/picked/dir" : "") };
    expect(await tauriPickDirectory()).toBe("/picked/dir");
    w.__TAURI_INTERNALS__ = { invoke: vi.fn(async () => null) };
    expect(await tauriPickDirectory()).toBeNull();
  });
  it("tauriNotify / tauriStartDrag 的命令与参数形状；无桥 → false", async () => {
    const invoke = vi.fn(async () => undefined);
    w.__TAURI_INTERNALS__ = { invoke };
    await tauriNotify("t"); await tauriStartDrag();
    expect(invoke).toHaveBeenCalledWith("plugin:notification|notify", { options: { title: "t" } });
    expect(invoke).toHaveBeenCalledWith("plugin:window|start_dragging");
    delete w.__TAURI_INTERNALS__;
    expect(await tauriNotify("t")).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**（模块不存在）：`cd packages/web && npx vitest run tests/tauri-invoke.test.ts`
- [ ] **Step 3: 实现**（`packages/web/src/tauri-invoke.ts`）——解析顺序、参数形状照测试；`tauriPickDirectory` 对返回值做 `Array.isArray(r) ? (typeof r[0]==="string" ? r[0] : null) : typeof r==="string" && r!=="" ? r : null` 归一；`tauriStartDrag` 无参数调用。
- [ ] **Step 4: 测试绿后提交**：`git add packages/web/src/tauri-invoke.ts packages/web/tests/tauri-invoke.test.ts && git commit -m "feat(web): tauri-invoke 三层解析器（__TAURI_INTERNALS__ 优先）"`

### Task A2: 三处调用点切换

**Files:**
- Modify: `packages/web/src/components/App.tsx`（`tauriNotifyFinish` ~:524-536；拖拽回退 ~:1692-1704；`onOpenOtherWorkspace` ~:1417-1441）
- Test: 既有 `tests/finish-notify*.test.tsx`、`components.test.tsx`（拖拽相关断言）重钉

**Interfaces:**
- Consumes: Task A1 的四个导出。

- [ ] **Step 1: 重钉受影响测试**——把 mock 从 `__TAURI__.core.invoke`/`__TAURI__.notification` 改为 `__TAURI_INTERNALS__.invoke`；新增断言：无 internals 时三调用点各自走回退（通知→标题闪烁；拖拽→false；选目录→浏览器提示文案）。
- [ ] **Step 2: 跑测试确认失败**（旧实现读旧全局）。
- [ ] **Step 3: 替换三处**：
  - `tauriNotifyFinish`：`tauriNotify(FINISH_TITLE)` 返回 true→完成；false→标题闪烁（现行为）。
  - 拖拽回退（`onMouseDown` 内）：`void tauriStartDrag();`（原先读 `__TAURI__.window.getCurrentWindow()`——死代码，删除并留一行注释指认 spec A）。
  - `onOpenOtherWorkspace`：`const path = await tauriPickDirectory(); if (path === null) return;` 后接 `requestWorkspaceSwitch(path)`（本任务先保持旧 switchWorkspace 调用；Batch B Task B3 换为 `panelRootSet`）。
- [ ] **Step 4: `npx vitest run`（web 全套）绿 + `npx tsc --noEmit`**。
- [ ] **Step 5: 提交**：`fix(web): 三处 __TAURI__ 直连切换到共享 tauriInvoke——目录选择/完成通知/拖拽兜底（拖拽兜底此前为死代码）`
- [ ] **Step 6: Batch A 收口**——`pnpm -r build && pnpm -r test` 绿；按 SDD 流程审查后并入 main；**桌面包暂不重打**（等 Batch B/C 一起）。

---

## Batch B — 双根工作区模型

### Task B1: driver `panelRoot` 状态与 `panelRootSet` op

**Files:**
- Modify: `packages/cli/src/driver/agent-driver.ts`（fileTree/fileRead 的根解析 ~:3350、`:510/:566` 的 `resolveWorkspacePath(workspaceRoot,…)`；driver options ~:319）
- Modify: `packages/cli/src/driver/settings-ops.ts`（op 挂载；参考 `recentWorkspaces`/`switchWorkspace` 的模式）
- Modify: `packages/server/src/index.ts`（UiDriverPort 类型 + 路由 case；参考 :506 `fileTree` case）
- Modify: `packages/web/src/protocol.ts`（op 类型与 client 方法镜像）
- Test: `packages/cli/tests/panel-root.test.ts`（新）、server op 测试沿用现有文件

**Interfaces:**
- Produces:
  ```ts
  // UiDriverPort 新增
  panelRootSet(path: string): Promise<{ root: string }>;
  agentRootStatus(): Promise<{ panelRoot: string; agentRoot: string; aligned: boolean }>;
  ```
  driver 内部：`let panelRoot = workspaceRoot ?? process.cwd()`；`fileTree`/`fileRead` 一律 `resolveWorkspacePath(panelRoot, path)`。
- `panelRootSet` 语义：`stat(path)` 必须「存在且目录」否则 throw typed error；成功 → 更新 `panelRoot`、调 `recentWorkspaces(path)` 记录、emit 状态。

- [ ] **Step 1: 失败测试**——`panelRootSet("/tmp/a")` 后 `driver.fileTree("")` 列出 `/tmp/a` 内容、`fileRead("../escape")` 仍拒（逃逸以 panelRoot 为基准）；`panelRootSet("/nonexistent")` 抛；recents 记录一条；`agentRootStatus()` 初始 `aligned:true`、set 后 `aligned:false` 且 `agentRoot` 不变。
- [ ] **Step 2: 确认失败 → Step 3: 实现**（driver 状态 + settings-ops + server case + protocol 镜像）。
- [ ] **Step 4: cli+server 测试绿 → Step 5: 提交** `feat(cli+server): panelRoot——文件面板根与会话/agent 根解耦，panelRootSet op`
- [ ] **Step 6: web 树组件接线**——`FileTree` 的 `workspaceRoot` prop 改由 `panelRootSet` 回执/状态驱动；顶部切换器名跟随。web 测试：选目录 → `panelRootSet` op 上线、树以新根渲染。提交 `feat(web): 文件面板根随 panelRootSet 即时切换`。

### Task B2: `agentRootSwitch`（空闲立即 / busy 排队到 settle）+ `<workspace_changed>` 注记

**Files:**
- Modify: `packages/cli/src/driver/agent-driver.ts`（options `workspaceRoot` 的消费点：内置文件工具边界（grep `workspaceRoot` 全部消费点）、`run_command` cwd、FileChanged 监视（`fileChangeTargets` 编译处）、settle 缝隙（follow-up 队列 drain ~:1621）；metaNotes 注记）
- Modify: `packages/cli/src/index.ts`（`hookWorkspaceRoot` 盒 ~:259 在切换生效时同步更新）
- Modify: `packages/server/PROTOCOL.md`（新 op 行 + `switchWorkspace` 标记 deprecated）
- Test: `packages/cli/tests/agent-root-switch.test.ts`（新）

**Interfaces:**
- Produces:
  ```ts
  // UiDriverPort 新增
  agentRootSwitch(path: string): Promise<{ applied: boolean; queued: boolean }>;
  ```
  生效内容（一次性整体迁移）：driver 的可切换工作根（文件工具边界 + `run_command` cwd + FileChanged 重编译 + `hookWorkspaceRoot.current`）= path；随后 `appendHistory({kind:"notice", text:"agent 工作目录已切换 → <basename>"})` 并向 `metaNotes` 推一条 `<workspace_changed path="…">`（下一轮首次模型调用注入；**系统提示字节不变**）。

- [ ] **Step 1: 失败测试**（五个场景）：
  1. 空闲切换 → 立即 applied；`write_file` 对新根相对路径放行、对旧根相对路径拒绝（边界矩阵）。
  2. busy 中切换 → `{queued:true}`；当前 run 内 `write_file` 旧根照旧；run settle 后新根生效 + notice + 注记。
  3. `<workspace_changed>` 注记出现在下一轮首调的 ModelInput；**系统提示字符串与切换前逐字节相等**（缓存断言）。
  4. `run_command` 的 cwd 在切换后 = 新根（用 echo $PWD 类确定性命令断言）。
  5. `hookWorkspaceRoot.current` 跟随（构造 driver 时传盒，切换后断言）。
- [ ] **Step 2: 确认失败 → Step 3: 实现**（driver 内 `agentWorkspaceRoot` 变量 + `applyAgentRoot(path)` 函数；settle 缝隙若 `pendingAgentRoot` 非空则先应用再跑 follow-up；busy 判定复用现有 `busy`）。
- [ ] **Step 4: cli 测试绿 → Step 5: 提交** `feat(cli): agentRootSwitch——agent 工作根经确认切换，busy 排队到 settle，workspace_changed 注记不改系统提示`

### Task B3: web 确认动作卡 + 旧流程下线

**Files:**
- Modify: `packages/web/src/components/App.tsx`（`requestWorkspaceSwitch` ~:1390 区域改为 `client.panelRootSet`；卡片挂载位=permission-ask 同槽（`inputHidden` 组合处）；`onOpenOtherWorkspace` 改调 `panelRootSet`）
- Create: `packages/web/src/components/AgentRootCard.tsx`
- Modify: `packages/web/src/protocol.ts`（`agentRootSwitch` client 方法）
- Test: `packages/web/tests/agent-root-card.test.tsx`（新）

**Interfaces:**
- Consumes: B1/B2 的三个 op。
- 卡片行为（spec B·Web 交互流）：panelRootSet 成功后挂卡；「切换 agent 目录」**始终可点**——空闲调 `agentRootSwitch` 回 `{applied:true}` 落 notice 消卡；busy 回 `{queued:true}` 卡转「将在当前任务结束后切换」态（status busy→idle 时经 `agentRootStatus` 对齐刷新后消卡+notice）；「保持现状」落 notice 消卡。旧 `switchWorkspace` 调用与 `window.location` 跳转全部移除。

- [ ] **Step 1: 失败测试**——选目录 → `panelRootSet` op + 卡片出现（两根 basename 文案）；点切换（空闲）→ `agentRootSwitch` op + notice + 卡消；busy 时点 → 排队态文案 + settle 后消卡；保持现状 → notice；**无任何 `switchWorkspace` op**。
- [ ] **Step 2-5: 实现 → 绿 → 提交** `feat(web): agent 根确认动作卡；目录切换不再换会话（switchWorkspace 下线）`

### Task B4: det-51 边界 eval

**Files:**
- Create: `packages/evals/src/suites/det-51-workspace-roots.ts`
- Modify: `packages/evals/src/suites/deterministic.ts`（注册）、`packages/evals/tests/suites.test.ts`（计数 49→50）
- Test: 上述计数断言

- [ ] **Step 1: 写 eval**（照 det-53 的 EvalDefinition 形态）：panelRootSet 后 fileTree 新根解析+逃逸拒绝；agent 根未切换时 `write_file` 对新根路径**拒绝**、`agentRootSwitch` 后放行；busy 排队到 settle 生效；`<workspace_changed>` 注记注入且系统提示逐字节不变。
- [ ] **Step 2: 跑 `pnpm --filter @wudao-org/evals test` 到绿 → Step 3: 提交** `feat(evals): det-51 双根边界矩阵 + 缓存断言`
- [ ] **Step 4: Batch B 收口**——`pnpm -r build && pnpm -r test` 全绿；SDD 审查后并 main。

---

## Batch C — 顶栏双击最大化

### Task C1: capability + dblclick

**Files:**
- Modify: `apps/desktop/src-tauri/capabilities/main.json`（权限数组加 `"core:window:allow-toggle-maximize"`）
- Modify: `packages/web/src/tauri-invoke.ts`（新增 `tauriToggleMaximize(): Promise<boolean>` → `invoke("plugin:window|toggle_maximize", { label: "main" })`）
- Modify: `packages/web/src/components/App.tsx`（顶栏拖拽区元素加 `onDoubleClick={() => void tauriToggleMaximize()}`）
- Test: `packages/web/tests/tauri-invoke.test.ts` 扩展 + App 拖拽区 dblclick 冒烟（jsdom 断言 invoke 调用）

- [ ] **Step 1: 失败测试**——`tauriToggleMaximize` 的命令/参数形状；顶栏元素 dblclick 触发之；聊天区 dblclick 不触发。
- [ ] **Step 2-5: 实现 → 绿 → 提交** `feat(desktop+web): 顶栏双击最大化（capability + toggle_maximize）`
- [ ] **Step 6: 终收口**——`pnpm -r build && pnpm -r test` 全绿；`cd apps/desktop && CARGO_NET_OFFLINE=true pnpm desktop:build` 重打；**核对 .app 内 wudao-server 时间戳为当下**；SDD 终审；并 main。

---

## Self-Review 记录

- 覆盖：spec A（A1/A2 三站）、B（B1 双根/ops/recents、B2 迁移+注记+缓存、B3 卡片+下线、B4 det-51）、C（C1）——逐节对上；「不做」清单未越界。
- 类型一致：`resolveTauriInvoke/tauriPickDirectory/tauriNotify/tauriStartDrag/tauriToggleMaximize`、`panelRootSet/agentRootSwitch/agentRootStatus` 跨任务签名一致。
- 无占位符；每步带真实命令/代码形状；行号为锚点（漂移时以符号 grep 为准）。
