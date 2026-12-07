# Task D3 Report — 调用形态（/name 与 /plugin:skill 别名）

Status: **complete**。Commit: `feat(cli): /name 与 /plugin:skill 调用形态（内置优先，/skill:name 别名保留）`。Tests: `packages/cli/tests/slash-skill-invocation.test.ts` **+22**；cli 全量 **138 文件 / 2221 绿**；`pnpm -r --workspace-concurrency=1 build` 过；`pnpm -r --workspace-concurrency=1 test` 过；`tsc --noEmit` 过。

## What was built

### 1. `packages/cli/src/skills.ts` — 两查找器（D3）

紧贴 `findSkill` 加两个 D3 专属查找器，**纯**：

- `findNonPluginSkill(skills, name)` — 仅匹配工作区/个人技能（`plugin === undefined`）。`/name` 路径走这个。spec：「`/name`：内置命令优先，其次技能名（工作区/个人）」。
- `findPluginSkill(skills, pluginName, skillName)` — 精确 (plugin, name) 配对。`/<plugin>:<skill>` 路径走这个。任一失配返回 undefined，调用方降级到 prompt（绝不发明技能匹配）。

`findSkill` 不动 —— 它继续作为 `/skill:<name>` 旧别名（以及 driver 内部的 case "skill" 分支）的查找器。

### 2. `packages/cli/src/repl.ts` — `parseReplCommand` 扩展

签名：`parseReplCommand(line, pluginCommandNames, extensionCommandNames, skills)`，新第四参 `skills`。在所有 builtin 检查之后、旧的 `/skill:` 旧别名之前插入 D3 解析分支：

```
1) builtin → 现有 35 条
2) /<name>             — findNonPluginSkill
3) /<plugin>:<skill>   — findPluginSkill（冒号前=plugin, 后=skill）
4) /skill:<name>       — 旧别名，保留
```

设计要点：

- 内置优先是结构性的：builtin if-链先于 D3 分支跑。
- `/name` 严格不匹配 plugin 技能（spec：「冲突时最近优先」= 工作区赢）。
- `/<plugin>:<skill>` 在第一冒号切（plugin 名不带冒号；skill 名允许更复杂——这里只看 plugin 命名空间命中）。
- `parseReplCommand(line, ...)` 仍支持三参调用（新参默认值 `[]`，向下兼容）。

调用点（两处）：

- `repl.ts:1115` REPL 主循环 → `parseReplCommand(line, ..., live.skills)`
- `driver/agent-driver.ts:2448` driver 提交入口 → `parseReplCommand(text, ..., o.skills ?? [])`

两条线都拿到 `live.skills`/`o.skills`（已被 A3 的 rescanExtensions 热重扫管过 —— 无新增耦合）。

### 3. `packages/cli/src/slash-commands.ts` — 三形态渲染

`listSlashCommands` 改输出 shape：

- 工作区/个人技能 → 渲染为 `<name>`（不是 `skill:<name>`），描述加 `(workspace)` / `(personal)` 标注。
- plugin 技能 → 渲染为 `<plugin>:<skill>`，描述加 `(plugin: <name>)` 标注。

新增内部 helper `skillDescription(s)`：根据 `s.plugin` 和 `s.origin` 拼后缀。

`formatSlashHelp` 加 `invocation forms (skills):` 三行块，紧跟 `commands:` 之后、`keys:` 之前：

```
invocation forms (skills):
  /<name>              workspace/personal skill
  /<plugin>:<skill>    plugin skill under namespace
  /skill:<name>        legacy alias for /<name>
```

旧的 `/skill:` builtin annotation 行（BUILTIN_COMMANDS 表里）保留——作为旧别名在 help 里的提示（行为照旧：bare `/skill` 列出技能；`/skill:<name>` 旧语法仍通）。

### 4. 测试 — `tests/slash-skill-invocation.test.ts`（新，22 测试）

D3 矩阵全打：

| 场景 | 断言 |
| --- | --- |
| `/name` 命中 workspace 技能 | `{kind:"skill", name, args}` |
| `/name` 命中 personal 技能 | 同上 |
| `/name` 后空格接 args | args 正确捕获 |
| `/name` 命中 plugin 同名技能 | **不** 匹配（plugin 走 `/plugin:skill`） |
| `/name` 不存在 | 降级 `prompt` |
| 内置 `/clear /help /plugin /exit` 撞名 | builtin 赢 |
| `/<plugin>:<skill>` 命中 plugin 技能 | `{kind:"skill"}` |
| `/<plugin>:<skill>` args 捕获 | 通过 |
| plugin 名错 / skill 名错 | 降级 `prompt` |
| workspace 与 plugin 同名 | `/name` 走 workspace；`/<plugin>:<name>` 走 plugin |
| `/skill:<name>` 旧别名 | 仍 `{kind:"skill"}`（兼容） |
| bare `/skill` | 仍 `{kind:"skill", name:""}`（列技能） |
| `listSlashCommands` workspace 技能 | 渲染为 `/<name>` + `(workspace)` |
| `listSlashCommands` plugin 技能 | 渲染为 `/<plugin>:<skill>` + `(plugin: <plugin>)` |
| `listSlashCommands` 三者并存 | origin 标注互不混淆 |
| `formatSlashHelp` 三形态 footer | `invocation forms (skills):` + 三行 + `/skill:name` 旧注释 |
| workspace 技能不重复 / skill: 旧注释保留 | 计数 + 存在性 |

