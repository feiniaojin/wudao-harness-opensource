# wudao-harness 测试覆盖空白报告 v4（inline）

> 范围：`packages/core` + `packages/cli`。本版**只列 10 条高优先级空白**，证据全部内联（inline），不依赖外部附件。
> 继承关系：v1 §3.1 36 条、v2 §3.1 38 条、v3 §3.1 10 条（均仅 core+cli）→ 本版同样收敛到 10 条，但**重新排序**：以「爆炸半径」而非「文件大小」为主序。
> 本文件为新增，不覆盖 `docs/coverage-v3.md` / `coverage-v2.md` / `coverage-v1*.md`。

## 0. 扫描方法（可复现）

基线：`packages/core` = 92 个 src `*.ts` / 154 个 tests 文件；`packages/cli` = 291 个 src `*.ts` / 436 个 tests 文件。

方法：对每个 src `*.ts` 取 basename，在「全部测试文件拼接成的单一文本」中做**纯子串匹配**（`grep -F`）：

```bash
cd packages/cli
find tests -name '*.ts' -o -name '*.tsx' | xargs cat > /tmp/allcli.txt
find src -name '*.ts' | sed 's#.*/##; s#\.ts$##' | sort -u > /tmp/srcnames.txt
while read n; do grep -qF -- "$n" /tmp/allcli.txt || echo "$n"; done < /tmp/srcnames.txt
```

> ⚠️ 口径陷阱：**不要**用「标识符/词边界抽取」做这个匹配。`grep -oE '[A-Za-z0-9_-]+'` 会把连字符名拆开（`permission-gates` → `permission`），从而把已测文件误判为「已覆盖」，产生假阴性。必须用 `grep -F` 整名子串。

该方法只回答「有没有任何测试碰过这个名字」，不回答覆盖分支。下面每条都补了**人工阅读源码**后的爆炸半径判断。

## 1. 高优先级空白 TOP 10

### 1. `packages/cli/src/permission-gates.ts`（388 行）— 权限流水线层
- 导出面：`immuneAskCeiling()`、`withPermissionRequestHook()`、`livePermissionRequestHook()`、`sidecarGatesTool()`、`PermissionRequestHookFn`、`SidecarEscalation`、`SidecarGateSeam`。
- 源码自述为 ω99 文件尺寸拆分运动从 `permission.ts` 外提的「permission pipeline layers」段。
- **为何最高优先级**：这是安全边界本体——`immuneAskCeiling` 是「豁免 ask 的天花板」，`sidecarGatesTool` 决定哪些工具需要旁路升级。任何回归都是**静默越权**，不是普通功能 bug。
- 证据：零测试引用；388 行中无一行被任何测试文件提及。

### 2. `packages/cli/src/permission-settings.ts`（212 行）— 权限配置解析与合并
- 导出面：`parsePermissionSettings()`、`unionPermissionTiers()`、`createPermissionSettingsWatcher()`、`EMPTY_PERMISSION_SETTINGS`、`PermissionTiers`、`PermissionWarn`。
- **为何高优先级**：`allow` / `deny` / `ask` / `sidecarExempt` 四档的解析与 global×project 合并是第 1 条的数据来源；`parsePermissionSettings` 对畸形输入走 `warn` 回调而非抛错 → 解析失败会**静默降级**为放行/拦截。
- 证据：零测试引用；`origin = ".wudao/settings.json"` 的默认值与 warn 通道均无测试。

### 3. `packages/core/src/compaction-threshold.ts`（98 行）— 预留感知压缩触发线
- 导出面：`resolveCompactionThresholdTokens()`、`resolveOutputReserveTokens()`、`DEFAULT_COMPACTION_THRESHOLD_RATIO = 0.8`、`DEFAULT_COMPACTION_HEADROOM_TOKENS = 2048`、`COMPACTION_THRESHOLD_FLOOR_TOKENS = 1024`、`CompactionWindowMode`（`"shared" | "independent" | "unknown"`）。
- 源码自述为「125 项 1（dsh `resolveCompactSpec` 形）」纯函数，输出被 loop 用作 effective threshold。
- **为何高优先级**：纯函数、零依赖，却是**每个会话**的压缩触发点；算错 = 过早压缩（烧缓存、丢上下文）或过晚压缩（撞窗）。三个常量 + 一个 floor 的边界组合是典型「测试成本极低、回归代价极高」。
- 证据：零测试引用。

