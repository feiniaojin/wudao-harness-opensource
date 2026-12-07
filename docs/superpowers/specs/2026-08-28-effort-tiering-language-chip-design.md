# 推理档三级配置 + 输入框语言 chip — 设计 spec

> 2026-08-28 用户试用反馈：「设置页面的推理档藏得太隐蔽了，建议有全局的，然后每个服务器提供者也能配，就像现在的 persona 一样。偏好，最好在会话输入下面也可以操作修改。」
> 形态裁定（用户睡前选项）：**偏好全局+逐供应商+chip 持久（推荐）** + **强度持久化 + 语言 chip（推荐）**。

## §1 推理档解析链（persona 式三态）

**存储**：`~/.wudao/providers.json` 注册表行新列 `effort?: string | null`——与 `persona` 列同文件同形状：
- 键缺省 = **跟随全局**（不写键，历史行字节不变）
- 非空串 = **绑定档位**（须 ∈ REASONING_EFFORTS，fail-visible 拒行）
- 显式 `null` = **不发送**（提供方不支持 reasoning_effort 参数时的显式关）

**解析链**（一条纯函数，boot 与供应商切换共用）：

```
--reasoning-effort / WUDAO_REASONING_EFFORT（flag/env 钉死，最高）
  > 会话 /effort 覆盖（modelLive.effort，现状不变）
  > 注册表行 effort 绑定（本弧新增）
  > 全局 model.defaultEffort（settings.json，已有键）
  > 模型/引擎缺省（不发）
```

**供应商切换语义**：切换成功时 modelLive.effort **重置为新供应商的绑定链值**（绑定 ?? 全局）——切到哪家电就带哪家配的档；切换后再 /effort 则会话覆盖重新生效。这是对现状（effort 粘住跨供应商）的有意行为变更，notice 文案写明。

## §2 语言 chip（输入框下方）

**双旋钮**（夜移 012 的两分法直接暴露）：
- 回答语言 `LanguageBlockMode`：auto / on(中文) / off —— 现有 env `WUDAO_LANGUAGE_BLOCK`
- 思考语言 `ReasoningLanguageMode`：auto / zh / en / off —— 现有 env `WUDAO_REASONING_LANGUAGE`

**解析链**（每旋钮独立）：

```
WUDAO_NO_LANGUAGE=1（消融，全杀，最高）
  > 会话覆盖（/language 新 lane，modelLive 同款 languageLive）
  > 全局 settings language.reply / language.reasoning（新键）
  > env WUDAO_LANGUAGE_BLOCK / WUDAO_REASONING_LANGUAGE
  > auto
```

**UI**：新 `LanguageSelector` chip（EffortSelector 同款 .pop/.menu 机械，IconGlobe）——菜单两组各四选（自动/中文/英文/关闭；思考组无「英文回答」歧义按 zh/en/off 呈现）+ 每组尾「设为默认」行（写 settingsSet，持久）；普通点击 = 会话级（下一轮生效）。

## §3 UI 三处（推理档）

1. **偏好 tab**「默认推理档」行：读现有 `defaultEffort`，写走 settingsSet `model.defaultEffort`（不新增存储；档位集 = REASONING_EFFORTS）。
2. **供应商详情卡**「推理档绑定」行：三态选择（跟随全局 / 指定档 / 不发送），seeds from settingsStatus providers[].effort，save payload 回显（F1 整行替换规则——漏回显会杀绑定）。
3. **强度 chip** 菜单尾「设为 {provider} 默认」：读 settingsStatus 当前行（含 persona/wire/headers）→ 回显 + effort 写入 settingsSaveProvider；成功后 chip 标签刷新。普通档位点击仍是 `/effort` 会话级（现状零变化）。

## §4 协议增量（全部 additive）

- `settingsStatus.providers[].effort: string | null | undefined`（三态原样）
- `settingsStatus.settings.languageReply / languageReasoning`（解析后的有效值 + 来源可从键存在性推断）
- gateStatus（会话状态）增 `language: { reply, reasoning }`（会话有效值）
- settingsSet 新键：`model.defaultEffort`（复用既有写路径）、`language.reply`、`language.reasoning`
- settingsSaveProvider config 接受 `effort` 键（providers 包 validator 把关）

