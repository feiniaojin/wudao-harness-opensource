# Task A1 报告 — 市场模块（源解析 + add/list/update/remove）

**Plan:** `docs/superpowers/plans/2026-08-21-cc-plugins-compat.md` Batch A / A1
**Files:** `packages/cli/src/marketplace.ts`（新）、`packages/cli/tests/marketplace.test.ts`（新）
**Result:** DONE —— 27/27 测试绿（含复审修复轮 5 项）；`tsc` 0 错误；cli 全套 132 文件 / 1970 测试绿。

## 复审修复轮 1（SPEC ✅ + QUALITY ❌ → 修复）

1. **[MEDIUM] 暂存泄漏**：派生名路径的 `assertSafeName`/`assertNameFree` 原在物化 IIFE 的清理域之外——不安全 manifest 名、重复 add（无显式名）两条路径各泄漏一个整仓 `.staging-*`。修复：name 计算与断言移入 IIFE try 内，任何失败连带清理暂存。新增 2 测试逐路径断言 `.staging-*` 零残留。
2. **[LOW] localDir 更新先删后拷**：复制中途失败会让注册表指向已删/半拷市场。修复：改 add 同款 stage+swap（先拷暂存，成功后 rm+rename 一步换入）。新增 chmod-000 子目录制造**中途复制失败**的测试：旧市场内容与注册表原样不动、零残留。
3. **[LOW] 并发 add 竞态裸 ENOTEMPTY**：rename 撞已有目录抛未类型化 fs 错。修复：`isRenameCollision`（ENOTEMPTY/EEXIST/ENOTDIR）→ 类型化 `already-exists`，输者不覆写赢者。新增 git 缝 stub 复现"检查与 rename 之间名字被占"的真竞态测试（显式名路径——派生名路径已被 IIFE 内断言拦截）。
4. **[INFO] 坏 installed.json 静默零卸载**：remove 照常进行但无提示。修复：`MarketplaceDeps` 增 `warn`（默认 stderr），坏 JSON/非数组两条路径警告含文件路径，仍然一个不猜删。新增测试断言 warn 文案 + 插件目录保留 + 市场照常移除。


## 交付

### 源解析 `parseMarketSource(input): MarketSource | undefined`

四形态，判定顺序即语义：`owner/repo` shorthand（GitHub，先于本地判定——CC 语义）→ git URL（`https?/ssh/git/file` scheme 或 scp-like `user@host:path`，尾部 `#<ref>` 剥为 ref）→ 存在目录（`localDir`，`~` 展开、相对路径按 cwd resolve）→ 存在 `.json` 文件（`localJson`）。存在性失败、空串、畸形 shorthand、非 json 文件一律 `undefined`（fail-closed：拼错不是市场）。`file://` 是普通 git URL——本地 git 夹具由此走**真 clone 路径**而零网络。

### `readMarketplaceFile(root)`

读 `<root>/.claude-plugin/marketplace.json`（CC 格式）：未知字段（顶层与条目级）忽略；坏插件条目（非对象 / name 或 source 非非空字符串）剔除并计数（返回多一个 `skipped: number` 字段——brief 的"剔除并计数"落点，消费方透出计数）；文件缺失 / 坏 JSON / 非对象 / name 缺失 / **plugins 数组缺失** → 类型化 `invalid-marketplace`。已知可选字段类型错（description=42）按缺省处理，不炸整文件。

### add / list / update / remove

