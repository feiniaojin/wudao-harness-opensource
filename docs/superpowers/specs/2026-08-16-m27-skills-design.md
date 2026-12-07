# M27 Skills — Design Spec(pi 式技能系统)

> Date: 2026-08-16. 来源:docs/research/07-pi-extensibility.md 候选 1+2(pi `core/skills.ts` 488 行范式);bundled skill 灵感:docs/research/08 #13(ultracode playbook)。自主决策(睡前授权)。

## 目标
用户/生态可投放的渐进式能力包:`SKILL.md` 描述 → 尾部清单进 prompt(极低成本)→ 模型按需 read 全文(零常驻)→ `/skill:name args` 显式调用。兼容 `.agents/skills` 生态位置(Claude Code/Codex/Anthropic skills 免费复用)。

## 设计
1. **文件格式**:技能 = 目录 `<dir>/SKILL.md`;frontmatter 极简解析(行式 `name:`/`description:`,容错;缺失 name → 跳过并警告)。正文 markdown 即技能内容(含步骤/模式/约束,零运行时语义 —— 知识型)。
2. **发现路径**(先到先得,重名首胜 + 诊断警告):`<workspaceRoot>/.agents/skills/*/SKILL.md` → `<workspaceRoot>/.wudao/skills/*/SKILL.md` → 内置 bundled(见 6)。
3. **prompt 尾部清单**(仅当技能存在):在 system prompt **最末尾**(Environment 之后)追加:
   ```
   <available_skills>
   Use read_file to load a skill's full instructions when a task matches.
   - name: <name> — <description> (path: <relpath>)
   ...
   </available_skills>
   ```
   技能集变化 = prompt 变化(KV-cache 前缀在技能增删时失效一次 —— 记录在 KV Cache effect 章节)。
4. **`/skill:name [args]` 命令**(REPL + TUI 经 parseReplCommand):查名 → 未找到报错列出可用;找到 → 构造 user 消息 `<skill name="<name>" args="<args>">\n<SKILL.md 全文>\n</skill>` 提交(prompt 路径复用 submit;不走 onPromptSubmit hook?走 —— 保持一致)。
5. **无 read 工具时**(read-only 子代理等)不注入清单(与 pi 同判)。
6. **bundled 内置技能** `ultracode-quality`:适配自 CCB ultracode playbook(对抗验证、评审团、loop-until-dry、完备性批评、pipeline 优先规则),作为 `.wudao/skills` 示例随文档提供(不硬编码进源码 —— 仓库 `skills/ultracode-quality/SKILL.md`,README 指引复制或 symlink)。
7. **模块**:`packages/cli/src/skills.ts`(loader + prompt section builder + `/skill` 解析,纯函数为主);接线:index.ts 启动加载(三入口共享)、prompt.ts 尾拼、repl/app 命令路由;TUI `/help` 增 skills 行。

## 验收
- 单测:frontmatter 解析(规范/缺字段/坏行)、路径优先级与重名诊断、prompt 段字节、`/skill` 展开消息形状、无技能时零变化(pin)。
- evals det-15:确定性 —— 临时目录放 2 个技能,断言 prompt 尾段内容与 `/skill:a` 展开消息;无技能目录时 prompt 与基线字节一致。
- live 冒烟:投一个真实技能(如"写 commit message 的规范"),问模型相关任务,观察其 read SKILL.md 并遵循;`/skill:` 显式调用一次。
- README Skills 章节 + KV Cache effect 更新。

## 不做
参数化/模板技能、技能自动触发判定器(模型自主)、技能市场/更新机制、ExtensionAPI(pi 候选 3,后续大项)。
