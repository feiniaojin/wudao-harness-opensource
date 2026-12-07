# ω99-137 — Peekaboo（macOS computer-use CLI）可接性调研报告

日期 2026-09-06 · 状态：只读调研完成，未写任何产品代码、未在本机安装任何东西 · 方法：goose 源码亲读 + Peekaboo 官方仓库文档/releases/changelog 一手抓取 + web 交叉

**一句话结论**：Peekaboo 本身工程质量很高（签名公证、诚实 effect 系统、周更节奏），但 **macOS 15+ 硬门槛 + 一个月内 v4.0.0 破坏性重设计（恰好打断了 goose 的整面教学 prompt）+ 23MB Swift 的审计体量 + 对微信类自绘 UI 无 AX 优势**，四条叠加使它不适合做我们的主执行后端——建议不接为主路径，在 ComputerPort 适配器位留一条硬条件的可选缝。

---

## A. 项目本体

| 项 | 事实 | 出处 |
| --- | --- | --- |
| 仓库 | `github.com/openclaw/Peekaboo`（原 `steipete/Peekaboo`，旧 URL 自动重定向） | 仓库页 About；搜索结果确认重定向 |
| 作者 | Peter Steinberger（steipete，PSPDFKit 创始人）；2026-08 起项目归属 OpenClaw 基金会（签名主体 FWJYW4S8P8），repo 迁入 openclaw org | 3.9.6 changelog「full signing migration to OpenClaw Foundation (FWJYW4S8P8) Developer ID」 |
| License | MIT | 仓库页 |
| 活跃度 | 5.1k stars / 394 forks / 3464 commits / 仅 2 open issues | 仓库页（2026-09-06 抓取） |
| 最新 release | **v4.3.1（2026-09-05）**；v4.3.0（09-02）、v4.2.2（08-20）、v4.2.0（08-16）、v4.1.0（08-13）、v4.0.0（08-10）、v3.10.0（08-02） | releases 页 + CHANGELOG |
| 节奏 | 周更到双周更，2026-06→09 约 20+ 个 release，单日多发（08-02 连发 3 个）。极高速度 = 契约漂移风险同等级 | CHANGELOG |
| 分发 | ① brew：官方 `openclaw/tap/peekaboo`；**旧 `steipete/tap/peekaboo` formula 仍在且已指向 openclaw 的 v4.3.0 release tarball**（formula URL 实测）② npm `@steipete/peekaboo` ③ 签名 DMG/ZIP + checksums.txt ④ 源码自编译（Swift 6.2 + Node 22 + pnpm + submodules） | README；`raw.githubusercontent.com/steipete/homebrew-tap/main/Formula/peekaboo.rb`（version 4.3.0，url 指向 openclaw release） |
| 签名/公证 | 是：v3.9.7–v4.2.2 release notes 明确 Developer ID Application: OpenClaw Foundation (FWJYW4S8P8)、Apple notarization、stapling。Gatekeeper 无障碍；但 3.9.6 换签名主体导致 **TCC 权限必须重授**（历史教训：签名主体变更=权限重置） | releases 页；docs/permissions.md |

## B. 能力面

**`see --annotate` 实现原理**（docs/commands/see.md + docs/ARCHITECTURE.md）：
- 截图像素：ScreenCaptureKit（modern 引擎）+ CGWindowList（classic `cg` 引擎）双轨；classic 引擎会把栅格与 WindowServer 边界在「捕获 scale 与 1× 逻辑换算」两处校验。
- 元素面：**macOS Accessibility 树遍历**（内嵌 AXorcist 引擎，MainActor + `withMessagingTimeout` 超时保护），不是靠 OCR 找可点元素；`--ocr` 才追加 Vision OCR 行——OCR 行是 `staticText`、带置信度、**标记为 non-actionable**（只读文本兜底，不能当点击目标）。
- 坐标来源：AX 元素的 `bounds`（top-left-origin 逻辑 points）；`--annotate` + `--path` 出标注 PNG；JSON 输出含 `snapshot_id`、`ui_elements[]`（role/ax_role/label/value/is_actionable/is_value_settable/bounds…）、`coordinate_context`（viewport 带 `source_logical_bounds`/`source_image_size` 等，专门用来把「截图像素」映射回「全局逻辑 points」）。快照持久化到 `~/.peekaboo/snapshots/<id>/snapshot.json`。
- 性能：元素探测 200–800ms；AX 缓存 ~1.5s；默认 `--depth 12 --max-elements 1000 --max-children 250`；单图上限 8192px/64MP、artifact 256MiB。