- 存储：市场本体 `<globalHome>/marketplaces/<name>/`；注册表 `<globalHome>/marketplaces.json`（`[{name, source, addedAt, description?}]`，机器写 → **读侧严格**：畸形 = 类型化 `registry` 错，绝不半读瞎猜）。
- `marketplaceAdd(source, {name?}, deps)`：**市场名 = 显式 opts.name，否则取 manifest 自身 `name`（CC 规则）**——因此 github/git/localDir 源先物化到 `.staging-<pid>-<ts>` 暂存，读出 manifest 名后 `rename` 到位；localJson 源读文件得名、原文落 `.claude-plugin/marketplace.json`。物化 = git `clone --depth 1 [--branch ref]`（`GIT_TERMINAL_PROMPT=0`，绝不挂凭证提示）或递归复制（**符号链接跳过**——链接可指向树外；.git/.claude-plugin 点目录照常复制）。失败**零残留**：clone 失败/manifest 无效/注册写失败均回滚清理（含清空父目录）。显式名先行查重（重复 add 快速失败，不做无谓 clone）；孤儿目录（有目录无注册行）拒绝覆盖。源字符串入注册表时本地路径存**resolve 后**形态（换 cwd 后 update 仍可重找）。
- `marketplaceUpdate(name)`：git → `git -C dir pull --ff-only`（目录被手删则按注册表重 clone——注册表是事实源）；localDir → 重复制；localJson → 重读重写（先校验后落盘）。刷新 description、**addedAt 不变**；上游 manifest 变坏 → 类型化错、注册表不动。
- `marketplaceRemove(name)`：先**连带卸载**该市场装出的插件（返回 `removedPlugins` 名单供提示），再删市场目录、注销注册行。连带读 `<globalHome>/plugins/installed.json`——**记录形状在此钉死：`{name, market, scope, …}`，A2 的 pluginInstall 落笔**；畸形注册表一个都不删（瞎猜删除比留目录更糟）；名字过安全名校验后才 join 删目录（路径逃逸不可能）；project 作用域记录留给 A2（其目录在工作区，此处不可见）。

### 横切

- 类型化错误 `MarketplaceError`（code ∈ invalid-source / invalid-name / invalid-marketplace / already-exists / not-found / git / registry），`AttachmentAdmissionError` 同款式样。
- Deps 注入：`MarketplaceDeps { env?, run? }`（env 钉 WUDAO_GLOBAL_HOME；run = git 子进程缝），测试全部用**真本地 git 夹具**（`git init` tmpdir + `file://` clone、固定 author/committer 日期），未 stub run。
- 导出路径助手 `marketplacesDir` / `marketplaceRegistryPath` / `installedPluginsPath` 供 A2/B/C 复用。
- 沿 plugins.ts 法律：市场是**配置包**，复制即完成，零执行（无 postinstall/脚本）。

## 决策与偏差（对 brief）

1. **市场名默认取 manifest `name`**，非源 basename——CC 一致（`obra/superpowers-marketplace` 装出来叫其 manifest 名）；代价是暂存目录 + rename 一跳。
2. `readMarketplaceFile` 返回**多一个 `skipped` 字段**（brief 类型未列，但"坏条目剔除并计数"要求计数落点）；其余字段与 brief 逐字一致。
3. deps 类型名 `MarketplaceDeps`（brief 写 `Deps`；按包内 `PluginCliDeps` 命名惯例）。
4. remove 的连带在 A1 即实现（读 installed.json + 删 user 级目录 + 重写注册表），A2 只需落笔安装侧 + project 作用域。

## 测试（27）

parseMarketSource 四形态 + 7 类非法输入；readMarketplaceFile 未知字段忽略 / 坏条目剔除计数（8 条） / 缺文件、坏 JSON、非对象、坏 name、缺 plugins、非数组 plugins / 已知字段类型错降级；本地目录市场 add→list→remove 全周期（目录+注册表断言）；显式名覆盖；localJson add；非法源与非法显式名；**git 夹具全周期**：clone 落位+注册表一行 → 新 commit 后 update 内容前进+description 刷新+addedAt 不变 → 同名 add 报错带既有名 → installed.json 夹具连带卸载（他市场记录保留）→ remove 清空；`#ref` 定向 clone 分支；clone 失败类型化错且零残留；本地 update 重复制；update/remove 未知名 not-found；坏注册表 registry 错；复审轮 5 项（见上）。marketplace 测试 3 连跑全绿。

## 顾虑（移交 A2/B/C）

- cli 全套高负载下 `tests/diagnostics.test.ts` 的 writeVerify 500ms `node --check` 超时偶发（隔离复跑 11/11 绿；与 marketplace 无关）。
- enabledPlugins 清理未做（键尚不存在，属 A2 的 pluginUninstall 面）。
- github shorthand 不支持 `#ref`（CC 同）；ref 仅 URL 形态。
