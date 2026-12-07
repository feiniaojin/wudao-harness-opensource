# 114 — 桌宠 P0 手动验收清单（spec D9 汇总，2026-09-05）

> 97/98/99/100 四弧的机器门（cargo test / vitest / pnpm check）全部绿，但每一弧
> 都有「无桌面执行环境，未执行」的手动验收项——实现者是共享 checkout 里的子代
> 理，启动 GUI 会抢占用户桌面焦点、且可能与用户正在运行的 wudao 实例冲突
> （sidecar 随机端口、单 WS 铁律）。本文件把这些项汇总成一张可勾的表，是
> 62 号停泊债〔web/desktop 实机终验〕的具体载体（ω99-100 超越点 3）。
>
> **裁决**：逐项勾选，不达标**记录现象不返工**（spec D9 原文：「全屏应用上方
> 表现 = 手动验收项，不达标记录不返工」——本表全项适用同一纪律）。

## 0. 复跑方式

```bash
# 开发态（推荐，改完代码即验）
pnpm desktop:dev        # = build-sea --host-only + tauri dev
# 或安装包形态（发版同线）
pnpm desktop:build
```

验位置持久化文件（macOS）：

```bash
cat ~/Library/Application\ Support/com.feiniaojin.wudao-harness-desktop/pet-window.json
# 期望形如 {"x":1700,"y":735} —— 物理像素，字段小写，无多余字段
```

## 1. ω99-97 窗口基座（@dd847cd8）

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| 1.1 | 宠物窗出现 | 握手成功后宠物窗出现在桌面（先本地占位页，握手后 replace 到 pet.html） | `handshake_and_navigate` pet 分支 replace+show | 未执行 |
| 1.2 | 透明无黑框 | 窗体透明、无黑色底/阴影边 | conf `transparent:true`+`shadow:false`，pet.html 两处 `background:transparent` | 未执行 |
| 1.3 | 置顶 | 宠物始终在普通窗口之上 | conf `alwaysOnTop:true` | 未执行 |
| 1.4 | 拖拽 | 按住宠物可拖动窗体（走系统 start-dragging，非页面内模拟） | pet-root pointerdown → `startDragging()` | 未执行 |
| 1.5 | 关宠物窗不退 App | 点宠物窗关闭路径后 App 仍在（sidecar 不死） | pet Destroyed 仅 `hide()`，无 terminate/exit | 未执行 |
| 1.6 | 关主窗退 App | 关主窗 → sidecar 终止、进程退出 | main Destroyed → terminate+exit(0) | 未执行 |
| 1.7 | 不抢启动焦点 | 启动瞬间焦点留在用户原处，宠物不抢 | conf `focus:false` + Rust show 后不 set_focus | 未执行 |

## 2. ω99-98 状态机+动画+默认皮（@f23fe4cb）

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| 2.1 | 七态肉眼可辨 | idle/thinking/working/answering/waiting-user/done/drag 各态动画幅度/节奏可分辨 | pet.css keyframes（全 transform/opacity） | 未执行 |
| 2.2 | done 庆祝跳一下 | busy 下降沿后 done 态跳一下（~1.5s）再回 idle | pet-state 下降沿 done@1500ms | 未执行 |
| 2.3 | 隐藏暂停省电 | 切 Space/最小化/遮挡后动画停住，回来继续 | `[data-paused]` 冻结 + document.hidden 监听 | 未执行 |
| 2.4 | 减弱动态封顶 | 系统开启「减弱动态」后 infinite 动画播 2 次即停 | reduced-motion media 内 iteration-count 封顶 | 未执行 |

## 3. ω99-99 状态中继+快聊气泡（@2bcb49ef）

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| 3.1 | 双窗事件到达 | 主窗 emit 的帧宠物真的收到（busy/思考/回答尾随动） | Tauri 事件总线 emit→Any→listen（真机 IPC） | 未执行 |
| 3.2 | **非激活窗键盘输入**（不确定项之首） | 点宠物 → 输入框能打字（WKWebView 成为 first responder） | 点击即 set_focus + textarea autoFocus | 未执行 |
| 3.3 | 快聊闭环 | 点宠物 → 气泡输入 → 回车 → 流式回答尾 → 淡出 | click-vs-drag 判定 + wudao-pet-ask 中继 | 未执行 |
| 3.4 | Esc 收气泡 | 输入中按 Esc 气泡收起 | pet-root Esc 分支 | 未执行 |
| 3.5 | set_focus 体验 | 点击聚焦够快、不突兀 | D8 打扰纪律 | 未执行 |
| 3.6 | 气泡视觉 | 220x320 内布局不溢出、淡出观感 | bubble CSS | 未执行 |

