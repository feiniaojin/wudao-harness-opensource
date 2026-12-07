# 工作区解耦 + 桌面窗口 UX — Design

> 2026-08-21。来源：用户上手实测反馈（三条）+ brainstorm 两项裁决：
> ① 双击最大化仅顶部标题栏；② 文件树立即跟随、agent 工作根经会话内确认卡片切换（运行中任务不被打断）。

## 背景与问题

1. **[BUG] 「打开其他目录…」无反应**：web 调 `__TAURI__.core.invoke("plugin:dialog|open",…)`——该全局 bundle 在当前桌面构建不可用，探测失败后静默落回浏览器模式提示（用户看到的就是"什么都没发生"）。完成通知 `plugin:notification|notify` 走同一探测，同病。
2. **[设计] 切目录=换会话**：现行 `switchWorkspace` 在新目录起新 server 进程并 `window.location` 跳转——对话被重置，心智模型复杂。用户要求：**工作区切换永不触碰会话**；会话切换只保持手动。
3. **[缺失] 双击最大化**：自定义 overlay 标题栏没有原生双击 zoom 行为，高频操作缺失。

## A. Invoke 桥修复（三层回退）

一个共享探测函数 `tauriInvoke(cmd, args)`：
1. `window.__TAURI_INTERNALS__?.invoke`（Tauri v2 webview 内必在的真实桥——首选）
2. `window.__TAURI__?.core?.invoke`（withGlobalTauri bundle 形态——次选）
3. 都不在 → 返回 `undefined`，调用方走浏览器回退提示（现状文案）

替换**三处**调用点（UI R7 确认同类三处全中）：目录选择（`plugin:dialog|open`，`{options:{directory:true,multiple:false}}`）、完成通知（`plugin:notification|notify`，`{options:{title}}`）、顶栏拖拽 JS 回退（现为死代码——`__TAURI__.window` 命名空间从不存在，改为 `invoke("plugin:window|start_dragging")`，作为 data-tauri-drag-region 的兜底真正生效）。探测逻辑集中在 web 一个模块（不散落组件），jsdom 单测三层回退 + 参数形状 + 三调用点全部走共享函数。

## B. 工作区与会话解耦（双根模型）

### 服务器状态

`UiDriverPort` 实现层持有两个根，**互相独立**：

| 根 | 影响范围 | 切换时机 |
| --- | --- | --- |
| `panelRoot` | 文件树/查看器/@引用的根 + 这些 **file 面板 op** 的路径安全校验 | 用户选目录后**立即**，随时可切，无任何会话影响 |
| agent 工作根（driver 的 workspaceRoot） | 内置文件工具（read/write/edit/run_command）边界、FileChanged 监视、hookWorkspaceRoot、相对路径解析 | **仅经用户在确认卡片上点击「切换」**；busy 时排队到当前 run 结束生效 |

会话存储（`.wudao/sessions` JSONL）**永远锚定进程启动目录**，不随任何根移动。

### 新 op（替换换进程模型）

- `panelRootSet(path)`：服务端校验目录存在+可读 → 更新 panelRoot → 回 `{root}`；同时把选择记入 recentWorkspaces（切换器下拉随之更新，与旧流程一致）。`fileTree`/`fileRead` 以 panelRoot 为根做相对路径解析与逃逸拒绝（沿用现有 path-guard，换成 panelRoot 基准）。
- `agentRootSwitch()`：driver 级操作——空闲立即生效；busy 返回 `{queued:true}`，run 结束的 settle 缝隙应用（与 follow-up 队列同一时机），随后一条 history notice「agent 工作目录已切换 → X」。生效内容=driver 的工具边界（read/write/edit 路径根 + `run_command` 的 cwd）与 FileChanged 监视、hookWorkspaceRoot 整体迁移。
- **M24 缓存不变量**：切换**绝不改写系统提示**（cwd 字段一旦中途变更即前缀缓存整段断裂）。模型感知新根走一条 `<workspace_changed path="…">` 系统注记，在切换点注入；工具路径解析在运行时换根，与提示内容无关。
- `agentRootStatus()`（或并入 status）：当前 agent 根 vs panelRoot 是否一致（供 UI 渲染提示态）。
- 旧 `switchWorkspace` op：**保留但标记 deprecated**（协议文档注明），web 不再调用。

### Web 交互流

1. 用户「打开其他目录…」→ 目录选择器（A 修复后）→ `panelRootSet(path)` → 文件树立即重根；顶部面包屑/工作区名更新。
2. 同一时刻输入区上方出现**确认卡片**（临时动作卡，复用 permission-ask 卡的位置与形态——不是历史内嵌按钮；append-only 历史只接收结果文本）：
   - 文案：「文件面板已切换到 `<basename>`。agent 的工作目录仍为 `<原 basename>`。」
   - 「切换 agent 目录」**始终可点**：空闲=立即生效；busy=点击即排队（卡片转「将在当前任务结束后切换」态），run settle 缝隙应用后落一条 notice 确认。
   - 「保持现状」→ 卡片消隐，落一条 notice。
3. 会话、草稿、排队 steering、图片 rail **全部不受影响**。模式切换/重连后 panelRoot 持久化在 server 进程内（不需要跨重启记忆——重启回启动目录，符合直觉）。

### 不做

- 不做跨重启的 workspace 记忆/recents 自动提示（recentWorkspaces 列表照旧存在，仅展示）。
- 不做多 panelRoot 并存/标签式多根。
- 不迁移旧 switchWorkspace 的"新开进程"语义。

## C. 顶部标题栏双击最大化

- 顶栏拖拽区（现有 `data-tauri-drag-region` 元素）加 `onDoubleClick` → `tauriInvoke("plugin:window|toggle_maximize")`。
- capability 补 `core:window:allow-toggle-maximize`（desktop 的 capabilities JSON）。
- 双击与拖动不冲突：dblclick 在两次 click（每次可能 startDragging）之后触发，macOS 拖拽零位移不产生副作用；实现时以实际手感验证，若有拖拽吞掉 dblclick 的现象，改为自计双击时序（300ms 内两次 mousedown 且位移<3px）。
- 聊天区/面板区**不加**任何双击行为。

## 验收

- A：jsdom 三层回退单测；桌面实机：选择器弹原生框、切目录生效、完成通知弹出。
- B：服务器单测——panelRoot 切换后 fileTree 以新根解析且逃逸拒绝；agent 根未切换时 write_file 对新根路径**拒绝**（边界不跟随）；`agentRootSwitch` 空闲立即/busy 排队到 settle；会话 JSONL 仍在启动目录；web 流测试——选目录→树重根+卡片出现、两按钮分支、busy 排队态文案。
- C：capability 存在性测试（desktop 现有 conf 测试模式）；实机双击最大化/还原。
- 确定性 eval（det-51）：双根边界矩阵——agent 根未切换时 write_file 对新根路径**拒绝**、`agentRootSwitch` 后放行；busy 排队到 settle 后生效；`<workspace_changed>` 注记注入且系统提示字节不变（缓存断言）。
- 全链：`pnpm -r build && pnpm -r test` 绿；桌面包 `desktop:build` 重打并核对 sidecar 时间戳。

## 实施切分

1. **热修 A**（独立小改，先行单独并）：tauriInvoke 模块 + 两调用点 + 单测。
2. **B**：server 双根 + 两 op + driver 迁移缝 → web 卡片流。
3. **C**：capability + dblclick（可并入 B 的 web 批）。
