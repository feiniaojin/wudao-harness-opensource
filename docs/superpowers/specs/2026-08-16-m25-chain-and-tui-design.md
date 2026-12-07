# M25 使用链路完善 + TUI 视觉重做 — Design Spec

> Date: 2026-08-16. Status: 设计已确认(用户:"链路+视觉重做")。共享契约已先行落 main(`fbe6bb7`):`compacted` 事件带 `tier/trigger`、`HistoryEntry` 增 `divider`、`UseAgentResult` 增 `ctxTokens`。

## §A 链路修复(数据支线 A:use-agent.ts / index.ts / repl.ts)

**A1 TUI 恢复历史渲染**:`useAgent` 初始化时把 `initialMessages` 转写为初始 `HistoryEntry[]`(置入现有 history state;模型侧 messages 灌入逻辑不变):
- 首条为 `{kind:"divider", text:"resumed <sessionId前8位> · N messages"}`(sessionId 经 useAgent opts 新增字段传入);
- user 消息 → `{kind:"user"}`;无 toolCalls 的 assistant → `{kind:"assistant"}`(Markdown 渲染);
- 带 toolCalls 的 assistant 轮与其后连续 tool 消息 → 折叠为一条 `{kind:"tool", name:"<first-tool>", summary:"n tools: a,b,c", resultPreview:末个结果前 80 字}`(不回放 diff/board 细节 —— 恢复视图是索引不是重放);
- todo 看板 tool result → `{kind:"board"}`(现有渲染);
- `[system note:` / 标记消息( `[compacted summary]` / `[todo board` stub)跳过或按 notice 处理。
- 转写函数 `resumeEntries(messages, sessionId): HistoryEntry[]` 纯函数导出,单测覆盖各形态。

**A2 REPL 恢复**:`runRepl` opts 增 `resumeHistory?: AgentMessage[]; sessionId?: string`;messages 灌入 state;启动打印一行 `resumed <id> (N messages; last: <末条 assistant 前 60 字,无则 "…">)`,不回放全文。index.ts `--no-tui` 分支传入(与 TUI 同源 resolveSession)。

**A3 一次性恢复提示**:runReal 加载历史后打印 `resumed <id> (N messages)`(仅当 history 非空)。

**A4 压缩透明化**:TUI/REPL 的 `compacted` 渲染升级为 `♻️ context compacted 49.8k → 12.1k · tier-2 · at turn boundary (continuing…)`(用 `formatTokensK`;tier/trigger 映射:1→"micro-compact"、2→"summary";threshold→"pre-call"、boundary→"turn boundary"、immediate→"overflow");数据由现有事件携带,A 支只改 use-agent 的 notice 文案与 REPL 行。

**A5 上下文水位**:useAgent 维护 `ctxTokens` —— `used = max(estimateTokens(systemPrompt, tools, messages), 最后一次 usage.promptTokens)`,`window = opts.compaction?.contextWindowTokens ?? 64000`;每轮 model_call 前后更新(setCtxTokens);水印 ≥ 阈值(0.8×window)时置 `nearLimit: true`(字段扩展为 `{used, window, nearLimit}`)。

## §B 视觉重做(渲染支线 B:theme.ts 新建 + 渲染组件 + app.tsx)

**B1 主题** `tui/theme.ts`:`export const T = { accent:"cyan", dim:"gray", ok:"green", warn:"yellow", err:"red", board:"magenta" } as const` + `SEP = "─"` 间距常量;所有组件颜色引用 T,不许再散落字面量。

**B2 轮次结构**:Static 条目间统一空行;user echo `› ` 用 accent;工具行 CC 风格 `⏺ <tool>`(name 默认色、参数 dim)+ 结果预览缩进 dim;错误工具 `⏹`(err 色);edit/board/notice 沿用但配色走 T。

**B3 Spinner 动画**:busy 工具行帧动画 `⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏`(useEffect + setInterval 100ms,组件卸载清理),行尾 `(Ns)` 计时。

**B4 底部状态栏**(替换现散落页脚):单行 `wudao · <model> · <session8> │ ctx <used-k>/<window-k>[⚠] │ cache <N%> │ ▣ d/t`,ctx nearLimit 时在水位后附 `⚠`(warn 色);无值的部分整段省略。顶部 banner 保留一次。

**B5 输入区**:`›` accent、光标块、hint 行 dim;多行续行缩进对齐(现有 input.tsx 微调配色)。

**B6 验收渲染**:resume divider 渲染(契约 divider case 已在 app.tsx 落地,B 保持);所有新旧形态有 ink-testing-library 断言(含 stripAnsi 容差)。

## 工程与验收
- 双 worktree 并行:A = `use-agent.ts/index.ts/repl.ts`(+tests);B = `theme.ts`(新)+ 渲染组件 + `app.tsx`(+tests)。契约已在 main,两支无文件交集。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿;真机 pty 冒烟:`--continue` 打开 TUI 即见折叠历史;长任务触发压缩见 ♻️ 明细;状态栏显示 ctx/cache/board。

## 不做
终端内滚动回看(Ink Static 交给终端滚动条);主题配置文件(色板先常量);REPL 视觉重做(REPL 是 fallback,只加 A2 恢复支持)。
