### Task E2: det-52 夹具 eval

**Files:**
- Create: `packages/evals/src/suites/det-52-cc-plugins.ts`
- Modify: `packages/evals/src/suites/deterministic.ts` + `packages/evals/tests/suites.test.ts`（计数 +1，以实现时实际值为准）
- Test: suites 断言

- [ ] Step 1 写 eval（照 det-51 形态）：本地夹具市场全生命周期（add/list/update/remove+连带）；install 双作用域/启停/卸载；frontmatter 超集矩阵；替换+注入；`/name`、`/plugin:skill` 调用；钩子映射触发；**缓存断言**（rescan 前后系统提示前缀字节相等）。
- [ ] Step 2 绿 → Step 3 提交 `feat(evals): det-52 CC 插件兼容夹具 eval`
