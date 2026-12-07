# 117 · macOS 12 Tauri 窗口玻璃化（vibrancy）探针定谳

- **日期**：2026-09-25
- **探针机**：MacBookPro11,5（2015 15" / i7-4870HQ / AMD R9 M370X / 16GB / macOS 12.7.6 / WebKit `17613.3.9.1.16`，WKWebView 605.1.15 引擎线）——支持范围的地板机，性能结论按最坏情况计
- **任务源**：去廉价化第 5 来源收口（`116-dsh-desktop-design-study.md` §184 遗留：dsh Electron `vibrancy:'sidebar'` 玻璃窗 vs 我们 Tauri 不透明窗）。按 lesson-css-engine-compat 纪律探针先行，不探不做。
- **方法**：静态盘点（本仓 Cargo.lock 锁定版本的实际 vendored 源码，非文档转述）+ `/tmp/vib-probe` 最小可运行探针真机取证（用完即清，仓内只留本报告与截图）。

---

## 0. 定谳

**有条件可行，建议做——按「侧栏玻璃 + 内容列不透明」的 dsh 范式落地，不做全窗口玻璃默认。**

1. Tauri 2.11.5（我们现有版本，零升级）在 macOS 12 上 vibrancy **完全可用**：conf JSON 与 Rust builder 两条路都真机验证，桌面真模糊透过半透明 WKWebView 正常合成、12px 文字锐利、材质随窗口主题明暗翻转（`set_theme` 运行时可驱动）。
2. 代价真实，且在地板机上不便宜：静态玻璃 ≈ WindowServer **+18pp**；60fps 连续重绘期间 ≈ **+35pp**；再叠加 resize ≈ +10pp。webview 自身绘制成本不变（玻璃税全在合成侧）。
3. 前置条件我们**已全部满足**：`macOSPrivateApi: true` + `macos-private-api` feature 已开（宠物窗已在用透明管线跑生产）。唯一硬约束：effects 必须 `transparent: true`（负对照证实）。

---

## 1. 能力面静态盘点（vendored 源码级）

**版本事实**（apps/desktop/src-tauri/Cargo.lock）：`tauri 2.11.5` / `wry 0.55.1` / `tauri-runtime-wry 2.11.4` / `window-vibrancy 0.6.0` / `tao 0.35.3` / `tauri-utils 2.9.3`。

**机制链**：

```
conf windows[].windowEffects
  → tauri-2.11.5/src/vibrancy/macos.rs apply_effects（挑第一个 macOS 材质）
  → window-vibrancy 0.6.0 apply_vibrancy
      NSVisualEffectView 以 addSubview_positioned_relativeTo(Below) 插到 contentView 最底层
      BlendingMode = BehindWindow（对窗后内容采样），autoresize 随窗缩放
```

- **材质表**：window-vibrancy 0.6.0 暴露 NSVisualEffectMaterial 全集 18 种；语义材质（sidebar/hudWindow/underWindowBackground/underPageBackground/fullScreenUI/headerView/sheet/windowBackground/contentBackground…）全部要求 macOS 10.14+，**macOS 12.7.6 全部可用**（内部还有 10.10/10.11 版本下限守卫，与本机无关）。
- **透明管线**（玻璃能透出来的前提，两端都要）：
  - 窗：tao `transparent:true` → `NSWindow.setOpaque(false)` + `backgroundColor = clearColor`（tao-0.35.3 window.rs:544-559）。
  - webview：wry `transparent` → WKWebView KVC `drawsBackground=false`（**私有 API**，wry wkwebview/mod.rs:367-382；所以必须 `macos-private-api`——我们已开，宠物窗 `transparent:true` 就是这条管线在生产环境的最强在证）。
- **发现的两条 API 边界**（落地必须知道）：
  - **a. 运行时清效果在 macOS 是 no-op**：`tauri-2.11.5/src/vibrancy/mod.rs` 的 else 分支只 `cfg(windows)` 调 clear_effects；macOS 想运行时关玻璃只能直接 FFI `window_vibrancy::clear_vibrancy`（按 tag 91376254 找回视图移除）或重建窗口。→「用户开关玻璃」一期不做。
  - **b. conf `backgroundColor` 会盖住材质**：tao 对设了 backgroundColor 的窗口直接 paint NSColor，不透明 hex = 完全遮挡玻璃。我们主窗 conf 现有 `"backgroundColor": "#141519"` **必须删**。

**JSON 形状**（tauri-utils 2.9.3 config.rs，camelCase，`deny_unknown_fields`）：

```json
"windowEffects": { "effects": ["sidebar"], "state": "active", "radius": 0, "color": null }
```

`state` ∈ `followsWindowActiveState | active | inactive`。dsh 用 `visualEffectState:'active'`（失焦不变暗）——`followsWindowActiveState` 失焦会把材质压暗，桌面壳建议同 dsh 取 `active`。

---

## 2. 探针设计（/tmp/vib-probe，已清理）

无插件、无前端构建的最小 Tauri 2.11.5 app（静态 HTML，`bundle.active:false`，Accessory 激活策略不抢焦点），三模式：

