# M28 推理格式矩阵 + 模型状态条目 — Design Spec

> Date: 2026-08-16. 来源:docs/research/07-pi-extensibility.md 候选 5/6(pi `packages/ai/src/types.ts:550-620` 的 compat 枚举 + model_change 会话条目)。自主决策。

## §1 reasoningFormat 矩阵(providers)
`ProviderProfile` 增 `reasoningFormat?: ReasoningFormat` 枚举(默认按 profile 预置,`WUDAO_REASONING_FORMAT` env 可覆盖):
```ts
type ReasoningFormat = "none" | "deepseek" | "zai" | "qwen" | "qwen-chat-template" | "openrouter" | "together" | "baseten";
```
- 请求侧(pi 实证形状,单点实现取代散落 if):`deepseek/zai` → `{reasoning_effort}`;`qwen` → `{enable_thinking}`;`qwen-chat-template` → chat_template kwargs 包装;`openrouter` → `{reasoning:{effort}}`;`together/baseten` → 各自 header/body 变体。现有 M16 四 profile 的变换**重构为该枚举的实现**(行为保持,字节 pin 测试更新)。
- `thinkingLevelMap?: Record<string,string|null>`(null = 该级别不支持):profile 可声明 effort→原生级别映射(如 glm thinking.type 已属此模式,统一进来)。
- 响应侧:reasoning 字段名嗅探(`reasoning_content` / `reasoning` / `thinking`)统一进枚举 —— 新端点不再改 SSE 解析器。
- `supportsReasoningEffort(url)` URL 嗅探辅助(自定义 baseUrl 时推断)。

## §2 模型状态条目(core session + cli)
- JSONL 会话支持非消息条目:`{type:"model_change", model, provider?, at}` 与 `{type:"thinking_level_change", level}`(store.load 过滤出消息,条目经新导出 `loadSessionEntries(id): SessionEntry[]` 全量返回;消息路径零变化)。
- CLI:provider/effort 变化时(如 resume 时 flag 与上次不同,或 TUI 未来切模型)在 append 消息前先 append 条目;**fork 子代理自动继承**(条目在历史里,复制即得)。
- `--continue` 时启动行显示 `resumed <id> · last model: <model> (effort <level>)`。
- wudao(T) 当前 model 元数据存条目而非旁路 —— resolveSession 读最后一条 model_change 决定显示。

## 验收
- providers 单测:每枚举值的请求/响应形状(pseudo-fetch 捕获);M16 旧测试迁移后全绿;自定义 baseUrl + 嗅探。
- core 单测:条目 append/load 过滤/条目-消息交错序;fork 继承。
- evals det-16:确定性 —— scripted 请求断言 glm/qwen/wudao 三 profile 的 effort 变换形状(现 det-06 旁新增,不依赖网络)。
- live 冒烟:`--reasoning-effort high`(deepseek)行为不变;`--provider glm --reasoning-effort high` 请求形状经 --debug 核对。
- README providers 表更新为枚举矩阵。

## 不做
TUI 运行中切模型 UI(条目地基先行);openrouter/together/baseten 无 key 仅 mock 验证。
