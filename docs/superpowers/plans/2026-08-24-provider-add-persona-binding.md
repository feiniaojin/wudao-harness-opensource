# 创建供应商表单带 Persona 绑定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增供应商的详情补全表单（iter5 的 NewProviderDetail）加上「Persona 绑定」行（三态 + 层选择），创建时**同一个 op** 顺带写入绑定——不用先创建再回来编辑。

**Architecture:** 纯 web（packages/web）。后端零改动：`settingsSaveProvider` 的校验器（packages/providers/src/registry.ts:118-129）已接受 `persona?: string | null`（可带 `<id>:layers` 限定，未知 id 可保存 fail-closed，null=强制无）。NewProviderDetail 复用编辑态 ProviderDetail 的绑定行模式（personaList 拉取 + 哨兵值三态下拉 + qualifyPersonaSpec 层选择器），创建 payload 按三态带 `persona` 键。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- **后端零改动红线**：不改 registry.ts / server / driver 的任何代码；`settingsSaveProvider` op 的既有形状与校验照原样消费。
- **payload 三态**：`跟随全局`（缺省）→ **不带** `persona` 键；`绑定 id`（可带层限定，如 `claude-code:headers`）→ `persona: "<spec>"`；`强制无` → `persona: null`。与编辑态保存的 echo 语义一致（packages/web/src/protocol.ts ProviderCard.persona 注释）。
- **绑定行 UX 与编辑态逐点一致**：同一组选项（跟随全局 / persona 列表 displayName (id) / 未注册兜底不需要——创建态从空选起 / 强制无）+ 同一层选择器（PERSONA_LAYER_CHOICES，全部层=纯 id）；层选择仅在绑定 persona 时生效（编辑态同一规则：未绑定时只记忆选择，不产生 persona 键）。
- **创建流其余不变**：id/label/baseUrl/reasoningFormat 字段、创建按钮 disabled 守卫、回执文案、三路取消、草稿卡置顶——iter5 行为全部保持。
- **零 ops 变更**：仍是单个 `settingsSaveProvider(id, {baseUrl, reasoningFormat, models: [], ...persona?})`。
- 既有测试更新不弱化；测试在 `packages/web/tests/`，聚焦 only。

---

### Task 1: NewProviderDetail 加 Persona 绑定行

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`（NewProviderDetail 组件内加绑定行；可提取编辑态与创建态共用的绑定行小组件——实现者按耦合度择小，避免大重构）
- Test: `packages/web/tests/provider-tab.test.tsx`（创建流追加 persona 断言）

**Interfaces:**
- Consumes: `client.personaList()`、`PERSONA_LAYER_CHOICES`/`qualifyPersonaSpec`/`splitPersonaSpec`（persona-schema.ts）、编辑态哨兵值 `PERSONA_FOLLOW_GLOBAL`/`PERSONA_FORCED_NONE` 模式。
- Produces: 创建表单 DOM `.provider-detail` 内「Persona 绑定」`select.detail-persona` + `select.detail-persona-layer`；创建 op payload 按三态带/不带 `persona`。

**Steps:**
- [ ] 1. RED：追加测试——
  - 默认（跟随全局）：创建 op payload `not.toHaveProperty("persona")`。
  - 选 persona + 层「仅 headers」：payload `persona: "claude-code:headers"`（以测试 fixture 的实际 id 为准）。
  - 选「强制无」：payload `persona: null`。
  - 层选择器在未绑定 persona 时选层：payload 仍不带 `persona`（记忆不生效规则）。
  - 绑定行选项来自 personaList 回复（跟随全局/列表/强制无）。
- [ ] 2. GREEN：实现（NewProviderDetail 内 `personaDraft: string | null | undefined` 本地态，初始 undefined；personaList 挂载拉取一次；创建时按三态展开进 payload——其余创建逻辑一字不动）。
- [ ] 3. 聚焦测试（provider-tab + provider-detail + settings-page + settings-tabpanel-a11y）绿 + `tsc --noEmit` → 提交 `feat(web): persona binding rides the provider create form`。

---

## 版本与交付（controller）

- bump **0.2.6**（9 manifests + cli version.ts + desktop Cargo/tauri；先 build 后 pack——cli filter 名是 `wudao-harness`）→ desktop:build + smoke + 4 tarball → 快评 → 交付。