**元素 ID 语法**：v3 是 B1/T2 人读 ID（goose prompt 教的就是它）；v4 文档明确 ID 为 producer 生成的**不透明串**——快照引用语法钉死为 `ps1_` + 32 位小写 hex（128 bit 随机、producer 绑定），automation.md 说「Treat IDs as opaque strings」。**B1/T2 语法在当前文档已消失**：引用模型跨大版本变了。

**app 支持差异**：docs/platform-support.md 只是构建矩阵，**不含 per-app-type 支持表**。能拿到的最接近证据（automation.md）：WebKit 系 app 的不透明滚动目标有精确 PID/window 路由的滚轮事件；SwiftUI tab 按钮存在「AXPress 返回早于选中确认」的 indeterminate 情形（诚实标注而非重试）。**对 Electron/自绘 UI（微信类）没有任何专门文档**——自绘 UI 不暴露 AX 树时只剩 OCR 文本行（不可点）+ 坐标 + 视觉，Peekaboo 的 AX 优势在这类 app 上基本蒸发。

**click/type 实现**（docs/automation.md + permissions.md）：
- **背景输入（默认，目标进程可解析时）**：纯 Accessibility 通道——不激活 app、不抢焦点；`type`/`paste` 必须 `--app`/`--pid`/快照元数据定位；语义动作（AXPress 等）走 `action` 命令。
- **前台输入（`--foreground`）**：合成事件（CGEvent 类），`move`/`drag`/`--long-press`/全局组合键必须走它，需要第三个 TCC 权限 Event Synthesizing。
- retry 语义刻意保守：「一旦某滚动单位或语义点击已被接受——或可能已被接受——Peekaboo 停下来而不是重放请求」（防双击双发）。

**多显示器/Retina**：`--retina` 只改像素密度不改坐标系；坐标一律逻辑 points、默认目标相对、`--global` 切全局；4.3.1 专门修了「1×/Retina 映射不双重缩放」；`coordinate_context` 就是给「模型看图给像素坐标 → 换回可点 points」准备的官方换算通道。多屏有 `screen list`（v4）/`--screen-index`（v3）。

## C. CLI 契约稳定性

- **v4.0.0（2026-08-10，三周多前）是一次全面破坏性重设计**，官方迁移文档 docs/v4-migration.md：
  - 删除命令：`sleep`、`open`、`run`、`commander`、根级 `list`、**`image`**、**`hotkey`**、**`swipe`**、`inspect-ui`、`perform-action`、`capture watch`、`menu click-extra` 等。
  - 重命名 flag：**`--coords`→`--at`**、`--global-coords`→`--global`、`--from-coords/--to-coords`→`--from/--to`、`--id`→`--on`、`--repeat`→`--count`、`--max-depth`→`--depth`；整个 `-ms`/`-seconds` 后缀家族被砍（裸值=ms）。
  - **`type --return/--escape/--delete/--tab` 全部移除**（改为 `type "text"` + `press Return --foreground`）；`clipboard --action get` → `clipboard get`；`hotkey --keys cmd,c` → `press cmd+c`。
  - JSON envelope 标准化：`{success, data, error.code/message/hint, debug_logs}` + 动作专属 `effect: confirmed|partial|unverifiable|suspected_noop|refused` + 原生动作 receipt（`outcome` 含 route/delivery/evidence/retry_safe 等）。
- 更早：3.9.0 把 list 类 JSON 键改 snake_case；3.6.0/3.7.1 各有移除。
- **输出格式本身是机器可解析且越做越严谨的**（错误带 code+hint，动作带 effect），但**子命令/flag 面在一个月内发生过整面断裂**，且 brew 默认装最新（无 pin）。对一个「把 CLI 面翻译成 schema 工具」的接入方来说，major 版本就是 breaking。
- **活体证据（goose）**：goose 2026-04-29 发布的 computer_control 教学 prompt（mod.rs L251-340）通篇 v3 语法；其 tap formula 今天安装 4.3.0。逐条比对：goose 教的 `image --mode frontmost`、`hotkey --keys cmd,c`、`swipe`、`click --coords`、`type --return`、`clipboard --action get`、`list apps --json` **七处全部被 v4 删除或改名**（v4 里这些会 `effect: refused` 非零退出）。goose 的第一步 `see --app Safari --annotate` 与 `--on`/`--app` 定位、`--json` 幸存。未搜到 goose 仓库有公开 issue 承认此事（搜索过 block/goose 与 aaif-goose/goose）。

