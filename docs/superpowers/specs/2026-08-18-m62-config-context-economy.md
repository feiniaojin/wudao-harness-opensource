# M62 配置/上下文经济包 — Spec

> Date: 2026-08-18。范围锁定自 docs/research/22(#1/#2/#4/#5) + 23(#2/#4 + rules 语义定案) + 24(#2 alwaysLoad)。全部条目已经用户"只取高价值"裁决。核心主题:**让上下文按需进入、让数据自腐朽、让扩展面有默认安全语义**。

## §1 rules/ 路径门控规则
- **发现**:`.wudao/rules/**/*.md`(项目,递归)+ `<globalHome>/rules/**/*.md`(全局两层;同名项目赢 + Shadowed 警告,同 skills 语义)。frontmatter 可选 `paths:`(glob 列表,复用 builtin-tools 的 glob 匹配器)。
- **无 paths 规则**:会话启动加载,并入项目上下文稳定区(与 WUDAO.md 同区,两层:全局先、层内字母序);计入 128KB 上下文预算;单规则体截 8k 字符(行边界)。
- **有 paths 规则**:懒加载——当匹配文件首次经 read_file/edit 进入上下文时,把规则体**追加进消息历史**(非投影常驻;系统邻接注记形态);压缩时随历史被摘要,再次匹配读取时重载(CC 官方同款语义,append-only = 缓存安全)。每规则每 turn 至多注入一次;终端一行提示 `Loaded .wudao/rules/x.md`。
- **子目录上下文 = 特例**:workspace 内子目录中的 WUDAO.md/AGENTS.md 视为隐式 paths 规则(作用域 = 该子树),同机制懒加载;根与 git 界父目录仍走 M54b 启动加载。
- 验收:无 paths 规则在稳定区且字节稳定(前缀断言);paths 规则只在匹配读取时注入、不匹配零成本;压缩后重载;前缀不变断言。

## §2 数据生命周期 + `wudao purge`
- settings 键 `cleanupPeriodDays`(默认 30,两层标量:项目赢)。启动扫描(配置加载后,廉价):删除 workspace `.wudao/` 下超期的 sessions/*.jsonl、工具结果溢出、checkpoint 快照、debug 日志。**永不清理**:memory.jsonl、settings*、experiments.jsonl、agents/skills/rules 目录、全局 history.jsonl。回收量 >0 时 TUI 一行提示(条数+字节)。
- `wudao purge [--dry-run] [--yes]`:打印删除计划(路径+大小),交互确认(y/N,--yes 跳过);--dry-run 只打印零写入。范围 = 当前 workspace 的运行数据(上列可清理项),不动记忆/配置。
- README 隐私节:转录明文落盘说明 + cleanupPeriodDays 控制保留期。
- 验收:utimes 造 31 天旧文件→启动扫描删除;记忆/设置保留;--dry-run 字节不变;purge 后新会话正常。

## §3 local 覆盖层
- `.wudao/settings.local.json`:第三层,**最高用户可编辑层**(global < project < local);标量 local 赢;数组三层拼接去重(global→project→local)。**信任裁决:local 物理在项目目录,克隆仓库可携带 → 按项目层信任规则,提权键同样拒绝**(比 CC 严,README 明示)。
- 首次写入自动 gitignore:保存时若 .gitignore 存在则追加条目,否则警告并给手动指引。
- 根 `WUDAO.local.md`:个人上下文文件,加载序 = 全局 WUDAO.md → git 界父目录 → 项目根 → **WUDAO.local.md 最后**(最具体的个人层);同样具有"克隆可携带"属性,文档明示。
- /config 来源标注扩展 `local`。
- 验收:三层优先级矩阵;local 提权被拒;首次写入后 .gitignore 出现条目;加载序断言。

## §4 output-styles
- `.wudao/output-styles/*.md` + `<globalHome>/output-styles/*.md`;settings 键 `outputStyle`(名);frontmatter `name?`、`replace-coding-instructions: true?`。
- 默认:样式体**追加**在系统提示尾部稳定区,保留编码指令(与 CC 相反——编码 harness 安全第一,README 记因);replace 旗标 = 以样式体替换编码指令节。
- 会话启动时选定并**字节冻结**;会话中改 settings/`/config` 不生效,下会话装载(CC 同款,缓存不变量)。
- 验收:选定后系统提示含样式节且会话内字节不变(缓存命中不降);replace 旗标行为;同名项目赢。

## §5 hooks additionalContext 通道
- afterToolCall hook 的 stdout 若为 JSON `{"hookSpecificOutput":{"additionalContext":"…"}}`(exit 0)→ 该字符串注入**同 turn 下一次模型调用**(作为工具结果后的追加注记,轮内后缀 = 缓存安全);截 8k 字符(行边界)。**plain stdout ≠ 上下文**(仅日志)——语义本身写进 README 与 hook 文档。exit≠0 不解析。
- 验收:JSON 注入 + cap;纯 stdout 不进上下文(断言模型输入不含);exit 1 不注入;注入为后缀(前缀断言)。

## §6 defer auto 阈值 + alwaysLoad
- 启动时用 canonical serializer 估算 defer 候选工具 schema 字节(/4 近似 token);总量 ≤ contextWindowTokens 的 10% → 全部直载(免 load_tools 往返),否则维持 defer。settings 键 `tools.defer: "auto"|"on"|"off"`(默认 auto)。
- MCP 配置 per-server `alwaysLoad: true` → 该服务器工具直载入前缀;文档明示缓存代价(前缀工具集变化即失效)。

## §7 杂项 settings 键(research 34 漏键分拣)
- **`autoCompactWindow`(100k-1M)+ `autoCompactEnabled`**:自动压缩触发阈值可配 + 总开关;默认保持 0.8×window 教义不变,仅开放配置(两层标量,项目赢)。
- **`claudeMdExcludes`**(glob 列表):M54b 加载时跳过匹配的上下文文件;lint 警告匹配零文件的死模式。
- **`memoryEnabled` + `memoryDirectory`**:M49 记忆的开关/目录(默认 .wudao/memory.jsonl 不变)。
- **`mcpEnabled` + `mcpTimeouts {connectMs, requestMs, shutdownMs}`**:MCP 总开关与超时(现值若有硬编码则改读此键,缺省=现行为)。
- **`fallbackModel`**(有序列表):主模型连续失败(非 key 类)时按序回退;回执标注 fallback 使用;与 M56 key 池正交(模型故障≠凭据故障);路由预检联动。
- **§2 修正**:purge 走**软删**(移入 .wudao/trash/ 保留 `softDeletePeriodDays` 默认 7 天,期满硬删;lifecycle 扫描同规则)——比原案直接硬删安全,反悔有窗口。
- 验收:各键两层合并;autoCompactWindow 边界(100k/1M 钳制);fallback 回退路径 + 回执标注;软删期内可恢复、期满清除。
- 验收:阈值翻转行为;alwaysLoad 服务器直载;off/on 显式覆盖。

## 批次(在 M58/M59 合并后)
- 批 A(cli 加载器):§1 rules + 子目录特例、§3 local 层、§4 output-styles(project-context.ts / settings-layer.ts / 系统提示装配)。
- 批 B(生命周期+hooks+defer):§2 cleanup+purge、§5 additionalContext(hooks-config + core loop 注入点)、§6 defer(defer.ts + mcp 配置)。
- det-46 覆盖全部;合并序 A→B。

## 不做
企业 managed 层、themes、keybindings 热重载、CC 的 bash `!` 注入(22 号已裁)、TTL 旋钮(24 号 N/A)。
