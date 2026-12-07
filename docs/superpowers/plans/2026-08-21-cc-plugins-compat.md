# CC 生态技能/插件安装与兼容 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** wudao-harness 可从 CC 生态市场安装插件/技能（真装 superpowers 为验收），slash/CLI/Web 三入口管理。

**Architecture:** 复制式安装引擎（市场=git/本地源 clone/copy 到 `<globalHome>/marketplaces/`，插件复制到 user/project 作用域根，零执行）+ 现有只读映射层（plugins.ts→skills/commands/mcp/hooks/agents）+ rescanExtensions 热重扫缝（boot 装配抽出复用，缓存前缀不动）。

**Tech Stack:** TypeScript/ESM strict、vitest、React web、UDS 无关（纯 fs+git 子进程）。

**Spec:** `docs/superpowers/specs/2026-08-21-cc-plugins-compat-design.md`（权威）。

## Global Constraints

- 安装绝不执行代码：无 postinstall/脚本；复制即完成；信任决策=用户选择安装（安装前展示「将安装」明细）。
- 插件资产只读映射（现有 plugins.ts 哲学不动）；`*.ts/js` payloads 警告跳过。
- M24 缓存不变量：rescan 后系统提示**前缀字节不变**（技能清单在尾部）——每个涉及提示组装的任务带此断言。
- 中文文案家族（「⚠️ 运行中无法 …」等）沿用；新设置键走 settings-ops 白名单模式。
- 每任务收尾跑所属包测试；批次收尾 `pnpm -r --workspace-concurrency=1 build && test`。**绝不 `git add -A`**；worktree 纪律（交付后主检出 `git status` 无跟踪改动）。

---

## Batch A — 市场与安装引擎

### Task A1: 市场模块（源解析 + add/list/update/remove）

**Files:**
- Create: `packages/cli/src/marketplace.ts`
- Test: `packages/cli/tests/marketplace.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MarketplaceEntry { readonly name: string; readonly description?: string; readonly source: string; readonly version?: string }
  export interface MarketplaceInfo { readonly name: string; readonly source: string; readonly addedAt: string; readonly description?: string }
  export type MarketSource = { kind: "github"; repo: string } | { kind: "git"; url: string; ref?: string } | { kind: "localDir"; path: string } | { kind: "localJson"; path: string };
  export function parseMarketSource(input: string): MarketSource | undefined;  // owner/repo | https/ssh url(#ref) | 存在目录 | 存在 .json
  export function readMarketplaceFile(root: string): { name: string; description?: string; plugins: readonly MarketplaceEntry[] }; // .claude-plugin/marketplace.json；未知字段忽略；坏插件条目剔除并计数
  export async function marketplaceAdd(source: string, opts?: { name?: string }, deps?: Deps): Promise<MarketplaceInfo>;   // clone(git)/copy(local)→ <globalHome>/marketplaces/<name>/；注册表 <globalHome>/marketplaces.json 追加
  export async function marketplaceList(deps?): Promise<readonly MarketplaceInfo[]>;
  export async function marketplaceUpdate(name: string, deps?): Promise<MarketplaceInfo>; // git pull / 本地 re-copy
  export async function marketplaceRemove(name: string, deps?): Promise<{ removedPlugins: readonly string[] }>; // 删目录+注销；连带卸载其装出的插件（返回名单供提示）
  ```
- git 操作经 `git clone [--depth 1] [--branch ref]`/`git -C dir pull --ff-only` 子进程；本地 git 夹具（`git init` 临时仓）做确定性测试，**不碰网络**。

- [ ] Step 1 失败测试：parseMarketSource 四形态+非法输入；readMarketplaceFile 未知字段忽略/坏条目剔除/缺 plugins 报错；本地目录市场 add→list→remove 全周期；本地 **git 仓夹具** add→目录存在+注册表一行→update（新 commit 后内容前进）→remove 连带；同名 add 幂等（报错带既有名）。
- [ ] Step 2 红 → Step 3 实现 → Step 4 绿 → Step 5 提交 `feat(cli): marketplace 模块——CC 兼容市场源解析与 add/list/update/remove（git+本地源，复制式）`

### Task A2: 安装引擎（install/uninstall/enable/disable + 作用域发现）

**Files:**
- Modify: `packages/cli/src/marketplace.ts`（安装操作并入）
- Modify: `packages/cli/src/plugins.ts`（loadPlugins 发现根加 `<globalHome>/plugins/`（user 级，在 `.wudao/plugins` 之后）；读 `enabledPlugins` 过滤）
- Test: `packages/cli/tests/marketplace.test.ts` 扩展 + `packages/cli/tests/plugins.test.ts` 补钉