## D. 安全面

- **权限**：Screen Recording（采集）+ Accessibility（元素读写）**双必须**；Event Synthesizing（前台合成输入）可选第三项；明确不需要 Apple Events。来源 docs/permissions.md。**硬性系统门槛：macOS 15.0+（Sequoia）**，「core automation APIs depend on Sequoia」。
- **自身安全机制（比一般开源工具厚）**：Developer ID + 公证 + Sparkle 签名校验（4.3.1 升 Sparkle 2.9.6 修 installer 签名验证）；Bridge 对等认证签名会话 + 重放保护 + 进程代 receipt（4.2.0）；3.8.0 起 GUI bridge「对每个请求强制 signing Team ID + bundle ID」，防同 Team 进程借权；fail-closed 后台自动化；retry-averse 派发；clipboard/paste 文件 10MiB 上限防文件替换竞态；编辑器命令行选项注入防护（4.3.0）；快照单 claimant 所有权。
- **代码量级/可审计性**：GitHub languages API 实测 **Swift 23,223,435 字节（约占 26MB 总量 89%）**，量级在数十万行 Swift；另有 JS/Shell/Python 辅助。加上**可复用 daemon（daemon.sock）+ 可选 GUI app（bridge.sock）的 Bridge 架构**（CLI 会自动拉起 daemon，TCC 授权挂到 Bridge host 而非 CLI 进程——permissions.md 专门警告「grant permissions to the host reported by `peekaboo permissions status`, not only to the shell that launched the CLI」）。**对我们而言不可逐行审计，且权限信任模型是多进程 socket 架构**，不是一次性子进程那么简单。
- **CVE**：未检索到针对本项目的公开 CVE/安全通告（2026-09-04 搜索）。已知风险面：它是通用控屏工具（clipboard 读写、任意 app、v3 还有 `open`/`run`），注入面等同任何 passthrough——靠我们侧 schema 枚举收敛，不靠它。

## E. 接入适配成本（schema 枚举工具 + 子进程 spawn 的方式）

**goose 实际形态（亲读 `goose/crates/goose-mcp/src/computercontroller/mod.rs` + `src/peekaboo/mod.rs`，共约 900+85 行）**：
- 单工具 `computer_control`，参数 `command: String` 自由文本 → `shell_words::split`（L458，无 shell，故无 shell 注入；但等于把整个 CLI 面暴露给模型，无动作白名单——我们 §⑧ 已批判过）。
- 安装：`is_peekaboo_installed()` = `which peekaboo`；缺则首次工具调用时 `brew install steipete/tap/peekaboo`（peekaboo/mod.rs L7/L43，formula 实测已指 v4.3.0）。brew 不存在→报错文案教手动装。**首次调用内联装 brew 包 = 秒级到分钟级延迟 + 供应链决策被隐藏在工具调用里**。
- PATH：`merged_path()`（mod.rs L422）修 GUI 进程 PATH 问题——Tauri/Electron 宿主 spawn 子进程同样会遇到，我们必须处理（绝对路径或显式 brew prefix 解析，goose 还硬编码了 `/opt/homebrew/bin`、`/usr/local/bin` 兜底，peekaboo/mod.rs L27）。
- 输出处理：see/image 自动补 `--path`（缓存目录 `~/.cache/goose/computer_controller/`，带时间戳）；see 补 `--json-output`；list/window/menubar/permissions/clipboard 补 `--json`；读回 PNG base64 进 MCP image block（see 优先取 `{path}_annotated.png`，L509-522）；`capture_screenshot` 额外跑一次 `image --mode frontmost`（**v4 里 image 已删除——此路径对新版直接失效**，L528）；stdout 超 12000 字符截断（L539）。
- 错误处理：非零退出→`INTERNAL_ERROR` 拼接 stderr+stdout 字符串（L434-446）——**无错误分类**，v4 明明提供 `error.code`/`hint`/`effect` 但 goose 全部丢掉。**无子进程超时**（`cmd.output()` 阻塞；Peekaboo 自身 `--timeout` 默认 20s 是部分兜底，但 Bridge/daemon 挂起的场景不保证）。
- **最大的坑（证据如上 C 节）：版本漂移**。goose prompt（2026-04-29 定稿）教 v3，其 tap 今天装 4.3.0，七处命令面断裂而 goose 无感知——这正是「教学 prompt 面向文档、安装面向 latest」这种接入方式的固有失效模式。

