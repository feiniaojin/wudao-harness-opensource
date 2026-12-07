# wudao-harness Static Website — Design Spec

> Date: 2026-08-31. Status: design approved (sections 1–2 confirmed by user).
> **Revision (b) 2026-08-31: 用户反馈「官网面向用户，不是面向开发」—— 全部对外文案已重写为用户收益视角**
> （技术术语如 buildTool/AgentState/M0–M48/tool_use 不再出现在页面；decisions 4/5/7/8 为重写后的文案）。
> **Revision (c) 2026-08-31: 参照 workbuddy.cn / zcode.z.ai/cn 营销结构补充三块**——
> ① 场景示例区 `#scenarios`（4 张「试试这样对它说」卡：修 Bug / 加功能 / 读懂陌生项目 / 批量杂活，用真实口吻的派活例句代替抽象能力）；
> ② FAQ 区 `#faq`（4 条 `<details>` 折叠：代码安全 / 费用 / 与网页版 AI 的区别 / Windows 时间，零 JS）；
> ③ 收尾情感句（「把重复的活交给它，把判断和创造留给自己。」）。
> 刻意不采用：定价层（免费开源是反定位）、客户 logo 墙（无客户可展）、「在线使用」入口（wudao ui 是本地服务，非托管版，不能冒充）、Linux 下载位（无 Linux 桌面产物）。
> 页面 521 行，仍满足 ≤600 / 零 JS / 单文件约束。
> **Revision (d) 2026-08-31: 「整体设计大气一点」+ mock 内容双任务化 + qwenwork.cn 增补**——
> 版心 1080→1200px；hero H1 46→54px、区块留白 64→88px、h2 26→32px 并加渐变短杠、数字带数字 26→34px、卡片正文 13→14px/内边距全面放大；
> TUI mock 从单一修码任务改为「写公众号文章 + 修登录 500」双任务会话（展示写码之外的文书能力）；
> 参照 qwenwork.cn 给 5 个区块加英文 kicker 眉题（CAPABILITIES / JUST ASK / ANYWHERE YOU WORK / GET STARTED / GOOD TO KNOW）。
> qwenwork 的 persona 用户证言墙与合规资质区无真实素材，不造假，未采用。页面 541 行。
> **Revision (e) 2026-08-31: 主题色改墨绿 + 二轮放大**——
> 全站色板从深蓝黑+青蓝渐变换为墨绿系：bg #04100b、卡片 #0d2118、jade 强调 #3ce6a4、渐变 #3ce6a4→#0c9d72，
> 所有光晕/边框/阴影/网格线/favicon 同步换绿（var --cyan 更名 --jade）；
> 二轮放大：hero H1 54→60px、区块留白 88→104px、h2 32→36px、数字带 34→40px、卡片正文 14→14.5px、按钮 16px、收尾句 25→30px。
> **Revision (f) 2026-08-31: 信息收敛到 Hero、全站去 GitHub**——
> 开源免费 / 版本号（胶囊 + meta 行，meta 行并入 macOS 系统要求）/ Apache 2.0 / 下载按钮只在 Hero 区提供；
> 独立下载区（GET STARTED + 双平台卡）整体移除，mac 占位改为 hero 主按钮 `href="#"`；
> 全站不再出现 GitHub 链接（导航、hero 次按钮换为「看看它能干什么 ↓」、footer、FAQ 措辞均清除）；
> stats band 减为 4 项（去掉 免费·Apache 2.0）；footer 只留品牌语 + 年份；下载区 CSS 一并删除。
> **Revision (u) 2026-08-31: 撤销 Hero 产品标**——
> 用户反馈「放到 hero 不好看，整体内容下移」：.app-mark（64px H1 上方图标 + CSS 规则）整体移除，Hero 恢复原布局；导航图标 32px 保留。
> **Revision (t) 2026-08-31: 图标显眼化（用户选定方案 2）**——
> Hero H1 上方新增 64px 产品标 `.app-mark`（drop-shadow 深色投影；用户明示的样式变更），导航图标维持 32px。
> **Revision (s) 2026-08-31: 换桌面版真实图标**——
> 文字图标全撤：导航品牌「悟」字 span → `<img class="logo" src="assets/icon.png" width="24" height="24">`（尺寸走 HTML 属性，CSS 未动）；
> favicon 由 favicon.svg（悟字 SVG）改指 icon.png；favicon.svg 删除。
> 图标来源 `apps/desktop/src-tauri/icons/128x128@2x.png`（256px RGBA）原样复制，未做再绘制。
> **Revision (r) 2026-08-31: 主语直接提品牌**——
> 「AI 替你把活干完」「剩下的交给它」全部改为 wudao-harness 做主语：title/og:title 改「wudao-harness — 一句话，替你把活干完」；
> H1 改三行「一句话 / wudao-harness / 替你把活干完」（品牌单独一行，避免 60px 下自动折行；CSS 未动）；
> tagline、meta/og description、场景区 sec-desc 的「剩下的交给它」→「剩下的交给 wudao-harness」。
> **Revision (q) 2026-08-31: 特性卡对齐真实能力（changelog 验证）**——
> 用户质疑「随时回退」：文件被 rm 删掉并不在 FileHistory 账本（只记 write_file/edit，rewind.ts 快照按步回滚字节、create 抵消为删除）。
> 卡 4 改「改坏了？随时撤销」：写/改留快照 + /rewind 滚回任意一步（M37 事实，不承诺恢复被删文件）。
> 卡 3 加「还能让它用中文思考」（0.3.18 WUDAO_REASONING_LANGUAGE）；新卡「长任务随时插话」（steering + 0.3.18 中断流终局化）替换「在哪都能用」卡（六形态卡下线，可按需恢复）。
> **Revision (p) 2026-08-31: 「产品特性」区卡片改为真特性**——
> 用户：卡片要讲吸引用户的特性（举例：兼容 Claude Code skill、1 分钟上手）。原 6 张使用方式卡替换为 6 张特性卡：
> 1 分钟上手 / 兼容 Claude Code 生态（skills + MCP，已验证 packages/cli/src/skills.ts 加载 ~/.claude/skills 与 .claude/skills 的 SKILL.md；mcp.json 支持）/ 国产大模型开箱即用 / 改动看得见随时回退 / 权限你说了算（四模式）/ 在哪都能用（六种形态压缩为一张卡）。
> kicker ANYWHERE YOU WORK→FEATURES，sec-desc 换「每一项，都是让你放心把活交给它的理由」。卡片复用 .fx/.fx-grid（样式冻结，未动 CSS）。
> **Revision (o) 2026-08-31: 「在哪都能用」→「产品特性」**——
> #frontends 区 h2 改「产品特性」；导航「前端」→「特性」（原「特性」标签已随 rev m 让位给「场景」）。kicker/sec-desc/卡片未动（样式冻结）。
> **Revision (n) 2026-08-31: 收尾句改写 + 样式冻结**——
> 收尾句「把重复的活交给它，把判断和创造留给自己。」→「把工作交给 wudao-harness，把价值留给你自己。」（用户口述，品牌名统一为页面小写 wudao-harness 写法）。
> **用户明确：当前样式与风格已认可，后续不得随意改动样式**——只改文案/内容，动样式需用户明示。
> **Revision (m) 2026-08-31: 「它能帮你做什么」改为应用场景**——
> 用户：「应该是应用场景，而不是这些：相同对话不重复计费/前缀缓存……」。
> #capabilities 改挂原 #scenarios 的 6 张场景卡（修报错/加功能/读懂陌生项目/写公众号文章/改 PPT/批量杂活），kicker CAPABILITIES→SCENARIOS，sec-desc 换「说出你的活，剩下的交给它」；
> 独立 #scenarios 区整节删除（两节合一）；特性卡（把活干完/改动看得见/长任务/你说了算/又快又省/国产大模型）与 .feat CSS 全部下线——权限/模型信息仅存于 FAQ 安全问答。
> 导航「特性」→「场景」（锚点仍 #capabilities，down-hint 不受影响）。页面 389 行。
> **Revision (l) 2026-08-31: 能力卡图标与标题同行**——
> `.feat` 改两列 grid（`auto 1fr`）：ico 占 r1c1，h3 占 r1c2 垂直居中（margin 清零，间距走 row-gap 13px），p 整宽 r2。纯 CSS 改动，HTML 结构未动。
> **Revision (k) 2026-08-31: 修「回到顶部」失效**——
> `id="top"` 原挂在 `position: sticky` 的 header 上：页面下滚后 header 钉在视口顶，浏览器判定锚点目标已在可视区，点击不滚动。改为 `<body id="top">`（文档 0 点），导航「首页」与收尾「回到顶部 ↑」一并修复。
> **Revision (j) 2026-08-31: 主口号只出现一次（Hero）**——
> 「一句话，AI 替你把活干完」原在 Hero H1 / 收尾 sub / footer 出现 3 次；收尾 sub 改为 `wudao-harness · 回到顶部 ↑`，footer 改为 `wudao-harness · © 2026`。
> `<title>` 与 `og:title` 是浏览器标签/分享卡文案，非页面正文，保留。
> **Revision (i) 2026-08-31: hero 收敛（双平台 meta 行 / 降级引导链接）+ 代码优先排序**——
> ① meta 行 `≈80 MB · macOS 10.15+ · Intel/Apple Silicon 通用` → `支持 macOS 与 Windows · macOS 10.15+ · Apple Silicon/Intel 通用`（用户：应该表达多平台；体积是 mac 单平台信息，删除；README 同步去掉 ≈80 MB 提示）；
> ② 「看看它能干什么 ↓」从 .btns 移出（看起来像第三个下载按钮），降级为 meta 行下的虚线下划线文字链接 `.down-hint`，.btn.ghost CSS 删除；
> ③ 排序代码优先：tagline/meta/og 改「写代码、写文章、改 PPT、整理数据」，能力卡步骤改「读文件、写代码、写初稿、跑命令」，场景区扩为 6 卡且代码卡在前（修报错/加功能/读懂陌生项目 → 写公众号文章/改 PPT/批量杂活）。
> **Revision (h) 2026-08-31: 删数字带 + 受众从程序员扩到普通用户**——
> 用户：「这一堆没啥用……你要展示高价值，而不是炫耀自己的开发过程有多严谨」+「这都是程序员的，有没有自媒体等普通用户也能用的，比如写文章、改PPT」。
> 数字带（6 种使用方式/1887 项测试/48+ 版本/4+ 模型）整体删除（HTML+CSS+两处媒体查询）；hero padding-bottom 归零由区块留白接管。
> 受众泛化：hero tagline 与 meta/og description 改为「写文章、改 PPT、整理数据、修代码」；场景区 4 卡重排为 写公众号文章 / 改 PPT / 修报错 / 批量杂活(报表汇总)，写文章卡与 hero mock 的公众号任务呼应；
> 能力卡「把活干完」步骤改 查资料/写初稿/改文件/跑命令，「改动看得见」去红绿对比改 文章表格代码通用表述，「你说了算」项目文件夹→指定的文件夹；FAQ「与网页版区别」去 运行测试/红绿对比 尾巴。页面 435 行。
> **Revision (g) 2026-08-31: 版本号/开源信息全站清零 + 权限模式文案修正**——
> 用户澄清：开源免费、版本号、开源协议是**整站不要**（非只留 Hero）。删 hero 胶囊（开源免费·v0.3.38）、meta 行去版本号与 Apache 2.0（只留 ≈80 MB · macOS 10.15+ · 通用）、mock 状态栏去 v0.3.38；pill CSS 一并删除。
> 「动你文件之前，先问你」改为多模式表述：hero tagline「四种模式，从每一步都问你到放手让它干」；「你说了算」卡列全四档（只读规划 · 每步先问 · 工作区内自动 · 全自动），对齐 packages/cli/src/permission.ts:22 的 plan/ask/workspace(accept)/auto。发版不再需要改页面（无版本号可改），README 已重写。
> Audience: marketing landing + downloads. Single page, no docs subdir.
> Reference: `~/xdev/github/open-termi-proj/open-termi/website/index.html` (dark + cyan/blue).

