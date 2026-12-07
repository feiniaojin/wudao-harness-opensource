# ui-shots —— 墨玉视觉审计工装

jsdom 只证 DOM 形状不证画面（0.3.78 零像素回归教训；DESIGN-LANGUAGE 的红线）。
视觉改动的验收 = **截图（真浏览器）+ computed-style（真 WKWebView，macOS 12
地板引擎 605.1.15）**。本目录是这两条腿的工具。

## capture.mjs —— 无头 Chromium 截图

对**已装的 app**（`/Applications/悟道Harness.app`）起 sidecar，指向**临时 HOME**
（零用户数据；全局 settings 预置跳过首跑向导）+ 一段合成会话（含思考块/工具卡/
报错/markdown 表格与代码——空态看不出气泡与排版）。宠物窗经 `__TAURI_INTERNALS__`
垫片注入状态帧（idle/working/answering/done/ask），不发真事件。

```sh
cd packages/web && pnpm build            # 先产出待测 dist
CHROME=<Chromium 或 Chrome 路径> \
  WEB_DIR=$PWD/dist node scripts/ui-shots/capture.mjs /tmp/shots \
    "main=/@text:继续上次会话" \
    "pet=/pet.html?view=pet@pet:ask@wait:900" \
    "wizard=/@text:去配置"               # 首跑向导（自动 UI_NO_KEY=1 之外需先有横幅）
```

常用开关：`UI_MODE=simple|buddy|advanced` · `UI_THEME=light` · `UI_GLASS=1`
（模拟桌面壳玻璃：`?shell=desktop` + 壁纸底）· `UI_WIZARD=1`（不预置向导完成位）·
`UI_NO_KEY=1` · `DPR=3` · `W_<name>/H_<name>` 按目标名给视口。
目标语法与动作（`text:` 点击 / `sel:` / `hover:` / `key:` / `wait:` / `eval:` /
`probe:` 打印求值 / `pet:<帧>` / `shot:<名>`）见 capture.mjs 头注。

## serve.mjs —— 常驻服务（与 wkprobe 配合）

打印 `URL http://127.0.0.1:<port>/#<token>` 后存活 N 秒；wkprobe 用这个 URL。

## wkprobe.swift —— 系统 WKWebView 快照/计算样式探针

Chromium 与 WKWebView 是两个引擎（本仓支持的地板是 macOS 12 的 Safari 15 线，
`color-mix` 一类静默失效就发生在这）。发版前的最后一腿：

```sh
swiftc -O scripts/ui-shots/wkprobe.swift -o /tmp/wkprobe
node scripts/ui-shots/serve.mjs 240 &          # 记下 URL
/tmp/wkprobe "http://127.0.0.1:<p>/pet.html?view=pet&st=ask#<token>" /tmp/p.png 220 320 \
  1500 scripts/ui-shots/pet-pre.js scripts/ui-shots/pet-post.js 1100 /tmp/probe.js
```

透明无边框窗（同宠物窗管线：`isOpaque=false` + `drawsBackground=false` KVC）；
`takeSnapshot` 是 WebKit 的离屏渲染，**不截用户屏幕**。参数：url 出图 w h 等待ms
`pre.js`（文档起点注入，宠物垫桥用）`post.js` `postWait` `final.js`（返回值打印）。

## 纪律

- 只读真机；合成数据只写 tmpdir。
- 截图对比要**前后并列**，别只看「改完那张」。
- 宠物几何改动必须带满格几何探针（root/sprite 盒）——0.3.78 教训。
