# 79 — I1 follow-up: `<plan-approved>` wrapper uuid+parentUuid chain

> Ticket: doc 40 I1 评审 Minor — "repl 站点 wrapper 无 uuid/parentUuid（既有一致性项）"。
> Provenance: 实施者代理 429 中死于 repl.ts 修改完成、index.ts/测试未写；控制器收养补完（index.ts 站点 + 测试 + 双突变 + 报告）。scoped review 等 API 配额恢复后补。

## 1. 缺陷

`appendPlanApprovalTrace`（plan.ts:111-119）自 I1 起给审批词推 uuid+parentUuid 链，但紧随其后的 `<plan-approved>` wrapper（注册 synthetic 标记，authz-evidence.ts:81）在两站点裸推无链：

- `repl.ts`（原 :1930）：`runTurn(buildPlanExecutionPrompt(board), false)` — runTurn 的第 3 参 `branchLink`（:920 签名，:935-941 消费）就是为此设计的休眠缝。
- `index.ts`（原 :1617）：`state.messages.push({ role: "user", content: buildPlanExecutionPrompt(board) })` 裸推。

链断后果：wrapper 节点在 branch 树/`parentIndex` 解析中退化为 fingerprint 键（role+length+content hash），与 M53 分支语义不一致——trace 有真 uuid 而 wrapper 无。

## 2. 变更

**`packages/cli/src/repl.ts`**（死代理草稿，控制器核验保留）：
- 新增 `appendPlanExecutionWrapper(messages, content)`（:392-400）：fresh uuid + parentUuid = `nodeKey(messages[last])`，形状与 `appendPlanApprovalTrace` / driver submitCore 完全一致。供 one-shot 直推。
- 新增 `buildPlanExecutionBranchLink(messages)`（:402-407）：返回 `{uuid, parentUuid?}` 供 runTurn 第 3 参。
- 站点 :1961：`runTurn(buildPlanExecutionPrompt(board), false, buildPlanExecutionBranchLink(state.messages))` — 唤醒休眠缝。

**`packages/cli/src/index.ts`**（控制器补）：
- import 行 :36 扩 `appendPlanExecutionWrapper`。
- 站点 :1616-1622：裸推改 `appendPlanExecutionWrapper(state.messages, buildPlanExecutionPrompt(board))`。

**runTurn 消费语义核验**（:935-941）：branchLink 进 push 的 uuid/parentUuid 字段——"persistence-only metadata, never serialized to the provider"（M53 注释原文）。M24 无涉：ModelInput 字节不变。

## 3. 测试（`packages/cli/tests/plan-approval-wrapper-uuid.test.ts` 新文件，7 测）

纯函数 5 测：
1. trace→wrapper 链：wrapper.uuid 新铸 ≠ trace.uuid；wrapper.parentUuid === nodeKey(trace)；content 逐字节不变。
2. 空历史：wrapper 有 uuid 无 parentUuid（appendPlanApprovalTrace 先例，plan.ts:117）。
3. 无 uuid 的 assistant 前驱：parentUuid 落 fingerprint 键（nodeKey 语义，非跳过）。
4. branchLink 对象：parentUuid === nodeKey(trace)；形状匹配 runTurn 第 3 参类型。
5. branchLink 空历史：无 parentUuid。

静态扫描 2 测（Phase 2b 范式，无真 CLI spawn）：
6. repl.ts 站点正则：`runTurn(buildPlanExecutionPrompt(board), false, buildPlanExecutionBranchLink(state.messages))`。
7. index.ts 站点正则：`appendPlanExecutionWrapper(state.messages, …)` + import 行 + 旧裸推 not.toMatch 反钉。

## 4. 确定性验收

- TDD：测试先写（含静态钉），修复前纯函数 5 测红于 import 失败；修复后 7/7 绿。
- 双突变：去 repl 第 3 参 → 测 6 红（`1 failed | 6 passed`）；index.ts 还原裸推 → 测 7 红；恢复后 7/7 ×3 稳。
- `npx tsc --noEmit` 0 错（依赖包先 build）。
- 邻域回归：plan / wrapper-uuid / approval-trace-e2e / permission-phase2b 四文件 **42 passed + 3 gated-skip**（E2E 须 `WUDAO_E2E=1`，I1 既定）零回归。

## 5. 边界与披露

- 触 `repl.ts`（+2 helper +1 站点 +注释）、`index.ts`（import +1 站点）、新测试文件。`appendPlanApprovalTrace`、`buildPlanExecutionPrompt`、runTurn 体内零改。
- 死代理把两 helper 放 `repl.ts`（非 `plan.ts`）：可议——但 index.ts 本就 import repl.js（:36），且 helper 依赖 runTurn 语义就近；plan.ts 保持纯 prompt 构造。控制器裁定保留。
- index.ts 站点在 stdin 非 TTY 时 approvalLine 为空串 → `planConfirmApproves("")` false → 不达 wrapper 推（裸推旧路径同样），行为不变。
