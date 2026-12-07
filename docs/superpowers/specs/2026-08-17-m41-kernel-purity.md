# M41 内核纯化 + 架构成文 — Spec("trust-laddered hybrid kernel" 命名与固化)

> Date: 2026-08-17. 动机:用户架构之问;M40 后四层一梯已稳定,把"机制在核、策略在外"从事实升格为**命名模式 + 物理纯化**。自主决策。

## §1 内核纯化(零行为变化)
- 审计 `packages/core/src`:凡是**策略默认值**(可由部署方合理选择的行为)不得埋在内核 —— 已知项:registry 的 `DEFAULT_GRACE_TOOLS=["todo_write"]`、`DEFAULT_CHILD_TURNS=20`、`DEFAULT_MAX_CONCURRENT=3`、`FORK_REFUSED_TOOLS` 集合(机制,保留)、grace 语义本身(机制,保留)。处理:这些默认**上移到构造参数**(cli 传入),core 保留类型与语义、不保留取值;cli 侧集中一个 `kernel-policy.ts` 作为唯一策略取值点。
- 纯度判据:core 中除类型/常量契约(如 SUMMARY_MARKER、TODO_BOARD_PREFIX 这类**协议**字符串)外,不存在"部署方可换 opinion";grep 审计清单入报告。
- 全部现有测试不改语义地迁移(cli 测试补传策略值);1422+ 测试全绿,det 32/32 不变。

## §2 架构成文(ARCHITECTURE.md 升格)
- 命名:**Trust-Laddered Hybrid Kernel**(四层 monorepo + 四档信任扩展梯)。
- 新增:**机制/策略清单表** —— 逐模块标注(loop/tools/compaction/session/registry/roster… = 机制;hooks-config/permissions/roles 值/skills/plugins/extensions = 策略);**与全插件化微内核的对照**(公平引 docs/research/05、07:dsh 把不变量加回插件体系 vs 我们让不变量本来就是内核;各自代价);**六对张力**落位图;扩展梯四档的能力/风险矩阵。
- 语言:工程论文风,给"被引用"留钩子(模式名、判据、反例)。

## §3 ADR 集(`docs/adr/`)
- 8 篇轻量 ADR(每篇 ≤40 行:Context/Decision/Consequences):①TS 从零造 loop ②core 零依赖+机制/策略分离 ③信任四档扩展梯 ④KV-cache 为架构不变量 ⑤推理矩阵一等公民 ⑥append-only JSONL 会话 ⑦门控在 loop 而非 hook ⑧evals 作为行为契约层。素材全部来自既有 spec/research,不新造结论。

## 验收
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(零行为变化,策略值上移后有 cli 侧 pin 测试)。
- ARCHITECTURE.md 含命名模式+清单表+对照节;ADR 8 篇落盘;README 链接。
- 报告附内核纯化 grep 审计表(前/后对照)。

## 不做
把 cli 拆成独立"policy engine"包(收益/扰动比不划算);对外论文/博客。
