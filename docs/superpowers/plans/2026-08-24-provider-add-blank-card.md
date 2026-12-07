# 添加供应商 → 置顶空白卡片 + 详情补全 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 「＋ 添加供应商」不再弹内联表单，改为在卡片列表**最前面**插入一条空白供应商卡片并选中，右侧详情面板变成补全表单（id/名称/baseUrl/推理格式），创建后无缝转为普通编辑态——与现有编辑供应商的交互完全一致。

**Architecture:** 纯 web（packages/web）。ProviderTab 移除内联 addform，新增 client-side 草稿态（`draftNew` 布尔 + 草稿卡片渲染在列表 index 0）；ProviderDetail 列在草稿态渲染创建表单（同一 `.provider-detail` 外壳与样式类），成功走既有 `settingsSaveProvider` op（payload/回执与旧表单一字不差）。零 ops/协议改动。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- **零行为变更红线**：创建 op 仍是 `settingsSaveProvider(id, {baseUrl, reasoningFormat, models: []})`（label 非空才带），回执文案 `已添加供应商 X —— 保存 Key 后即可使用` 不变；删除/保存/测试/切换 lanes 零改动。
- **草稿卡片**：仅 client-side（不发任何 op）；渲染在 `provider-cards` 列表最前（index 0，搜索过滤时也在最前）；`aria-current="true"` 选中态；名称「新增供应商」+ 中性 dot + meta「未保存」；卡片上不提供除「✕ 取消草稿」外的任何执行按钮（保持卡片零编辑面红线的延续——草稿卡片唯一例外是取消）。
- **取消语义**：✕ 按钮、详情「取消」按钮、选中任一真实卡片——三者都丢弃草稿（不弹确认，草稿无成本）；切换 tab（组件卸载）自然丢弃。
- **创建表单（详情列草稿态）**：字段 id（可编辑，占位「id(字母开头,如 my-gateway)」）/ 显示名称（可空）/ Base URL（必填）/ 推理格式 select（沿用 `REASONING_FORMATS`）；「创建」按钮 disabled 条件与旧表单一致（id/baseUrl trim 非空、非 pending）；创建成功 → `notify(既有回执)` + 选中该 id + 丢弃草稿 + `refresh()`（与旧 createProvider 行为一致）。
- **id 冲突**：沿用 op 端既有校验（server 拒绝已存在 id → `⚠️ 添加失败:{error}` toast），前端不新增重复检查。
- 既有测试更新不弱化：addform 的 DOM 断言改为草稿卡片 + 详情创建流断言；编辑/删除/切换/权限/无障碍断言全部保持。
- 测试在 `packages/web/tests/`，聚焦 only。

---

### Task 1: ProviderTab 草稿卡片 + ProviderDetail 创建态

**Files:**
- Modify: `packages/web/src/components/ProviderTab.tsx`（移除 addform；`draftNew` 态；草稿卡片；详情列草稿分支）
- Modify: `packages/web/src/components/ProviderDetail.tsx`（或新增轻量 `NewProviderDetail` 同文件导出——实现者按耦合度择小；草稿态表单复用 `.provider-detail` 样式类）
- Modify: `packages/web/src/styles.css`（草稿卡片视觉：中性 dot/虚线边框或 `data-draft="true"` 变体；创建表单间距沿用既有 detail 表单类）
- Test: `packages/web/tests/provider-tab.test.tsx`（更新 add 相关；追加草稿流）

**Interfaces:**
- Consumes: 既有 `client.settingsSaveProvider`、`notify`、`refresh`、`REASONING_FORMATS`、`.provider-detail`/`.provider-card` 样式体系。
- Produces: DOM——草稿卡片 `.provider-card[data-draft="true"][data-provider="__draft__"]` 置于 `.provider-cards` 首位；详情列草稿态含 `input.add-id`/`input.add-label`/`input.add-baseurl`/`select.add-format` + 「创建」「取消」按钮（类名沿用旧表单，测试选择器迁移成本最低）。

**Steps:**
- [ ] 1. RED：更新/追加测试——
  - 点「＋ 添加供应商」：`.provider-cards` 首个子元素为 `[data-draft="true"]` 卡片（文本「新增供应商」「未保存」），内联 addform 不再存在；详情列出现 `input.add-id`。
  - 填 id/baseUrl 点「创建」：发 `settingsSaveProvider` op，payload `{baseUrl, reasoningFormat, models: []}`（label 空则不带）；回执 `settingsSaveProvider` ok reply 后 toast 文案 + 草稿卡片消失 + 新卡片选中（aria-current）。
  - 「取消」/ 草稿卡片「✕」/ 点任一真实卡片：草稿丢弃，详情回到对应真实卡片。
  - id 或 baseUrl 为空：「创建」disabled。
  - 既有编辑流（保存 baseUrl、删除、切换、Key lane）回归绿。
- [ ] 2. GREEN：实现（`draftNew` state；`selected` 解析处草稿态短路——草稿态详情优先于 `selectedId`；`createProvider` 逻辑迁入详情草稿分支，op 调用逐字保留）。
- [ ] 3. styles.css：`[data-draft="true"]` 变体（虚线边框 + 中性 dot 色）；确认创建表单视觉与编辑态 detail 一致。
- [ ] 4. 聚焦测试（provider-tab + provider-detail + settings-page + settings-tabpanel-a11y）绿 + `tsc --noEmit` → 提交 `feat(web): add provider as a blank lead card completed in the detail panel`。

---

## 版本与交付（controller）

- bump **0.2.5**（9 manifests + cli version.ts + desktop Cargo/tauri；**先 build 后 pack**——0.2.4 的 dist 过期教训）→ desktop:build + smoke + 4 tarball → 快评 → 交付。
