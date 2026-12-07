# 小精灵会话轮换 + 精灵工具栏 + Buddy 底部行移除 + 工作区同源 — Design Spec

> Date: 2026-11-08. Status: design presented, sections 1–5 无异议；语义 A（归档可回看）用户已选。
> 来源：用户四指令——①小精灵开不了新会话（保密+专注）②精灵界面加工具栏（新会话/模型/思考深度/工作区）③Buddy 侧栏底部“Buddy 模式”行冗余 ④底部工作区与发送框工作区不一致。

## 0. 背景与根因（已取证）

- **①固定单会话**：`packages/cli/src/ui.ts` `PET_SESSION_ID = "pet"` 硬编码；车道不变量“pet lane
  never changes id"（server 端连 slash 都拒，`packages/server/src/index.ts` petSubmit 分支）。
  pet.jsonl 一个文件吃到老，无新会话 op——用户诉求是架构缺口，不是 bug。
- **②无工具栏**：精灵窗口（`packages/web/src/pet/Bubble.tsx`，659 行）自认“纯发送面
  text-only v1”；模型/思考深度/工作区在 pet driver（完整 AgentDriver）上机制全部现成，
  只是未暴露到精灵协议面（现仅 petSubmit/petInterrupt/petAnswerPermission/petHistory）。
- **③底部行**：`packages/web/src/components/SessionSidebar.tsx` `sb-f` 行 = `[Buddy 模式
  note][⚙ 设置]`（ω99-147 已把模型picker退役至此形态）；右上已有配置入口 → 冗余。
- **④工作区两源**：底部 StatusBar 的 workspace 段取 **agent root**（basename + hover 全路径，
  ω99-224）；发送框 `WorkspaceChip.tsx` 标签源是 **panelRoot**（App 的文件面板视图根）。
  两源 by design 不同名 → 体感 bug。

## 1. 小精灵会话轮换（新会话 = 归档 + 车道内重开；语义 A）

**语义**（用户已选 A）：点“新会话”→ 旧精灵会话封存为普通会话、只在**主窗口**历史列表出现且可恢复；
精灵窗口立刻干净（空史零残留）。旧会话永不回到精灵窗口。

**机制**：
- 新协议 op `petNewSession()`（server → petDriver）。
- driver 侧执行**车道内轮换**：
  1. 活 pet.jsonl 归档：重命名 `pet-<YYYYMMDD-HHMMSS>.jsonl`（同 sessions 目录），
     追加 `session_name` 条目命名“精灵 · <YYYY-MM-DD HH:MM>”（store 的 derived-name
     机制既有先例：session-list.ts ensureSessionName）。
  2. **lane 标记天然消失**：lane:"pet" 由 server 按活 id 派生（id==="pet" 即标），
     归档重命名后 id≠"pet" → rows 里自动是普通行，主窗可恢复——现 sidebar 对 pet 行的
     “永不恢复”短路（SessionSidebar.tsx 444、App.tsx 2177 的 lane!=="pet" 过滤）只对
     活 lane 生效，归档行天然可点。无需“摘除”动作。转写不混流：归档后 pet 车道的写指针指向新空史。
  3. 车道重开：**活 id 仍是 "pet"**（不变量不破——换文件不换 id；车道锁、租约盒、
     状态机全不动），驱动会话以空历史重建（sessionFresh 语义，同 createDriverSession
     既有路径）。
- `petHistory` 返回空；web relay 发 `PET_HISTORY_EVENT` 空帧；Bubble 清屏 + 欢迎语。
- 归档时 pet 车道忙（run 在飞）：先 interrupt 再轮换（拒绝态“busy”不引入——
  用户点新会话就是明确意图）。

**实现路径（review 补）**：轮换走 driver 层的**历史重置面**（/clear 轮换机构去掉 id 轮换：
pet 的 no-op 租约盒使 rotate 天然无操作，sessionId 回钉 "pet"），**绝不 close/recreate
DriverSession**——pet 与主车道共享 in-process sidecar（审计/熔断），重建会连带动拆除。
**空会话边界**：活 pet 会话零轮次时点“新会话”→ 跳过归档（不产垃圾行），仅确保空史。
**崩溃安全**：归档用 rename（原子）；rename 与新史首写之间崩溃 → pet.jsonl 不存在 =
sessionFresh 既有语义（空史开），归档文件已落盘不丢。

