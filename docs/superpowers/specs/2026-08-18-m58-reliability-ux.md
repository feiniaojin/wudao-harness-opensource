# M58 可靠性与体验包 — Spec

> Date: 2026-08-18。范围锁定自 docs/research/21(#2-#9、#12) + 22(#3) + 23(#1/#3/#5)。原则:可靠性主件治"流挂死/上下文溢出无反应",小件全部带确定性验收;**禁止照搬**(每件都有 wudao 侧的落点裁决)。

## §A 主件一:413 反应层(reactive compaction)
- **分类**:providers 将"上下文超限"错误分类为类型化 `ContextLengthError`(HTTP 413,或 message 含 `context length`/`maximum context` 的 400/500;判定函数单测穷举真实样本:DeepSeek/GLM/Qwen/OpenAI 兼容各家文案)。**不重试**该类错误(重试阶梯跳过),上抛。
- **反应**:loop 捕获 → 立即走压缩梯(tier0→2,M52)→ 暖前缀重放重试**一次** → 仍超限则硬错误(明确文案:建议 /clear 或缩小任务)。补偿标注(M24 教义):`cold turn expected` + 断裂归因记入 turn_usage 回执。
- **守卫**:每 turn 至多一次反应压缩;与自动压缩共用单次守卫防死亡螺旋(见 §thrash)。
- 验收:scripted model 第 1 次抛 ContextLengthError、第 2 次成功 → 断言发生压缩、重试成功、回执带 cold-turn 标注;二次仍超限 → 硬错误文案。

## §B 主件二:流空闲看门狗
- **语义**:模型流式响应期间,超过 `streamIdleTimeoutMs`(默认 45000,settings+env `WUDAO_STREAM_IDLE_MS` 可配)未收到任何 chunk → abort 本次 fetch,抛类型化 `StreamIdleError`,交既有重试阶梯(指数退避,M56)。**只在流活跃期间计时**(工具执行、权限询问、用户交互不计入);重试对模型侧无感(请求幂等,前缀缓存不受影响——断言)。
- 验收:scripted stream 停发 chunk → 看门狗触发 → 重试成功;正常慢流(间隔 < 阈值)不触发;工具执行期间不误杀。

## §C 小件(12)
1. **acceptEdits 模式**:permission mode 增第四档(shift+tab 循环 default→acceptEdits→auto→read-only);文件编辑类工具(write_file/edit_file/apply 补丁类)免问,其余按当前档。模式是运行时状态,**不入系统提示前缀**(缓存断言)。
2. **/compact focus**: `/compact focus on X` 把 focus 指令并入 tier-2 摘要 prompt(dual-summarizer 不变);WUDAO.md/AGENTS.md 的 `## Compact Instructions` 节在会话启动解析,常驻摘要指令。
3. **压缩抖动熔断**:连续 2 次压缩后、≤2 turn 内再次触发压缩阈值 → 停止自动压缩,显式报错(thrashing detected:建议 /clear、--fork 新会话或 /context 检查大对象),不再循环。静态兜底不变。
4. **技能可见性**:SKILL.md frontmatter `disable-model-invocation: true` → 不进描述列表(零驻留直至 `/skill:name`);settings `skills.overrides: {<name>: {disableModelInvocation: true}}` 同效(两层并集)。
5. **--fork-session**: `wudao --resume <id> --fork-session` → 复制 JSONL 到新 UUID 并 resume 新 id,原会话文件不动(branch.ts 既有指纹语义沿用)。
6. **双击 Esc 回退**:TUI 空闲态 400ms 内连按两次 Esc = 执行 `/rewind last`(M37 checkpoint);忙碌态维持现有单 Esc abort,不冲突。
7. **/resume worktree 过滤**:位于 git worktree 内时,会话列表默认按该 worktree 的 workspaceRoot 过滤;`--all` 看全部。
8. **git 状态注入**:会话启动 + 分支/HEAD 变化时(廉价指纹:HEAD sha + porcelain 计数),经 **MetaNote 通道**注入块:branch、ahead/behind、未提交概要(porcelain -b 短式,截断)。**只走 MetaNote 投影,绝不进稳定前缀**——CC 把 git 快照放系统提示导致同目录顺序会话仅在快照匹配时共享缓存(24 号研究),我们避免该耦合。
9. **GitHub Action 封装**:`action.yml`(composite,调 headless one-shot)+ 示例 workflow + README 节。无新运行时代码。
10. **跨会话历史**: `~/.wudao/history.jsonl`(全局 home;字段 {text, project, ts});提交即追加;TUI/REPL 上箭头初始历史按当前 project 过滤回填;1 万行滚动截半。测试用 WUDAO_GLOBAL_HOME 隔离。
11. **技能混合重注入**:压缩 tier-2 后,**最近 1 个**被调用的技能体重注入(截 5000 字符,行边界回退,复用 capText);更早的保持 `[SKILL_PRUNED]` 标记。重注入体是压缩边界处的新消息(cold-turn 补偿已由 §A 框架覆盖)。
12. **bang 模式 + effort 透传**:TUI/REPL 输入 `!cmd` → 本机 shell 执行(用户自触发,不过权限网关,同 CC 语义),stdout 截 16k,连同命令作为下一条用户消息的前缀上下文;tier-2 摘要请求透传会话 `reasoning_effort`。
13. **模型/effort 切换缓存成本标注**(24 号研究 #1):`/model` 切换回执附"下轮缓存冷(模型缓存命名空间不同)"提示;Web picker 跨模型行加同款 hint;`/effort` 仅当 provider 按缓存键区分 effort 时提示(OpenAI 兼容前缀不变 → 不提示,避免谎报)。不做阻断式确认。

## 批次与文件所有权(并行 worktree)
- **批 A(core+providers)**: §A/§B/§3/§11/§2(摘要 prompt 在 compaction.ts)。文件:core/src/loop.ts、compaction.ts、providers/src/openai-compatible.ts。
- **批 B(cli+tui)**: §1/§4/§5/§6/§7/§10/§12(bang)。文件:cli/src/permission.ts、skills.ts、repl.ts、tui/*、driver/*、commands/*。
- **批 C(cli ctx+docs)**: §8/§9。文件:cli/src/project-context.ts、MetaNote 接线、action.yml、README。
- **批 D(evals,串行收尾)**: det-44 + 全量验证。
合并序:A→B→C→D(A/B/C 文件不相交)。

## 验收(det-44 + 单测)
- det-44:413→压缩→重试成功且带 cold-turn 标注;看门狗触发重试;acceptEdits 编辑免问/命令仍问;抖动熔断显式报错;focus 短语与 Compact Instructions 节出现在摘要指令;disable-model-invocation 技能不在列表、`/skill:` 可调;fork 后新旧 id 并存且原文件字节不变;bang 输出前缀进消息;history 跨进程回填;git 块存在且不含敏感内容。
- 缓存门:暖重放后 cache-hit 不回归(det-12 live)。
- 全量:pnpm build && pnpm test && pnpm eval(≥48)。

## 不做
413 云端换窗(CC 的 extended-context provider 特性);Slack/Web 工具(已排 M59/M60);skillOverrides 的更细矩阵(只做 disableModelInvocation)。
