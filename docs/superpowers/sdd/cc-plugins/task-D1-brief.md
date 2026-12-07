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

