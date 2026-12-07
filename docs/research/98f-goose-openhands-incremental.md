# 98f. goose / OpenHands 周增量 Digest（2026-09-02）

> 子代理 C 增量调研。区间证据均来自本地 git（只读，未 pull）。对照锚点：wudao-harness 本地仓库。
> 预期低产出成立：**6 个候选全否**（3 个"已有/领先"、3 个"无面/负裁决"），另 1 条零成本目录数据注记。无入队弧。

## 区间概述

- **goose** `7d650ebd..7259c051`（+9 commits，32 files）：gdk 文档内容一等公民、桌面未发送输入保持、zai 默认模型修正 + glm-5.3-flash、openrouter 迁移 goose-providers、uniffi 构建修复、4 个 deps bump。
- **OpenHands** `3469b769..b4428e1f`（+7 commits，33 files）：diff 统计修正、cron 编辑模态框、会话启动自动加载 workspace hooks、DOMPurify 补丁、cloud settings 入口 + org 传递 + cloud skills 列表（后四者纯 cloud/前端自身，预否）。

## 逐项裁决

### goose

**G1. gdk 一等文档内容支持（#11629, 7259c051）— 否（无面 + 范式已有）**
- 机制：新增 `DocumentContent` 会话内容类型；按 provider 翻译（OpenAI `file`+data-URI / Anthropic `document`+base64）；媒体类型白名单 `SUPPORTED_DOCUMENT_MEDIA_TYPES=["application/pdf"]`（goose-provider-types/src/documents.rs:11,16）；被丢弃文档替换为带原因的显式桩 `[document "x" (text/csv) not sent: reason]`（documents.rs:44-52，原因枚举：媒体不支持/provider 不支持/assistant 角色限制）。
- 否的理由：(a) wudao 的显式降级桩范式已有且同源（dsh parity）——`packages/core/src/attachments.ts:135` `imageOffloadPlaceholder` 固定字节桩 + `offloadRequestImages`(:146) 从最旧逐张卸载直到预算内、全放不下时整请求仍发出（fail-closed on bytes）；(b) 文档(PDF) 输入需要模型原生支持，wudao 模型底座（国产推理模型）无 PDF 输入面，`packages/providers/src/models.ts:21-37` 视觉能力只到 `glm-*v` 图片线；(c) 686 行里 5 个 provider format 翻译是 goose 多 provider 矩阵的体量成本，wudao 引入无收益。适配成本 M，收益 0。

**G2. 桌面未发送输入跨导航保持（#11494, 4ad43df42）— 否（已有，且 wudao 机制更简）**
- 机制（goose）：React `draftRef` 提升到路由出口之上，存活于组件卸载；所有输入路径（键入/听写/粘贴/历史/文件插入）收口到单一 `applyInputValue` 漏斗写入 draft（ui/desktop/src/components/ChatInput.tsx:247-257）；恢复走 mount effect 而非 `initialValue` prop（:540-553，注释明确 prop 每键变会重置状态）。
- wudao 已有等价物且**更简**：`packages/web/src/components/App.tsx:807` App 级 `draftRef`，composer 在 **unmount 时**停泊（park）draft（:812），"an unsent draft must not silently die with the page"（:806）；停靠种子在输入区隐藏的每个过渡重播（:1156-1159，ui-review-r2 I1），并覆盖"权限弹窗打断输入中"场景（:827-829）。goose 需要每键写 ref 的漏斗，wudao 单点捕获于 teardown，天然覆盖全部输入路径——同范式更优实现，无可引。已知残余（FileViewer per-tab 编辑草稿，App.tsx:2401 单实例）已在 advanced-mode follow-up 清单 #1 排期，与本提交无关。

**G3. zai 默认模型修正 + glm-5.3-flash（#11674, 3cb6434a0）— 否（wudao 领先）**
- goose 修正 `glm-5.3[1m]`→`glm-5.3`（OpenRouter 风格变体标签误当 API model id）并新增 glm-5.3-flash（fast_model）与 glm-5.2。
- wudao `packages/providers/src/config.ts:246-256`（glm-code profile，bigmodel Anthropic 线）已是 `defaultModel: "glm-5.3"` + `glm-5.3-flash` 双 1M 目录——与 goose 修正后的目录一致，wudao 从未犯 `[1m]` 错。唯一上游新信息：**glm-5.2**（1M、非 reasoning 线，goose zai.json 未标 reasoning）。零成本数据注记：若用户点名需要，`config.ts` models 数组加一行即可，不构成弧。