## 4. ω99-100 位置记忆+tray（本弧，分支 omega99-100-pet-physics）

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| 4.1 | tray 图标显示 | 菜单栏出现 wudao 图标 | `TrayIconBuilder` + default_window_icon | 未执行 |
| 4.2 | 深浅色自适应 | 深色/浅色菜单栏下图标均可见 | `icon_as_template(true)` | 未执行 |
| 4.3 | 左键弹菜单 | macOS 左键点 tray 即弹菜单（无需右键） | `show_menu_on_left_click(true)` | 未执行 |
| 4.4 | 菜单四项 | 打开主窗口 / 显示宠物 / 隐藏宠物 / 退出，各项行为正确 | on_menu_event 四分支 | 未执行 |
| 4.5 | 退出收敛 | tray 退出后 sidecar 终止（不残留 wudao-server 进程） | `app.exit(0)` → RunEvent::Exit → terminate（与关主窗同一清理点） | 未执行 |
| 4.6 | 隐藏后可唤回 | 隐藏宠物（tray 或关宠物窗）→「显示宠物」可唤回 | tray show-pet 分支 + pet Destroyed 仅 hide | 未执行 |
| 4.7 | 拖动节流写盘 | 拖动宠物 → pet-window.json 出现/更新（≥500ms 节流） | Moved → MoveThrottle → 写盘 | 未执行 |
| 4.8 | 重启恢复 | 拖到顺手位置 → 重启 App → 宠物回到该位置（且 show 前恢复，无跳动） | 握手后 restore→set_position→show | 未执行 |
| 4.9 | clamp 防丢宠 | 拖到屏边/改分辨率/拔显示器后重启 → 宠物被拉回 work_area 内 | restore 时 monitor_from_point→work_area→clamp | 未执行 |

## 5. D9 专项（visibleOnAllWorkspaces / 全屏）

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| 5.1 | 跟 Space 走 | 切换桌面空间宠物始终在场 | conf `visibleOnAllWorkspaces:true` | 未执行 |
| 5.2 | 全屏应用上方 | 进入全屏 App 后宠物的表现（在上方/被压住）记录现象 | alwaysOnTop 与全屏层的交互（D9 明示：记录不返工） | 未执行 |

## ω99-104. 拖文件给宠物（P1 首弧，drop 即委托）

机器门全绿（cargo test 29 / vitest 22 新增 / pnpm build+check 0），以下为
无桌面执行环境未跑的手动项——同 D9 纪律：记录现象不返工。

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω104.1 | 真机拖放观感 | 从 Finder 拖文件到宠物身上 → 松手 → 主窗无感、agent 开始处理该文件（任务文本「帮我处理这个/这几个文件：…」出现） | DragDrop::Drop → 白名单 → pet-file-drop → 主窗 listen → submit | 未执行 |
| ω104.2 | macOS 原生 Drop 到达 | WKWebView 下 wry 原生 drag-drop handler 真的在 pet 窗上触发（dragDropEnabled 默认 true 即装 handler——brief 原文写反，已纠） | conf 未改（默认 true）+ `WindowEvent::DragDrop` 分支 | 未执行 |
| ω104.3 | 白名单 TTL | 拖入后等 >30s 再触发读取（只能真机构造）→ 拒绝且不泄露列表；30s 内成功 | `DROP_TTL_MS` 惰性清理 + `admit_drop` | 未执行 |
| ω104.4 | 穿透区 drop 落穿 | 102 弧透明区（穿透态）上松手 → drop 落到下层窗口，不打扰；宠物本体区 drop 到达 | 穿透轮询 set_ignore_cursor_events 与 DragDrop 的交互（设计上自洽，未实测） | 未执行 |
| ω104.5 | 大文件体验 | 拖 >20MiB 文件 → 静默放弃 + console.warn（无 UI 提示——P0 已知债） | Rust `MAX_DROP_FILE_BYTES` 门 + JS oversize 预检 | 未执行 |
| ω104.6 | 多文件批量 | 一次拖 3-5 个文件 → 全部串行读入、一次任务提交、文件名列在任务文本里 | 串行管线 + 批量 fileSave | 未执行 |
| ω104.7 | 目录拖入 | 拖一个文件夹 → 静默放弃 + warn（fs::read 目录失败走单文件跳过路径） | read_dropped_file 的 stat/read 错误路径 | 未执行 |

