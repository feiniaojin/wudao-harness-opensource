# 三模式会话精修 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (inline 执行，用户已选）实施本计划。步骤用 checkbox（`- [ ]`）跟踪。
> spec：`docs/superpowers/specs/2026-08-26-three-mode-conversation-refinement-design.md`（commit 5e7fc2a）——数值与裁定以 spec 为准。

**Goal:** 助手回复容器化（历史+直播同构）+ 流式即时渲染 markdown + 高级模式几何（默认再平衡 + 审查专注档）+ 窄栏横滚适配。

**Architecture:** 新组件 `AssistantReply`（署名行+`.reply-card` 卡身）统一历史侧与直播侧渲染；`useThrottledText` 节流直播重解析；App.tsx 加 `reviewFocus` 档位状态复用既有折叠机制。全部在 packages/web 内。

**Tech Stack:** React 18 + 既有 CSS tokens（无新依赖）、vitest + jsdom + fake timers。

## Global Constraints

- **仅 `packages/web`**；零请求序列化改动；不碰 core/protocol/driver/providers/cli/server。
- **用户指令：不跑全量测试**。每任务跑聚焦测试 + `pnpm -C packages/web build`；终门 build 必须绿。
- token 纪律：样式只经 var() 消费档位；`.reply-card` 的 `padding: 10px 14px` 是唯一新白名单条目（tokens-conformance 声明级锚定 + 注释）；radius 门/rem-em 门照旧。
- 既有测试**等价 re-pin 可以，弱化/删除不可以**。
- git：worktree `.worktrees/convref`（分支 `feat/convref`，BASE=main@5e7fc2a）；禁止 `git add -A`；合并回 main 用 `--no-ff`。
- 新 worktree 先 `pnpm install`（slack/evals 的 bin ENOENT WARN 正常）。
- 后台命令一律 `> log; echo EXIT:$?`，不接 tail。

---

### Task 1: AssistantReply 容器化 + 窄栏适配

**Files:**
- Create: `packages/web/src/components/AssistantReply.tsx`
- Modify: `packages/web/src/components/HistoryList.tsx`（assistant 分支改用 AssistantReply）
- Modify: `packages/web/src/styles.css`（新增 `.reply-card`；`.msg-body` 排版职责迁移后退役；`.md` 域 table/pre 横滚）
- Modify: `packages/web/tests/tokens-conformance.test.ts`（padding 白名单扩 `.reply-card` 一条）
- Test: 既有 history/assistant 相关 pin 文件（执行时 grep 定位）+ 新增断言

**Interfaces:**
- Produces: `export function AssistantReply({ children }: { readonly children: React.ReactNode }): React.JSX.Element`——渲染 `.msg-a > .msg-sig（悟+悟道，从现 HistoryList 提出）+ .reply-card>{children}`。Task 2 的 LiveAnswer 消费它。

**Steps:**

- [ ] 1.1 失败测试：assistant 条目渲染出 `.msg-a > .msg-sig` 与 `.reply-card`（`msg-body` 类消失）。在既有 history 断言文件里加/改（等价 re-pin + 新类断言）。
- [ ] 1.2 实现 `AssistantReply`：署名行 DOM 原样搬入（`.sig-glyph` 悟 + `.sig-name` 悟道），children 落 `.reply-card`。HistoryList assistant 分支：`<AssistantReply><Markdown source={entry.text} /></AssistantReply>`。
- [ ] 1.3 CSS：
```css
/* 助手回复卡身（spec §3.1）：工具卡同族；排版职责自 .msg-body 迁入 */
.reply-card {
  background: var(--surface);
  border-width: 1px; border-style: solid; border-color: var(--line); /* longhand：CSSOM pin */
  border-radius: var(--radius-md);
  padding: 10px 14px; /* 光学例外白名单（同 .msg-user .bub 家族）——tokens-conformance 锚定 */
  font-size: var(--fs-body); line-height: var(--lh-body); color: var(--text-1);
}
```
删除 `.msg-body` 规则（先 grep 确认无其他引用；有引用处一并迁移）。
- [ ] 1.4 窄栏适配（spec §3.4）：`.md table`、`.md pre`（或 markdown.ts 的 `.pre` 块）加 `display: block; overflow-x: auto;`（滚动容器化，720px 无溢出时无感知）。
- [ ] 1.5 tokens-conformance：padding 白名单扩 `.reply-card` 10px/14px 条目（照 `.msg-user .bub` 既有锚定写法 + 注释）。
- [ ] 1.6 聚焦测试 + `pnpm -C packages/web build`，全绿后 commit：`feat(web): 助手回复容器化 AssistantReply + 窄栏横滚适配`。

### Task 2: 流式即时渲染（LiveAnswer 入卡 + 节流 markdown）

**Files:**
- Create: `packages/web/src/hooks/useThrottledText.ts`（若无 hooks 目录则建；随既有 hook 惯例）
- Create: `packages/web/tests/use-throttled-text.test.ts`
- Modify: `packages/web/src/components/LiveArea.tsx`（LiveAnswer 重写；LiveArea 里 LiveAnswer 移出 `.panel-list`）
- Test: LiveArea 既有测试文件 + 新增断言