**G4-G9. 其余（否）**：openrouter→goose-providers 迁移（goose 内部 crate 重组）、uniffi 构建修复（gdk 产物）、jsonschema/chacha20/postcss/cargo 4 个 deps bump——均为上游自身工程，无 wudao 映射面。

### OpenHands

**O1. diff 统计对 `--`/`++` 开头 hunk 行的正确计数（#17071, 1a34e0222）— 否（无面）**
- 机制：旧实现对全文跳过 `+++`/`---`/`@@` 前缀行，导致**内容本身以 `--`/`++` 开头**的删除/添加行被误判为文件头而漏计；新实现改 `inHunk` 状态机——`diff --git`/`index` 重置、`@@` 进入 hunk、仅在 hunk 内计 `+`/`-`（src/utils/git-diff-stats.ts:12-40）。
- wudao 无 diff 统计面：`grep -rn "diffStat|countUnifiedDiff|additions.*deletions"` 于 packages/apps 无命中；`startsWith("-")` 命中全是参数解析（packages/cli/src/args.ts、git-safety.ts）。无 +N/-N 计数消费方即无此 bug 类。若将来做 diff 统计，此状态机模式（头只在 hunk 外有效）是现成正解，记于此即可。

**O2. cron 编辑模态框 + croniter 镜像校验器（#16964, 50144692e）— 否（负裁决维持，无超越点）**
- 机制：前端 `automation-schedule.ts` 新增 149 行 cron 校验/人性化——接受 croniter 全集（5-7 字段、@alias、月/日名、无界 step），含逐字段界检查与 `*/10 * * * *` 示例（src/utils/automation-schedule.ts:116-160）。
- 否的理由：(a) cron/automations 域 wudao 已负裁决且语义五处文档化（`docs/research/99-import-queue-2026-09-01.md:53`：漏跑塌缩一次是既定语义，schedules.ts:16,79,168,389,447；重开条件=实测多进程 daemon 双跑）；(b) croniter 镜像校验器**比** wudao 契约更宽（wudao scheduler.ts:470 明确 5 字段、无 L/W/?/#/别名）——照搬即放宽自有契约，属倒退；(c) wudao 调度无 UI 编辑面（模型经工具自管），无宿主。automations webhook 早已 parked（99 号 :62）。

**O3. 会话启动自动加载 workspace hooks（#16971, 021206dc6）— 否（架构性 bug 类不存在于 wudao）**
- 机制（OH 的 bug）：前端↔agent-server 分离架构下，会话设置无 `hook_config` 时启动请求根本不带上 workspace 的 `.openhands/hooks.json`——hooks 静默失效直到用户打开设置页。修复在 start-conversation 临界路径并行 fetch `POST /api/hooks`（hooks-service.ts:26 `loadWorkspaceHooks`），5s 超时（注释：SDK 60s 默认会拖死启动）、无本地 backend/旧版 server/不可达全部优雅降级 null（:33-48）。
- wudao 对照：单进程 CLI，hooks 于会话构造时**急切**从 workspace 根加载——`packages/cli/src/hooks-config.ts:178` `loadHooksSettings(workspaceRoot)`（含 untrusted-project 抑制门），`packages/cli/src/extension-state.ts:32` 引入、`:156` `composeAgentHooks` 与扩展 hooks 合成。"每会话远程拉取被遗漏"这一失败类在单进程架构中不存在；M62 additionalContext / M63 hooks2（det-49）已覆盖生命周期。无引。另：OH 的"workspace hooks 查找不 walk 父目录"（hooksProjectDir 注释，#16907）与 wudao workspace 根语义一致，无分叉。

**O4-O6. 其余（否）**：DOMPurify 绕过补丁（他们前端依赖自身）、cloud settings 统一入口（#16883，Agent Canvas cloud UI）、org 传递/cloud skills 列表（cloud 会话域）——皆 OH cloud/前端自有物。

## 结论

**全否，0 弧入队。** 6 候选中 3 个被证伪为"已有/领先"（G2 draft 桩 wudao 机制更简、G3 glm 目录 wudao 领先、G1 降级桩范式同源已有），3 个为"无宿主面/负裁决维持"（O1 无 diff 统计面、O2 cron 负裁决、O3 单进程无此 bug 类）。唯一记录：glm-5.2 目录一行数据注记（G3）+ O1 的 inHunk 状态机作为"将来做 diff 统计时的正解"备忘。本周两上游增量对 wudao 无增量价值，符合预期。