## ω99-105. 宠物递定时任务结果（P1 第二弧，送达半环）

机器门全绿（cargo test 29 / cargo check 0 警告 / vitest 32 新增全绿 + 1121 既有
不回归 / pnpm build+check 0），以下为无桌面执行环境未跑的手动项——同 D9 纪律：
记录现象不返工。

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω105.1 | 真机送达观感 | 建一个 ~1 分钟后触发的 cron 任务（如「记住提醒我测试送达」）→ 到点自跑 → 跑完后宠物气泡以「定时任务送达」形态出现（标题+任务摘要+回答首行） | busy 下降沿 → `deliveryFromHistory` → `pet-delivery` 事件 → Bubble 送达形态 | 未执行 |
| ω105.2 | 点击唤主窗 | 点送达气泡正文 → 主窗 show+focus 到前台，可看全文 | Bubble onClick → `pet-open-main` → main.rs `app.listen` → `get_webview_window("main").show()+set_focus()` | 未执行 |
| ω105.3 | 30s linger | 送达后不操作 → 气泡停留 30s 后自动关闭（远长于 ask 的 2.5s）；期间宠物状态帧照常 | `PET_DELIVERY_MS=30_000` TTL（Bubble 内部 setTimeout，替换即重开） | 未执行 |
| ω105.4 | 连发替换 | 两个定时任务前后脚跑完（或手打 `[scheduled task x] …` 伪注入两次）→ 第二次送达立即替换第一次（单槽） | 单槽 state：`setDelivery(d)` 整只替换 + TTL 随对象身份重开 | 未执行 |
| ω105.5 | 主窗 hidden 照发 | 主窗被藏到后台/最小化时定时任务照跑、送达照发（busy 判定走 WS 快照不依赖主窗可见性） | mountPetDelivery 订阅 WS 快照（connection/connected 才判） | 未执行 |

## ω99-102. 点击穿透（透明区落穿）

机器门全绿（cargo test 19/19 + check 0 警 + build/check 双 0），真机四项：

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω102.1 | 穿透观感 | 鼠标扫过宠物透明区 → 事件落到下层窗口；宠物本体区正常交互 | `hit_test` 半舍入 + `set_ignore_cursor_events` 轮询 | 未执行 |
| ω102.2 | 120ms 丢首击边界 | 停在「刚变穿透」的边缘 → 首击偶尔落穿属已知边界（120ms 轮询窗口） | `PenetrationLatch` 等值不调 + 哨兵线程 | 未执行 |
| ω102.3 | 多屏负坐标 | 宠物拖到副屏（含负坐标区）→ 判定不炸、行为正常 | half-away-from-zero 舍入 + NaN 饱和 | 未执行 |
| ω102.4 | 焦点门 | 用户正与宠物交互（持焦）→ 鼠标扫出仍可交互不误穿透 | `penetration_decision` 焦点优先 | 未执行 |

## ω99-110. 划词助手（⌥⌘E → AX 读取 → 宠物接单卡）

机器门全绿（cargo test 46/46 + web 全量 1231/1231 + tsc 0）。**AX 链运行时正确性
只能真机验**（0.3.46 dmg 装包首验——K_AX 字面量链的 FFI 在 0.3.46 发版期修过链接，
运行时行为待此项一并验）：

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω110.1 | 热键冲突 | ⌥⌘E 被其他 app 占用 → warn + 功能 no-op、应用照常 | 注册 fail-open（main.rs） | 未执行 |
| ω110.2 | AX 授权流+引导卡 | 未授权按热键 → 权限引导卡 →「去系统设置打开」直达 → 勾选后再按 → 接单卡 | `selection_dispatch_payload(granted:false)` + `open_accessibility_settings` | 未执行 |
| ω110.3 | 多 app 选区 | Safari / Pages / 微信 各划一段按热键 → 接单卡摘录正确（AX 直读不碰剪贴板） | systemWide→focused→AXSelectedText 链（0.3.46 修后形态） | 未执行 |
| ω110.4 | 空选区 | 授权后不划字按热键 →「没划到文字」空态仅取消 | read 链 None → 空文本 granted:true | 未执行 |
| ω110.5 | 隐藏宠物按热键 | 托盘隐藏宠物后按 ⌥⌘E → 零反应 | `is_visible()` emit 门 | 未执行 |
| ω110.6 | 超长截断 | >12000 字选段 → 摘录尾「…（已截断）」 | `clamp_selection` 按字符截 CJK 安全 | 未执行 |
| ω110.7 | 追问全链 | 划英文 → 翻译 → 答完点宠物输入追问 → 仍记得选文 | prompt 族带选文 + 会话上下文 | 未执行 |
| ω110.8 | 宠物自持焦点边界 | 刚点完宠物就按热键 → 读到空 → 空态（诚实不误报） | AXFocusedUIElement=宠物自身时无选区 | 未执行 |

