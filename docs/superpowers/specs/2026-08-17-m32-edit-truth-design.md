# M32 Edit 硬化 + 上下文真相 — Design Spec(CC P2/P10/P13)

> Date: 2026-08-17. 来源:docs/research/06 P2/P10/P13。自主决策。

## §1 Edit 硬化(P2)
- **读状态新鲜度**:core 维护 per-session 读文件表(path → {content hash, mtime, lineCount})——`read_file` 成功即记录;`edit`/`write_file` 执行时若目标 mtime ≠ 记录 mtime → 错误结果"file changed since your last read — re-read it"(fail-closed,防盲改);未读过 → 现有行为不变(允许首次写,但 edit 需先读的 prompt 规则仍生效)。
- **模糊匹配阶梯**(edit):精确未命中 → 引号归一(“”‘’→"'")再试 → 首尾空白容差 → 仍无 → 错误附"closest candidate"片段(±4 行编号)教学式提示;唯一命中即执行并在结果注明匹配层级。
- **replace_all** 参数(默认 false)。
- 结果格式:±4 行编号片段(带行号),替代裸 OK。

## §2 外部变更注入(P13)
- 每轮模型调用前(压缩检查后):对读状态表中"当前仍被引用"的文件做 mtime 探测;变化者重读,构造 `<file_changed path=...>` diff 片段(unified 头 + 变更 hunk,8KB 上限)作为 **user 消息追加**(append-only,缓存前缀安全);探测限每轮 ≤5 文件、总开销 ≤20ms(表大小截断)。
- 注入后更新读状态表(视为已读新版)。

## §3 reminder 并入(P10-lite)
- 系统类注入(§2 的 file_changed、门控/steering 的 system note、压缩注记)**不再各自成条 user 消息**,统一走 `MetaNote` 通道:loop 在下一次模型调用构造时把待发 meta 注记**拼接进最后一条 tool_result 尾部**(`\n<system_note>…</system_note>`),没有 tool_result 才降级为独立 user 消息 —— 动态上下文不再制造额外消息轮次、缓存前缀不动。
- core `LoopOptions` 增 `metaNotes?: { take(): string | undefined }`(与 steering 同款队列缝);CLI 注入点(§2、gate)改走该队列。

## 验收
- 单测:新鲜度拒改/重读后放行;模糊阶梯各级唯一命中与多义拒绝;replace_all;±4 行片段格式;外部变更 diff 构造与 8KB 截断;每轮探测限额;MetaNote 并入 tool_result / 降级 user / 队列空零变化(pin 现有测试不破)。
- det-22:确定性 —— mtime 变更拒改 → 重读 → 放行;外部修改注入的 file_changed 片段进 ModelInput(断言最后 tool_result 尾部含 `<system_note>` 与 diff 头)。
- live:改文件(编辑器)后继续任务,模型自动感知变更;edit 模糊场景一次成功。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 25)。

## 不做
全文写锁(乐观检测足够);多编辑器会话合并;MetaNote 跨轮持久。