## §5 测试表

| 面 | 测试 |
| --- | --- |
| providers | 注册表 effort 三态 roundtrip（缺省不写键/绑定/null）；非法档位拒行（fail-visible） |
| cli 解析 | `resolveEffortDefault` 优先级矩阵（绑定>全局>缺省）；boot 链吃到绑定；供应商切换重置到新绑定链值；/effort 会话覆盖在切换后失效重置 |
| cli 语言 | `resolveLanguagePreference` 优先级（消融>会话>settings>env>auto）双旋钮；boot 读 settings；/language 会话 lane 下一轮生效；gateStatus 暴露会话语言 |
| cli 写 | settingsSaveProvider 持久化 effort（echo 齐则绑定不死）；settingsSet language.* 两键 roundtrip |
| web | 偏好行（读 defaultEffort 写 settingsSet）；详情卡三态绑定 + 回显；强度 chip 菜单尾持久化写路径（mock settingsStatus→settingsSaveProvider payload 断言）；LanguageSelector 两组菜单 + 会话/持久双路；切换供应商后 chip 标签跟新绑定 |

## §6 非目标

- 偏好 tab 其它项（记忆/默认界面）不动；不逐供应商配语言（语言跟会话/全局走，跟人走比跟端点走合理）。
- 不做语言块的 per-prompt 检测调整（M47 detectChinese 权威不动）。
- TUI/REPL 侧不加语言 UI（env 仍可用；/language 命令 lane 天然可用）。
- 模型缺省档、thinkingLevelMap 映射体系不动。

## 实施切片（每片 TDD：RED → 最小实现 → GREEN → commit/push）

- S1 providers 注册表 effort 列
- S2 cli 读链（绑定读取 + 解析纯函数 + boot/切换接线 + settingsStatus 三态）
- S3 cli 写链（settingsSaveProvider effort + settingsSet language.*）
- S4 cli 语言会话 lane（/language + languageLive + gateStatus）
- S5 web 全表面（协议类型 + 偏好行 + 详情卡 + 双 chip）
- S6 全包聚焦回归 + tsc + push + ledger

## 交付后记（as-built，2026-08-28 夜）

- **模型 chip 前置（用户反馈，S5 之前落地）**：用户同日反馈「模型选择的这个弹窗，太丑了，而且不要用弹窗」——模型选择器已从 ModelPicker 弹窗改为 ModelSelector 下拉 chip（ba00a1e，chips 家族续员）。本 spec 的 S5 LanguageSelector 直接继承该下拉 idiom（EffortSelector 的开合/外点关闭/Esc 重聚焦机制逐字复用），不再考虑任何弹窗形态。
- **S5 落地与 §5 测试表的偏差**：①语言/强度 chips 同时上了高级 + 极简两处 composer（SimpleMode/SimpleComposer 穿层透传）；**buddy 侧栏刻意只保留模型 chip**（与 #261 的 model-chip 范围对齐，避免 sidecar 塞满）。②发现并修复一个 spec 未预见的陈旧值：`settingsStatus.current.effort` 原本只读 env 档——会话中途 `/effort` 后，web 强度 chip 及其「设为 {provider} 默认」footer 会持久化旧值。修法 = S4 language overlay 的同款：agent-driver 增 `getEffort()` 访问器（读 modelLive，即使 model 块为 null 也可用——裸 harness 无 statusline）+ withSettingsOps 把会话档覆盖到 `current.effort`（cli `language-session.test.ts` S5 钉测试）。
- **settingsSaveProvider 是全量替换**（`providers[trimmed] = validated.value`）：任何从 chip/详情卡发起的注册表写都必须整卡回显，裸 `{effort}` 会吃掉整行——`providerEffortSavePayload`（protocol.ts 纯函数，custom 全回显 vs builtin-overlay 两条 lane）是所有非 ProviderDetail 入口的唯一构造器。
