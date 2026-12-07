# Task C2 Report — SettingsPage「插件」页签（市场/发现/安装/管理）

Status: **complete** (no review round yet). Commit: `feat(web): 设置页插件页签——市场/发现/安装/管理`. Tests: `packages/web/tests/plugin-tab.test.tsx` **+15**；web 全量 **37 文件 / 530 绿**（原 515 + 15）；`tsc --noEmit` 过；`vite build` 过（CSS 42.45 kB）。

## What was built

### 1. `packages/web/src/components/PluginTab.tsx`（新）— 插件页签本体

三段（spec §C）：

- **市场** — 源输入（owner/repo · git URL(#ref) · 本地目录 · marketplace.json 路径）→ `pluginMarketAdd(source)`，成功回执 + 输入清空 + 列表刷新；已注册市场行 = 名（点击即选中进 Discover）+ 条目数 + source（mono，anywhere 换行）+ `更新`（pluginMarketUpdate）/`移除`（pluginMarketRemove，回执带连带卸载名单与热重扫）。
- **发现** — 选中市场的内嵌条目（C1 把 discover 条目直接嵌进 `pluginMarketList` 行）：名称/描述/版本/「将安装：技能 N · 命令 N · Agents N · 钩子 N · MCP N」；git 定位源 `detail:null` 渲「—」。作用域 chips（用户/项目，默认 user）→ `pluginInstall(name, market, scope)`；成功回执 `已安装 <name>@<market> → <dir>(明细)(;热重扫:…)`，回包 `warnings` 逐条进回执区。web 侧确认即明细展示（spec：「安装确认在 web 侧，op 即执行」）。
- **已装插件** — `pluginList` 行按作用域分组（用户 user / 项目 project / 本会话挂载 adhoc，仅现有组渲染；adhoc 行无按钮——随启动参数、恒启用），每行 `已启用/已停用` 徽标 + `停用/启用`（pluginEnable/pluginDisable）+ `卸载`（pluginUninstall）。

关键设计：

- **懒加载** — PluginTab 仅在页签选中时挂载，插件 op 在用户打开「插件」前不占线（settingsStatus 照旧独享开页首问）。
- **pending 全覆盖** — 单一 `pending` key（add / update:<m> / remove:<m> / install:<id> / toggle:<id> / uninstall:<id> / load）；任何 op 在飞即全员禁用 + 「处理中…」标记；变更 op 的**刷新轮与 op 同 key**（无按钮中途解冻的窗口——刷新未回前不放过下一个变更，测试钉死）。失败一律进回执区，无静默失败。
- **busy 拒绝原样渲染** — `warnText`：消息已带「⚠️」前缀（busy 家族「⚠️ 运行中无法 …（任务进行中）」）则原样，否则补 ⚠️ 前缀（引擎错误）。测试断言不出现「⚠️ ⚠️」双前缀。
- **旧服务器降级** — 首拉失败且消息含 `unknown op: plugin`（op 未路由）或 `plugin ops not supported`（驱动缺 handler）→ 整页签降级为「此 wudao 服务器不支持插件管理——**升级 wudao 后可用**」，不渲染任何操作面；非降级错误（引擎失败）走常规「无法读取插件列表：<err>」而非升级提示（测试区分）。
- **回执文案** — 移除带 `连带卸载:a、b` + `热重扫:技能 X · 插件 Y · 钩子 Z`（rescan 回执缺席则省略）；启停回执 `已启用/已停用 <id>`。

### 2. `packages/web/src/components/SettingsPage.tsx` — 页签注册

- 头部 receipts/envKey 提示下方加 `.settings-tabs`（role=tablist；`常规` / `插件`，aria-selected + data-settings-tab）。回执区**留在页级**——插件 op 的 notice 无论在哪个页签都可见。
- 常规五分区（供应商/默认模型/权限档/外观/偏好）原样移入 `tab === "general"` 分支（零改动，既有 settings-page 测试全绿钉死）；`plugins` 分支挂 `<PluginTab client notify>`。

### 3. `packages/web/src/styles.css` — tokens-only 增量

`.settings-tabs`（下划线激活态走 `--accent`，悬浮 `--surface-2`）+ 页签内列表样式（market-row/plugin-entry/installed-row 卡片族，`--line` 边 `6px` 圆角）；source/名称/明细行 pin `var(--mono)`（M64-visual §4 的 mono 钉死律——id/路径/计数=数据）；启停徽标 `--ok`/`--warn`。无新色值，全部走 tokens。

## Tests（`tests/plugin-tab.test.tsx`，fake-ws harness 同 settings-page 惯例）

- **页签切换** — 默认常规（四分区在、插件面不在、零 plugin op 上线）；开「插件」→ pluginList+pluginMarketList 上线、常规分区隐藏；切回恢复。
- **市场** — 添加（源输入→op 形状 `{source}`→回执→输入清空→刷新出新行）；坏源引擎错误 ⚠️ 前缀回执 + pending 期按钮禁用 + 「处理中」标记；更新/移除 op 形状；移除回执连带卸载名单 + 热重扫；移除 busy 拒绝原样渲染（无双 ⚠️）。
- **发现/安装** — 选中市场条目的名称/描述/版本/明细计数；git 源条目「—」；换选中市场列表换批；默认 user、切 project 后 op 各自携带 scope；成功回执带明细+热重扫；回包 warnings 逐条呈现。
- **已装** — user/project 分组与行归属；停用/启用/卸载三 op 形状（`{id}`）+ 回执；卸载 busy 拒绝原样渲染且列表不动；空列表空态文案。
- **降级** — `unknown op: pluginList` 与 `plugin ops not supported by this driver` 两形态均 →「升级 wudao 后可用」且无操作面；引擎错误走常规错误文案（非升级提示）。

## Decisions worth flagging

- **任何 op 在飞即全员禁用**（而非仅自身按钮）：插件 op 互相改同一份登记/发现映射，变更 op 的刷新轮与 op 同 pending key，杜绝「刷新未回、下一变更叠上」的读旧写竞态。代价是串行化（页签操作本就低频，可接受）。
- **busy/引擎错误共用回执区、以前缀区分**：busy 串自带 ⚠️ 家族前缀，`warnText` 只在缺前缀时补——一处规则，测试用「不出现 ⚠️ ⚠️」钉死。
- **降级判定靠错误串标记**（`unknown op: plugin` / `plugin ops not supported`）而非版本协商：v1 协议无版本帧，这两串是 C1 落定的两条必经路径（未路由 / 无 handler），无第三来源误伤面（引擎错误词表是 invalid-source/not-found 等前缀族）。
- **发现列表选中态放组件本地**（默认首个市场，移除后自动落回首个现存）：无服务端「当前市场」概念，不造协议状态。

Not done (on purpose, per plan): D/E 批次；发现列表无搜索/分页（条目量级=市场清单原生规模）；`pluginMarketAdd` 的 name 覆盖参数 UI 未暴露（op 已支持，输入仅源串——spec §C 只钉源字符串输入框）。
