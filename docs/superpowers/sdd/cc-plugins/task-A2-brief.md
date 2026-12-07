### Task A2: 安装引擎（install/uninstall/enable/disable + 作用域发现）

**Files:**
- Modify: `packages/cli/src/marketplace.ts`（安装操作并入）
- Modify: `packages/cli/src/plugins.ts`（loadPlugins 发现根加 `<globalHome>/plugins/`（user 级，在 `.wudao/plugins` 之后）；读 `enabledPlugins` 过滤）
- Test: `packages/cli/tests/marketplace.test.ts` 扩展 + `packages/cli/tests/plugins.test.ts` 补钉

**Interfaces:**
- Produces:
  ```ts
  export interface InstallDetail { readonly skills: number; readonly commands: number; readonly agents: number; readonly hooks: number; readonly mcp: number } // 「将安装」明细（加载器 dry-run 计数，复用 loadPluginDir 解析）
  export async function pluginInstall(name: string, market: string, scope: "user" | "project", deps?): Promise<{ dir: string; detail: InstallDetail }>;
  export async function pluginUninstall(id: string, deps?): Promise<void>;   // id = "<name>@<market>" 或裸名唯一命中
  export async function pluginEnable(id: string, on: boolean, deps?): Promise<void>; // 全局设置 enabledPlugins[id]
  export async function pluginListInstalled(deps?): Promise<readonly { id: string; name: string; market: string; scope: "user" | "project" | "adhoc"; enabled: boolean; version?: string }[]>;
  ```
- 安装=**复制**市场内插件目录→`<globalHome>/plugins/<name>/`（user）或 `<workspace>/.wudao/plugins/<name>/`（project）+ 登记 `installed.json`（name/market/scope/version/commit）；卸载=删目录+注销。
- enabledPlugins 缺省=installed 即启用；disable 后 loadPlugins 跳过（清单体映射自然消失）。

- [ ] Step 1 失败测试：install(user)→目录落位+pluginListInstalled 一行+loadPlugins 发现其技能；install(project) 双根各自命中；disable→发现消失/enable→回来；uninstall→清空；marketplaceRemove 连带卸载；安装前 InstallDetail 计数正确（夹具插件含 skills+commands+hooks 各 N）。
- [ ] Step 2-5 实现→绿→提交 `feat(cli): 插件安装引擎——复制式 install/uninstall/enable/disable，user/project 作用域 + enabledPlugins`