**Interfaces:**
- Produces:
  ```ts
  export interface InstallDetail { readonly skills: number; readonly commands: number; readonly agents: number; readonly hooks: number; readonly mcp: number } // 「将安装」明细（加载器 dry-run 计数，复用 loadPluginDir 解析）
  export async function pluginInstall(name: string, market: string, scope: "user" | "project", deps?): Promise<{ dir: string; detail: InstallDetail }>;
  export async function pluginUninstall(id: string, deps?): Promise<void>;   // id = "<name>@<market>" 或裸名唯一命中
  export async function pluginEnable(id: string, on: boolean, deps?): Promise<void>; // 全局设置 enabledPlugins[id]
  export async function pluginListInstalled(deps?): Promise<readonly { id: string; name: string; market: string; scope: "user" | "project" | "adhoc"; enabled: boolean; version?: string }[]>;
  ```
- 安装=**复制**市场内插件目录→`<globalHome>/plugins/<name>/`（user）或 `<workspace>/.wudao/plugins/<name>/`（project）+ 登记 `installed.json`（name/market/scope/version/commit）；卸载=删目录+注销。
- enabledPlugins 缺省=installed 即启用；disable 后 loadPlugins 跳过（清单体映射自然消失）。

- [ ] Step 1 失败测试：install(user)→目录落位+pluginListInstalled 一行+loadPlugins 发现其技能；install(project) 双根各自命中；disable→发现消失/enable→回来；uninstall→清空；marketplaceRemove 连带卸载；安装前 InstallDetail 计数正确（夹具插件含 skills+commands+hooks 各 N）。
- [ ] Step 2-5 实现→绿→提交 `feat(cli): 插件安装引擎——复制式 install/uninstall/enable/disable，user/project 作用域 + enabledPlugins`

### Task A3: rescanExtensions 热重扫缝

**Files:**
- Modify: `packages/cli/src/index.ts`（boot 的 plugins/skills/hooks/mcp 装配段（~:425 起的 loadPlugins + hooksSettings + skills 合成）抽为可重入的 `buildExtensionState(cwd, argv)` + `rescanExtensions()`——重跑并交换 driver 选项引用）
- Modify: `packages/cli/src/driver/agent-driver.ts`（若选项交换需显式 setter，加 `replaceExtensions(ext)`；否则靠 setOptions 既有机制）
- Test: `packages/cli/tests/rescan.test.ts`

**Interfaces:**
- Produces: `rescanExtensions(): { skills: number; plugins: number; hooks: number }`——REPL/TUI 安装后调用；返回新计数供 notice。
- **缓存断言**：rescan 前后同一会话的 system prompt **前缀字节不变**（技能清单为尾部追加段；新增技能只出现在尾部）——测试用 canonical 序列化对比「rescan 前提示去掉 <available_skills> 尾段 === rescan 后去掉尾段」。

- [ ] Step 1 失败测试：boot→rescan（无变化）计数一致；装入新技能后 rescan→清单尾部多一行、前缀字节相等；hooks/mcp 变更同样热替换。
- [ ] Step 2-5 → 提交 `feat(cli): rescanExtensions——扩展热重扫，boot 装配抽函数，缓存前缀不变`

---

## Batch B — slash + CLI 入口

### Task B1: `/plugin` 斜杠 + `wudao plugin` 扩展

**Files:**
- Modify: `packages/cli/src/plugins.ts`（`pluginMain` 增 `install|uninstall|enable|disable` + `marketplace add|list|update|remove` 子命令；`--json` 输出）
- Modify: `packages/cli/src/slash-commands.ts` + REPL/TUI 路由（`/plugin <sub> [args]`——busy 安全（纯配置操作，但卸载市场影响运行中 hooks→busy 时 refuse 并提示））
- Test: `packages/cli/tests/plugin-cli.test.ts`

- [ ] Step 1 失败测试：CLI 各子命令 exit code + 文本 + `--json` 形态；斜杠 `/plugin list`、`/plugin marketplace add <本地夹具>`、`/plugin install x@m --scope user` 走引擎并 notice 中文；`/plugin` 无参=usage notice；安装类成功后调 rescanExtensions（spy 断言）。
- [ ] Step 2-5 → 提交 `feat(cli): /plugin 斜杠与 wudao plugin CLI 全子命令（同引擎，--json）`

---

## Batch C — Web 设置页

### Task C1: 服务器 op 组