### 4. `packages/core/src/compaction-estimation.ts`（177 行）— CJK 加权 token 估算
- 导出面：`countChars()`、`charCountTokens()`、`estimateTokens()`、`estimateTokensBreakdown()`、`CJK_TOKENS_PER_CHAR = 1`、`NON_CJK_CHARS_PER_TOKEN = 4`。
- 源码自述为「拆分运动 C：从 compaction.ts 原样外提的 ω-1 脚本感知 token 估算域」（CJK 加权估算、M76-ux2 §8 分段拆解、R5-I1 图片估算、消息字符计数族）。
- **为何高优先级**：它是第 3 条阈值线的**输入**；CJK 每字 1 token、非 CJK 每 4 字符 1 token 是中文优先产品里最容易系统性偏掉的一处，且估算偏差直接改变压缩时机。
- 证据：零测试引用。

### 5. `packages/core/src/window-chain.ts`（220 行）— 窗口身份链 + WorldState 差分
- 导出面：`windowId()`、`windowIdentityLine()`、`windowIdentitySection()`、`worldStateDiff()`、`WORLD_DIFF_CAP_CHARS = 500`、`ACTIVE_TOOLS_CAP = 8`、`WindowIdentity`、`WorldState`。
- 源码自述为「125 项 1/项 2（codex `auto_compact_window.rs` / `world_state` 形）」的两个 baton-pass 件。
- 已通读全文确认的纯逻辑：窗口身份链在满额时做省略（`WINDOW_CHAIN_FULL_CAP = 10`）；`worldStateDiff` 对 goal / 预算 / 文件集 / 工具集做集合差分；`activeToolsOf(recentN = 40)` 截断到最多 8 个工具；`parseWorldStateData` 对每个字段走 fail-safe。
- **为何高优先级**：其输出被**注入 tier-2 摘要头部**，是缓存的成本面 + 模型可见状态面；回归不会报错，只会让每次压缩后的续接语义静默漂移。
- 证据：零测试引用。

### 6. `packages/core/src/todo-transition.ts`（112 行）— todo_write 迁移合法性
- 导出面：`parseTodoItems()`、`lastBoardItems()`、`todoTransitionDelta()`、`TaskTransitionItems`、`TodoItemLike`、`TaskHookDecision`。
- 源码自述为「拆分外提（借鉴弧 B2 收口）：todo_write 迁移判定的纯 halves——从 loop.ts 原样外提（M63-B 的 `gateTodoTransition` 内核）」。
- **为何高优先级**：这是 agent 自我调度状态的闸门，`TaskHookDecision` 的 `{ block: true, reason }` 分支决定是否拦下一次板面迁移。它是从 loop.ts 外提出来的——**外提即意味着 loop 的既有测试不再覆盖它**（测试跟着老位置走），属于「重构制造的缺口」。
- 证据：零测试引用。

### 7. `packages/core/src/compaction-tiers.ts`（332 行）— 分层压缩编排
- 导出面：`clearTier()`、`microcompact()`、`alignedCutoff()`、`stubFloor()`、`floorCutoff()`、`ClearTierOptions` / `ClearTierResult` / `EmergencyDropOptions`。
- **为何高优先级**：`alignedCutoff` / `stubFloor` / `floorCutoff` 三个 cutoff 计算决定**哪些消息被丢弃**；`clearTier` + `microcompact` + emergency drop 是破坏性操作链。丢弃边界差一条消息，就是工具调用与它的结果被拆散。
- 证据：零测试引用。

### 8. `packages/core/src/loop-synthetics.ts`（226 行）— 重试分类与合成工具结果
- 导出面：`classifyTurnRetryError()`、`TurnRetryClass`（`"idle" | "429" | "5xx" | "network" | "other"`）、`DEFAULT_MAX_TURNS = 200`、`STOP_BLOCK_CAP = 3`，以及一族面向模型的合成结果常量：`TRUNCATED_TOOL_CALL_RESULT`、`ABORTED_UNKNOWN_TOOL_RESULT`、`ABORTED_NOT_STARTED_TOOL_RESULT`、`PERSIST_FAILED_TOOL_RESULT`。
- **为何高优先级**：`classifyTurnRetryError` 决定重试/退避策略（429 与 5xx 与 network 走不同路径，`idle` 与 `other` 又不该重试）；合成结果常量是**模型据此决定「能不能安全重试」的唯一依据**——`ABORTED_UNKNOWN` 与 `ABORTED_NOT_STARTED` 的语义一旦写反，模型会对已经产生副作用的工具盲目重试。
- 证据：零测试引用。

