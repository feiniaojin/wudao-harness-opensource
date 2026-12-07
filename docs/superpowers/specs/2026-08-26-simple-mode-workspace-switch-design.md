# 极简模式工作空间切换 · 设计 spec

> 日期：2026-08-26 ｜ 状态：待用户审阅
> 范围：**仅 packages/web**（呈现层接线）。零 protocol/driver/server/core 改动——全部 workspace ops 已存在；高级模式 UI 零改动。

## 0. 背景与病根

用户反馈：极简模式（SimpleMode，M63 §D）下无法切换工作目录（工作空间），"不然全部在默认空间干活，不现实"；希望入口放在**附件按钮（📎）左边**。

代码级探索结论——机制已全备，缺的只是极简模式的入口：

1. **workspace-ux B 弧已交付全部协议与 App 层状态**：`panelRootSet`（B1 文件面板视图根，即时、busy-safe、session 保留）、`agentRootSwitch`（B2 agent 真实重根，busy 时服务端排队至任务 settle）、`agentRootStatus`（双根快照）、`recentWorkspaces`（最近 5，`add` 持久化）、`tauriPickDirectory`（系统目录选择器，浏览器模式降级提示）。
2. **App 层现成品**：`switchPanelRoot`（panelRootSet + 成功后 arm `AgentRootCard`）、`onAgentRootSwitch`/`onAgentRootKeep`（确认卡两答案）、`rootCard` 状态、`notify` 通知。
3. **但这套 UI 只挂在高级模式 FileTree 树顶**（`[📁 basename ▾]` 下拉：recents + 打开其他目录…）。极简模式没有任何入口——用户观察成立。
4. **作曲家工具行无适配槽位**：`InputBox` `.composer-tools` 现顺序 `[📎][controlsPrefix(排队档)][/][模式][interrupt]…[composer-right: controlsSuffix + 发送]`。现有 `controlsPrefix` 在 📎 **之后**，放不到用户要求的位置。

## 1. 目标 / 非目标

**目标**：
- G1 极简模式作曲家工具行首位（📎 左边）出现工作空间 chip：`📁 <basename> ▾`，title=绝对路径。
- G2 chip 下拉菜单：最近 5 个工作区（`recentWorkspaces`）+「打开其他目录…」（tauri 对话框；浏览器模式降级提示）。
- G3 选择目录走**与高级模式完全相同的 B1+B3 流**：面板根即时切换 + `AgentRootCard` 确认卡问是否连 agent 根一起切（busy 排队，session 保留）。
- G4 确认卡在极简模式挂 `SimpleComposer` **上方**，非阻塞兄弟节点（不接管输入位）。
- G5 FileTree 的 recents 拉取逻辑抽成共享 hook，两处一份数据代码；FileTree 行为回归不变。

**非目标**（明确不做）：高级模式作曲家加同款 chip（树顶已有入口，YAGNI）；一键直切 agent 根（已否，见决策记录）；FileTree 树顶 switcher UI 重构/统一；SimpleMode 布局重设计；protocol/driver/server 任何改动。

## 2. 决策记录（已裁定，含被否备选）

| 决策点 | 裁定 | 被否备选 |
| --- | --- | --- |
| agent 根切换交互流 | **复用 B1+B3**（选目录→面板即时切+确认卡→确认后 agent 重根，busy 排队）【用户已确认】 | 一键直切 agent 根（少一步但误点直接切根，与高级模式分叉） |
| 入口位置 | **InputBox 新 `controlsLead` 槽**，composer-tools 首位（📎 左边）【用户要求】 | 复用 `controlsPrefix`（在 📎 之后，位置不符）；hero 区/顶栏指示（违背明示位置） |
| 组件形态 | 独立 `WorkspaceChip`，视觉沿用树顶 switcher idiom（📁+basename+▾） | 把 FileTree 树顶 switcher 抽成共享 UI 组件（面板头与作曲家 chip 语境不同，强行统一耦合两形态） |
| recents 数据 | 抽 `useRecentWorkspaces` hook，FileTree 与 chip 共用 | 复制一份 ~40 行拉取逻辑（双源漂移） |
| 确认卡落位 | **SimpleComposer 上方非阻塞兄弟**（信息确认，可继续打字） | 接管输入位如权限卡（权限接管因必须作答；此卡可搁置，不应阻塞输入） |
| chip 标签数据源 | `panelRoot`（与树顶 switcher 同源；agent 根语义由确认卡承载） | `agentRoot`（保持现状后 chip 与面板根不一致，语义反了） |

