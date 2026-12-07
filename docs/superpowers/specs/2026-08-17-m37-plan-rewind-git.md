# M37 Plan Mode + 文件历史 Rewind + Bash Git 安全 — Design Spec(CC P9/P14b/P6)

> Date: 2026-08-17. 来源:docs/research/06 P9/P14b/P6。自主决策。

## §1 Plan Mode(P9)
- `/plan <目标>` 进入计划模式:本 run 工具白名单 = 只读(read/glob/grep/agent_status),loop 结束产出**计划文档**(todo_write 建板即计划);`/plan` 提示模型输出结构化计划(目标/步骤/风险/验证)。用户 `ok`(或短确认)→ 以该板进入执行;`改 <意见>` → 计划轮继续修订。
- 实现:REPL/TUI 命令分支 + 该轮 gates(todo gate 自然强制"计划=板");执行轮恢复正常工具。`--plan` flag 一次性等价。

## §2 文件历史 Rewind(P14b)
- harness 侧改动快照:每次 write_file/edit 成功前,旧内容存 `.wudao/history/<session>/<seq>-<basename>`(含 mtime/hash 的 index 行追加 `.wudao/history/<session>/index.jsonl`);`/rewind` 列出本会话改动(序号/文件/时间/操作),`/rewind <n>` 恢复该步之前的全部状态(按序回滚到 n,逆序恢复);`/rewind last` = 最近一步。
- 回滚后消息历史不删(追加一条 notice "files rewound to step n");模型经 MetaNote 获知文件已回滚(读状态表同步失效)。

## §3 Bash Git 安全(P6)
- run_command 执行前静态检查(git 仓库内):高危 git 命令(`reset --hard`/`clean -fd`/`push --force`/`checkout -- .`/`branch -D`)→ 权限询问升级为明确警告文案(列命令与风险);非 git 仓库跳过。不拦截,只让用户知情(权限管线决定)。

## 验收
- 单测:plan 模式工具白名单/计划板产出/确认流转;rewind 索引/多步回滚/逆序/读状态失效/MetaNote;git 高危检测矩阵(命令前缀/参数位置/别名大小写)。
- det-27:确定性 —— plan run 只读白名单生效(scripted 越界工具调用被拒);rewind 三步改两文件回滚到步 2 内容正确;`git reset --hard` 触发警告文案。
- live:`/plan 加个功能` → 板 → ok → 执行;`/rewind last` 真回滚。
- 全量绿(det 30)。

## 不做
plan 的多方案对比;rewind 跨会话;git 命令语义级解析(正则前缀即可,误报可接受、漏报靠白名单收敛)。
