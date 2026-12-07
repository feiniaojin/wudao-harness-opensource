# 极简模式工作空间切换 · 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 极简模式作曲家工具行首位（📎 左边）出现工作空间 chip，选择目录走既有 B1+B3 流（面板根即时切 + AgentRootCard 确认卡），AgentRootCard 挂作曲家上方非阻塞。

**Architecture:** 零协议/driver/server 改动。新 `useRecentWorkspaces` hook（FileTree 与新 `WorkspaceChip` 共享数据路径）；InputBox 新 `controlsLead` 可选槽；SimpleMode/App 纯透传接线。spec：`docs/superpowers/specs/2026-08-26-simple-mode-workspace-switch-design.md`（main@0642875）。

**Tech Stack:** React 18 + TypeScript strict (ESM)，vitest + @testing-library/react。

## Global Constraints

- **仅 packages/web 写代码**（本弧连 packages/web 之外的包零改动，发版版本号除外）。
- 零请求序列化改动（前缀缓存红线）；零 protocol.ts 改动。
- 焦点测试只跑 `pnpm exec vitest run tests/<file>.tsx` 直传路径（`pnpm test -- 关键词` 会跑全量——用户明示不跑全量）。
- 用户面向文案全中文（命令词/键名/mono 保留）。
- token 门禁：新 CSS 值必须走既有变量/档位（长手写 border、白名单）。
- git 一律 `git -C <绝对路径>`；禁止 `git add -A`；worktree 代理只走绝对路径。
- 后台命令 `> log; echo EXIT:$?`，不接 tail；dmg 拷贝前先 ls。

---

### Task 1: useRecentWorkspaces hook + FileTree 改造

**Files:**
- Create: `packages/web/src/use-recent-workspaces.ts`
- Modify: `packages/web/src/components/FileTree.tsx`（删本地 recents state + `[wsMenu]` effect，改消费 hook）
- Test: `tests/workspace-switcher.test.tsx`（既有断言回归，不新增）

**Interfaces:**
- Produces: `useRecentWorkspaces(client: FileOpsClient, open: boolean): readonly RecentWorkspace[] | null`（null=尚无数据；失败保留上次；只在 open=true 时拉取）

- [ ] **Step 1: 写 hook（语义照搬 FileTree.tsx:199-220 现实现）**

```ts
// useRecentWorkspaces — the workspace switchers' shared recents source
// (极简模式工作空间切换 spec §3.3): FileTree's tree-top menu and the
// simple-mode composer's WorkspaceChip both ride this hook — one data
// path, two projections. The semantics are FileTree's verbatim
// (M75-ux1 §2): the fetch fires on every OPEN (fresh list) — never on
// mount, so a closed menu costs no ops; an absent op (older client/mock)
// or a failed fetch keeps the last-known list standing.
import { useEffect, useRef, useState } from "react";
import type { FileOpsClient, RecentWorkspace } from "./file-ops.js";

export function useRecentWorkspaces(
  client: FileOpsClient,
  open: boolean,
): readonly RecentWorkspace[] | null {
  const [recents, setRecents] = useState<readonly RecentWorkspace[] | null>(null);
  const clientRef = useRef(client);
  clientRef.current = client;
  useEffect(() => {
    if (!open) return;
    const recentsOp = clientRef.current.recentWorkspaces;
    if (recentsOp === undefined) return;
    let cancelled = false;
    // .call keeps `this` on the client — WudaoClient's op methods are
    // prototype methods, a detached const would lose the instance.
    recentsOp.call(clientRef.current).then(
      (r) => {
        if (!cancelled) setRecents((r.workspaces ?? []).slice(0, 5));
      },
      () => { /* keep the last-known list */ },
    );
    return () => {
      cancelled = true;
    };
  }, [open]);
  return recents;
}
```

- [ ] **Step 2: FileTree 改消费 hook**