| 模式 | 内容 |
| --- | --- |
| `--materials` | 9 窗材质矩阵：conf 定义 1 个（验 conf JSON 路径）+ 程序创建 8 个（含 2 对照） |
| `--main` | 双窗 app 模拟：A=玻璃、B=不透明，同内容、同主窗 chrome（Overlay+hiddenTitle+红绿灯 14,14）；+8s 双窗 `set_theme(Light)` |
| `--anim`/`--noglass`/`--resize` | 性能采样变体（60fps JS RAF 重绘循环；noglass 去玻璃对照；resize 20Hz 宽度抖动） |

页面内容 = 62% `#141519` 半透明底 + 8% 蓝洗渐变 + 8 档透明度阶梯 + 12px 正文 + 不透明白/暗双卡（合成正确性与可读性一页验完）。取证 `screencapture -x`（2880×1800@2x），存 `docs/research/assets/117-vibrancy-probe/`。

## 3. P1 材质矩阵（证据：`assets/117-vibrancy-probe/p1-materials.png`）

| 窗 | 配置 | 真机结果 |
| --- | --- | --- |
| ctrl:transparent-only | `transparent:true` 无 effects | 壁纸**清晰**透出、无模糊——对照成立 |
| **conf:sidebar** | **conf JSON 路径** + transparent | 壁纸**模糊**透出 ✓ conf 路径可用 |
| sidebar(Dark) | builder 路径 + theme Dark | 模糊 ✓ 深色材质 |
| sidebar+Light | 同上 + theme Light | 模糊 ✓ 浅色材质（材质随窗口主题） |
| hudWindow / underWindowBackground / underPageBackground / fullScreenUI | builder | 全部渲染真模糊，深浅各异 |
| ctrl:opaque+sidebar | `transparent:false` + effects | **零玻璃**——负对照证实「effects 需 transparent」是硬约束 |

9 个透明窗同时共存本身也是一条证据：多透明窗在这台机器上无合成异常（宠物窗 + 玻璃主窗的共存无机制障碍）。半透明内容压活模糊之上：文字笔画、渐变、8 档 alpha 阶梯、不透明卡片全部正常，无色带。

## 4. P2 主窗模拟 + 主题翻转（证据：`p2-main-dark.png` / `p2-main-light.png`）

- **A 窗**（transparent + sidebar + Overlay + hiddenTitle + 红绿灯 14,14——与我们主窗 conf 同款 chrome）：整窗玻璃、桌面山脉模糊透出、侧栏蓝洗叠玻璃、系统红绿灯正常浮在玻璃上、40px 标题条区域随 fullSizeContentView 一并玻璃化。**同款 chrome 完全兼容。**
- **B 窗**（同内容不透明）：今天的形态。A/B 同屏对比即「玻璃化前/后」直接证据——A 是原生质感的画布，B 是平的网页框。
- **+8s `set_theme(Light)`**：A 窗材质当场翻成浅色玻璃（B 窗只有 chrome 变浅，页面 CSS 没写 light 态所以内容没变）。结论：运行时主题 API 能驱动材质明暗；代价是 **CSS 主题与窗口主题必须同点联动**，错位就是暗字压浅玻璃的可读性事故。

## 5. P3 性能（`top -l 2 -s 4` 双采样；WindowServer 单核百分比）

| 场景（A+B 双窗各 660×480，同内容同动画） | WindowServer | 两窗 webview 合计 | app 进程 |
| --- | --- | --- | --- |
| 不透明 · 静态 | 9.9% | ~0.4% | 0.5% |
| 玻璃 · 静态 | **28.1%** | ~0.4% | 0.5% |
| 不透明 · 60fps 重绘 | 35.6% | ~65% | 2.1% |
| 玻璃 · 60fps 重绘 | **70.8%** | ~64% | 2.5% |
| 玻璃 · 60fps + 20Hz resize | **80.8%** | ~57% | 2.1% |

解读（系统噪声 ±10pp）：

- **玻璃税全在 WindowServer/合成侧**：静态 +18pp（桌面总有东西在变——窗后内容一变就得重模糊），60fps 重绘 +35pp，resize 再 +10pp；webview 自身绘制成本与玻璃无关。
- 主窗 1000×700 = 探针窗面积 2.2×：重绘/resize 税按面积近似线性放大，静态税取决于窗后变化区域（次线性）。
- 60fps 重绘下 WindowServer 70% 仍有余量，肉眼无掉帧感；resize 抖动无撕裂。地板机可用，Apple Silicon 显著更便宜。
- **方法论两条**（后续复测必读）：① CSS transform 动画是合成器驱动的，WebContent CPU≈0——测 webview 侧必须 JS RAF 每帧改样式强制重绘；② `ps cputime` 对这些进程不累加（静止假象），必须 top 双采样。
- 性能税的本质：window 每帧非不透明像素 × 频率的合成支出。所以 **dsh 范式（内容列 CSS 不透明）真能把税限制在侧栏区域**——这是「有条件可行」里最关键的那个条件。