## 2. 精灵工具栏（Bubble 内紧凑一行）

**布局**：Bubble 对话区顶部（标题栏下、消息流上方）一条 toolbar：
`[➕ 新会话] [模型 chip ▾] [思考 chip ▾] [工作区 chip ▾]`，pet.css 配套紧凑样式
（与 Bubble 现有视觉语言一致；窄窗 chips 收缩为图标）。

**作用域**：全部作用于 **pet 车道自己的 driver**（与主窗口完全独立——第二会话的隔离意义）。
主窗的模型/深度/工作区切换互不影响精灵，反之亦然。

**协议**（server/index.ts pet 分支 + protocol-core.ts/protocol.ts 同步）：
- `petSetModel(provider, model)` / `petSetEffort(effort)` / `petSetWorkspace(path)` ——
  各自镜像主车道既有 driver 面（模型切换/effort 面/agent root 切换）到 petDriver；
  老服务器（无 petDriver）依旧干净拒绝 "pet ops not supported by this driver"。
- 状态帧 `pet` 字段扩展 `{ model, effort, workspaceName, workspacePath }`——工具栏渲染
  真值（状态帧是既有推送面，pet-frame.ts 的蒸馏字段加四项，petFramesEqual 同步）。
- `petNewSession` 见 §1。

**数据面复用**：模型列表 = 既有 registry providers/models 面（ModelSelector 同源数据）；
思考深度 = 既有 effort 档位（EffortSelector 同源）；工作区 = recent-workspaces 列表
（WorkspaceChip 同源），切换调 petSetWorkspace。

**通路（review 补）**：精灵窗口无自己的 WS（server 单客户端）——工具栏交互沿用既有
relay 范式：Bubble 发 Tauri 事件（`WUDAO_PET_TOOLBAR_EVENT`）→ 主窗 relay（relay.ts）
翻译成 petSet* op 走唯一真实连接；状态帧反向同路。**工作区切换语义 = 主车道镜像**
（主窗 /workspace 切 agent root 怎么处理会话边界，精灵同构照搬，v1 不发明新语义）。

**工作区语义**：pet driver 现锚 boot 工作区（私有 agentRootBox）。petSetWorkspace 切
精灵自己的 agent root；recent 列表与主窗共享（同一份最近工作区记忆），当前值可不同。

## 3. Buddy 底部行移除

删 `SessionSidebar.tsx` 的 `sb-f` 整行（`Buddy 模式` note + ⚙ 设置按钮）与对应
CSS（`sb-note`/`settings-link` 若无他处引用）。右上配置入口不动。零行为变化，纯减法。

## 4. 工作区同源（发送框 chip 改锚 agent root）

- `WorkspaceChip` 的标签/hover 源从 `panelRoot` 改为 **agent root**（basename 标签 +
  全路径 hover，与 StatusBar ω99-224 段完全同源同名）。
- 切换行为不变（原本就切 agent root）；文件面板自己的视图根不再冒充“会话工作区”
  （panelRoot 仍归文件面板内部使用，仅 chip 不再取它）。
- 影响面：SimpleMode composer 与 App 2609 两处挂载点同改（props 同源化，单一数据源）。

## 5. 测试面

- **server**（packages/server）：petNewSession 协议测试——归档文件名/命名条目/lane 摘除
  （sessions rows 归档行无 pet 标）/新会话 petHistory 空/崩溃窗口（rename 后空缺 → fresh）；
  petSetModel/Effort/Workspace 状态帧回显。
- **web**（packages/web）：Bubble toolbar 渲染 + 交互（假 relay 注入状态帧）；
  petNewSession 清屏断言；WorkspaceChip 同源断言（与 StatusBar 同 basename/路径）；
  sb-f 移除断言（sidebar 快照/DOM 无该行）。
- **cli**（packages/cli）：pet 车道轮换装配测试（petSession 轮换后 store.list 归档可见、
  活 id 复位、租约不重拿）。

## 刻意不做（YAGNI / 已否决）

- ❌ 精灵窗口内多会话列表（语义 B，用户已否决——Bubble 不长侧栏）。
- ❌ 客户端“假清屏”（旧史仍在模型上下文里——保密诉求的假解决，根本性否决）。
- ❌ 归档会话回到精灵窗口（A 语义：归档只活在主窗）。
- ❌ pet 车道 slash 命令放行（不变量保留——命令面是主窗特性）。
