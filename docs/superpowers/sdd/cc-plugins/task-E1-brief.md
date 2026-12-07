### Task E1: 插件钩子事件名映射扩到 21 canonical

**Files:**
- Modify: `packages/cli/src/plugins.ts`（hooks.json 事件名映射表：CC 名（SessionStart/PreCompact/PostCompact/UserPromptSubmit/PermissionRequest/Notification/SubagentStart/SubagentStop/PostToolUseFailure/PostToolBatch/TaskCreated/TaskCompleted/FileChanged/ConfigChange/InstructionsLoaded/SessionEnd/StopFailure/PreToolUse/PostToolUse/Stop…）→ CANONICAL_HOOK_EVENTS 名；未知名警告跳过）
- Test: `packages/cli/tests/plugins.test.ts` 扩展

- [ ] Step 1 失败测试：映射矩阵逐名；superpowers 形态夹具（`SessionStart` + matcher `startup|resume`）编译命中 wudao SessionStart 面；未知名警告。
- [ ] Step 2-5 → 提交 `fix(cli): 插件钩子事件名映射扩到 21 canonical（superpowers SessionStart 直通）`
