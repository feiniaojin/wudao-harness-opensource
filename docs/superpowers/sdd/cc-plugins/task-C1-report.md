# Task C1 Report — 服务器 op 组：九插件管理操作走 UiDriverPort

Status: **complete** (no review round yet). Commit: `feat(server+cli): 插件管理 op 组——九操作走 UiDriverPort`. Tests: op 层 `packages/cli/tests/settings-ops.test.ts` **+12（39/39 全文件绿）**; 协议层 `packages/server/tests/settings-ops.test.ts` **+6（39/39 全包绿，3 文件）**; `packages/web` 515 绿（类型镜像无新测试——页签是 C2）; 全量 `packages/cli` **136 文件 / 2124 绿**; `tsc` 三包全过; cli src import 图 **Tarjan 0 SCC**（新增 settings-ops → marketplace/plugins/extension-state 三边后复验）。

## What was built

### 1. `packages/cli/src/driver/settings-ops.ts` — 九 op（挂载模式沿 recentWorkspaces/panelRootSet）

新 SettingsOps 方法（全部薄封装 **A1/A2 marketplace.ts 引擎**——与 `/plugin`、`wudao plugin` 同一引擎，一个引擎三张脸）：

| op | 引擎函数 | 成功回包 |
| --- | --- | --- |
| `pluginList()` | `pluginListInstalled` | `{installed: InstalledPluginRow[]}`（登记 + 启停；adhoc `--plugin` 挂载为进程本地，刻意不上 web） |
| `pluginMarketList()` | `marketplaceList` + manifest 读 | `{marketplaces: MarketplaceWithPlugins[]}` — 每行带 discover 条目（见下） |
| `pluginMarketAdd(source, name?)` | `marketplaceAdd` | 引擎 `MarketplaceInfo` 原样（`{name, source, addedAt, description?}`） |
| `pluginMarketUpdate(name)` | `marketplaceUpdate` | 同上 |
| `pluginMarketRemove(name)` | `marketplaceRemove` | `{removedPlugins, warnings, rescan?}` |
| `pluginInstall(name, market, scope)` | `pluginInstall` | `{dir, detail: InstallDetail, warnings, rescan?}` — **安装回携带 InstallDetail**（brief 钉死） |
| `pluginUninstall(id)` | `pluginUninstall` | `{id, warnings, rescan?}` |
| `pluginEnable(id)` / `pluginDisable(id)` | `pluginEnable(id, on)` | `{id, enabled, rescan?}` |

关键设计：

- **discover 条目（`MarketplaceWithPlugins`）**——C2 的 Discover 列表要「名称/描述/版本/明细计数」，而九 op 里没有单独的条目读取 op，所以 `pluginMarketList` 每行携带 `plugins:[{name, description?, version?, detail}]`。`detail` = 对本地目录源跑 `inspectPluginDir`（与安装 dry-run 同一 loader）得 `{skills,commands,agents,hooks,mcp}`；git 定位源（owner/repo、URL）只能 clone 后检视 → `null`（C2 渲「—」）。相对源按**市场根**解析（引擎 install 侧规则），`../` 逃逸不可检视 → null。登记在册但物化目录读不出（手删/坏 manifest）的市场以 `plugins: []` 列出（登记是真相，`pluginMarketUpdate` 是修复路径）。
- **busy 法则（B1）落 op 层**——卸目录的两 op（`pluginUninstall`、`pluginMarketRemove` 级联）在**任何引擎调用之前**以「⚠️ 运行中无法卸载插件（任务进行中）」/「⚠️ 运行中无法移除市场（任务进行中）」refuse（err 通道，C2 直接呈现）。探测来自 `SettingsOpsDeps.isBusy?: () => boolean`（缺省 false）；`withSettingsOps` 挂载时接线 **live driver** 的 `getStatus().busy`（web 客户端随时可调 op——driver 的斜杠守卫不是唯一的门）。测试断言 refusal 后目录/登记原封未动、rescan 零调用；其余七 op busy 安全照常执行。
- **rescan 回执（B1 律同款）**——install/uninstall/enable/disable/marketplace remove（一切改变 discovery 映射的装置类 op）成功后 `rescanExtensions()`，回包带 `rescan:{skills,plugins,hooks}`；add/update/list **不调**（spy 断言 0）。rescan 失败隔离：op 已成功，回包降级为 `warnings` 里的 `⚠️ 热重扫失败：…（操作已生效；重启后完全一致）`，不失败整个 op。seam 可注入（`deps.rescan`），测试不读真实 global home。
- **引擎告警进回包**——A1/A2 引擎的 `warn` 汇（坏 installed.json 连带零删、无 root 的 project 记录拒猜删等）收进 `warnings` 字段（不再落 stderr）——web 调用者必须看得见。收集器**每次调用一个**（`engDeps()` 工厂）：web 可并发打 op，共享数组会串台。
- **错误透传**——引擎 `MarketplaceError` 原样 reject，message 即协议 err 串（三脸一套失败词汇：invalid-source / already-exists / not-found / invalid-plugin / ambiguous / registry / git）。
- **作用域校验双层**——server 侧 shape 校验（缺省 user；非 user|project 拒），op 层再校验一次（fail-closed 直调者）。
- `withSettingsOps` 加九条委托 + busy 接线（`deps.isBusy` 显式给出时让位——测试缝）。