**若我们接入，需处理清单**：
1. 版本钉死：`brew extract` 钉版本 / 自管 tarball + `checksums.txt` 校验；schema 按钉死版本的 CLI reference 手写，升级=显式契约变更。
2. 二进制解析：绝对路径解析（brew prefix 探测 + 自管路径），处理 GUI 宿主 PATH 问题。
3. 超时与 kill：每次 spawn 带 AbortSignal/超时 + 进程组 kill；透传 `--timeout`。
4. 输出解析：解析 v4 JSON envelope → 类型化错误分类（`effect: refused` / `unverifiable` / 超时 / 二进制缺失 / TCC 缺失（用 `permissions status` 预检）/ 快照过期）；`hint` 透传给模型。
5. 截图工件：临时目录 + 清理；annotated vs 原图选择；base64 走我们现有 20MiB image budget；`--max-elements` 收紧（默认 1000 元素对我们的结果预算过大，goose 的 12k 截断是先例）。
6. 元素引用生命周期：v4 的 `ps1_` 快照绑定 ID 与我们 browser ref store 同构——需要「stale id → 诚实错误 → 重 see」纪律；`--snapshot <id>` 复用可省重复采集。
7. TCC：首跑权限引导（我们 ω99-110/116 的卡片可复用）+ `permissions status` 门控 + **TCC 挂 Bridge host 的心智**；`--no-remote` 逃生口（permissions.md 提到 app-launched 子进程场景）。
8. **系统门槛门控**：macOS 15+ 运行时检测，低于则整个 feature 不可用（诚实降级），因为核心 API 依赖 Sequoia。

## F. 替代品速扫（macOS AX 执行层开源候选）

- **application-use**（`github.com/qdore/application-use`）：Go+Swift（CGO 桥）的 AI-agent 用原生 AX CLI，「文本理解接口」路线——`snapshot` 出带 2-3 字母 hint（AA/JK）的标注树，`click <hint>`/`fill <hint> <text>`/`sendkey`/`scroll`，`(*)` 标 OCR 发现元素。设计取向与我们 browser ref 纪律同构，很讨喜；但 6 stars/4 commits/无 release/license 不明——hobby 规模，只值 idea 不值依赖。
- **agent-desktop**（Rust crate，`lib.rs/crates/agent-desktop`）：跨 mac/Linux/Win 的 agent 桌面自动化 CLI（AX 观察+交互）；年轻，跨平台是卖点，成熟度未验。
- **Hammerspoon**（`github.com/Hammerspoon/hammerspoon`，MIT，社区巨大）：最成熟的 macOS AX 运行时（`hs.axuielement` 全量读写 + 事件合成），但形态是 Lua 配置驱动的常驻 runtime，不是干净的一次性 CLI；接入=养一个 Lua daemon，与「无守护进程的子进程执行层」诉求错位。
- **cliclick**（`github.com/BlueM/cliclick`，老兵）：纯 CGEvent 坐标级 CLI（click/drag/type/scroll/move），无 AX 读取、无元素概念；体积极小、极稳定——适合当「我们自研 AX 读侧」的输入合成配件，而不是完整执行层。
- **osascript/JXA + System Events**（系统自带，零依赖）：AX 读写都能做，Apple 官方路子；慢、错误面糙、JXA 文档稀烂，但**零供应链**——本质上就是我们 selection.rs 手写 FFI 的「脚本桥」变体。
- **atomacos**（Python/pyobjc 的 AX 库）：自动化测试血统的 AX 读.write 库；Python 运行时依赖与 TS 栈不匹配。
- （参照系）**Apple AXUIElement 直用**：即我们 M-CU3 计划本身——selection.rs 已证明零 crate 手写 FFI 可行；上面的候选没有一个在「成熟度 × 干净 CLI 形态 × 可审计体量」三项同时胜过直用。

---

## 裁决建议

**裁决：不接为主执行后端；在 ComputerPort 适配器位保留一条「带条件接」的显式缝。**

