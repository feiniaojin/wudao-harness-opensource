# 小精灵会话轮换 + 工具栏 + Buddy 行移除 + 工作区同源 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 小精灵支持"新会话"（归档可回看，语义 A）与四控件工具栏（新会话/模型/思考深度/工作区），移除 Buddy 侧栏底部行，发送框工作区 chip 与 StatusBar 同源。

**Architecture:** pet 车道是同进程第二 driver 会话（`PET_SESSION_ID="pet"` 固定 id 不变量保留——换文件不换 id）。轮换走 driver 新增的**历史重置面**（/clear 机构去 id 轮换），绝不 close/recreate DriverSession（与主车道共享 in-process sidecar）。工具栏 op 经 server 端口扩展（可选方法，老 driver 干净拒绝），交互沿既有 relay 范式（精灵窗无自己的 WS）。

**Tech Stack:** TypeScript monorepo（pnpm workspaces）、React（packages/web）、vitest。

**Spec:** `docs/superpowers/specs/2026-11-08-pet-session-and-buddy-ui-design.md`（已 review 定稿——含四条 review 修正：历史重置面/空会话边界/relay 通路/工作区镜像语义）。

## Global Constraints

- 活 pet 会话 id 恒为 `"pet"`（`packages/cli/src/ui.ts` `PET_SESSION_ID`）；归档重命名为 `pet-<YYYYMMDD-HHMMSS>.jsonl` 后活 id 仍回钉 "pet"。
- 禁止 close/recreate DriverSession 实现轮换（共享 sidecar 拆除风险）。
- lane:"pet" 标记由 server 按活 id 派生（id==="pet" 即标）——归档行自动变普通行，无"摘除"动作。
- 空活会话（零轮次）点新会话 → 跳过归档，仅确保空史。
- petSetWorkspace 语义 = 主车道 agentRootSwitch 的镜像（含会话边界处理），v1 不发明新语义。
- 老服务器/无 petDriver → 所有新 op 干净拒绝 `"pet ops not supported by this driver"`。
- 归档用 rename（原子）；系统提示词冻结前缀不得因任何新 op 重建。
- UI 文案中文；代码注释密度与周边一致（本仓注释重，含弧号范式）。
- 每任务：vitest 聚焦测试过 → commit（conventional commit，中文 subject 如周边）。

---

### Task 1: driver 历史重置面 + 模型配置面（cli）

**Files:**
- Modify: `packages/cli/src/driver/contract.ts`（AgentDriver 接口加两法）
- Modify: `packages/cli/src/driver/session-engine.ts`（实现）
- Test: `packages/cli/tests/m85-pet-reset-and-config.test.ts`（新建）

**Interfaces:**
- Consumes: session-engine 既有 `clearConversation`（约 4721 行，/clear 机构）与 `liveConfig→createProvider` 装配路径（约 364 行）；`setSessionId`/`sessionId` 内部变量。
- Produces（后续任务依赖的精确签名）:
  ```ts
  /** 供 pet 车道轮换：清空会话史与运行态（/clear 的共享 wipe），但 sessionId
   *  保持不变（车道不变量）。忙 → 先 interrupt。 */
  resetSessionKeepId(): void;
  /** 供 pet 车道工具栏：重解析模型（provider/model 任一变化 → 重建 model
   *  client；effort 落 liveConfig）。空对象 = no-op。 */
  configureModel(cfg: { provider?: string; model?: string; effort?: string }): void;
  ```

- [ ] **Step 1: 写失败测试**

```ts
// packages/cli/tests/m85-pet-reset-and-config.test.ts
import { describe, expect, it } from "vitest";
import { createScriptedAgentDriver } from "./helpers/scripted-driver.js"; // 既有测试夹具：omega99-235-pet-lane.test.ts 同款

describe("driver 历史重置面（pet 轮换地基）", () => {
  it("resetSessionKeepId 清空历史且 sessionId 不变", async () => {
    const d = createScriptedAgentDriver({ sessionId: "pet" });
    d.submit("你好"); // 一条史
    await d.waitForIdle?.();
    const idBefore = d.getSessionId();
    d.resetSessionKeepId();
    expect(d.getHistory().length).toBe(0);
    expect(d.getSessionId()).toBe(idBefore); // 不轮换 id——车道不变量
  });
  it("configureModel 后 getEffort 回读新档", async () => {
    const d = createScriptedAgentDriver({});
    d.configureModel({ effort: "high" });
    expect(d.getEffort()).toBe("high");
  });
});
```
（夹具名以 omega99-235-pet-lane.test.ts 实际用者为准——Step 1 先读该文件开头 30 行选同款。）

