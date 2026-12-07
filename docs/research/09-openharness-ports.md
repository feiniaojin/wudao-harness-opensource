# 永久改进循环 · 第 4 轮:open-harness 可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/openharness-research.md`。核心判断:其 runner/middleware 与我们的 hooks/gates/steering 是**不同轴**(run 级洋葱 vs loop 内拦截)—— 非替代关系;真正值得搬的是编排原语。

## TOP 候选

| # | 项 | 机制要点(file:line 见完整报告) | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **AgentRegistry 后台子 agent** | `task({background:true})` 即返 `bg-N`;模型得 `agent_await`(all/allSettled/any/race)+ `agent_status`/`agent_cancel`;maxConcurrent/timeout/autoCancel/父 abort 联动(agent-registry.ts 322 行)—— 正确的"模型即编排器"原语 | ~300 行,2-3 天 | **M30 主菜** |
| 2 | **Runner/Middleware 缝** | `Runner = (history,input,{signal}) => AsyncGen<AgentEvent>`;`Middleware = Runner => Runner`;洋葱外先(runner.ts 39 行)—— 第三方 run 级关注点(遥测/预算/持久化)安家,不动 loop.ts;与 hooks 共存 | ~120 行,1 天 | M30 随 1 |
| 3 | **模型驱动的可续子 agent 会话** | `task(session:{mode:new\|resume\|fork,id})` + 单写者守卫 + tool XML 里的 session_id 让**模型**学会复用子上下文(agent.ts:791-944);我们 JSONL 可直接背书 | 1.5-2 天 | M30/31 |
| 4 | **类型化 UI 事件分类** | `oh:` 命名空间 data parts + 类型守卫;子 agent 事件带 `path:[]` 祖先链 —— TUI 事件协议的模板 | 1 天 | M3x TUI |
| 5 | **abort 部分内容保留** | 从流式 partial 合法合成 assistant 消息,abort 后历史仍可续(agent.ts:432-451)—— 检查我们 loop 的 abort 路径(已有 "(interrupted)" 合成,可能已等价;核对) | 0.5 天 | 核对后定 |
| 6 | 小件 | Retry-After 头 + 抖动重试;hasYieldedContent 守卫(任何 delta 后绝不重试 run);动态 SubagentCatalog;MCP 单服务器裸名规则;`Use offset=N` 统一分页契约;M27 skills 交叉核对项(name 正则/路径先级覆盖/附属文件清单) | 各 <0.5 天 | 混入相关里程碑 |
| — | **不移植** | 其压缩(2 相 vs 我们 5 段)、权限(单回调 vs 5 层)、会话持久化(全量存 vs append-only JSONL)、无工具中间件 | — | — |
| — | **双方都没有**(我方绿地) | provider 池化、限流、token 预算(M29 从 CCB 搬)、steering、stop-gates、evals、workflow | — | 保持领先 |

## 排程更新
- M28 = pi reasoningFormat 枚举 + 模型状态条目(不变,07 号研究)。
- M29 = CCB workflow-engine 升级(不变,08 号研究)。
- **M30 = open-harness 编排原语:后台子 agent + Runner/Middleware 缝 + 可续子会话**(本轮 1-3)+ 小件混入。
