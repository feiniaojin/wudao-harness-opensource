# M34 ask_user 工具 + @-mentions + 压缩清档层 — Design Spec(CC P8/P13b/P12)

> Date: 2026-08-17. 来源:docs/research/06 P8/P13b/P12。自主决策。

## §1 ask_user 工具(P8)
- core 新工具 `ask_user`:`{question, options?: [{label, description?}](≤4, 可空=自由文本), multiSelect?: false}`;执行时经注入的 `askUser(prompt): Promise<string>` 回调(CLI 三前端注入:TUI 内嵌选项数字选择、REPL/一次性行内提问;非交互 → 错误结果"no interactive user"(fail-closed,模型自行决策))。
- 结果 = 用户选择/输入原文;超时(默认 120s)→ 错误结果告知模型自行判断。工具风险标注 `requiresUserInteraction` 样式(description 注明);权限:免询问(它就是问用户)。子 agent 不可用(fork/隔离集均排除 —— 只有顶层会话能问)。

## §2 @-mentions(P13b)
- TUI/REPL 输入与一次性 prompt 中的 `@<相对路径>`(词边界、无空格、glob 不支持):提交前展开 —— 读取文件(走 read_file 同款约束与 2000行/50KB 截断),替换为 `<file path="...">\n内容\n</file>` 后随 prompt 发送;文件不存在 → 保留原 token 并附一条 dim 提示。展开发生在 prompt 进入会话前(KV:追加语义,天然安全)。
- 多个 @ 按序展开;同一文件重复 @ 只展开一次。

## §3 压缩清档层(P12)
- compaction 前置免费档 `clearTier`:在 microcompact 之前,把"超过 keepRecent 且已被 MetaNote/读状态覆盖或工具结果 >30k chars"的最旧工具结果直接替换为 `[Old tool result content cleared]`(无摘要、确定性);能压进阈值即不触发更贵档位。tier 标注 `tier: 0`。

## 验收
- 单测:ask_user 三前端注入/非交互拒绝/超时/选项校验;@ 展开/不存在保留/重复去重/截断;clearTier 阈值内清档即止/不破坏配对/tier 0 事件。
- det-24:确定性 —— @file 展开进 ModelInput;clearTier 在阈值边缘省掉 tier-1(脚本模型 + 注入大结果)。
- live:模型中途 ask_user 二选一,用户选 1 后继续;`@README.md 总结` 一次到位。
- 全量绿(det 27)。

## 不做
ask_user 的表单/多轮追问(单问单答);@ 目录/glob 展开;clearTier 的选择性保留策略(纯 oldest-largest)。
