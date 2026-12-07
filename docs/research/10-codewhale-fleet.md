# 永久改进循环 · 第 5 轮:CodeWhale fleet 可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/codewhale-research.md`(file:line 证据:fleet/roster.rs、coord.rs、workflow-js/lib.rs、subagent/mod.rs、docs/FLEET.md、AGENT_RUNTIME.md + 四阶段排期)。

## TOP 候选

| # | 项 | 机制要点 | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **角色文件化 + 四层 roster** | `.wudao/agents/<role>.json`(project+personal);合并序 BuiltIn<Config<Personal<Workspace;`ShadowedProfile` 可见回执(谁被谁遮蔽)。取代硬编码 `BUILTIN_SUBAGENT_TYPES` | 1-2 天 | **M30-A** |
| 2 | **每角色 provider/model/reasoning 钉死 + fleet 冻结** | "GLM-high 审查者 over DeepSeek 构建者"—— 与我们 M28 推理矩阵直接咬合的杀手特性;任务不得覆盖冻结钉;权限=天花板与会话姿态交集 | 1 天 | **M30-A** |
| 3 | **reasoning 回执** | requested vs effective tier 双记录(各家归一化不同) | 0.5 天 | M30-A |
| 4 | **每子 agent git worktree 隔离** | `worktree:true` on Task;TTL 清理用 `branch -d` 不 `-D`(定时器上绝不丢弃未合并工作) | 1-2 天 | **M30-B** |
| 5 | **写域声明 + 重叠拒写** | `writeRoots/exactFiles` + 重叠检测;fan-in 回执保留两个冲突候选 | 2-3 天 | M31 |
| 6 | **JS workflow VM 蓝图** | `task/parallel/pipeline/budget` 全局 + `responseSchema` 校验 + allSettled 并行(失败→null)+ **Date.now/Math.random 抛错**可重放 + FakeDriver 缝 | ~5-7 天 | **M29**(与 CCB 研究互证,采纳两家长处) |
| 7 | **每 agent 成本核算** | costMicroUsd/子调用 + 旁路收集(后台调用不丢成本) | 1 天 | M30-B |
| 8 | **resume_from 谱系** | explore→implement→verify 不重读仓库;source 必须已 settled | 1 天 | M31 |
| 9 | **确定性 scorers** | exitCode/fileExists/regexMatch/jsonPath + pass/fail/partial/skip/timeout 回执(区分 transport/task/verifier 失败源) | 0.5-1 天 | M29(evals 也受益) |
| 10 | **M30 输入:类型化生命周期 mailbox** | 单调 seq、close-as-cancel、带 checkpoint 的 Interrupted、字节有界 checkpoint、短哨兵等待、"子转录不进父上下文,UI 只渲染计数" | — | M30 设计输入 |
| 11 | **免费** | manager/operator/adversarial-reviewer/consultant 教义 prompt 逐字偷(consultant 默认 reasoning high) | 0 | M30-A 内置角色 |
| 12 | **评审-修复安全** | 显式上限 + 陈旧输入 digest 钉死;无界循环禁止 | — | M31 原则 |
| 13 | **不移植** | 持久 fleet 租约/心跳、SSH+mTLS 信任层、告警、Reasoning Router(静态钉死拿 90%)、TUI 向导、Runtime API server、Rust 专有件 | — | — |
| 14 | **关键洞见** | "fleet worker = 同一无头运行时的不同启动器" —— M30 应让进程内子 agent 与后台 worker 共享终态/重试/回执 | — | M30 架构原则 |

## 排程落定
- **M29 = JS workflow 引擎升级**(CCB 1-6 + CodeWhale 6/9 双源互证:JS 脚本体 + 确定性沙箱 + hash journal + responseSchema + parallel/pipeline + 确定性 scorers)。
- **M30 = 编排原语大满贯**:open-harness 1-3(后台子 agent + Runner 缝 + 可续子会话)+ CodeWhale 1-4(角色文件化/钉死/回执/worktree 隔离)。
- M31 = 写域声明 + resume_from 谱系 + 评审-修复安全(CodeWhale 5/8/12)。