- [ ] **Step 2: 跑测确认失败**

Run: `cd packages/cli && pnpm vitest run tests/m85-pet-reset-and-config.test.ts`
Expected: FAIL（`resetSessionKeepId is not a function`）。

- [ ] **Step 3: 实现**

`contract.ts` AgentDriver 接口加两法（docstring 如上 Produces 块原文）。
`session-engine.ts`：在 /clear case（约 4855 行）旁新增导出面——

```ts
// M85-pet §1: pet 车道的历史重置面——/clear 的共享 wipe（clearConversation）
// 去掉 id 轮换（车道不变量：活 id 恒 "pet"，归档换文件不换 id）。绝不走
// close/recreate：pet 与主车道共享 in-process sidecar（审计/熔断）。
resetSessionKeepId: () => {
  if (busyRef.current) driver.interrupt(); // 用户点新会话即明确意图
  clearConversation();
  // sessionId 不动；边界不落——旧文件已被归档重命名，新史从空开。
},
// M85-pet §2: 工具栏的模型配置面——重解析 liveConfig 的窄缝（与 boot 的
// liveConfig→createProvider 同一条路径，约 364 行；provider/model 任一变化
// → 重建 model client；effort 落 liveConfig.effort 后 emit status）。
configureModel: (cfg) => {
  if (cfg.provider === undefined && cfg.model === undefined && cfg.effort === undefined) return;
  liveConfig.effort = cfg.effort ?? liveConfig.effort;
  if (cfg.provider !== undefined || cfg.model !== undefined) {
    liveConfig.provider = cfg.provider ?? liveConfig.provider;
    liveConfig.model = cfg.model ?? liveConfig.model;
    model = rebuildModelFromLiveConfig(); // boot 同款：withPersona(createProvider(liveConfig, …), …)
  }
  emitStatus(); // status 订阅者看到新 model/effort
},
```
（`busyRef`/`emit` 等内部名以文件实际为准；`clearConversation` 既有。）