## 3. 设计

### 3.1 InputBox `controlsLead` 槽（G1 位置）

`packages/web/src/components/InputBox.tsx`：新可选 prop

```ts
readonly controlsLead?: React.ReactNode;
```

渲染于 `.composer-tools` **第一个子节点**（📎 之前）。不传时行为与现状逐字节一致（高级模式不传）。极简由 `SimpleComposer` 传入。

### 3.2 WorkspaceChip 组件（G1/G2）

新文件 `packages/web/src/components/WorkspaceChip.tsx`：

```ts
WorkspaceChip({ client, root, onPick, onOpenOther }: {
  readonly client: FileOpsClient;
  /** 当前面板根（App 的 panelRoot；连接前占位与树顶同规则）。 */
  readonly root: string;
  /** 任一目录选定（recents 项或对话框返回值）→ App 的 switchPanelRoot。 */
  readonly onPick: (path: string) => void;
  /** 打开其他目录…（tauri 对话框与浏览器降级由 App 层 onOpenOtherWorkspace 处理）。 */
  readonly onOpenOther: () => void;
}): React.JSX.Element
```

- 形态：`<button className="chip work">` 内 `IconFolder(14) + rootBasename(root) + IconChevronDown(12)`，`title={root}` 绝对路径。`rootBasename` 从 `AgentRootCard.tsx` 导入复用（已是导出的纯函数）。连接前占位与树顶同规则（App 的 `panelRoot` 初值即 `WORKSPACE_LABEL`"工作区"）。
- **断连态**：`disabled={!connected}`——与 📎 同规则（断线时 recents 拉取与 `panelRootSet` 必然失败，disable 是诚实信号）。
- **样式（review 补）**：`.ws-menu`/`.ws-backdrop` 现为 `.filetree` 作用域（styles.css `.filetree .ws-menu`），chip 不在该作用域内不能直接复用。方案：**把两个选择器提升为全局** `.ws-menu`/`.ws-backdrop`（FileTree 命中不变，零行为差），chip 菜单锚定用一条 composer 内微调（`.composer-tools` 设 `position:relative`，`.composer-tools .ws-menu { left:0; right:auto; min-width:220px }`——树顶是 `left:0;right:0` 撑满行宽，chip 菜单不撑满工具行）。z-index 沿用 26 档（与树顶菜单互斥打开，不冲突）。
- 菜单：点开下拉（复用树顶菜单的 DOM 语义：`role="menu"` + `menuitem`）。打开时经 `useRecentWorkspaces` 拉取；`recentWorkspaces` 缺失（mock/降级）或尚无数据 → 菜单仅剩「打开其他目录…」。recents 最多 5 项，basename 标签 + title=绝对路径，当前根项照样列出（选中即重切，幂等）。
- 菜单开合：本地 state；选任一项或点外部即关（外部关闭用树顶同款 idiom——透明 fixed backdrop 层 `.ws-backdrop` 点击关闭）。
- `client.recentWorkspaces` 失败：保留上次已知列表（首次失败即空列表表现，菜单剩「打开其他目录…」；不弹错——recents 是便利非关键路径）。

### 3.3 useRecentWorkspaces hook 抽取（G5）

新文件 `packages/web/src/use-recent-workspaces.ts`（与 `use-jump-bottom.ts` 同层，非组件目录）：

```ts
function useRecentWorkspaces(client: FileOpsClient, open: boolean): readonly RecentWorkspace[] | null
```

- 语义照搬 FileTree 现有实现（`FileTree.tsx` 的 `[wsMenu]` effect）：**每次打开时拉取**（`open=true` 触发，从不 mount 拉取——关闭的菜单零 op 消耗）、`cancelled` 守卫、`.call(client)` 保住 prototype 方法的 `this`、`(r.workspaces ?? []).slice(0, 5)`、失败保留上次已知列表（null = 尚无数据）。
- FileTree 改为 `useRecentWorkspaces(client, wsMenu)`，删本地副本；其渲染与行为回归不变。

