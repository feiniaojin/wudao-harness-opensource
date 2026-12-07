# KV-cache 调研 · 二:deepseek-harness 深读 + 两份调研整合(M24 设计输入)

> Date: 2026-08-15. 源码证据:`.superpowers/dsh-cache-research.md`(deepseek-harness,下称 dsh)与 `.superpowers/pi-cache-research.md`(Pi)。前篇:`04-kv-cache-pi-analysis.md`。

## dsh 十三条(按价值排序,★ = 优于 Pi)

1. ★**前缀稳定是架构定理而非约定**:每个请求从 append-only session log 派生;**运行时不变量伴随器**每次在 `llm/stream` 处用全新 Session 重建请求并比对;e2e 门**强制要求正向 cache-read tokens**(`agent.ts:340,486` + notes/2026-07-05)。
2. ★**压缩摘要调用复用暖前缀**(与 Pi 相反):摘要请求字节级重放 system+tools+被压区域,只在尾部追加 user 指令 —— 摘要调用本身**命中 KV cache**,不用为摘要付两次全价(`region.ts:488-514`)。
3. **三段式压缩梯**:模型无关的工具结果修剪(8192/4096/1024 字节阶梯)先落地 → 0.8×window 头锚定压缩(0.16 retainRatio 逐字保留尾部)→ provider 413 有界反应式恢复。
4. **动态上下文永不进 system prompt**:time/cwd 走**durable user-role snapshot**,只在变化时追加("supersedes earlier snapshots")。
5. **工具 canonical 排序**(字典序或 pin 的 `toolOrder`);会话中工具集变化落为可 diff 的 durable `request/header` 事件,而非静默缓存 miss。
6. reasoning_content 只在 tool-call 轮回放;文档化 `""`-never-`null` 规则(null 会**永久砖化**该会话后续每一轮的前缀)。
7. read 2000 行上限 + offset 续读;可替换 **spill seam**:全量输出落会话命名空间存储,结果里只给不透明 locator。
8. fork 子 agent 共享父会话**字节一致的完成轮前缀**;子 agent pin 成 one-shot(可续行的子 agent 多出的 report 工具会排在继承历史之前、破坏前缀);父会话只收最终输出。
9. Provider 亲和走头(`x-deepseek-harness-session-id` 等)+ 字节一致 body;usage 同时解析 `prompt_cache_hit_tokens` 与 `prompt_tokens_details.cached_tokens` 为**互斥计数**。
10. ★**TUI 页脚实时显示会话 cache N%**(含明确定义的分母)。
11. ★**制度化**:仓库级规则 —— 每个包的 README 必须携带 `#### KV Cache effect` 章节;缓存回归有专门 Agent Notes。
12. 压缩替换语义文档化:"被替换区间之前的前缀保持可复用"(头锚定)。
13. 净效果:与 Pi 相同的命中要素,但每一项都被升级为**强制不变量、durable 事件、或复用缓存的辅助调用**。

## 整合:三家对照表

| 维度 | Pi(99.9%) | dsh | wudao 现状 | M24 取向 |
| --- | --- | --- | --- | --- |
| 历史形态 | append-only(约定) | append-only(**不变量+伴随器校验**) | append-only(约定,无校验) | 学 dsh:重建不变量测试 |
| 度量 | cache-stats 模块 | usage 双字段 + TUI 页脚 + e2e 正命中门 | **无** | 学 dsh(最重差距) |
| 工具结果上限 | 2000行/50KB + offset | 同 + spill seam | read **无界**;run_command 64KB 无落盘 | 学 Pi+spill |
| 压缩时机 | window−16k | 0.8×window,三段梯 | 64k−16k 过早 + 直接破前缀 | 学 dsh 阈值+梯次 |
| 摘要调用 | 躲缓存(fresh id) | **复用暖前缀** | 独立请求(全额) | 学 dsh(省一倍) |
| 动态上下文 | cwd 放 prompt 尾 | user-snapshot,不进 prompt | cwd/platform 在 prompt(静态,可) | 保持,规则文档化 |
| 工具排序 | 固定数组序 | canonical + durable 变更事件 | 固定序(无变更事件) | 规则文档化即可 |
| reasoning | 回放+补空串 | 同,文档化 null 陷阱 | 不回放(真机验证兼容) | 保持,补文档 |
| 制度 | — | README 强制 KV Cache 章节 | — | 学 dsh |

## M24 设计要点(由整合导出,待用户确认后出 spec)

1. **度量(最优先)**:providers 解析 usage 两字段 → LoopEvent 增 `usage` → CLI 每轮 info 行 + 会话汇总;TUI 页脚 `cache N%`;live eval 新增**正命中断言**(dsh 式 e2e 门)。
2. **后缀瘦身**:read_file 增 `offset`/`limit`,默认头截断 2000 行/50KB + `"(N more lines — offset=…)"`;run_command(及 read spill)全量落 `.wudao/spill/<session>/`,结果给 locator;glob/grep 对齐双上限。
3. **前缀定理**:det-06 升级为**序列化字节前缀断言**;新增"同 log 重建一致性"测试。
4. **压缩经济**:阈值 64k−16k → `0.8×window`;tier-2 摘要调用改为**暖前缀重放**(字节一致 + 尾部指令),摘要输出上限沿用 24k。
5. **制度**:README 增 `#### KV Cache effect` 章节;CLAUDE.md 增补"缓存即不变量"DNA 条目。
