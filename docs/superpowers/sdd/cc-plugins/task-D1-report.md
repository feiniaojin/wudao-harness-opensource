# Task D1 Report — 个人层发现 + frontmatter CC 超集

Status: **complete** (no review round yet). Commit: `feat(cli): 技能个人层 + CC frontmatter 超集（映射/降级/来源标签）`. Tests: `packages/cli/tests/skills.test.ts` **+25**（32 → 57）；cli 全量 **136 文件 / 2149 绿**（基线 2124 + 25）；`pnpm run check`（全包 tsc + scripts）过；`pnpm run test` 全工作区 **exit 0**（server 39 / core 745 / web 530 / providers 246 / slack 68 / cli 2149 / evals 86）；cli `pnpm build` 过。

## What was built

### 1. 个人层发现（`~/.claude/skills`）— `packages/cli/src/skills.ts`

- `SKILL_ROOT_SEGMENTS` 扩为四段 first-wins：`.agents` > `.wudao` > **`~/.claude`（个人层）** > `.claude`（项目 CC 根）。段类型放宽为 `readonly string[]`，前导 `"~"` 标记个人层，由新导出的 `personalSkillRoot(env)` 解析。
- **`personalSkillRoot` 推导规则**（有专测钉死）：取 `resolveGlobalHome(env)` 的**兄弟**——生产形 `<home>/.wudao` → `<home>/.claude/skills`（真 `~/.claude/skills`）；**裸目录**覆盖（vitest `setup-global-home.ts` 与 m57 测试的惯例形态）→ `<dir>/.claude/skills`（沙箱自含）。不用无条件的 `dirname` 推导是刻意的：裸 dirname 会把个人层指到 `<tmpdir>/.claude`，扫出开发者真 home 的技能（本机 `~/.claude/skills` 实存 learned / wudao-humanize 两枚），测试将随机器环境漂移。
- 同名遮蔽沿用根间既有 first-wins 诊断（`already loaded from <winner>; skipping <loser>`）；global `~/.wudao` 层的专有文案与 M57 语义原样不动（project > personal > global 填空）。
- **矩阵测试**：同名技能放满四根，逐轮删除上一轮 winner，断言每轮 winner 路径、origin、警告计数（3/2/1/0）与文案含双方路径。

### 2. `origin` 作用域标签（供 D2 信任分层 / help 标注）

- `export type SkillOrigin = "project" | "personal" | "plugin"`；`LoadedSkill.origin?`。
- 赋值：工作区三根 → `project`；**两个用户 home 根（`~/.claude/skills` 与 `~/.wudao/skills`）→ `personal`**（同为用户自著内容，D2 信任同层——spec「个人级与 user 级来源免审批」）；`loadSkillsUnderDir` 带 `plugin` 实参 → `plugin`（自动压过 origin 参数，`plugins.ts` 零改动）。
- 可选而非必填，沿 M36 `plugin?: string` 先例；loader 恒设，手写字面量缺省读作 `project`——恰好是**保守信任层**（D2 fail-closed）。

### 3. frontmatter CC 超集（手解析器扩展，零 yaml 依赖不变）

- **新字段**：`argument-hint`（标量）、`when-to-use`（接受 `when_to_use` 别名，同一 `whenToUse`）、`user-invocable`（仅 `true`/`false` 字面量，junk=缺省）、`paths`、`allowed-tools`、`disallowed-tools`、`arguments`（→`argumentsDecl`）、`agent`（→fork 期 roster 角色名，carry）。既有 `name/description/context/disable-model-invocation/hooks` 原样。
- **列表字段统一语法**（四字段共用）：行内 `a, b`、`[a, b]`、JSON-ish `["a","b"]`，或裸 `key:` 开块 + 后续 `- item` 缩进行填充。行内解析复用 M62 的实现——从 `rules.ts` 导出更名 `parseInlineList`（原模块私有 `parseInlineGlobList`，行为零改动），全仓**一份**行内列表解析器。块语义 YAML 忠实：任何键行关闭开块；dash 必须带空格（`-based` 散文不是项，专测钉死）。
- **model/effort/shell 降级**：解析器（纯函数）记录 deduped、首见序的 `unsupported[]` 不发声；loader 对每个此类技能发**恰好一条**警告列出全部被忽略字段（`skill <path>: ignoring unsupported frontmatter field(s): model, shell (no wudao mechanism yet)`）后照常装载。同字段重复出现只记一次（per-skill dedupe）。
- 未知字段静默忽略（CC 自身姿态，无警告）。