### 2. `packages/server/src/index.ts` + `PROTOCOL.md`

- `UiDriverPort` 九个 **optional** 方法（沿 settings/file/attachment ops 契约：缺 handler → 干净的 `plugin ops not supported by this driver`，不崩）。注释写明 busy 法则在 handler 侧、web 随时可调。
- 路由九个 case（`pluginEnable`/`pluginDisable` 合一 case 分 handler）：纯 shape 校验（非空 string；`pluginMarketAdd` 的 `name` 出现时必须非空 string；`pluginInstall` 的 `scope` 缺省 user）——源语法、类型化失败、busy 全归 handler 的引擎。失败 reject → `errText` 透传（不 close，同既有约定）。
- `PROTOCOL.md` Upstream 表九行（回包形态、busy refuse 语、rescan 回执、detail 语义、坏物化市场 `plugins:[]`、真实 root 记录）+ 一段 OPTIONAL/同首帧行鉴权/一个引擎三张脸/busy 落 op 层的说明段。

### 3. `packages/web/src/protocol.ts` — 镜像（类型 + client 方法，页签 UI 是 C2 不做）

- `ClientOp` 加九个变体。
- 回包类型：`InstalledPluginRowWire`、`PluginListResult`、`InstallDetailWire`、`MarketplacePluginEntryWire`、`MarketplaceRowWire`、`PluginMarketListResult`、`PluginMarketInfoWire`、`RescanReceiptWire`、`PluginMarketRemoveResult`、`PluginInstallResult`、`PluginUninstallResult`、`PluginToggleResult`。
- `WudaoClient` 九个方法（`pluginMarketAdd(source, name?)` 的可选 name 展开）；每个都注明 reject = 引擎 message / busy refuse 语。

## Tests

**op 层（`packages/cli/tests/settings-ops.test.ts` +12）** — 本地市场夹具（copier 路径，零 git 零网络）+ 隔离 home：

- 空 `pluginList`；add+list（引擎行、三条目 discover：alpha 全类目计数 {1,1,0,1,1}、beta 裸 manifest 全零、gamma git 源 null；add/list 均 **rescan 0**）。
- **add 源校验透传**（坏路径 / 重复名 / 不安全名三形态的引擎 message 原样 reject）。
- install user 作用域（dir 在 `<home>/plugins/`、detail、rescan 回执、pluginList 见 enabled 行）；project 作用域（dir 在 `<ws>/.wudao/plugins/`、记录 `root` = **realpath**——A2 归一）；**坏 scope 拒且登记未动**；install 失败三形态透传。
- disable/enable 翻转（登记保留、各 rescan、裸名解析）。
- uninstall（目录+登记删、rescan、回包 `{id,warnings,rescan}` 全等）；**busy refuse**（目录/登记原封、rescan 0、家族文案全等）。
- market update（本地 stage+swap 重拷、不 rescan、未知名 not-found 透传）；market remove（连带卸载 + rescan；**busy refuse**；坏 installed.json → `warnings` 携带、`removedPlugins:[]`、市场照删）。
- **挂载端口端到端**——真 AgentDriver（gated tool + scripted model；mode default 先答权限再进 tool in-flight）上 `withSettingsOps`：mid-run `port.pluginUninstall` refuse（live `getStatus().busy` 探针即接线证明），release 收尾后 idle 同 op 成功。

**协议层（`packages/server/tests/settings-ops.test.ts` +6）** — scripted driver over 真 WS：

- 首帧行鉴权同既有（未鉴权 plugin op 帧 → 4401）。
- 九 op 全路由（参数逐个到达 handler；scope 缺省 user / 显式 project）。
- `pluginMarketAdd` 引擎错误 **err 串透传**。
- install scope 校验（`"global"`、数字 → err 且 handler 零调用）。
- 必填/空白字段校验矩阵（9 变体，handler 零调用）。
- 缺 handler 降级 + handler reject（busy refuse 文案）映射为 op err。

## Decisions worth flagging

- **`pluginMarketList` 携带 discover 条目**（含 detail 计数）而不是只回登记行：九 op 集合里没有条目读取 op，C2 的 Discover 列表（名称/描述/版本/明细计数）只能从这里来。代价是 list op 对每个本地源跑一次 `inspectPluginDir`（纯文件系统读，市场量级个位数条目）。
- **busy 文案用中文动词形**（「卸载插件/移除市场」）而非 B1 的 `/plugin uninstall` 斜杠形：op 层没有斜杠上下文；家族句式「⚠️ 运行中无法 …（任务进行中）」保持一致，err 串直接可渲染。
- **`pluginList` 只回登记视图**（不含 B1 list 的 loaded 映射段）：C2 已装列表只要启停/卸载；安装预览有 install 回包的 detail。loaded 视图若 C2 要，是后加字段的向后兼容增量。
- **update 只做单市场**（引擎 API per-name；全量更新 = C2 客户端遍历），与 op 的单一回包形态相称。
- **告警/回执字段按 op 定形**：`warnings` 只出现在引擎带 warn 汇的 op（install/uninstall/remove）；enable/disable 回包精确 `{id, enabled, rescan?}`（测试全等钉死）。

Not done (on purpose, per plan): C2 页签 UI（本任务只做类型+方法镜像）、D/E 批次。
