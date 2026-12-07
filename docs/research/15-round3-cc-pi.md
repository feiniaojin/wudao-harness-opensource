# 第三轮扫荡 · 批次 A:CC sourcemap + pi(深挖)

> Date: 2026-08-17。完整报告:`.superpowers/round3-cc-pi.md`(18 项排序,file:line 全证)。与 14 号(B 批)合并排期。

## TOP 新候选

| # | 项 | 要点 | 去向 |
| --- | --- | --- | --- |
| 1 | **pi 压缩正确性包** | 永不在 tool result 处切;单轮>keep 预算 = 双摘要合并;链式 span 从上次 firstKeptEntryId 续;`reason: manual\|threshold\|overflow` + willRetry | **M52** |
| 2 | **pi branch-summary 机制** | 公共祖先游走、16k 保留预算 newest-first、跨嵌套摘要的读/改文件累计、`<conversation>` 文本序列化(杀"继续而非总结")、摘要挂目标分支位 | M53 |
| 3 | **pi 树形导航编辑** = 消息编辑 UX:选 user 消息 → 叶=其父+文本回编辑器 → 重提生成分支 | M53(TUI/Web) |
| 4 | **CC LSP 被动诊断管线** | publishDiagnostics→pending→批内+跨轮 LRU 去重→severity 排序→10/文件 30/总上限→attachment;先以 tsc/eslint 为源 | **M51(与 B1 baseline-diff 合流)** |
| 5 | CC shadowed 权限 lint + doctor 上下文警告 | unreachable 规则 {reason,shadowedBy,fix} + CLAUDE.md>40k/描述膨胀警告 | M52(与 B4 合流) |
| 6 | CC /context 报告 | 按真实投影(压缩边界→collapse→microcompact 后)计数 + 分类/分服务器/分 prompt 节 | M52 |
| 7 | CC diff 边沿 | `$`/`&` 转义、函数替换器、5s 超时、切片→文件 hunk 重编号 | M51 顺手 |
| 8 | pi 压缩后用量诚实 | footer 显 unknown 直到压缩后有真 usage(不显陈旧前值) | M51 顺手 |
| 9 | CC statusline JSON 契约 | 全量机器可读(cost/context/worktree/rate-limits,来自 AppState)喂用户脚本,300ms 去抖 | M53 |
| 10 | CC /commands 契约 | isSensitive 脱敏、immediate 旁路、skill context:'fork'、paths glob 可见性、onDone 流 | M53 |
| 11 | **CC /branch 教训** | fork 必须携带 content-replacement/elision 记录,否则 resume 解冻全文 → 缓存 miss + 超量 —— **审计我们 fork/export 路径** | **M51 立即审计项** |
| 12 | 二级池 | pi SQLite 会话后端(写租约/懒 FTS/分支视图)、CC 本地遥测分类学、output-styles 5 层、prompt 模板 args、树选择器精化、CBOR 协议 | M53+ |

**M51 定案(合流三批最高杠杆)**:eval 统计学(B3)+ 诊断 baseline-diff(A4+B1 便宜步)+ Tool 接口扩展(B2)+ 顺手三小件(diff 边沿 A7 / 压缩后用量诚实 A8 / fork 记录审计 A11)。