### 9. `packages/cli/src/plugin-loaders.ts`（545 行）— 插件逐项装载器族
- 导出面：`loadPluginSkills()`、`loadPluginCommands()`、`loadPluginAgents()`、`loadPluginMcp()`、`parseAgentFrontmatter()`、`mapAgentModel()`、`HOOK_EVENT_MAP`，及 `ParsedAgentFrontmatter`。
- 源码自述为「ω99 拆分运动 弧 B：plugins 的逐插件装载器族外提（skills / commands / agents / mcp / hooks 五装载器 + frontmatter 解析 + CC 工具…）」。
- **为何高优先级**：这是**外部内容进入本进程的入口**（frontmatter 解析 + MCP server 配置 + hook 事件映射）。`mapAgentModel` 做 provider/model 映射错误 = 静默跑到别的模型；`HOOK_EVENT_MAP` 把插件事件名规范化到 canonical 事件，映射错 = hook 静默失效或错配。
- 证据：零测试引用；545 行是 core+cli 中最大的零覆盖文件。

### 10. `packages/core/src/compaction-tier2-static.ts`（481 行） + `compaction-riders.ts`（437 行）— 二级摘要静态件与 riders
- **为何高优先级**：这两个是 core 中**最大的两个零覆盖文件**（481 / 437 行），与第 5 条 `window-chain.ts` 同属 tier-2 摘要生成面——第 5 条负责身份链与世界差分，这两者负责静态骨架与随行（rider）段落。它们共同构成「压缩后模型看到什么」的完整文本，而 trio 全部无测试。
- 证据：两者 basename 在全部 core 测试中零出现；文件体积居 core 零覆盖榜前两位。
- 注：本条未逐行通读源码（上下文预算所限），判断依据为体积 + 与已通读的第 5 条的调用面同源；**上手补测前应先通读**。

## 2. 未纳入本次 10 条的零覆盖模块（候补池）

core：`agents/message-plane.ts`(131)、`stream-preempt.ts`(57)、`tools/search-history.ts`(257)、`tools/context-remaining.ts`(81)、`tools/ctx-inspect.ts`(55)、`tools/js-bin.ts`(19)、`compaction-economics.ts`(436)、`compaction-tier2-static`/`riders` 已见第 10 条。

cli：`driver/session-engine-persist.ts`(189)、`driver/session-engine-gate.ts`(145)、`driver/mode-steering.ts`(223)、`driver/fs-panels.ts`(428)、`driver/stream-preempt-audit.ts`(38)、`driver/session-engine-persona.ts`(74)、`agents/registry-tools.ts`(154)、`tui/app-permissions.ts`(180)、`tui/app-props.ts`(161)、`mission-tools.ts`(336)、`mission-store.ts`(165)、`marketplace-source.ts`(306)、`schedules-logic.ts`(208)、`file-change.ts`(74)、`tool-helpers.ts`、`observe-tools.ts`、`refinements.ts`、`react-prod.ts`、`schedules-sleep.ts`、`schedules-launchagent.ts`、`doc-chrome-xml.ts`、`doc-chrome-first-page.ts`、`doc-chrome-even-pages.ts`、`test-response.ts`。

排序说明：候补池里 `tui/*` 与 `doc-chrome-*` 有可能被 `.test.tsx` 间接覆盖（本方法已把 tests 下 `.tsx` 一并拼接，故确为零命中，但未逐个人工确认其是否为纯类型/薄包装文件）；`js-bin.ts`(19)、`stream-preempt-audit.ts`(38)、`ctx-inspect.ts`(55) 体积很小，补测性价比高但爆炸半径低，故让位给上面 10 条。

## 3. 建议补测顺序

1. 第 1、2 条（权限两件套）——安全边界，先于一切功能补测。
2. 第 3、4 条（阈值 + 估算）——纯函数、零依赖，单测成本最低，直接锁住压缩时机。
3. 第 5、7 条（窗口链 + 分层压缩）——破坏性丢弃逻辑 + 缓存成本面。
4. 第 6、8 条（todo 迁移 + 重试分类）——agent 自调度与重试安全语义。
5. 第 9、10 条（插件装载 + tier-2 静态件）——需要先通读源码再动手。