## ω99-111. 宠物动态化+换肤（四肤+托盘子菜单）

机器门全绿（pet 电池 173 绿 + cargo 36 + tsc 0 + 主壳 +36B），真机六项：

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω111.1 | 眨眼节奏 | ~5.2s 一眨、闭合 ~210ms（steps 硬切无淡入） | blink keyframes | 未执行 |
| ω111.2 | 四肤观感 | 托盘点选后宠物窗即时变色（mint/sakura/honey/ice） | skins 注册表 + `pet-skin.json` | 未执行 |
| ω111.3 | 换肤子菜单 | 当前肤打勾；点选 → 即时换肤 + 勾选移动 | tray 子菜单勾选态 | 未执行 |
| ω111.4 | 重启记住 | 重启应用 → 肤不变 | config dir `pet-skin.json` | 未执行 |
| ω111.5 | reduced-motion/隐藏冻结 | 系统 reduce-motion 下无循环动画；隐藏宠物窗冻结（含眨眼） | 封顶列表 `1, 2` + `[data-paused]` | 未执行 |
| ω111.6 | 主壳隔离真机确认 | 主窗正常加载、无 pet 资源引入（已静态验证 0 引用） | multipage 构建隔离 | 未执行 |

## ω99-112. 浏览器基座（受控 Chromium + 六工具）

机器门全绿（十二门：browser 50+1skip / cli 全量 / web 1231 / E2E real / tsc×3 / lock 纯增量 / SEA 三选一 / idle 假钟 / stale / build 号）。**本机 macOS 12 走不了内核自动下载车道**（playwright 1243 需 mac14+），E2E 已用系统 Chrome 150 走 `WUDAO_BROWSER_EXECUTABLE` 通道验过全链：

| # | 项 | 验什么 | 代码依据 | 状态 |
| --- | --- | --- | --- | --- |
| ω112.1 | mac14+ 内核首用下载 | 干净 `~/.wudao-desktop/browser` 下首调 `browser_open` → ~150MB 下载→unzip→原子入位→launch（或 `PLAYWRIGHT_BROWSERS_PATH=… playwright-core install chromium` 预下） | download.ts 全管线（单测覆盖，真下载需 mac14+） | 未执行 |
| ω112.2 | headful 围观人眼 | 对宠物说「帮我在网上查一下 XX」→ 窗口自己打开自己点（本机已进程级验证 launch/goto/close；像素级需人眼） | headless:false 默认 + HEADFUL_OK 证据 | 未执行 |
| ω112.3 | 点击确认卡+always 记住 | `browser_click` 无规则 → 宠物确认卡；答「总是允许」→ 同类不再问 | DEFAULT_ASK_TOOLS + pre-layer（规则先跑单测已钉；卡片 UI 需人眼） | 未执行 |
| ω112.4 | idle 10min 真钟关窗 | 开页放置 10 分钟 → 窗口自行关闭 | 假钟已钉（runtime.test.ts:102）；真钟人眼一次 | 未执行 |
| ω112.5 | 进程退出无残窗 | 浏览器开着 Ctrl-C 退出 wudao → Chromium 进程被回收 | playwright 信号处理 + exit hook kill（单测钉 kill 被调；真机 ps 复核） | 未执行 |
| ω112.6 | SEA/dmg 降级文案 | 桌面安装包内让模型调 `browser_open` → 诚实错误非挂死/崩溃 | node:sea 探针（bundle 内文案已 grep 命中；整机走查归 113 后发版验） | 未执行 |

## 6. 勾选记录

| 日期 | 走查人 | 通过项 | 不达标项与现象 | 结论 |
| --- | --- | --- | --- | --- |
| —— | —— | —— | —— | 待填 |
