# M52 压缩正确性包 + 权限 lint + CtxInspect + /context + onboarding — Spec(第三轮 · 第二包)

> Date: 2026-08-17。来源:docs/research/14 #4/#5/#6 + 15 #1/#5/#6。前置 M51 已并。

## §1 pi 压缩正确性包
- **永不在 tool result 处切**(tier2 cutoff 现已 pairing-safe;补:tier0/tier1 边界同样对齐);
- **单轮超预算** = 双摘要合并(该轮的 history 摘要 + turn 前缀摘要,而非整轮丢弃);
- **链式 span**:tier2 从上次压缩的 firstKeptEntryId 续(以会话条目标记而非消息内嵌 —— 用 M35 appendEntry 存 compact 边界 id,resume 后续链);
- **compacted 事件增 reason: manual|threshold|overflow**(现 trigger 已有,补 manual 语义 —— 手动 /compact 命令顺手新增)。

## §2 权限规则 lint(CCB + CC 双源)
- `wudao perms lint` 纯函数:检测 settings permissions 里被遮蔽的 unreachable 规则(同工具前缀先后覆盖、deny-first 层级导致的死规则)→ `{rule, shadowedBy, fix}` 列表;团队警示(shared-vs-personal 语义留给注释)。

## §3 CtxInspect 工具 + /context 命令(CC)
- `ctx_inspect` 工具(~80 行):返回当前 token 占用分解(system/tools/messages/压缩态/窗口)—— 模型第一次能看见自己的预算;
- `/context` 命令:按**真实投影**(压缩边界→collapse→microcompact 先跑)计数,分类分解(分类别/分 MCP server/分 prompt 节),TUI/Web 展示。

## §4 onboarding 文档系列(learn-claude-code)
- `docs/onboarding/`:常量-loop-先行结构 + 每机制一句 motto + 重组式章节 + 与参考对比表;README 链接。

## 验收
- 单测:压缩四子项矩阵(boundary 对齐/双摘要/链式续/manual reason);lint 遮蔽矩阵;ctx 分解算术;文档构建无死链。
- det-37:tier2 链式续(resume 后二次压缩从上次边界);lint 检出 fixture 死规则;ctx_inspect 形状。
- live:/context 真实分解;压缩大任务观察 reason 标注。
- 全量绿(det 37 + live)。

## 不做
pi 的 16k branch-summary 预算(M53);lint 自动修复(仅报告);真 LSP。