**Files:**
- Modify: `packages/cli/src/driver/settings-ops.ts`（九 op：`pluginList / pluginMarketList / pluginMarketAdd / pluginMarketUpdate / pluginMarketRemove / pluginInstall / pluginUninstall / pluginEnable / pluginDisable`——调 marketplace.ts 引擎；安装回携带 InstallDetail）
- Modify: `packages/server/src/index.ts`（路由 case + UiDriverPort）+ `packages/server/PROTOCOL.md`
- Modify: `packages/web/src/protocol.ts`（镜像）
- Test: server op 测试沿既有文件

- [ ] Step 1 失败测试：每 op 成败回包形态；`pluginMarketAdd` 源校验错误透传；安装作用域参数校验；鉴权同既有（首帧行后）。
- [ ] Step 2-5 → 提交 `feat(server+cli): 插件管理 op 组——九操作走 UiDriverPort`

### Task C2: SettingsPage「插件」页签

**Files:**
- Create: `packages/web/src/components/PluginTab.tsx`
- Modify: `packages/web/src/components/SettingsPage.tsx`（页签注册）+ `styles.css`（tokens-only）
- Test: `packages/web/tests/plugin-tab.test.tsx`

- [ ] Step 1 失败测试：页签切换；市场添加（源输入→op 上线→列表刷新）；Discover 列表（选中市场→名称/描述/版本/明细计数）；安装按钮（user/project 选择→op→成功 notice+已装刷新）；已装列表启停卸载（op 断言）；旧服务器 op 缺失→降级文案。
- [ ] Step 2-5 → 提交 `feat(web): 设置页插件页签——市场/发现/安装/管理`

---

## Batch D — 技能兼容升级

### Task D1: 个人层发现 + frontmatter CC 超集

**Files:**
- Modify: `packages/cli/src/skills.ts`（SKILL_ROOT_SEGMENTS 插入 `~/.claude/skills`（resolveGlobalHome）于 `.wudao` 之后、`.claude` 之前；`SkillFrontmatter` 扩字段 + 手解析器扩展）
- Test: `packages/cli/tests/skills.test.ts` 扩展

**Interfaces（LoadedSkill 新字段）:**
```ts
readonly argumentHint?: string; readonly whenToUse?: string;
readonly userInvocable?: boolean;            // false→不进 / 列表（模型可见照旧）
readonly paths?: readonly string[];           // glob 门控自动清单
readonly allowedTools?: readonly string[]; readonly disallowedTools?: readonly string[];
readonly argumentsDecl?: readonly string[];   // 行式 [a, b] 与 "- item"
```
- 解析规则：`arguments: [a, b]` 行式列表 + 次行 `  - item` 缩进列表；未知字段忽略；`model/effort/shell` 警告一次（per-skill dedupe）后忽略。
- `paths` 门控：清单列出条件=当前处理路径匹配任一 glob（复用 M62 路径规则匹配器；无 paths=恒列）。`user-invocable:false` 语义=仅 `/` 列表隐藏。
- 作用域标签：LoadedSkill 增 `origin: "project"|"personal"|"plugin"`（个人层来源；供 D2 信任分层与 help 标注）。

- [ ] Step 1 失败测试：三层优先级遮蔽矩阵（.agents>.wudao>~/.claude>.claude）；frontmatter 矩阵（每新字段±）；未知字段忽略；model/effort/shell 警告；paths 门控两种 glob。
- [ ] Step 2-5 → 提交 `feat(cli): 技能个人层 + CC frontmatter 超集（映射/降级/来源标签）`

### Task D2: 替换器 + 动态注入

**Files:**
- Create: `packages/cli/src/skill-expand.ts`
- Modify: `packages/cli/src/skills.ts` + `plugins.ts`（commands 模板与技能展开统一走新替换器）
- Test: `packages/cli/tests/skill-expand.test.ts`

**Interfaces:**
```ts
export function expandSubstitutions(body: string, ctx: { args: string; skillDir: string; projectDir: string; sessionId: string; argsDecl?: readonly string[] }): string;
// $ARGUMENTS、$ARGUMENTS[N]/$N、$name(argsDecl)、${CLAUDE_SESSION_ID}/${CLAUDE_SKILL_DIR}/${CLAUDE_PROJECT_DIR}、\$ 转义
export async function expandInjections(body: string, exec: (cmd: string) => Promise<string>, opts?: { disabled?: boolean }): Promise<string>;
// 行首/空白后 !`cmd` 与 ```! 围栏块；一次替换不重扫输出；disabled→占位文本（对齐 CC disableSkillShellExecution）
```
- 注入执行：走 run_command 同一 shell 边界（复用其 cwd/超时）；**信任分层**：`origin==="personal"` 或 user 级插件→免提示；plugin 级技能首次注入执行走正常权限提示（其后本会话记住）。
- 环境变量 seam：`CLAUDE_SKILL_DIR/CLAUDE_PROJECT_DIR` 同时作为注入命令的 env 注入（脚本可读）。

- [ ] Step 1 失败测试：替换矩阵（含转义/缺参/多词引号）；注入（echo 夹具）行内+围栏+disabled；输出不再扫描（注入产物含 `` !` `` 字面不二次执行）；信任分层（personal 免提示/plugin 首次提示）——提示路径用权限管线夹具断言。
- [ ] Step 2-5 → 提交 `feat(cli): 技能/命令统一替换器 + !cmd 动态注入（信任分层）`

