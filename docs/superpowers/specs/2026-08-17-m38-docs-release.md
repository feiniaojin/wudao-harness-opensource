# M38 文档全面重构 + 发版准备 — Spec

> Date: 2026-08-17. 自主决策。动机:M25-M37 十三个里程碑后 README 严重滞后;发版(用户 npm login 后 `pnpm run release`)需要文档与版本就绪。

## 范围
1. **README 重构**:按用户旅程组织 —— Quick start(安装/三种前端/provider 矩阵)→ 核心概念(loop/tools/context KV-cache 不变量)→ 交互(TUI 全功能:steering/board/plan/rewind/ask_user/@-mentions/resume picker)→ 编排(子代理/角色档案/后台 registry/写域/workflow JS)→ 扩展(skills 三路径+CC plugin/hooks/MCP/键绑定)→ 安全(权限层/沙箱/git 安全/信任模型)→ 配置参考(env/flags 全表)→ 开发(tests/evals/architecture)。里程碑表压缩为一句史志+指向 docs/。
2. **docs/ARCHITECTURE.md 新建**:包结构、六对张力落地位置、关键数据流(请求构造/压缩梯/编排)—— 从 CLAUDE.md与研究文档提炼。
3. **发版准备**:版本 0.2.0(根+各包+VERSION);`docs/RELEASE.md`(checklist:build/test/eval → version → release script → 验证 npx);CHANGELOG.md 新建(0.1.0→0.2.0 按里程碑分组,从 git log 提炼)。
4. 校对:所有 flag/env 表与代码一致(grep 校验);示例命令逐一可跑。

## 验收
- 全量测试/eval 绿(纯文档+版本,零行为变化;version 常量有测试则同步)。
- README 与 ARCHITECTURE 通读无过期声明;CHANGELOG 覆盖 M0-M37。
- 发布演练 dry-run(`pnpm -r publish --dry-run --access public` 无错)。

## 不做
实际 publish(等用户 npm login);网站/英文双语。
