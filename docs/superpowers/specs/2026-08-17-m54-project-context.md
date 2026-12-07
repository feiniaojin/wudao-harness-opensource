# M54 项目上下文文件(WUDAO.md / AGENTS.md / CLAUDE.md 兼容)— Spec

> Date: 2026-08-17。用户之问:CC 有 CLAUDE.md、Codex 有 AGENTS.md,我们有什么?答:没有 —— 本 spec 补齐。与 main 热修零文件冲突(prompt.ts 面)。
> **修订(同日,用户方向)**:发现简化为**仅项目根目录**,拼接改为**文件名字母序**;原 §1 的父目录上溯、`~/.wudao/WUDAO.md` 个人基线与 WUDAO>AGENTS>CLAUDE 优先级均废弃。
> **修订 M54b(同日,用户方向:与参考实现对齐)**:依据 `docs/research/18-ctx-loading-semantics.md`(真 CC + dsh 逐行证据)§7 的 dsh 味推荐,恢复**父目录上溯与用户全局基线**——但按参考语义而非最初草案:上溯以 `.git` 为界(**不**走 CC 的到文件系统根),链序 **root → cwd(cwd 最后 = 最高优先)**,用户全局排最前;单目录内保留用户的字母序;新增去重与 128KB 总预算。§1/§4 已按此重写;§2/§3 除注明外不变。

## §1 文件与发现(M54b:参考对齐 —— .git 上溯 + 用户全局 + 目录内字母序)
- **发现顺序(拼接顺序,前者先出现)**:
  1. **用户全局 `~/.wudao/WUDAO.md`**(个人基线,最少特异性层,排最前;CC user 层 / dsh `~/.dsh/AGENTS.md` 先例)。单文件,无 rules 目录。
  2. **`.git` 为界的祖先链**:从 workspaceRoot 向上找**最近的含 `.git` 的祖先(含自身;worktree 的 `.git` 文件同样算)**,链按 **root → cwd** 加载 —— 父目录/最宽泛在前,**cwd/最具体在后 = 最高优先**(CC `claudemd.ts:877-878`、dsh `ancestorChain`)。**无 `.git`**(自身之上 ≤10 层内)→ 回退 root-only;**绝不走到文件系统根**(CC 的暴露面,dsh 刻意避免)。
  3. **单一目录内**:保留用户字母序(大小写不敏感)—— 三者齐备即 `AGENTS.md → CLAUDE.md → WUDAO.md`;`agents.md` 小写兼容(大小写并存时取精确拼写,按目录生效)。
- 候选文件:`WUDAO.md`(原生)、`AGENTS.md`/`agents.md`(开放标准)、`CLAUDE.md`(CC 兼容,只读)。**`.claude/` 永不探测**(`.claude/CLAUDE.md`、`.claude/rules/` 均不读)。
- **去重(dsh `files.ts:368-384` + 跨目录扩展)**:内容按去首尾空白后的等价性判重 —— 同目录内后到的重复兄弟折叠(保字母序靠前者,消灭 AGENTS.md 软链到 CLAUDE.md 的双载);**跨目录/跨层相同内容只载一次,更具体(更深/更晚)的副本保留其位置**,更宽泛的丢弃。
- **预算**:单文件 >64KB 截断并警告(M54 保留);**整节 128KB 总预算** —— 超限时**从最宽泛处开始丢**(全局 → 最浅目录;同目录内按加载序),段内留一行 `[project context: omitted <displayPath> (budget)]` 通知;**cwd(最具体)文件永不丢**(64KB 单文件上限保证其必然放得下)。死链接跳过并警告。
- **展示路径**:链内文件按**项目根(.git 根)相对路径**展示(dsh `relativeDisplay`):根级文件即裸文件名,深层为 `mid/ws/WUDAO.md`;全局展示为 `~/.wudao/WUDAO.md`。

## §2 注入方式(KV-cache 纪律,不变)
- system prompt **尾部固定节** `# Project context`(实际序:Environment → Project context → MCP → skills,保持"越动态越靠后"):内容 = 各文件原文拼接;**会话内字节稳定**(启动加载一次,不热重载 —— 热重载破前缀,明确不做;README 说明改文件需重启)。
- 无任何文件时 prompt 与现状**字节一致**(pin 既有测试;单测与 det-38 均以 HOME 指向空目录保证用户全局层的确定性)。

## §3 生态兼容细节
- `.claude/CLAUDE.md` 不读(CC 子目录规约不同,只读各级目录的三个候选文件,避免误吞);`AGENTS.md` 大小写兼容(`agents.md`,与精确拼写并存时取 `AGENTS.md`,按目录生效);链接死链跳过警告;`.git` 标记本身为死链时不作为项目根(探测失败即继续上溯)。
- `/context`(M52)的 per-prompt-section 分解新增 Project context 段(用户能看到它占了多少 token;段结构为 `# Project context` + 每文件 `## <路径>`,直接落进 M52 的通用 heading 切分)。

## §4 验收(M54b 重写)
- 单测:全局优先/git 界内父目录先于 cwd(多级链序)/git 之上与无 git 回退不泄露/worktree 的 `.git` 文件同样成界/≤10 层上溯界/目录内字母序/同目录与跨目录去重/预算逐层驱逐 + 通知行 + cwd 永不失/截断/大小写/死链/`.claude` 排除/缺失字节等价;/context heading 切分含新段。
- det-38(M54b 重写):fixture 含 HOME 桩(全局)、带 `.git` 的 repo(父级 CLAUDE.md **现在加载**,序:全局 → 父 → ws 内 AGENTS→CLAUDE→WUDAO,header 含 `## ~/.wudao/WUDAO.md`、`## CLAUDE.md`、`## ws/*.md`)、git 之上的 CLAUDE.md 不泄露、无 git 树回退 root-only(父级不泄露、cwd 层照载)、空工作区与基线逐字节相同。
- live:给 scratch 工作区根目录放一个 WUDAO.md(描述该仓库约定),问 agent "本项目有什么约定" 直接答出(未改动)。
- 全量绿;README 配置参考同步改写。

## 不做
热重载;子目录级联加载(CC/dsh 的 Read 触发式 deep cascade —— 研究文档 §7.5 列为 Phase 2 候选);**走到文件系统根的上溯**(明确采 dsh 的 `.git` 界,不采 CC);企业/托管层(/etc 级);`.local` overlay;CLAUDE.md 的 import 语法(@path 展开);memory 与 project-context 的合并(M49 记忆走 MetaNote,保持分离)。