**不接（主路径）的依据**：
1. **系统门槛错配（一票否决级）**：Peekaboo 硬性要求 macOS 15+，本机（Darwin 21.6.0 = macOS 12 Monterey）都跑不了，产品目标用户（中文日常 app 委托场景）的 macOS 版本分布只会更差。一个我们自己都无法在本机开发/测试/验收的外部依赖，不可能当主路径。
2. **契约刚断过、断口正中同类接入方**：v4.0.0（08-10）删改的命令面恰好覆盖 goose 教学 prompt 的七处用法——这是「外部 CLI 作为契约源」的失效模式的现场证据。项目周更节奏意味着这类断裂会是常态，而我们的 schema 枚举工具面每次都要人工追赶。
3. **审计与信任面**：23MB Swift（数十万行）+ daemon/GUI Bridge 多进程 socket 架构 + TCC 挂 Bridge host 的信任模型，对一个拥有「读屏 + 控制任意 app + 剪贴板」能力的工具而言，审计成本远超我们愿意为一个执行后端支付的。
4. **对旗舰场景无增益**：桌面路径的招牌委托（微信/企业微信类自绘 UI）恰恰不暴露 AX 树，Peekaboo 在那里退化成「截图 + OCR 文本行（不可点）+ 坐标」——和我们自研 `ax_ground`/`screencapture -l` 方案的能力交集最大、增量最小。

**带条件接（留缝）的条件**（全部满足才评估转正）：
- 用户 macOS 版本分布实测 ≥15 占主导（遥测或装机数据说话，不猜）；
- 钉死单一版本 + checksum 校验 + schema 按该版 CLI reference 手写，升级走显式契约变更流程；
- 仅经 schema 枚举子命令接入（绝无自由 command 字符串），每次 spawn 带超时 + kill，错误解析 v4 envelope 的 `effect`/`error.code` 分类；
- `permissions status` 预检 + TCC 引导复用现有卡片；feature 门 `feature()` 编译期 + 运行时双闸；
- 先以 20~50 例中文桌面 app fixtures 做 deterministic 评测，证明其 AX annotate 命中率显著优于我们自研 AX 浅遍历。

**接（若上述条件成立时的收益，供未来复核）**：背景输入不抢焦点（纯 AX 通道，手写最难做对的部分）、诚实 effect/receipt 系统、coordinate_context 官方像素↔points 换算、签名公证分发、`ps1_` 快照引用与我们 ref 纪律同构——这些设计值得在我们自研 M-CU3 里对标（借鉴点已列 B/E 节，属「取范式不引依赖」）。

**与既有路线的关系**：本结论不改变 04-computer-use-integration.md 的 A→B→C 路线；B 路径（M-CU3）仍按 selection.rs 零 crate FFI 纪律自研，Peekaboo 降级为「设计参照 + 远期条件性适配器」。

---

### 证据索引
- 仓库/README：https://github.com/openclaw/Peekaboo
- CHANGELOG：https://github.com/openclaw/Peekaboo/blob/main/CHANGELOG.md（v4.0.0 breaking 全表）
- v4 迁移：https://github.com/openclaw/Peekaboo/blob/main/docs/v4-migration.md
- releases（签名/公证/节奏）：https://github.com/openclaw/Peekaboo/releases
- 权限模型：https://github.com/openclaw/Peekaboo/blob/main/docs/permissions.md
- see 契约：https://github.com/openclaw/Peekaboo/blob/main/docs/commands/see.md
- 自动化语义：https://github.com/openclaw/Peekaboo/blob/main/docs/automation.md
- 架构：https://github.com/openclaw/Peekaboo/blob/main/docs/ARCHITECTURE.md
- 代码量：https://api.github.com/repos/openclaw/Peekaboo/languages
- brew formula（v4.3.0，指 openclaw tarball）：https://raw.githubusercontent.com/steipete/homebrew-tap/main/Formula/peekaboo.rb
- goose 侧（本地亲读）：`goose/crates/goose-mcp/src/computercontroller/mod.rs`（L29-48 参数、L251-340 教学 prompt、L419-448 spawn/错误、L450-561 编排；v3 语法七处断裂证据）；`goose/crates/goose-mcp/src/peekaboo/mod.rs`（L7 formula 常量、L36-85 brew 自动安装）
- goose 集成发布背景：https://goose-docs.ai/blog/2026/04/29/computer-controller-peekaboo/
- 替代品：https://github.com/qdore/application-use · https://lib.rs/crates/agent-desktop · https://github.com/Hammerspoon/hammerspoon · https://github.com/BlueM/cliclick
- CVE 检索（无结果）：web search 2026-09-04/06