### 3.4 SimpleMode 接线（G3/G4）

`SimpleMode.tsx` 新增 props（全部透传，逻辑零新增）：

```ts
readonly workspaceRoot: string;                      // App panelRoot
readonly onSwitchWorkspace: (path: string) => void;  // App switchPanelRoot
readonly onOpenOtherWorkspace: () => void;           // App onOpenOtherWorkspace（含 tauri/降级）
readonly rootCard: { readonly panelRoot: string; readonly agentRoot: string; queued: boolean } | null;  // App rootCard（App.tsx:725 的内联形态）
readonly onAgentRootSwitch: () => void;              // App onAgentRootSwitch
readonly onAgentRootKeep: () => void;                // App onAgentRootKeep
readonly fileOpsClient: FileOpsClient;               // WorkspaceChip 数据源（App 已持有的同一 client）
```

- `SimpleComposer` 新增 `controlsLead` 转发 prop → `<InputBox controlsLead={<WorkspaceChip …/>}>`。
- `AgentRootCard` 挂载点：输入区块内、`SimpleComposer` **上方**，非阻塞兄弟节点——**与 advanced chatColumn 的挂载 idiom 一致**（App.tsx:1907 注释：卡在 composer 上方且**脱离 composer 的挂载条件**——ask/resume/clear 接管输入位时不带走待决的根切换）。权限接管分支（`ask !== null`）不受影响；rootCard 非空时两分支都渲染（ask 接管时卡继续显示在上方，不丢）。渲染复用现有 `AgentRootCard` 组件原样（含 queued 态文案）。两处 mount 点（advanced 的 chatColumn、极简的 SimpleMode）随模式互斥，永不并存。
- hero 空态：chip 同样可见（`SimpleComposer` 在 hero 态已渲染，无需特判）——开工前先选目录是主场景。

### 3.5 App 接线

`App.tsx`：`<SimpleMode>` 传上述 7 个 prop，值全部为已有 state/callback（`panelRoot`/`switchPanelRoot`/`onOpenOtherWorkspace`/`rootCard`/`onAgentRootSwitch`/`onAgentRootKeep`/`client`）。无新状态、无新副作用。

## 4. 测试（确定性验收）

| 测试 | 断言 |
| --- | --- |
| InputBox lead 槽位 | 传 `controlsLead` 时该节点是 `.composer-tools` 首子节点且在 📎 之前；不传时 DOM 与现状同构 |
| WorkspaceChip 菜单 | 点开渲染 recents（≤5，basename 标签）；选择项触发 `onPick(path)` 且菜单关闭；「打开其他目录…」触发 `onOpenOther`；`recentWorkspaces` 缺失或首次失败 → 菜单仅「打开其他目录…」；已有数据后再失败 → 保留上次列表；断连时 chip disabled |
| 样式回归 | `.ws-menu`/`.ws-backdrop` 选择器提升为全局后 FileTree 树顶菜单既有测试全绿 |
| hook 抽取回归 | FileTree 树顶菜单测试全绿（现网既有断言不动） |
| SimpleMode 接线 | rootCard 非空时 `AgentRootCard` 出现在 `SimpleComposer` 上方；两按钮分别路由 `onAgentRootSwitch`/`onAgentRootKeep`；hero 态 chip 可见 |
| token 门禁 | 新类名（`chip work` 等）按现有 tokens-conformance 白名单流程登记 |

## 5. 风险与边界

- **双根语义**：chip 标签=面板根，agent 根切换由确认卡承载——保持现状后标签与 agent 实际根可不一致（与树顶 switcher 行为一致，非新病；确认卡在场时语义自明）。
- **busy 中切换**：B1 永远即时；B2 确认后 busy 排队至 settle（服务端既有语义，web 只呈现 queued 态）。
- **浏览器模式**：无 tauri 对话框 → 既有降级 notify（不新增文案）。
- **改动半径**：InputBox 加可选槽（不传零影响）；FileTree 仅换数据源；SimpleMode/App 纯透传——高级模式与 TUI 零改动。
