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