### 5. 测试修订 — 既有 `slash-commands.test.ts` / `input.test.ts` / `driver.test.ts` / `statusline.test.ts`

`listSlashCommands` 输出 shape 变化连带四文件测试断言：

- `slash-commands.test.ts`：`skill:alpha` → `alpha`；`filterSlashCommands("skill:a")` → `filterSlashCommands("al")`；`completeSlashLine(/, "skill:alpha")` → `completeSlashLine(/, "alpha")`；`formatSlashHelp` 含 `/skill:alpha` → 含 `/alpha` + `Alpha rules`。
- `input.test.ts`：菜单过滤断言 `/sk` → `/al`（workspace 技能现在叫 `/alpha` 不叫 `/skill:alpha`）。
- `driver.test.ts`：`names.toContain("skill:alpha")` → `names.toContain("alpha")`；`/skill:alpha fix the bug` 提交保持走旧别名分支（驱动 case "skill" 行为不变）。
- `statusline.test.ts`：碰撞源断言 `c.name === "skill:deploy"` → `c.name === "deploy"` + 校验 `source === "skill"`。

所有断言迁移与 D3 输出 shape 对齐。

## Decisions worth flagging

- **`parseReplCommand` 加 `skills` 第四参**而非把解析迁出——既保住了「函数即解析器」的纯度（不在 driver 里留第二个解析路径），又让 REPL/TUI/Web 三个前端共享一份解析逻辑。driver 早就通过 `o.skills ?? []` 持有 live 列表，零额外接线。
- **`/<name>` 不匹配 plugin 同名技能**：完全照 spec「`/name`：内置命令优先，其次技能名（工作区/个人）」的措辞。plugin 同名技能必须走 `/plugin-name:skill-name`。测试矩阵 `workspace 与 plugin 同名` 双向钉死。
- **三形态 footer 放在 `commands:` 与 `keys:` 之间**：help 行序 = 命令清单 → 调用形态提示 → 键位提示 → 模式行；最自然的位置。
- **`/skill:` builtin annotation 行不删**：旧别名 `/skill:<name>` 在 help 列表仍可见（description `invoke a loaded skill (bare /skill: lists them)`），告诉用户旧语法还通。`skill:` 的 cmd 解析也完整保留（bare + `/skill:<name>`）。
- **不引入新解析层**（如把 `/name` 解析挪到 `skill-expand.ts` 或独立 `slash-skill.ts`）：slach-commands 渲染 + parseReplCommand 解析是已有 seam，扩在原地就够了 —— YAGNI。

## Verification

- `pnpm vitest run` 在 `packages/cli`：138 文件 / 2221 测试全绿（含 +22 D3 新测试 + 既有断言迁移）。
- `pnpm -r --workspace-concurrency=1 build`：8/8 workspace 包 tsc/vite 全绿（含 web 320.9 kB gzip 103 kB）。
- `pnpm -r --workspace-concurrency=1 test`：cli 2221 + core + providers + slack 68 + evals 86 = 全绿（det 套件 det-01..det-49 + live 套件不动；D3 不动增 det —— E2 任务加 det-52 cc-plugins 夹具 eval）。
- `pnpm tsc --noEmit` 在 `packages/cli`：零错误。

## Not done (on purpose, per plan)

- `/plugin-marketplace:foo:bar` 的命名空间扩展（spec 未提）；当前切第一个冒号即可。
- `slashToken` 测试已包含 `/skill:al` 用例（仅切首个空白前的字符串，对 shape 无依赖）。
- `slashDisplay` 对 colon-terminated name 已有"无空格"特例（`/skill:`），D3 不动。
- `/name` 的 origin 标注格式微调（`(workspace)` vs `from workspace` vs `[workspace]`）—— 选最简的 `(workspace)`，与 plugin 标注 `(plugin: <name>)` 对齐。
- D3 不在 help 里加 "your available skills" 段（模型可见的 `<available_skills>` 是 prompt 段，不在 slash help 里——这条边界一直如此）。

## Files touched

```
packages/cli/src/driver/agent-driver.ts    |  2 +-   (parseReplCommand call site)
packages/cli/src/repl.ts                   | 52 +++++  (parseReplCommand + skills param + D3 branch)
packages/cli/src/skills.ts                 | 21 ++    (findNonPluginSkill, findPluginSkill)
packages/cli/src/slash-commands.ts         | 31 ++    (skillDescription + 3-form footer)
packages/cli/tests/driver.test.ts          |  2 +-   (assertion shape)
packages/cli/tests/input.test.ts           |  8 +-    (assertion shape)
packages/cli/tests/slash-commands.test.ts  | 28 ++-   (assertion shape)
packages/cli/tests/statusline.test.ts      |  6 +-    (assertion shape)
packages/cli/tests/slash-skill-invocation.test.ts | new (+22)
```