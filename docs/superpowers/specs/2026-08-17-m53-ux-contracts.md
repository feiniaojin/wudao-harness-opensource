# M53 会话分支 UX + statusline/commands 契约 + 消融旗标 — Spec(第三轮 · 第三包)

> Date: 2026-08-17。来源:docs/research/14 #8/#9 + 15 #2/#3/#9/#10。**时序:OOM 热修与 M52 合并之后开工**(重触 app.tsx/driver)。

## §1 会话分支:消息编辑 UX(pi 树形导航)
- **编辑上一条 user 消息**:TUI/Web 中 ↑ 历史召回已有;新增 `/edit <n>`(列出最近 user 消息,n 选择)→ 文本回到输入框可改 → 重新提交 = **从该消息的父节点开启分支**(旧轮保留在树上,`/tree` 可视化分支拓扑);会话 JSONL 增 `branch` 条目(parentUuid 链已有天然支持 —— 会话存储本就 append-only,分支 = 新消息带 parentUuid 指向被编辑消息之父)。
- `/tree`:ASCII 分支树(主干 + 分叉点 + 当前叶);`/switch <n>` 在分支间切换(重建该叶链为活跃历史,其余保留)。
- Web UI 同步(协议 status 增 branches 概要;编辑入口 = 消息 hover 编辑按钮)。

## §2 branch-summary(pi 16k 预算)
- 切换分支时,若目标分支与当前叶的分叉点早于压缩边界 → 公共祖先游走生成 **branch-summary**(16k 保留预算 newest-first,读/改文件累计),作为切换后的首条注入(一次性,不持久为对话)—— 防止"切回旧分支重读全部"。

## §3 statusline JSON 契约(CC)
- `wudao statusline --json`:全量机器可读状态(model/provider/mode/session/ctx/cache/sidecar/bg/board/cost-if-any)输出到 stdout(供用户自定义状态栏脚本消费;TUI 内部状态栏同源数据);300ms 去抖由消费端负责。
- driver 增 `snapshotForStatusline()` 纯函数(单一数据源)。

## §4 /commands 契约扩展(CC)
- 斜杠命令(内置+plugin+extension+skill)统一元数据:`{name, description, isSensitive?(参数脱敏显示), immediate?(旁路排队直接执行), sources}`;`/help` 与联想菜单展示 description;`isSensitive` 命令的联想预览用 `<redacted>`。
- skill 调用增 `context: "fork"` 选项(skill 在隔离 fork 中执行,结果回主线)。

## §5 消融旗标 + 工具描述审计(book/CC)
- 全特性 `--no-<feature>` 开关矩阵(sidecar/verify/diagnostics/language/review-fork/steering/gates/loop-safety/elision…每特性一个,统一 args 表;evals 可用其做消融对照);README 配置参考全表更新。
- 工具描述审计:核心工具 description 各补 1-2 个**真实示例与负边界**(book: 示例使正确率 72→90%)—— read_file/edit/run_script/glob/grep/task 优先。

## 验收
- 单测:分支创建/切换/树渲染/branch-summary 预算;statusline 快照形状;命令元数据矩阵与脱敏;消融旗标解析与特性关断字节等价(pin 既有 det 在各关断下仍绿);描述审计无 token 爆炸(总长预算)。
- det-38:编辑→分支→切换→branch-summary 注入 全链 scripted;--no-sidecar 关断下 det-30 跳过路径验证。
- live:/edit 改上一条重跑;/tree 查看;statusline --json 真机输出。
- 全量绿。

## 不做
分支合并(merge back);树形可视化图形化(TUI 保持 ASCII);cost 追踪(依赖 provider 计费,后置)。
