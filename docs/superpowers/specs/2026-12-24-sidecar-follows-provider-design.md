# 审核 sidecar 跟随会话模型身份（per-driver sidecar + 换端点必换审核）设计

日期：2026-12-24 · 状态：已获用户批准（方向 A 跟随主模型 / 作用域 B 每会话 / 方案一 工厂注入）

## 1. 问题

审核 sidecar（M45 auto 模式工具调用安全分类器）在进程启动时用 boot 配置一次性构建
（`buildSidecar(boot.config)` → `createSidecarFromConfig`），**换模型/换 provider 零处理**
（model-switch.ts 无任何 sidecar 引用）。用户切走旧 provider 后：

- auto 模式下每个工具调用的审计仍在旧端点计费/鉴权（隐藏第二消费者）
- 旧家配额尽/钥匙删 → 审核超时熔断，切 provider 救不回来
- 违反 provider 主权裁定（2026-12-21：用户的选择必须得到确保）

附带病：sidecar 是进程级单实例（主车道+全部副车道+pet 共享）——多任务并行时各
会话 provider 不同而审核恒跟 boot，且熔断状态跨车道串染。违反「只有设置是全局的」
裁定（2026-12-20）。

## 2. 用户裁定（本弧）

1. **方向 A**：切 provider/model 后审核用当前主模型（跟随）；`settings.sidecar.model`
   钉死项最高优先（显式钉=显式授权，模型串不跟随）。
2. **作用域 B**：sidecar 实例会话级——每个 driver 自建自随自己会话的 provider。
3. **方案一**：工厂注入（cli 的 buildSidecar 原样透传），key surface 留在 cli。

## 3. 设计

### 3.1 选项面改造

- **加性设计**（review 修正：`sidecar:` 直注面在测试里有 66 处用法，退役即炸）：
  `DriverSessionOptions.sidecar?: Sidecar` **保留**（直注实例——测试/旧调用面
  零扰动）；新增 `sidecarFactory?: (config: ProviderConfig) => Sidecar | undefined`
  ——两者同给时**工厂优先**。生产调用点只传工厂。
- session.ts 构造时：工厂在场→`sidecar: sidecarFactory?.(config)`（每 driver
  一份）；仅实例在场→原样用（测试形状，进程内自担共享语义）。
- 车道 preset 的 `sidecar: base.sidecar` 共享退役——`sidecarFactory` 随 base 透传，
  车道构造自建；pet 同构（ui.ts 的 pet 装配改传工厂）。
- `AgentDriverOptions` 增 `sidecarFactory`（session-engine 转发，与 resumeHistory
  同型透传）。

### 3.2 重建缝（与模型身份落地同缝同拍）

统一内部 helper：`rebuildSidecar(config)`（调 `o.sidecarFactory?.(config)`，成功→
`o = {...o, sidecar: 新实例}`；抛错→保留旧实例+警告通知）。

| 缝 | 位置 | config 来源 |
|---|---|---|
| /provider idle 落地 | model-switch.ts applyProviderSwitch（swapModelClient 旁） | landedConfig（sovereign 形） |
| /provider parked 落地 | settleParkedSwitches 轮界排空 | 停泊的 landedConfig |
| /model 同 provider 换模型 | applyModelSwitch finish | 变异后的 liveConfig 快照 |
| 采纳重放（车道/boot 带史） | agent-driver 构造尾（Bug2 同缝） | seam.resolve 的 res.config |

### 3.3 pinned 语义

`sidecarClassifierConfig` 既有逻辑天然正确：`model: settings.model ?? config.model`——
工厂以 landed config 重建时，钉死项的模型串保持、端点/钥匙随新 config 换（钥匙刷新
正是 2026-12-02 §4.1 修的形状，本弧把它从「boot 一次」推广到「每次落地」）。

### 3.4 状态语义

重建=全新实例：熔断/缓存/计数清零——换模型=重新建立信任基线，不继承旧实例的熔断
历史（跨 provider 的熔断迁移无意义）。状态帧 `sidecar.checks()/breakerOpen` 读当前
实例，各 driver 各自的数（多任务并行时状态面天然分会话）。

### 3.5 不变量（红线）

- ADR-009 分类器输入面零变化（只换端点/钥匙/模型串，不碰输入构造）。
- settings 面（timeoutMs/breakerThreshold/model 钉死）恒进程级（真设置=合法全局）。
- sidecar 禁用路径（sidecarRuntime.enabled=false）：工厂恒 undefined，行为字节不变。
- 主权一致：显式 /provider 落地的 config 是 sovereign 形（无回退链）——审核与主请求
  永远同端点（不允许审核带链主请求不带，反之亦然）。

## 4. 边界

- 工厂构建抛错：保留旧实例 + `⚠️ 审核分类器切换失败：…` 警告通知（审核不裸奔）。
- 直注实例面保留（66 处测试用法零迁移）；「两者同给工厂优先」的类型纪律以
  session.ts 单点判定承载。
- pet 车道：恒 auto 放行的逐动作审计继续成立（自己的实例，托付但有审计不变）。

## 5. 测试

1. provider 切换后分类请求落新端点新钥匙（工厂截获断言 config.provider/apiKeys）。
2. /model 切换：unpinned 分类器模型串=新模型；pinned=钉死值（端点仍随）。
3. 重建后熔断/缓存清零（旧实例高位熔断 → 切换 → 新实例 breakerOpen=false）。
4. 车道/pet 各持独立实例（A 车道熔断不影响 B；计数不串）。
5. 回归：禁用路径字节不变；ADR-009 输入面钉（既有测试族全绿）。
6. 工厂抛错保留旧实例 + 警告。

## 6. 非目标

- 审核策略/分类器提示词演进（ADR-009 冻结面）
- sidecar 独立 provider 配置面（settings.sidecar.provider 之类——钉死模型已覆盖主场景）
- 跨会话审核结果共享/缓存
