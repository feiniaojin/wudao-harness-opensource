# Task B4 — det-51 边界矩阵 eval

> 控制器补记：实现代理死于 429 限流（完成度已到"eval 文件+注册+计数"），本报告由控制器
> 通读其产物后代写并验证。

## 交付物

- **`packages/evals/src/suites/det-51-workspace-dual-root.ts`**（520 行，文件名与计划的
  `det-51-workspace-roots.ts` 有别——注册名 `det-51-m81-dual-root` 一致，纯命名差异）
- 注册：`deterministic.ts`（import + 数组尾追加）、`suites.test.ts` 计数 49 → 50

## 覆盖（计划五点 → 场景）

| 计划要求 | 场景 |
| --- | --- |
| panelRootSet 后 fileTree 新根解析 | §A panel.idle：tree 前= A 条目/后= B 条目；fileRead(b.md) 返回 B 字节 |
| 逃逸拒绝 | §A escape：`../escape` 对**新** panel 根拒绝；A 相对路径随旧根死亡 |
| agent 根未切换时新根写**拒绝** | §B agent.unSwitched：write_file 到新根相对路径 → `path escapes workspace`，rootB 无落地文件 |
| agentRootSwitch 后放行 | §B agent.idle：新根路径写成功；旧根相对路径拒绝；共享 box 跟随；status 反映新根 |
| busy 排队到 settle | §B agent.busy：{queued:true}；in-flight run 的写落**旧**根；settle 后 box 移新根 + notice 落地 |
| `<workspace_changed>` 注记 + 系统提示逐字节不变 | §B cacheInvariant：注记在下一首个 model 调用（`<system_note>` + 带路径形式）；call1/call2 systemPrompt 与字面量三向相等；注记不持久化进 state.messages；sessionId 不轮转 |
| （超出计划的加验） | §A panel.busy：panelRootSet **运行中**即可用且 agent 根纹丝不动；§A status：aligned 初始→panel 分叉→agent 跟随；§B cwd：切换后 run_command 的 pwd 回显新根（真实 realpath 比较） |

## 工程形态

- **真 driver 缝**：`makeSwitchableDriver` 镜像生产接线——ONE `agentRootBox` 同时喂
  `buildToolSet`（文件工具执行时读）与 `createAgentDriver`（applyAgentRoot 写它），
  零重实现。
- 夹具全本地 tmpdir（含独立 WUDAO_GLOBAL_HOME 防 recents 串台），零网络零成本。
- write-heavy 脚本 `gates: { todo:false, verify:false }`——turn 精确脚本会被 verify/todo
  门注入的额外轮吃掉。
- 权限 ask 全 allow 桩；busy 场景用 ask 门 parking 停住 run（真 busy 语义，非 setTimeout 假快门）。

## 验证

- `pnpm --filter @wudao-org/evals test`：86/86 绿（50 suites，计数断言过）——实现代理自报，控制器复跑确认（91.5s，同结果）
- 全门以合并/打包时的 `--workspace-concurrency=1 -r build && test` 为准（串行避免负载抖动：并发跑 cli 全量时 6 个文件 5 例超时，隔离复跑 152/152 绿，已记录为主分支环境模式而非回归）

## 备注

- 单元测试不在本 eval 内重复：panel-root.test.ts（B1）、agent-root-switch.test.ts（B2，
  含 transcript_path 锚定/symlink 归一/no-op 超越排队）已钉，头部注释互引。