**Interfaces:**
- Produces: `export function useThrottledText(text: string, intervalMs?: number): string`（默认 150；leading 即时、期间 ≤interval 一拍、trailing 收尾必冲；fake-timers 可测）。
- Consumes: Task 1 的 `AssistantReply`、既有 `Markdown`（`src/markdown.ts`）。

**Steps:**

- [ ] 2.1 失败测试（三段）：`useThrottledText` leading 即吐首帧；vi.advanceTimersByTime(150) 内多次 setText 只出一拍；最终值 trailing 冲齐。
- [ ] 2.2 实现 hook（`useRef` 存 last/flushed + `useEffect` 定时器；纯函数式、无 Date.now 依赖）。
- [ ] 2.3 失败测试：LiveAnswer 渲染 `.msg-a + .reply-card`、内含 markdown（源 `## x` → DOM h2）、`.caret` aria-hidden；未闭合围栏源（```` ```js\ncode ````）渲染不崩。
- [ ] 2.4 重写 LiveAnswer：
```tsx
export function LiveAnswer({ text }: { readonly text: string }): React.JSX.Element {
  const shown = useThrottledText(text, 150);
  return (
    <AssistantReply>
      <Markdown source={shown} />
      <span className="caret" aria-hidden={true}>▌</span>
    </AssistantReply>
  );
}
```
- [ ] 2.5 失败测试：高级 LiveArea 中直播回答**不在** `.panel-list` 内（是其兄弟）、reasoning/busy/steering 仍在列表内；简洁 turnlive 顺序 pin（status → reasoning → 回答卡 → busy 行）不变。
- [ ] 2.6 LiveArea 结构调整：`<div class="panel">…list(reasoning/busy/steer)…</div>{answer 卡}`；SimpleMode 的 turnlive 不动（LiveAnswer 自身换卡即可）。
- [ ] 2.7 聚焦测试 + build，commit：`feat(web): 直播回答流式即时渲染——AssistantReply 卡 + 150ms 节流 markdown`。

### Task 3: 高级几何——默认再平衡 + 审查专注档

**Files:**
- Modify: `packages/web/src/components/App.tsx`（默认宽常量 220/360；`reviewFocus` 状态+快照；顶栏 icobtn；keydown 新分支+守卫）
- Modify: `packages/web/src/styles.css`（icobtn aria-pressed 态，如既有样式不够）
- Test: App 既有布局/快捷键测试文件 + 新增

**Interfaces:**
- Consumes: 既有 `leftCollapsed`/`chatW` state、savedLayout 持久化效应（不动）。

**Steps:**

- [ ] 3.1 失败测试：默认 `treeW=220`、`chatW=360`（常量 + 双击重置基线同源）；`.ide` grid 渲染值 220px/360px。
- [ ] 3.2 改常量（240→220、400→360；M74-ide/M76 注释同步改"spec 默认"字样）。**已持久化的 savedLayout 值照旧优先，不迁移**。
- [ ] 3.3 失败测试：`reviewFocus` 开 → `leftCollapsed===true` 且 `chatW===320` 且快照记录；关 → 按快照复原；档内拖拽 chatW 后退出仍复原快照值。
- [ ] 3.4 实现：`const [reviewFocus, setReviewFocus] = useState(false)` + `const focusSnapshotRef = useRef<{leftCollapsed:boolean; chatW:number}|null>(null)`；toggle 函数进出快照；仅 `uiMode==="advanced"` 可开（切模式时若在档内先退出）。
- [ ] 3.5 失败测试：快捷键判别——`e.code==="Backslash" && ctrlKey && shiftKey` → 翻审查档且**不**触发 `centerCollapsed`；裸 Ctrl+\（`e.key==="\\"`、无 shift）→ 仍只翻 centerCollapsed；两支互不串扰（仅 advanced 生效）。
- [ ] 3.6 keydown 实现（挂既有 ctrl-only 块，Ctrl+\ 分支旁）：
```ts
if (e.ctrlKey && e.code === "Backslash" && e.shiftKey) {
  e.preventDefault();
  setReviewFocus((v) => !v); // 效果与 uiMode 守卫在 toggle 内
  return;
}
if (e.ctrlKey && !e.shiftKey && e.key === "\\") { /* 既有中心栏折叠，补 !shiftKey 守卫 */ }
```
- [ ] 3.7 顶栏 icobtn（仅 advanced 渲染，`aria-pressed={reviewFocus}`，title「审查专注 (Ctrl+Shift+\)」），挂 new-chat/sessions 同列；点击走同一 toggle。
- [ ] 3.8 聚焦测试 + build，commit：`feat(web): 高级模式默认几何再平衡 + 审查专注档（Ctrl+Shift+\）`。

### Task 4: 合并 + 打包

- [ ] 4.1 worktree 内全任务聚焦测试 + `pnpm -C packages/web build` 终验（`> /tmp/convref-build.log; echo EXIT:$?`）。
- [ ] 4.2 回主仓 `git merge --no-ff feat/convref`；主仓 `pnpm -C packages/web build` 复验绿。
- [ ] 4.3 版本三处升 0.3.3（packages + apps/desktop，按发版惯例）+ commit。
- [ ] 4.4 打包 desktop（按 release ritual：desktop:build / tauri 线，产物落 `wudao-pack/0.3.3/`；构建后 `ls` 确认 dmg 落盘再拷贝）。
- [ ] 4.5 汇报：commit 列表、测试摘要（聚焦集）、产物路径。