- [ ] **Step 4: 跑测通过** → 同 Step 2 命令，Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/driver/contract.ts packages/cli/src/driver/session-engine.ts packages/cli/tests/m85-pet-reset-and-config.test.ts
git commit -m "feat(pet): driver 历史重置面（keep-id）+ 模型配置面——车道轮换与工具栏的地基"
```

---

### Task 2: pet 轮换编排 + 端口适配器（cli ui.ts）

**Files:**
- Modify: `packages/cli/src/ui.ts`（petSession 装配处，约 426-446 行）
- Test: `packages/cli/tests/omega99-235-pet-lane.test.ts`（扩展）

**Interfaces:**
- Consumes: Task 1 的 `resetSessionKeepId()`；既有 `PET_SESSION_ID`、sessions 目录、store（`createJsonlSessionStore`）的 `appendEntry`（session_name 条目范式见 `packages/cli/src/session-list.ts` `ensureSessionName`）。
- Produces: petDriver 对象新增方法（挂在现有 petSession.driver 之上的**包装对象**，Task 3 端口消费）：
  ```ts
  /** 归档活 pet 会话（零轮次 → 跳过）+ 空史重开。返回归档 id 或 null（空跳过）。 */
  newPetSession(): Promise<string | null>;
  ```

- [ ] **Step 1: 写失败测试**（扩展 omega99-235-pet-lane.test.ts）

```ts
it("newPetSession 归档旧史：store.list 出现 pet-<ts> 行、pet 行清空", async () => {
  const { petPort, store, dir } = await bootPetLaneFixture({ turns: 2 }); // 既有夹具加参：预写 2 轮
  const archived = await petPort.newPetSession();
  expect(archived).toMatch(/^pet-\d{8}-\d{6}$/);
  const rows = await store.list();
  expect(rows.some((r) => r.id === archived)).toBe(true);   // 归档进主窗历史
  expect(rows.some((r) => r.id === "pet")).toBe(true);      // 活行仍在
  expect(petDriverOf().getHistory().length).toBe(0);        // 活史已空
  expect(petDriverOf().getSessionId()).toBe("pet");         // id 未变
});
it("零轮次会话：newPetSession 跳过归档返回 null", async () => {
  const { petPort } = await bootPetLaneFixture({ turns: 0 });
  expect(await petPort.newPetSession()).toBeNull();
});
```

- [ ] **Step 2: 确认失败** → `cd packages/cli && pnpm vitest run tests/omega99-235-pet-lane.test.ts` FAIL。

- [ ] **Step 3: 实现**（ui.ts petSession 装配后包装）

```ts
// M85-pet §3: 车道轮换编排——归档（rename + session_name）+ Task1 重置面。
// 归档行 id≠"pet" → server 的 lane 派生标记自动失效（普通行，主窗可恢复）。
const petPort = petSession === undefined ? undefined : Object.assign(petSession.driver, {
  async newPetSession(): Promise<string | null> {
    const store = createJsonlSessionStore(sessionsDirOf(petSession));
    const rows = petSession.driver.getHistory();
    if (rows.length === 0) { petSession.driver.resetSessionKeepId(); return null; } // 空会话边界
    const stamp = formatPetStamp(new Date()); // YYYYMMDD-HHMMSS（本地时区）
    const archived = `pet-${stamp}`;
    await rename(join(sessionsDir, `${PET_SESSION_ID}.jsonl`), join(sessionsDir, `${archived}.jsonl`)); // 原子
    await store.appendEntry(archived, { type: "session_name", name: `精灵 · ${formatPetTitle(new Date())}`, source: "derived" });
    petSession.driver.resetSessionKeepId(); // 清史 + 回钉 id（rename 后 pet.jsonl 不存在 = fresh 语义）
    return archived;
  },
});
```
（`Object.assign(driver, …)` 的取舍：driver 是既有对象、server 端口按鸭子型消费——比包一层新对象少一处代理；`sessionsDir`/时间格式工具按文件内既有者。）

- [ ] **Step 4: 跑测通过**

- [ ] **Step 5: Commit** `git commit -m "feat(pet): newPetSession 轮换编排——归档可回看（语义A）+ 空史重开"`

---

### Task 3: server 协议四 op + 状态帧扩展

**Files:**
- Modify: `packages/server/src/ports.ts`（UiPetDriverPort 可选方法）
- Modify: `packages/server/src/index.ts`（pet 分支：新 case + 状态帧 pet 字段）
- Test: `packages/server/tests/omega99-235-pet-ops.test.ts`（扩展）

**Interfaces:**
- Consumes: Task 2 的 `newPetSession()`；Task 1 的 `configureModel`、driver 既有 `agentRootStatus/agentRootSwitch`（contract.ts 541-554）。
- Produces（web Task 4 消费的 wire 契约）:
  ```ts
  // ops（protocol 形状，主车道 case 镜像）
  { op: "petNewSession" }                                                    // → string | null（归档 id）
  { op: "petSetModel"; provider: string; model?: string; effort?: string }   // → true
  { op: "petSetEffort"; effort: string }                                     // → true
  { op: "petSetWorkspace"; path: string }                                    // → AgentRootSwitchResult 同形
  // 状态帧 pet 字段扩展（getStatus() 已含 model 块；server 侧补 workspace 两字段）
  pet: { …既有, workspaceName?: string; workspacePath?: string }
  ```
- UiPetDriverPort 增可选成员：
  ```ts
  newPetSession?(): Promise<string | null>;
  configureModel?(cfg: { provider?: string; model?: string; effort?: string }): void;
  agentRootStatus?(): Promise<{ name: string; path: string } & Record<string, unknown>>;
  agentRootSwitch?(path: string): Promise<Record<string, unknown>>;
  ```

- [ ] **Step 1: 写失败测试**（omega99-235-pet-ops.test.ts 扩展——镜像既有 petInterrupt 用例的假 driver 注入范式）

```ts
it("petNewSession：归档 id 回执 + 老驱动干净拒绝", async () => {
  const c = await bootServerWithPet({ newPetSession: async () => "pet-20261108-210000" });
  expect(await c.petNewSession()).toBe("pet-20261108-210000");
  const old = await bootServerWithPet({}); // 无新面的老驱动
  await expect(old.petNewSession()).rejects.toThrow("pet ops not supported by this driver");
});
it("petSetModel/Effort/Workspace 路由到端口面；状态帧 pet 带 workspace 字段", async () => { /* 同款：断言端口被调 + 帧字段 */ });
```

- [ ] **Step 2: 确认失败** → `cd packages/server && pnpm vitest run tests/omega99-235-pet-ops.test.ts`

- [ ] **Step 3: 实现**——ports.ts 加可选四法（docstring 引 spec §2）；index.ts pet 分支按 `petInterrupt` case 的形状加四个 case（缺面 → `reply(undefined, "pet ops not supported by this driver")`，与既有 petSubmit 同句）；状态帧（约 1828 行 `pet: opts.petDriver.getStatus()`）扩：
  ```ts
  pet: { ...opts.petDriver.getStatus(), ...(await opts.petDriver.agentRootStatus?.()) ? { workspaceName: st.name, workspacePath: st.path } : {} }
  ```
  （状态帧推送在既有 subscribe 管线；workspace 字段随帧重读。）

- [ ] **Step 4: 跑测通过** → **Step 5: Commit** `feat(server): pet 四 op（NewSession/SetModel/SetEffort/SetWorkspace）+ 状态帧 workspace 字段`

---

### Task 4: web 协议客户端 + relay 工具栏通路 + 帧字段

**Files:**
- Modify: `packages/web/src/protocol-core.ts`（op 联合类型加四项）
- Modify: `packages/web/src/protocol.ts`（WudaoClient 四方法，petSubmit 旁）
- Modify: `packages/web/src/pet/pet-frame.ts`（PetFrame 加 `model?/effort?/workspaceName?`；`petFramesEqual` 同步）
- Modify: `packages/web/src/pet/relay.ts`（`WUDAO_PET_TOOLBAR_EVENT` 监听 → 翻译 op）
- Test: `packages/web/tests/omega99-271-pet-history.test.ts`（扩展）+ `packages/web/tests/protocol.test.ts`

**Interfaces:**
- Consumes: Task 3 wire 契约（四 op + 帧 pet 扩展字段）。
- Produces（Bubble Task 5 消费）:
  ```ts
  // protocol.ts
  petNewSession(): Promise<string | null>;
  petSetModel(provider: string, model?: string, effort?: string): Promise<true>;
  petSetEffort(effort: string): Promise<true>;
  petSetWorkspace(path: string): Promise<unknown>;
  // pet-frame.ts
  export const WUDAO_PET_TOOLBAR_EVENT = "wudao-pet-toolbar-event";
  type PetToolbarAction = { kind: "new-session" } | { kind: "set-model"; provider: string; model?: string; effort?: string } | { kind: "set-effort"; effort: string } | { kind: "set-workspace"; path: string };
  // relay 暴露：mountPetRelay 的 client 参数扩四法（Pick 联合加名）。
  ```

- [ ] **Step 1: 写失败测试**（relay 假 deps 范式照抄 omega99-271 测试头部）

```ts
it("工具栏事件→op 翻译：new-session 调 petNewSession", async () => {
  const calls: string[] = [];
  const un = mountPetRelay(fakeClient({ petNewSession: async () => { calls.push("new"); return null; }, ... }), fakeDeps());
  emitTestEvent(WUDAO_PET_TOOLBAR_EVENT, { kind: "new-session" });
  await tick();
  expect(calls).toEqual(["new"]);
});
it("帧相等性：model 变化 = 新帧", () => { /* petFramesEqual 断言 */ });
```

- [ ] **Step 2: 确认失败** → `cd packages/web && pnpm vitest run tests/omega99-271-pet-history.test.ts tests/protocol.test.ts`
- [ ] **Step 3: 实现**（protocol-core/protocol 按既有 petSubmit 形状；relay 在 `WUDAO_PET_ANSWER_EVENT` 监听（约 181 行）旁加 TOOLBAR 监听，switch action.kind 分发；pet-frame 的 derive 从状态帧 pet 字段蒸馏三新字段）
- [ ] **Step 4: 跑测通过** → **Step 5: Commit** `feat(web): pet 四 op 客户端 + 工具栏 relay 通路 + 帧 model/effort/workspace 蒸馏`

---

### Task 5: Bubble 工具栏 UI

**Files:**
- Modify: `packages/web/src/pet/Bubble.tsx`（顶部工具栏行）
- Modify: `packages/web/src/pet/pet.css`（紧凑样式）
- Test: `packages/web/tests/m85-pet-toolbar.test.tsx`（新建）

**Interfaces:**
- Consumes: Task 4 的 `WUDAO_PET_TOOLBAR_EVENT` 发射面（`tauriEmitEvent`）与 PetFrame 新字段；模型/深度/工作区数据面（registry providers 面、effort 档位、recent-workspaces——与 ModelSelector/EffortSelector/WorkspaceChip 同源 hooks）。
- Produces: 无（叶子 UI）。

- [ ] **Step 1: 写失败测试**

```tsx
it("渲染四控件并按帧显示真值；点击新会话发 toolbar 事件", () => {
  const emit = vi.fn();
  render(<Bubble frame={fakeFrame({ model: "glm-5.3", effort: "high", workspaceName: "demo" })} emit={emit} ... />);
  expect(screen.getByTitle("新会话")).toBeTruthy();
  expect(screen.getByText("glm-5.3")).toBeTruthy();
  expect(screen.getByText("demo")).toBeTruthy();
  fireEvent.click(screen.getByTitle("新会话"));
  expect(emit).toHaveBeenCalledWith(WUDAO_PET_TOOLBAR_EVENT, { kind: "new-session" });
});
```
（Bubble 现有 props/渲染范式照抄文件头部；fakeFrame 复用测试目录既有构造。）

- [ ] **Step 2: 确认失败** → `cd packages/web && pnpm vitest run tests/m85-pet-toolbar.test.tsx`
- [ ] **Step 3: 实现**——标题栏下加 `<div className="pet-toolbar">`：`[➕ 新会话][模型 chip ▾][思考 chip ▾][工作区 chip ▾]`；chip 弹层复用既有选择器组件的紧凑变体（数据 hooks 同源）；所有动作 `emit(WUDAO_PET_TOOLBAR_EVENT, action)`；新会话成功帧（史空）→ 清屏 + 欢迎语（Bubble 既有空态）。
- [ ] **Step 4: 跑测通过** → **Step 5: Commit** `feat(web): 精灵工具栏——新会话/模型/思考/工作区四控件（独立作用于 pet 车道）`

---

### Task 6: Buddy 底部行移除 + WorkspaceChip 同源

**Files:**
- Modify: `packages/web/src/components/SessionSidebar.tsx`（删 `sb-f` 块，约 659-673 行）
- Modify: `packages/web/src/styles/30-activity.css` 或 sb 样式所在文件（删 `.sb-f`/`.sb-note`/`.settings-link` 无引用者）
- Modify: `packages/web/src/components/WorkspaceChip.tsx`（标签/hover 源 panelRoot → agent root）
- Modify: `packages/web/src/components/App.tsx`（两处挂载点传参同源：约 2609 行）+ `packages/web/src/components/SimpleMode.tsx`（约 339 行）
- Test: `packages/web/tests/m85-buddy-workspace.test.tsx`（新建）

**Interfaces:**
- Consumes: StatusBar 的同源字段名（`workspaceName`/`workspacePath`，props 见 StatusBar.tsx 106-112 行）——App 已持有这两个值（ω99-224 面）。
- Produces: WorkspaceChip props 变更：
  ```ts
  /** 当前 agent root 的 basename（StatusBar workspaceName 同源）；hover 全路径。 */
  label: string; tooltipPath: string;   // 取代 panelRoot 派生
  ```

- [ ] **Step 1: 写失败测试**

```tsx
it("Buddy 侧栏无底部行（Buddy 模式/⚙ 设置不渲染）", () => {
  render(<SessionSidebar {...buddyProps()} />);
  expect(screen.queryByText("Buddy 模式")).toBeNull();
  expect(screen.queryByLabelText("设置")).toBeNull();
});
it("WorkspaceChip 显示 agent root 而非 panelRoot", () => {
  render(<WorkspaceChip label="agentDir" tooltipPath="/real/agent/root" ... />);
  expect(screen.getByTitle("/real/agent/root").textContent).toContain("agentDir");
});
```
- [ ] **Step 2: 确认失败** → `cd packages/web && pnpm vitest run tests/m85-buddy-workspace.test.tsx`
- [ ] **Step 3: 实现**——SessionSidebar 删 `sb-f` 整块 + onOpenSettings prop 若仅此消费则一并清（检查其它引用）；WorkspaceChip props 改 label/tooltipPath，App/SimpleMode 挂载点传 StatusBar 同源值（agent root basename/全路径）；CSS 删无引用类。
- [ ] **Step 4: 跑测通过** → **Step 5: Commit** `fix(web): Buddy 底部行移除 + 发送框工作区 chip 改锚 agent root（与 StatusBar 同源）`

---

### Task 7: 三包构建 + 集成冒烟

**Files:** 无新文件（验证任务）。

- [ ] **Step 1: 三包聚焦套件** `pnpm --filter @wudao-org/cli --filter @wudao-org/server --filter @wudao-org/web test -- --run`（或各包 vitest run，按各包脚本）——全绿。
- [ ] **Step 2: 构建** `pnpm build`（根）——tsc 全过 + web dist 产出。
- [ ] **Step 3: 冒烟**（手动清单，记入 commit message）：起 `wudao ui`（petLane:true 路径）→ 精灵窗发一条 → 点 ➕ → 主窗历史出现"精灵 · …"归档行、精灵清屏；工具栏切模型/深度 → 状态帧回显；Buddy 侧栏无底行；发送框 chip 与底部同名。
- [ ] **Step 4: Commit** `test(pet): 三包构建+集成冒烟清单通过（M85 小精灵会话轮换+工具栏收口）`
