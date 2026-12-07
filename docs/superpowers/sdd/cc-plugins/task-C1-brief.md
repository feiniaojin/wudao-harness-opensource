### Task C1: 服务器 op 组

**Files:**
- Modify: `packages/cli/src/driver/settings-ops.ts`（九 op：`pluginList / pluginMarketList / pluginMarketAdd / pluginMarketUpdate / pluginMarketRemove / pluginInstall / pluginUninstall / pluginEnable / pluginDisable`——调 marketplace.ts 引擎；安装回携带 InstallDetail）
- Modify: `packages/server/src/index.ts`（路由 case + UiDriverPort）+ `packages/server/PROTOCOL.md`
- Modify: `packages/web/src/protocol.ts`（镜像）
- Test: server op 测试沿既有文件

- [ ] Step 1 失败测试：每 op 成败回包形态；`pluginMarketAdd` 源校验错误透传；安装作用域参数校验；鉴权同既有（首帧行后）。
- [ ] Step 2-5 → 提交 `feat(server+cli): 插件管理 op 组——九操作走 UiDriverPort`