### 4. 清单合并与 `paths` 门控

- `skillsPromptSection`：`whenToUse` 并入描述行——`- name: X — desc — use when: Y (path: …)`；无 whenToUse 的行**字节不变**（全部既有 pin/det-15 原样绿）。`user-invocable:false` **不**改模型可见性（专测）。
- 新导出 `skillVisibleForPath(skill, relPath)` / `gateSkillsForPath(skills, relPath)`：复用 M62 `globMatchesPath`（含**无斜杠 glob 匹配 basename** 的友好规则，`CLAUDE.md` 命中 `pkg/foo/CLAUDE.md` 有专测）；无 paths 恒列；identity-stable（无门控时返回原引用——前缀缓存姿态）。门控只作用于模型可见清单，`findSkill`/`/skill:` 调用不受影响（专测）。
- 缓存语义（声明）：清单在 prompt **尾部**，whenToUse 只在下一次 build 改变尾段字节——A3 rescan 既定语义，前缀不变量不动。`rescanExtensions` 路径零改动（重跑 `loadSkills` 自然含个人层）。

## Seams left for D2/D3（按 brief 约定，均已在字段 docstring 标注）

- `allowed-tools` / `disallowed-tools`：**仅 parse + carry**——激活期 M8 管线注入落 D3 invocation pass。
- `agent`：**仅 carry**——`context: fork` 时的 roster 角色选择落 D3。
- `user-invocable:false`：**仅 parse + carry**——用户面 `/` 列表归 D2/D3；`formatSkillError` 现状继续列出（帮助纠错重试），未动。
- `paths` 门控的「当前处理路径」喂入（boot/prompt 侧调 `gateSkillsForPath`）落 D3；本任务交付纯门控函数。

## Tests（`packages/cli/tests/skills.test.ts`，+25）

- `personalSkillRoot`：生产形兄弟推导 / 裸目录沙箱自含，两形态。
- 个人层发现：无同名时装载（origin personal、工作区外 invoke 提示形）；**四层优先级矩阵**（逐轮 winner + 警告计数与文案）；异名共存各带 origin；`~/.wudao` 层保持 M57 且 origin personal；`loadSkillsUnderDir` 默认 project / 带 plugin 实参 → plugin。
- frontmatter 矩阵：argument-hint/when-to-use（双拼写）；user-invocable 三态；agent；`arguments` 行内三形 + 缩进块 + 引号项；paths/allowed-tools/disallowed-tools 行内/JSON/块形；块项只挂紧邻列表键 + stray-dash + 无空格 dash；未知字段静默；model/effort/shell deduped 记录。
- 装载面：全超集字段落到 LoadedSkill + 恰一条降级警告；干净技能零警告。
- 清单：whenToUse 三形态字节 pin（desc+when / 仅 when / 无）；user-invocable:false 不藏模型清单。
- 门控：无 paths 恒列；`docs/**` 目录形；`CLAUDE.md` basename 形；filter identity-stable；调用不受门控影响。

## Verification

- `pnpm vitest run`（cli 包）：136 文件 / 2149 绿（含两次连续全绿复跑）。
- `pnpm run check`：全包 `tsc --noEmit` + scripts 检查过。
- `pnpm run test`（全工作区）：exit 0，七包全绿。
- `pnpm build`（cli）：过。

## Concerns

- **观察到的既有 flake**：`tests/m63-provider-switch.test.ts` 在满载并行下偶发超时式失败（两次为**不同**用例；单文件独跑恒绿；终态两次全工作区跑全绿 exit 0）。与本 diff 无语义耦合（该文件不触及技能加载；本机当时疑有并行 worktree 任务争载）。复审时若再现，非本任务路径。
- `personalSkillRoot` 的兄弟推导（`basename === ".wudao"` → dirname，否则原目录）是本任务为测试沙箱自洽立的约定，导出函数 + 专测钉死；D2 若引入更多用户级目录，建议统一走它而非各自推导。