### Task D3: 调用形态

**Files:**
- Modify: `packages/cli/src/slash-commands.ts`（解析序：内置命令→`/name` 技能（工作区/个人，冲突取首现+help 标注）→`/plugin-name:skill-name`→`/skill:name` 旧别名）；REPL/TUI 提交路径
- Modify: help 文案（来源标注）
- Test: `packages/cli/tests/slash-skill-invocation.test.ts`

- [ ] Step 1 失败测试：`/name` 命中技能展开；与内置冲突时内置赢；`/plugin:skill` 命名空间；`/skill:name` 别名仍通；help 列表含三形态说明。
- [ ] Step 2-5 → 提交 `feat(cli): /name 与 /plugin:skill 调用形态（内置优先，别名保留）`

---

## Batch E — 钩子映射 + 验收

### Task E1: 插件钩子事件名映射扩到 21 canonical

**Files:**
- Modify: `packages/cli/src/plugins.ts`（hooks.json 事件名映射表：CC 名（SessionStart/PreCompact/PostCompact/UserPromptSubmit/PermissionRequest/Notification/SubagentStart/SubagentStop/PostToolUseFailure/PostToolBatch/TaskCreated/TaskCompleted/FileChanged/ConfigChange/InstructionsLoaded/SessionEnd/StopFailure/PreToolUse/PostToolUse/Stop…）→ CANONICAL_HOOK_EVENTS 名；未知名警告跳过）
- Test: `packages/cli/tests/plugins.test.ts` 扩展

- [ ] Step 1 失败测试：映射矩阵逐名；superpowers 形态夹具（`SessionStart` + matcher `startup|resume`）编译命中 wudao SessionStart 面；未知名警告。
- [ ] Step 2-5 → 提交 `fix(cli): 插件钩子事件名映射扩到 21 canonical（superpowers SessionStart 直通）`

### Task E2: det-52 夹具 eval

**Files:**
- Create: `packages/evals/src/suites/det-52-cc-plugins.ts`
- Modify: `packages/evals/src/suites/deterministic.ts` + `packages/evals/tests/suites.test.ts`（计数 +1，以实现时实际值为准）
- Test: suites 断言

- [ ] Step 1 写 eval（照 det-51 形态）：本地夹具市场全生命周期（add/list/update/remove+连带）；install 双作用域/启停/卸载；frontmatter 超集矩阵；替换+注入；`/name`、`/plugin:skill` 调用；钩子映射触发；**缓存断言**（rescan 前后系统提示前缀字节相等）。
- [ ] Step 2 绿 → Step 3 提交 `feat(evals): det-52 CC 插件兼容夹具 eval`

### Task E3: 真装验收 + 收口

**Files:**
- Modify: `README.md`（「插件与市场」节：三入口命令表 + superpowers 实装三步 + 信任说明）
- 验收清单（不进 det）：
  1. `wudao plugin marketplace add obra/superpowers-marketplace`
  2. `wudao plugin install superpowers@superpowers-marketplace`
  3. 会话内：superpowers 技能进 `<available_skills>`；SessionStart 自举注入首提示；`/superpowers 技能`可调；压缩后重注入。
- [ ] README + 提交；全链 `pnpm -r --workspace-concurrency=1 build && test` 绿；`cd apps/desktop && CARGO_NET_OFFLINE=true pnpm desktop:build` + **核对 .app 内 wudao-server 时间戳**；dmg 交用户验收。

---

## Self-Review 记录

- 覆盖：spec A（A1/A2/A3）B（B1）C（C1/C2）D（D1/D2/D3）E（E1/E2/E3）逐节对上；「不做」清单（远程 URL 市场/嵌套发现/local 作用域/monitors·LSP·bin/自动更新/model·effort·shell 生效/双向导出）未越界。
- 类型一致：`parseMarketSource/readMarketplaceFile/marketplaceAdd…`、`pluginInstall(detail: InstallDetail)`、`expandSubstitutions/expandInjections`、`LoadedSkill.origin` 跨任务一致。
- 无占位符；行号为锚点（漂移以符号 grep 为准）；det 计数以实现时实际为准。
