# Task B2 Report — `agentRootSwitch`（空闲立即 / busy 排队到 settle）+ `<workspace_changed>` 注记

**Status: DONE (review round 1 folded)**
**Commits:**
- `ed924c2` — `feat(cli): agentRootSwitch——agent 工作根经确认切换，busy 排队到 settle，workspace_changed 注记不改系统提示`
- (round 1) `fix(cli): transcript_path 锚定启动根 + 切换 no-op 判定对 pending/realpath 归一` — 见「Review round 1」

## What was done

TDD per the brief (Steps 1–5), on `feat/workspace-ux` (after B1's `528bc29`).

### Step 1 (failing tests first)

NEW `packages/cli/tests/agent-root-switch.test.ts` — seven scenarios over tmpdirs (two roots + isolated `WUDAO_GLOBAL_HOME`, save/restored), driving the REAL builtin tool set (`buildToolSet`) through a shared root box:

1. **idle 切换边界矩阵** — `agentRootSwitch(rootB)` → `{applied:true}`；`write_file` 对新根相对路径放行（文件落在 B、A 无之），对旧根相对路径（`relative(B,A)/a.txt`）拒绝 `path escapes workspace`。
2. **busy 排队到 settle** — run 中（write_file 的 ask 停靠时）切换 → `{applied:false, queued:true}`、box 不动；坏路径 busy 中也立即拒绝（不进队）；run settle 后 box/状态落新根，**in-flight run 的写入仍落旧根**（a-mid.txt 在 A、不在 B），notice 落 history，下一个 run 的首调带 `<workspace_changed>` 且写新根。
3. **缓存不变量** — 注记出现在下一轮首调 ModelInput（user 通道投影）；`seen[1].systemPrompt` 与切换前**逐字节相等**；`state.messages` 不含注记（投影不持久化）；sessionId 不变。
4. **run_command cwd** — 切换后 `pwd` 输出含 `realpath(rootB)`、不含 `realpath(rootA)`（getcwd 解析 macOS /var→/private/var，两侧都用 realpath 比）。
5. **hookWorkspaceRoot 盒跟随** — 构造 driver 传盒（`agentRootBox`；生产即 index.ts 的 `hookWorkspaceRoot`），切换后 `box.current === rootB`；切换也记 recents（同一 store，读回验证）。
6. **FileChanged 重编译** — targets=["watched.txt"]：切换后写旧根 watched.txt 无 fire、写新根 fire（旧 watchers 已 stop、新已 arm）。
7. **校验 + normalize** — 坏路径/文件路径 typed error 且什么都没动；符号链接 pick（panelRoot=link、agentRoot=target）raw 不同、realpath 相同 → `aligned:true`。

Red：6/6 `agentRootSwitch is not a function`（第 7 个测试后加，直接绿前先红过 — watcher 测试在实现后补写并确认对 armFileWatch 生效）。

### Step 3 (implementation)

- **core（两处最小改动，机械等价）**：`read-file.ts` 的 `workspaceRoot` 读取从工厂期移到 execute 内；`run-script.ts` 的 `cwd` 读取从工厂期移到 spawn 期。其余文件工具（write/edit/glob/grep/run-command）本就在 execute 期读 `options.workspaceRoot`——**getter 属性方案因此成立**，无需重建工具数组。
- **`tools.ts`**：`buildToolSet` 新增 `agentRootBox?: { current: string }`（缺省 = 私有盒钉在 workspaceRoot，行为不变）。glob/grep/read_file/write_file/edit/run_command 的 options 内联 `get workspaceRoot() { return agentRootBox.current; }`（**绝不 spread**——spread 会立刻求值固化），run_script 的 `cwd` 同法。会话锚定缝（spillDir、cron store、task 工具 sidechain、todo plan.md、diagnostics 层）保持 boot 根。工具定义字节不变 → 工具列表前缀/前缀缓存不动。
- **`agent-driver.ts`**：`AgentRootSwitchResult` 类型；`AgentDriver.agentRootSwitch`；options `agentRootBox`；状态 `agentWorkspaceRoot`（`= opts.workspaceRoot ?? cwd`，接手 `agentRootStatus().agentRoot` 的表达式）与 `pendingAgentRoot`；`applyAgentRoot(path)` = 写变量 → 写盒 → `armFileWatch`（FileChanged 重编译）→ await `recordRecentWorkspace`（best-effort、但 await 使回执含 recents 落盘）→ notice `agent 工作目录已切换 → <basename> (<path>)` → `metaNotes.push("<workspace_changed path=\"…\">")` → emit。**不写** `o.workspaceRoot`（会话锚）、不动 systemPrompt/sessionId/JSONL。settle 缝隙在 follow-up drain **之前**应用 `pendingAgentRoot`（与 parked /model、/provider 同一转边界，interrupt 也 settle）。op = stat 门（两个 typed error，**先于排队**校验）→ 同根 no-op（`{applied:true}`，无 notice/注记）→ busy 排队 / 空闲落地。driver 自身的文件形态消费点换到活根：write diff 预览（`readExistingForDiff`）、git-risk ask warning、/init 的 AGENTS.md 探测、skill-position overlay 的 hooks 编译根。
- **`agentRootStatus`**：agentRoot 读 `agentWorkspaceRoot`；`aligned` 用 **realpath 归一**比较（原样存、归一比）——B1 遗留 minor 3。
- **`session-engine.ts`/`ui.ts`**：`agentRootBox` 贯穿（engine 造一只盒同时喂 buildToolSet 和 driver；props 缺省私有盒）。
- **`index.ts`**：`hookWorkspaceRoot` 常置（`{ current: process.cwd() }`，入口赋值不变、同值幂等），`wudao ui` 路径把它作为 `agentRootBox` 传入——hook payload 根与 agent 落脚点同盒同步迁移（spec 的"整体迁移"）。
- **`settings-ops.ts`/`server/src/index.ts`**：`UiDriverPort` 可选 `agentRootSwitch` + 路由 case（absent → `agent root ops not supported by this driver`；shape gate → `agentRootSwitch path must be a non-empty string`——先查 absent 后查 shape，file-ops 契约）。
- **`PROTOCOL.md`**：`agentRootSwitch` 行（含 shape/driver 错误与"绝不动"清单）；`switchWorkspace` 标记 **DEPRECATED**（指明替代）；B1 遗留 minor 1/2 —— `settingsSet` 行补全 7 键、`panelRootSet` 行补 server shape 错误。
- **`server.test.ts`**：新 describe `agentRootSwitch op (workspace-ux B2)`——applied/queued round-trip、driver error relays as err、shape gate、absent handler（4 断言组）。

### Test evidence (red → green)

- 本任务红 → 绿：`agent-root-switch.test.ts` 6 failed → **7 passed**（watcher 测试后补）。
- 全量：**cli 1955（+6）/ core 745 / server 36（+1）/ web 515 / evals 86 / slack 68 全绿**；`pnpm run build` exit 0；`pnpm run check`（全部包 tsc --noEmit + scripts）clean。
- 测试实现期发现并绕开的坑（记录在案）：默认 verify/todo stop gate 会在写入后注入额外轮（吃掉脚本化回复）——测试驱动统一 `gates:{todo:false,verify:false}`（turn-exact 脚本需要）；ModelInput 的 messages 是活引用且 JSON.stringify 会转义引号——注记断言走 message content 而非序列化串。

## Deviations from the brief

1. **动了两个 core 工厂（read-file/run-script）**——brief 文件表未列 core，但"内置文件工具边界在运行时换根"（spec B 原文）机械上要求消费期读取：read_file 与 run_script 此前在**工厂期**捕获根。改动是把读取移进 execute/spawn 期，常量 options 行为逐位不变（core 745 全绿）。其余文件工具本就满足。
2. **`buildToolSet`/`session-engine`/`ui.ts` 增加贯穿缝（`agentRootBox`）**——brief 只列 driver/index/PROTOCOL/测试，但驱动器无法触达工具闭包内部；共享盒是"一次性整体迁移"的最小实现（一处写入、处处跟随，工具数组/定义字节不动）。
3. **notice 文案带全路径**：`agent 工作目录已切换 → <basename> (<abs path>)`——spec 只钉 `<basename>`；同名目录下全路径消歧。B3 卡片/B4 eval 若钉精确串，以本形状为准。
4. **recents 记录 = 与 panelRootSet 同纪律（best-effort），但 await 而非 fire-and-forget**——回执即含落盘，测试可确定性读回（B1 遗留 concern #3 的裁决：agent 切换**记录** recents——用户明确选择了这个工作区，行为与 panelRootSet 一致）。
5. **同根 no-op 短路**（`{applied:true}`，不落 notice/注记）——确认卡重复点击不产生噪音注记。
6. **TUI/REPL/one-shot 路径未接盒**——app.tsx 自建工具集无盒（私有盒=钉住 boot 根），但这些前端没有 agentRootSwitch 调用面（op 由 B3 的 web 卡片驱动）。后续若给 TUI 加切换 UI，把同一盒接进 app.tsx 的 buildToolSet + createAgentDriver 即可。

## Concerns / seams for B3/B4

- **`agentRootStatus` 是 B3 卡片的状态源**：切换后 `aligned` 转 true（realpath 归一），B3 的"settle 后消卡"以它为准；注记/notice 已由本任务落位。
- **web `protocol.ts` 尚无 `agentRootSwitch` client 方法**（B3 的文件表负责：op union + client 方法 + 卡片）。
- **外部变更 prober（`createExternalChangeProber`）仍锚 boot 根**——它对 root 的唯一用途是 `<file_changed>` 注记的相对路径**装饰**（readState 键是绝对路径）；切根后旧树文件的注记会带 `../..` 相对段。纯观感，未纳入本任务；若 B4 eval 钉此文案再收。
- **det-51（B4）**可直接复用本测试文件的模式（makeSwitchableDriver + seen ModelInput 捕获）做 eval 化断言。

## Review round 1 (QUALITY ✅ / SPEC ❌ one MAJOR — fixed)

1. **[MAJOR] transcript_path 曾随 agent 盒漂移**：两处 `common()`（index.ts 的 hookRuntimeView 与 main() 的 buildConfiguredHooks）都从 `hookWorkspaceRoot.current` join `transcript_path`，切换后指向新根下**不存在**的 `.wudao/sessions/<id>.jsonl`（store 永锚启动根）。修复：新增模块级 `hookTranscriptRoot`（入口捕获一次、四个入口站点镜像赋值、永不随切换改写），两处站点统一改走新导出的 `hookCommonFields({ …, transcriptRoot })`（hooks-config.ts 的纯构造器——顺带消灭了原有的两份重复字面量；显式参数让"传错盒"无法静默发生）。测试：切换后 payload 的 transcript_path 仍指向**存在的**启动根会话文件，且新根下无此文件（`agent-root-switch.test.ts` 第 10 场景）。`hookWorkspaceRoot` 继续跟随 agent 根（hooks 的 runtime root 用途）。
2. **[MINOR] no-op 短路只比 live 根**：busy@A → queue B → queue A 会在 settle 落一条"未变化"的全套 notice+注记。修复：共享 `sameAgentRoot`（realpath 归一）——busy 时对 `pendingAgentRoot ?? agentWorkspaceRoot` 比较（last-write-wins：重确认排队项不变、切回 live 根取代队列），settle 应用前再查一次 live 根、相同则**静默**落地。测试：busy 排队后切回 → settle 无 notice、下一 run 首调无注记、根/盒不动；idle 切到当前根的符号链接 → no-op（无 notice/注记/移动）。
3. **[INFO] 测试格式**：validation 场景 it() 行修复。

Round-1 证据：`agent-root-switch.test.ts` 7→**10 场景**全绿；hooks 相关 8 个测试文件 97 passed；**cli 全量 1959/1959**（首跑 1 failed 为并行负载下的计时 flake，随后两次全量复跑均全绿、失败不在本改动面）；workspace build + `pnpm check` clean。