## What

A single self-contained `index.html` (~500–600 lines, mirroring open-termi's size and structure) at `wudao-harness/website/`, used to:

1. **Promote** wudao-harness as a from-scratch production-grade agent harness targeting domestic reasoning models (DeepSeek / Wudao / GLM / Qwen).
2. **Provide downloads** via two CTA buttons (mac + windows). The download URLs are placeholders the user will later swap to point at Cloudflare R2 storage.

No multi-page site, no docs subdir, no JS framework. Pure HTML + inline `<style>` (one file), per the user's reference.

## Location

```
wudao-harness/website/
├── index.html      ← single page (HTML + inline CSS)
├── assets/
│   ├── favicon.svg   ← gradient mark + "悟" glyph
│   └── og.png        ← 1200×630 social card (exported once)
└── README.md        ← maintenance: how to swap download URLs, bump version, regenerate og.png
```

`.nojekyll` is added if/when GitHub Pages becomes the host.

## Decisions

1. **Single page, no JS framework.** Mirrors open-termi's 504-line one-file structure. All interactivity is CSS-only (hover/scroll); download buttons are `<a href="#">` with `data-platform` markers the user swaps to real R2 URLs.
2. **Visual style mirrors open-termi** — dark `#060a13` bg + cyan/blue gradient (`#22d3ee → #3b82f6`), grid background with mask-fade, breathing radial halo. `prefers-reduced-motion` disables all animations.
3. **Sections (linear top-to-bottom):** header → hero → stats → capabilities (6 cards) → frontends (6 cards) → downloads (mac + windows) → footer.
4. **Hero copy (Chinese, user-value voice per revision b):**
   - `<title>`: **wudao-harness — 一句话，AI 替你把活干完**
   - H1: **一句话 / AI 替你把活干完**
   - Lede: 你只说需求：它自己读代码、改代码、跑测试，改动看得见；动你文件之前，先问你。DeepSeek / GLM / Qwen 等国产大模型，填个 Key 就能用。
   - CTAs: 下载 macOS / Windows 即将推出 / 查看源码 (→ GitHub)
   - Version line: `当前版本 v0.3.38 · ≈80 MB · Apache 2.0`
5. **Stats band (one row, 5 numbers, user-relevant trust):** `6 种使用方式` · `1887 项自动化测试` · `48+ 个版本持续迭代` · `4+ 家国产大模型即用` · `免费 · 开源 Apache 2.0`.
6. **Header anchors:** 首页 `#top` · 特性 `#capabilities` · 前端 `#frontends` · 下载 `#downloads` · GitHub (external).
7. **Capabilities (6 cards, user-value voice — 每张卡回答「用户得到什么」，技术实现不出现):**
   1. 把活干完，不用一步步教 — 你说一次需求，它自己规划步骤：找文件、改代码、跑命令，一条龙做到底。
   2. 改动看得见 — 每次修改都用红绿对比展示，改了哪几行一目了然；不满意，随时回退重来。
   3. 长任务不迷路 — 几个小时的大活也记得住前因后果；会话可保存、可恢复，随时接着干。
   4. 你说了算 — 删文件、执行命令先问你才动手；默认只在你的项目文件夹里操作，出不了界。
   5. 又快又省 — 相同对话不重复计费：前缀缓存自动复用，响应更快、token 花销更低。
   6. 国产大模型开箱即用 — DeepSeek / GLM / Qwen / 悟道，填 Key 即用；AI 的思考过程实时可见，黑盒变白盒。
8. **Frontends (6 cards, Desktop FIRST — 用户最常用形态排最前；entry 命令仅作小字标识):**
   | Frontend | Entry | Description |
   |---|---|---|
   | 桌面应用 | `.dmg / .exe` | 双击安装、图形界面；模型、权限、使用偏好都在设置页里点选 |
   | 终端 | `wudao` | 专业模式：流式输出、随时插话改需求、一键回退 |
   | 浏览器 | `wudao ui` | 打开网页就用，功能与终端完全一致 |
   | Slack | `wudao slack` | 在团队群里 @ 它派活，干完回帖汇报 |
   | 一条命令 | `wudao "…"` | 脚本、定时任务里单次调用，跑完即退 |
   | 轻量对话 | `wudao --no-tui` | 极简命令行问答，什么环境都能跑 |
9. **Downloads (placeholder structure, user fills R2 URLs):**
   ```html
   <a class="btn primary" data-platform="mac" href="#">↓ 下载 macOS</a>
   <button class="btn disabled" data-platform="windows" disabled>Windows 即将推出</button>
   ```
   - mac: user swaps `href="#"` to R2 URL.
   - Windows: rendered as disabled `<button>` (not a link) because no installer exists yet; once available, change to `<a class="btn primary" data-platform="windows" href="R2_URL">↓ 下载 Windows</a>`.
   - Download card meta copy: macOS `≈ 80 MB · 需 macOS 10.15+ · universal (Apple Silicon + Intel)` — 10.15 is the verified `minimumSystemVersion` in `apps/desktop/src-tauri/tauri.conf.json:57`.
10. **Footer:** copyright · Apache 2.0 · GitHub link · 微信公众号 placeholder (user pastes gzh.jpg later).
11. **Maintenance via README.md** (not comments in the HTML) — describes how to:
    - Swap `data-platform="mac"` / `data-platform="windows"` `href` from `#` to the R2 URL.
    - Bump `当前版本 vX.Y.Z` line + Stats band version number.
    - Regenerate `og.png` from `index.html` (Puppeteer/Playwright screenshot, 1200×630).
    - Optional: `.nojekyll` for GitHub Pages.

## Visual Tokens (inline in `<style>`)

```css
:root {
  --bg: #060a13;          --bg-soft: #0c1220;     --card: #121a2e;
  --card-border: #2e4166; --text: #e2e9f5;        --text-dim: #93a4bd;
  --text-faint: #5f7290;  --cyan: #35d5f0;        --blue: #5b9bf8;
  --green: #4ade80;       --amber: #fbbf24;
  --grad: linear-gradient(100deg, #22d3ee, #3b82f6);
}
body { font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }
.mono { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }
```

## Interactions (CSS-only)

- Sticky header with `backdrop-filter: blur(10px)` and `background: rgba(6,10,19,.82)`.
- `.glow-bg::before` = radial cyan/blue halos, `animation: breathe 9s ease-in-out infinite alternate`.
- `.glow-bg::after` = 44px CSS grid with bottom mask-fade.
- CTA hover: `transform: translateY(-1px)` + brighter shadow.
- Card hover: `border-color: var(--cyan)` + `translateY(-2px)`.
- Download card hover: scales download icon.
- All animations disabled under `@media (prefers-reduced-motion: reduce)`.

## Responsive

- Desktop (>960px): full 1080px max-width, 2-column hero CTAs, 3-column capability grid, 5-column frontend row.
- Tablet (640–960px): 2-column frontend grid, 1-column hero CTAs.
- Mobile (<640px): 1-column everything, sticky CTA simplifies to two stacked full-width buttons.

## Acceptance

1. `index.html` opens directly in a browser (no server required) and renders identically to the open-termi reference style — dark, cyan/blue accent, grid bg, sticky header.
2. `<title>` reads `wudao-harness — 从零打造的生产级 agent harness`.
3. Header contains anchors: 首页 / 特性 / 前端 / 下载 / GitHub.
4. macOS download is a placeholder `<a href="#">`. Windows download is a disabled `<button>` (no navigation).
5. All sections render in correct order on first paint (no JS dependency).
6. Hero, Stats, Capabilities, Frontends, Downloads, Footer text matches the values in §Decisions above (verbatim Chinese, no English variants).
7. Page is valid HTML5 (`<!DOCTYPE html>` + `lang="zh-CN"`).
8. Lighthouse Performance ≥ 95 (single file, inline CSS, no JS, ≤ 600 lines).
9. Page passes visual spot-check at 1920×1080, 1280×800, 768×1024, 375×667 viewports.

## Non-goals (YAGNI)

- Multi-page site (docs subdir, blog, changelog). User explicitly said "静态页" singular.
- JS framework / build pipeline. Single static HTML.
- Multi-language toggle. Chinese-only landing.
- Analytics / tracking. None.
- Online download manager / version manifest API. User manually uploads binaries to R2 and pastes URLs.
- Auto-generated screenshots / video. og.png is exported once.

## Open items (user-owned, post-implementation)

1. Replace `data-platform="mac"` `href="#"` with real R2 URL; swap disabled Windows `<button>` for an `<a>` link once Windows installer is ready.
2. Provide a Windows installer (currently only mac dmg exists at `wudao-pack/0.3.38/`).
3. (Optional) Add 微信公众号 gzh.jpg to assets/ and update footer `<img src>`.
4. (Optional) Generate og.png from the final index.html and commit.
5. (Optional) Decide hosting: GitHub Pages from `wudao-harness/website/` (add `.nojekyll`) OR Cloudflare R2 static site OR Vercel. User-side decision.
6. Before any public share, change `<meta property="og:image" content="assets/og.png">` to an absolute URL on the final deployment domain (e.g. `https://wudao-harness.dev/assets/og.png`).

## Maintenance contract

Any future change to version / download URL / Windows binary presence follows the README.md inside `wudao-harness/website/`. The README is the single source of "how to update this page"; HTML comments are not.