## 6. 最小实现方案（三侧改动清单）

**conf 侧**（`apps/desktop/src-tauri/tauri.conf.json`，只动主窗一条）：

```jsonc
{
  "label": "main",
  // 删 "backgroundColor": "#141519",   ← §1b，不删则玻璃被盖死
  "transparent": true,
  "windowEffects": { "effects": ["sidebar"], "state": "active", "radius": 0 }
  // 其余（Overlay/hiddenTitle/trafficLightPosition 14,14/theme Dark/visible false/min 尺寸）全部不动
}
```

**Rust 侧**：**零改动**（conf 路径真机已验证）。可选留一句注释：conf `transparent` 跨平台生效，Windows 形态另论（产品当前只有 dmg 安装线，暂不处理；将来 Windows 走 `backgroundMaterial:acrylic` 需另开探针）。

**CSS 侧**（`packages/web`，桌面玻璃态专属，浏览器形态零变化）：

1. 注入门：desktop 壳在 `<html>` 上加 `glass` class（走现有 shell→web 握手通道捎带标志即可），以下全部挂 `html.glass` 前缀。
2. `html.glass body { background: transparent; }`——底交给材质（探针用的 62% 实验值只是中间态，dsh 是全透给材质）。
3. **内容列保持不透明**：聊天列、输入条、工具卡维持 `var(--bg)/var(--surface)` 实底。玻璃只在侧栏和窗缘显形；流式输出等 60fps 重绘全部落在不透明层，玻璃税被架构性隔离（§5 最后一条）。
4. 侧栏洗色：透明底 + `background-image: linear-gradient(180deg, rgb(var(--accent-rgb)/.08), transparent 60%)`（dsh 终态：玻璃上的极淡色流；116 §168）。
5. 主题联动：CSS `data-theme` 切换处同一动作里调 `WebviewWindow::set_theme`（P2 已证能驱动材质），同帧切换防明暗错位。
6. 桌面 splash（frontend/index.html 的 `#111318`）不动——握手期短暂且透明窗上无碍。

**验收（确定性）**：
- jsdom：`html.glass` 三条覆盖的存在性 + 非 glass 态样式零变化（回归钉）。
- 真机像素：按 lesson-css-engine-compat 流程加「窗口截图边缘采样 ≠ 实底色」探针。
- 发版前地板机（2015 MBP）手测清单：拖拽 resize、流式输出中 CPU 体感、暗/亮主题往返、托盘唤回、宠物窗共存、锁屏/解锁后表现。

## 7. 风险清单

| 风险 | 证据/推理 | 缓解 |
| --- | --- | --- |
| 地板机性能税 | §5 实测 +18~+35pp | 内容列不透明范式；如需再稳按机型门控默认关（feature flag），但 P3 数据显示不必要 |
| 运行时关不掉玻璃 | §1a 源码边界（clear 是 Windows-only） | 一期不做用户开关；要做时 FFI `clear_vibrancy` |
| 主题错位 | P2 材质随 set_theme 翻转 | 主题切换单点联动 + 截图验收 |
| 半透明化伤对比度 | text tokens 契约按实底标定 | 正文列不透明；只有侧栏透（侧栏本就是低对比区） |
| 截屏/录屏兼容 | 探针全程 screencapture 正常 | 无需处理（截图即证据） |
| `visible:false` 再 show | 未单测（探针直接 visible） | 机制上无交集（视图插入与显示时机无关），验收清单带上 |
| 与 single-instance/托盘/宠物窗冲突 | 无机制交集；9 透明窗共存已证 | 无 |
| Windows 行为 | 未测 | 产品单 dmg 线；将来开 Windows 再探 acrylic |

## 8. 决策建议与替代路径

**做**（§6 范式）。技术上材质、合成、主题三重真机证据全绿；成本集中在最老硬件的动画时刻且可被架构隔离；「不透明实底窗」是 116 研究点名的廉价感来源之一，玻璃窗是消解它的最强单点——这正是去廉价化第 5 来源的最后一块。

**伴行不冲突**：dsh 侧栏 8% 蓝洗渐变不依赖窗口透明（116 §184 的「假玻璃」退路）。若玻璃弧排队，洗色可先行落地；玻璃合入后两者叠加就是 dsh 终态（侧栏 §6.4 的写法天然兼容两种形态）。若后续实测发现地板机税不可接受，退回「假玻璃」即 §6 的 CSS 子集，conf 改动只剩回滚两行。

## 9. 探针产物处置

- `/tmp/vib-probe`（源码/二进制/中间截图/采样脚本）：**已删除**，仓内零残留。
- 仓内留存：本报告 + `docs/research/assets/117-vibrancy-probe/p1-materials.png`、`p2-main-dark.png`、`p2-main-light.png`。
- 复现配方：§1 版本 + §2 模式表 + §6 conf 片段即全部要素（探针 app 本体 = 无插件最小 Tauri 2.11.5 + 一页静态 HTML，约 150 行）。
