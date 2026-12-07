# Persona 层限定引用 + Panel 修复打磨 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让「选 claude-code 只用 headers 不用提示词」可用（层限定引用贯通绑定/全局默认），修 header 显示空 bug，打磨 Persona 设置界面。

**Architecture:** 复用既有 `<id>[:layers]` 语法（providers `parsePersonaSpec`）扩展两个持久化引用点（providers.json 卡片 persona、settings.json persona.id）；web 侧修 wire 页签默认页 + 加层选择器 + 视觉打磨。

**Tech Stack:** 既有栈（TS/ESM、vitest、React web）。零新依赖。

## Global Constraints（摘 spec §10，红线）

- **字节等价**：无 persona / 无绑定 / 无默认路径输出与今日逐字节一致（纯 id 解析为无 layers 限定）。
- **三态不变**：卡片 persona 字段三态 round-trip 不变（缺省=跟随全局 / 字符串=绑定[可带 `:layers`] / null=强制无）。
- **fail-closed**：坏 spec / 未知 id → 警告 + 该层按不存在处理（回落链继续），不崩、不卡保存。
- **请求序列化零改动**：layers 遮罩在既有 resolvePersona/effectiveLayers 内生效。
- 层集固定 `headers|body|prompt`，多选 `+` 连接（parsePersonaSpec 既有语法，不新造）。
- 测试全部放 `packages/*/tests/`（仓库约定），聚焦测试 only（全量用户门控）。

---

### Task 1: 层限定引用贯通（providers/cli/server）

**Files:**
- Modify: `packages/cli/src/commands/persona.ts`（resolveActivePersona ~:127-150 及解析链）
- Modify: `packages/cli/src/provider-registry-ops.ts` / `packages/cli/src/settings-ops.ts`（若保存侧校验在此；server 侧 `packages/server/src/index.ts` 对应 ops 有校验则同步）
- Test: `packages/cli/tests/persona-commands.test.ts`（追加）、`packages/cli/tests/settings-ops-persona.test.ts`（追加）

**Interfaces:**
- Consumes: `parsePersonaSpec(spec) → {ok:true, id, layers?} | {ok:false, error}`、`resolvePersona(persona, layers?)`（providers 既有，`@wudao-org/providers` 已导出）。
- Produces: `resolveActivePersona(registry, sources)` 返回值新增 `spec?: string`（effective 限定形式，如 `claude-code:headers`；无限定为 undefined）——T2 UI 与后续记录用。

**Steps:**

- [ ] 1. RED：追加测试——
  - `resolveActivePersona` binding `"claude-code:headers"` → resolved 为 claude-code 且 `layers={headers:true}`（resolved 携带 layers）、`spec="claude-code:headers"`；default `"codex:prompt"` 同理。
  - binding `"ghost:headers"`（未知 id 带限定）→ warning + 沿链回落 default；`"claude-code:bogus"`（坏层名）→ warning + 回落。
  - 纯 id（`"claude-code"`）→ `layers` 为 definition 默认（无显式遮罩）、`spec` undefined——**与今日行为一致**（字节等价红线）。
  - 保存侧：settingsSet `persona.id` 接受 `"claude-code:headers"`（合法）与拒绝 `"claude-code:bogus"`（400 带字段路径）；provider 卡片 persona 字符串同样校验。
- [ ] 2. GREEN：`resolveActivePersona` 内 binding/default 字符串先过 `parsePersonaSpec`——`ok:false` → warning（含 error 文本）+ 该层按不存在（现回落逻辑不变）；`ok:true` → `lookupPersona(registry, parsed.id)`，resolved 带 `resolvePersona(def, parsed.layers)` 的 layers 与 `spec`（仅当有 layers 限定时设）。
- [ ] 3. 解析链下游（session-engine / app.tsx / slack 的 chain 调用点）零改动验证：链传的是字符串，解析集中在 resolveActivePersona——grep 确认无第二处自行 lookupPersona 的 binding/default 路径。
- [ ] 4. persona_change 记录：reason 既有；值字段带上 effective spec（若 JSONL 记录当前只写 id，则改写 spec）。
- [ ] 5. 聚焦测试（两文件）绿 → 提交 `feat(persona): layer-qualified bindings and global default (<id>:layers)`。

### Task 2: Panel wire 修复 + 层选择器（web）

**Files:**
- Modify: `packages/web/src/components/PersonaPanel.tsx`（wire 默认页 + 徽章 + 全局默认层选择器）
- Modify: `packages/web/src/components/ProviderDetail.tsx`（绑定行层选择器）
- Test: `packages/web/tests/persona-panel.test.tsx`（追加）、`packages/web/tests/provider-detail.test.tsx`（追加）

**Interfaces:**
- Consumes: Task 1 的后端接受 `id:layers` 字符串值（本任务只写字符串，无新 op/协议变更）。
- 层选择器固定选项：`全部层`（写纯 id）/ `仅 headers`（`id:headers`）/ `仅 prompt`（`id:prompt`）/ `headers+prompt`（`id:headers+prompt`）。body 层不单列（有 body 的 persona 少，YAGNI；全部层可选到它）。

**Steps:**

- [ ] 1. RED：追加测试——
  - wire 自动跳页：选中 headers 只在 anthropic 的 persona（claude-code fixture）→ 初始 wire 态为 `"anthropic"`；三 wire 全空 → 保持 `"openai-chat"`。
  - 徽章：wire 页签渲染行数（headers+body 合计），空 wire 徽章为 0。
  - 全局默认选择器：选 persona + 层 `仅 headers` → settingsSet 位置参数值为 `"claude-code:headers"`；切回 `全部层` → 值回纯 id。
  - ProviderDetail 绑定行：三态 + 层选择器组合写入卡片 payload 的 persona 字符串（`"codex:prompt"` 形态）；`强制无`/`跟随全局` 不带层。
- [ ] 2. GREEN：实现（初始 wire 计算用 personaGet 的 definition headers/body 键；层选择器仅在选择器非空时有值）。
- [ ] 3. 聚焦测试绿 → 提交 `feat(web): persona layer selector + wire tab auto-select with count badges`。

### Task 3: Persona 界面视觉打磨（web，零行为）

**Files:**
- Modify: `packages/web/src/components/PersonaPanel.tsx`、`packages/web/src/components/ProviderDetail.tsx`（仅 className/结构/文案；样式复用 `packages/web/src/index.css` 既有类，必要时小步追加）

**Steps:**

- [ ] 1. 对齐设置页既有观感：master 列表行（名称+来源徽章+层摘要）层级清晰；detail 表单标签/输入/帮助文案间距统一；wire 页签条与既有 tab 条同风格；下拉（全局默认/绑定/层）用与其他 tab 的 select 相同的样式类；删除确认与错误回显样式统一。
- [ ] 2. 零行为红线：Task 2 测试全部保持绿（不改测试）。
- [ ] 3. 聚焦测试（panel + provider-detail）绿 → 提交 `style(web): persona settings visual pass`。

---

## 版本与交付（controller 执行）

- 三任务后：版本 bump **0.2.2**（8 manifests + `packages/cli/src/version.ts` + desktop Cargo/tauri —— 0.2.1 漏 bump 的教训，守护测试会卡 cli）。
- 打包顺序（用户指令）：先打包（4 tarball + dmg + smoke）→ sonnet 快评 → 交付安装命令。