删 `const [recents, setRecents] = useState<readonly RecentWorkspace[] | null>(null);`（:156 附近）与整个 `[wsMenu]` recents effect（:199-220），文件头 import 改加 `import { useRecentWorkspaces } from "../use-recent-workspaces.js";`（RecentWorkspace 类型 import 若不再被本地 state 用到则保留给其他用途，tsc 说了算），函数体加 `const recents = useRecentWorkspaces(client, wsMenu);`。其余渲染（`.ws-menu`/`.ws-item`/`.ws-loading`/`.ws-open-other`）零改动。

- [ ] **Step 3: 回归** — `pnpm exec vitest run tests/workspace-switcher.test.tsx tests/file-tree.test.tsx` 全绿 + `pnpm -C packages/web exec tsc --noEmit` 干净。

- [ ] **Step 4: Commit** — `feat(web): 抽 useRecentWorkspaces 共享 hook，FileTree 改消费`

---

### Task 2: InputBox controlsLead 槽 + WorkspaceChip + 样式提升

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`（新可选 prop + `.composer-tools` 首位渲染）
- Create: `packages/web/src/components/WorkspaceChip.tsx`
- Modify: `packages/web/src/styles.css`（`.ws-backdrop`/`.ws-menu`/`.ws-item(:hover)` 从 `.filetree` 作用域提升为全局；`.composer-tools` 加 relative + chip 菜单锚定）
- Test: `packages/web/tests/workspace-switcher.test.tsx`（新增 describe）

**Interfaces:**
- Consumes: Task 1 的 `useRecentWorkspaces`；`rootBasename`（AgentRootCard.tsx 已导出）；`IconFolder`/`IconChevronDown`（icons.tsx 已有）。
- Produces: `InputBox` 新 prop `readonly controlsLead?: React.ReactNode;`；`WorkspaceChip({ client, root, connected, onPick, onOpenOther })`。

- [ ] **Step 1: 写失败测试**（`workspace-switcher.test.tsx` 新 describe，mock client 带 `recentWorkspaces`）：

```tsx
describe("WorkspaceChip + controlsLead（极简工作空间切换）", () => {
  it("controlsLead 渲染在 📎 之前（.composer-tools 首位）", async () => {
    const r = render(<InputBox /* 最小 props */ controlsLead={<span data-testid="lead" />} /* … */ />);
    const tools = r.container.querySelector(".composer-tools")!;
    const lead = r.getByTestId("lead");
    const attach = tools.querySelector("button.attach")!;
    expect(lead.compareDocumentPosition(attach) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("点 chip 开菜单渲染 recents（basename 标签+title 全路径）+ 打开其他目录…", async () => {
    const client = { fileTree: vi.fn(), fileRead: vi.fn(), recentWorkspaces: async () => ({ workspaces: [{ path: "/a/b/alpha", lastUsed: "2026-08-26T00:00:00Z" }, { path: "/a/b/beta", lastUsed: "2026-08-25T00:00:00Z" }] }) };
    const onPick = vi.fn();
    const r = render(<WorkspaceChip client={client} root="/a/b/cur" connected={true} onPick={onPick} onOpenOther={vi.fn()} />);
    await userEvent.click(r.getByRole("button", { name: /cur/ }));
    expect(await r.findByRole("menuitem", { name: "alpha" })).toBeTruthy();
    expect(r.getByRole("menuitem", { name: "beta" }).getAttribute("title")).toBe("/a/b/beta");
    await userEvent.click(r.getByRole("menuitem", { name: "alpha" }));
    expect(onPick).toHaveBeenCalledWith("/a/b/alpha");
    expect(r.queryByRole("menu")).toBeNull(); // 选后菜单关
  });
  it("recentWorkspaces 缺失 → 菜单仅 打开其他目录…，点击路由 onOpenOther", async () => {
    const client = { fileTree: vi.fn(), fileRead: vi.fn() }; // 无 recentWorkspaces
    const r = render(<WorkspaceChip client={client} root="/r" connected={true} onPick={vi.fn()} onOpenOther={onOpenOther} />);
    await userEvent.click(r.getByRole("button", { name: /工作区|\/r/ }));
    expect(await r.findByRole("menuitem", { name: "打开其他目录…" })).toBeTruthy();
    expect(r.queryByRole("menuitem", { name: "alpha" })).toBeNull();
    await userEvent.click(r.getByRole("menuitem", { name: "打开其他目录…" }));
    expect(onOpenOther).toHaveBeenCalledOnce();
  });
  it("断连 chip disabled", () => { /* connected=false → button.disabled === true */ });
  it("backdrop 点击关菜单", async () => { /* 开菜单后点 .ws-backdrop → queryByRole("menu") 为 null */ });
});
```

（InputBox 最小 props 集合照既有 tests 里 InputBox 用法抄；`onOpenOther` 等 vi.fn 声明补全。）

- [ ] **Step 2: 跑测试确认红** — `pnpm exec vitest run tests/workspace-switcher.test.tsx`（新 describe 失败：controlsLead 不存在/组件未建）。

- [ ] **Step 3: 实现**

InputBox.tsx：props 加 `readonly controlsLead?: React.ReactNode;`；`.composer-tools` 开标签后**第一个子节点**渲染 `{controlsLead}`（hidden file input 之前）。

WorkspaceChip.tsx（新）：

```tsx
// WorkspaceChip — the simple-mode composer's workspace switcher（极简模式
// 工作空间切换 spec §3.2）: the FileTree tree-top switcher's chip form.
// [📁 basename ▾] opens the recents menu (max 5, recentWorkspaces via the
// shared useRecentWorkspaces hook) + 打开其他目录…; a pick rides App's
// switchPanelRoot seam (B1 panel re-root + the AgentRootCard confirm — the
// agent-root semantics live THERE, the chip's label is the panel root).
// Degradations: absent/failed recents keep the menu at 打开其他目录…;
// disconnected disables the chip (the 📎 rule — ops cannot leave).
import { useState } from "react";
import type { FileOpsClient } from "../file-ops.js";
import { useRecentWorkspaces } from "../use-recent-workspaces.js";
import { rootBasename } from "./AgentRootCard.js";
import { IconChevronDown, IconFolder } from "./icons.js";

export function WorkspaceChip({ client, root, connected, onPick, onOpenOther }: {
  readonly client: FileOpsClient;
  /** 当前面板根（App 的 panelRoot；连接前即「工作区」占位）。 */
  readonly root: string;
  /** 断连 → disabled（📎 同规则）。 */
  readonly connected: boolean;
  /** 任一 recents 目录选定 → App 的 switchPanelRoot（B1+B3）。 */
  readonly onPick: (path: string) => void;
  /** 打开其他目录…（tauri 对话框与浏览器降级在 App 层 onOpenOtherWorkspace）。 */
  readonly onOpenOther: () => void;
}): React.JSX.Element {
  const [menu, setMenu] = useState(false);
  const recents = useRecentWorkspaces(client, menu);
  return (
    <div className="ws-chip-wrap">
      <button
        type="button"
        className="chip work"
        title={root}
        aria-haspopup="menu"
        aria-expanded={menu}
        disabled={!connected}
        onClick={() => setMenu((v) => !v)}
      >
        <IconFolder size={14} /> {rootBasename(root)} <IconChevronDown size={12} />
      </button>
      {menu ? (
        <>
          {/* 树顶同款 click-away idiom：透明 fixed 层 */}
          <div className="ws-backdrop" onClick={() => setMenu(false)} />
          <div className="ws-menu" role="menu">
            {(recents ?? []).map((w) => (
              <button
                key={w.path}
                type="button"
                className="ws-item"
                role="menuitem"
                title={w.path}
                onClick={() => {
                  setMenu(false);
                  onPick(w.path);
                }}
              >
                {rootBasename(w.path)}
              </button>
            ))}
            {recents === null ? <div className="ws-loading">加载中…</div> : null}
            <button
              type="button"
              className="ws-item ws-open-other"
              role="menuitem"
              onClick={() => {
                setMenu(false);
                onOpenOther();
              }}
            >
              打开其他目录…
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
```

styles.css：
1. `.filetree .ws-backdrop` → `.ws-backdrop`；`.filetree .ws-menu` → `.ws-menu`；`.filetree .ws-item` → `.ws-item`；`.filetree .ws-item:hover` → `.ws-item:hover`（**只提升这四个**；`.filetree .ws-switcher` 两行保持树顶专属。FileTree 命中不变——作用域放宽不改原命中）。
2. `.composer-tools` 规则（:816）追加 `position: relative;`。
3. 新增（紧邻 ws-menu 区块）：

```css
/* 极简工作空间 chip 的菜单锚定（spec §3.2）：树顶菜单 left:0;right:0
   撑满树顶行宽；chip 菜单锚定工具行左缘、不撑满。 */
.composer-tools .ws-menu { left: 0; right: auto; min-width: 220px; }
```

（`.ws-chip-wrap` 无需样式——它是 DOM 锚，menu 的 absolute 相对 `.composer-tools`。）

- [ ] **Step 4: 跑测试确认绿** — 同 Step 1 命令；另跑 `tests/file-tree.test.tsx`（样式提升零行为差的回归）+ `pnpm -C packages/web exec tsc --noEmit`。

- [ ] **Step 5: Commit** — `feat(web): WorkspaceChip + InputBox controlsLead 槽，ws 菜单样式提升全局`

---

### Task 3: SimpleMode/SimpleComposer/App 接线 + AgentRootCard 入极简

**Files:**
- Modify: `packages/web/src/components/SimpleMode.tsx`（新 props + 组 chip + AgentRootCard 挂作曲家上方）
- Modify: `packages/web/src/components/SimpleComposer.tsx`（`controlsLead` 转发）
- Modify: `packages/web/src/components/App.tsx`（SimpleMode 渲染点 :2147 传 7 个新 prop）
- Test: `packages/web/tests/simple-mode.test.tsx`（新增用例）

**Interfaces:**
- Consumes: Task 2 的 `WorkspaceChip`/`controlsLead`；`AgentRootCard`（现组件原样）；App 现成品 `panelRoot`/`switchPanelRoot`/`onOpenOtherWorkspace`/`rootCard`/`onAgentRootSwitch`/`onAgentRootKeep`/`client`。
- Produces: SimpleMode 新 props（见下）；极简模式获得工作空间切换 + 确认卡。

- [ ] **Step 1: 写失败测试**（simple-mode.test.tsx 新增；SimpleMode 最小渲染 props 照既有用例抄，补 7 个新 prop）：

```tsx
it("极简模式：chip 由 controlsLead 进工具行首位；rootCard 挂作曲家上方", async () => {
  // workspaceRoot="/w/cur" → chip 标签 "cur"
  // rootCard={panelRoot:"/w/new", agentRoot:"/w/cur", queued:false} →
  //   .approval.agent-root 存在，且在 .simple 内位于 composer 区之前
  //   （compareDocumentPosition 断言与 SimpleComposer 的先后）
  // 点「切换 agent 目录」→ onAgentRootSwitch called；点「保持现状」→ onAgentRootKeep called
});
it("ask 接管时 rootCard 仍显示（脱离 composer 挂载条件）", async () => {
  // 同时给 ask（PendingPermission）与 rootCard → 两者都渲染
});
```

- [ ] **Step 2: 红确认** — `pnpm exec vitest run tests/simple-mode.test.tsx` 新用例失败。

- [ ] **Step 3: 实现**

SimpleMode.tsx props 追加：

```ts
/** 极简工作空间切换（spec §3.4）：全部透传，逻辑零新增。 */
readonly workspaceRoot: string;
readonly onSwitchWorkspace: (path: string) => void;
readonly onOpenOtherWorkspace: () => void;
readonly rootCard: { readonly panelRoot: string; readonly agentRoot: string; queued: boolean } | null;
readonly onAgentRootSwitch: () => void;
readonly onAgentRootKeep: () => void;
readonly fileOpsClient: FileOpsClient;
```

（import type { FileOpsClient } from "../file-ops.js"；import { AgentRootCard } from "./AgentRootCard.js"; import { WorkspaceChip } from "./WorkspaceChip.js"。）

SimpleComposer 调用处（ask===null 分支）加 `controlsLead={<WorkspaceChip client={fileOpsClient} root={workspaceRoot} connected={connected} onPick={onSwitchWorkspace} onOpenOther={onOpenOtherWorkspace} />}`——经 SimpleComposer 新转发 prop `readonly controlsLead?: React.ReactNode;` 进 InputBox。

AgentRootCard 挂载：`JumpBottomButton` 之后、`{ask === null ? …}` 之前：

```tsx
{/* 极简工作空间切换（spec §3.4）：与 advanced chatColumn 同 idiom ——
    composer 上方且脱离 composer 的挂载条件（ask 接管不带走待决根切换）。 */}
{rootCard !== null ? (
  <AgentRootCard
    panelRoot={rootCard.panelRoot}
    agentRoot={rootCard.agentRoot}
    queued={rootCard.queued}
    onSwitch={onAgentRootSwitch}
    onKeep={onAgentRootKeep}
  />
) : null}
```

SimpleComposer.tsx：props 加 `readonly controlsLead?: React.ReactNode;`，`<InputBox … controlsLead={controlsLead}>`。

App.tsx :2147 SimpleMode 渲染点追加：

```tsx
workspaceRoot={panelRoot}
onSwitchWorkspace={switchPanelRoot}
onOpenOtherWorkspace={onOpenOtherWorkspace}
rootCard={rootCard}
onAgentRootSwitch={onAgentRootSwitch}
onAgentRootKeep={onAgentRootKeep}
fileOpsClient={client}
```

- [ ] **Step 4: 绿确认** — `pnpm exec vitest run tests/simple-mode.test.tsx tests/agent-root-card.test.tsx` + `tsc --noEmit`。

- [ ] **Step 5: Commit** — `feat(web): 极简模式工作空间切换接线 + AgentRootCard 入极简`

---

### Task 4: 构建门 + 合并 + 发版 0.3.4 + 通用包

**Files:**
- Modify: 11 处版本（7 个 packages/*/package.json + packages/cli 版本常量文件 + apps/desktop 的 package.json/tauri.conf.json/Cargo.toml）+ `CHANGELOG.md`
- 产物: `wudao-pack/0.3.4/`

- [ ] **Step 1: worktree 终门** — `pnpm -C <worktree>/packages/web exec tsc --noEmit` + `pnpm -C <worktree> build`（lesson：合并必须 build 不只 test）+ 焦点测试全绿。
- [ ] **Step 2: merge** — main 上 `git merge --no-ff feat/wsswitch`。
- [ ] **Step 3: 版本 0.3.4** — 11 处 + CHANGELOG 条目（照 a47a7aa 发版 commit 的清单逐处对齐）。
- [ ] **Step 4: tauri 通用包（用户优先）** — `pnpm -C apps/desktop tauri build --target universal-apple-darwin`（后台 `> log; echo EXIT:$?`）；EXIT:0 后 ls dmg，再拷 `wudao-pack/0.3.4/wudao-desktop_0.3.4_universal.dmg`。
- [ ] **Step 5: x64 包 + pnpm pack 5 个 tgz** — 同 ritual 补齐 `wudao-pack/0.3.4/`。
- [ ] **Step 6: Commit + 汇报** — 发版 commit；汇报产物路径与体验要点。

---

## Self-Review 记录

- Spec 覆盖：G1→T2/T3，G2→T2，G3→T3(App 接线)，G4→T3，G5→T1；§4 测试表五行分别落 T2（chip 菜单/样式回归→file-tree 回归）、T1（hook 抽取回归）、T2（lead 槽位）、T3（SimpleMode 接线）。无缺口。
- 类型一致：`useRecentWorkspaces(client, open)`（T1 造、T2 用）；`controlsLead?: React.ReactNode`（InputBox/SimpleComposer 同名转发）；rootCard 内联形态与 App.tsx:725 逐字段一致。
- 无占位符；测试代码给出关键断言（InputBox 最小 props 等照既有用例抄的指引属可行引用非占位）。
