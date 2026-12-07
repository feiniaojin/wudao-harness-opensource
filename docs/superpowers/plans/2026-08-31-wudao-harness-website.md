# wudao-harness Static Website Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a single-file dark-theme marketing landing page at `wudao-harness/website/index.html` (plus favicon + README) promoting wudao-harness and providing placeholder download CTAs.

**Architecture:** One self-contained HTML file (inline `<style>`, zero `<script>`), visually mirroring `~/xdev/github/open-termi-proj/open-termi/website/index.html`: sticky blurred header, breathing radial glow + grid background, gradient H1, two-column hero (copy + CSS-mock TUI), stats band, two card grids, download cards, footer. Pure CSS interactivity only.

**Tech Stack:** HTML5 + inline CSS (custom properties, keyframes, media queries). No JS, no build step, no dependencies.

**Spec:** `docs/superpowers/specs/2026-08-31-wudao-harness-website-design.md` (main@a55547f).

## Global Constraints

- Repo: `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness` — commit with **explicit file paths** (`git add website/index.html`), never `git add -A` (workspace has untracked user files: `flower.html`, `sorting_benchmark.py`, etc. — do NOT commit them).
- Single file `website/index.html`, **≤ 600 lines total**, **zero `<script>` tags**, no external CSS/JS.
- `<!DOCTYPE html>` + `<html lang="zh-CN">`.
- `<title>` exactly: `wudao-harness — 从零打造的生产级 agent harness`.
- Color tokens exactly (inline in `:root`): `--bg:#060a13; --bg-soft:#0c1220; --card:#121a2e; --card-border:#2e4166; --text:#e2e9f5; --text-dim:#93a4bd; --text-faint:#5f7290; --cyan:#35d5f0; --blue:#5b9bf8; --green:#4ade80; --amber:#fbbf24; --grad:linear-gradient(100deg,#22d3ee,#3b82f6);`
- Font stack: `body { font-family: -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif; }`, `.mono { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }`.
- `@media (prefers-reduced-motion: reduce)` disables all animations/transitions.
- Header anchors: 首页 `#top` · 特性 `#capabilities` · 前端 `#frontends` · 下载 `#downloads` · GitHub (external `https://github.com/feiniaojin/wudao-harness`).
- mac CTA is a placeholder `<a ... href="#">` carrying `data-platform="mac"`; Windows CTA is a **disabled `<button>`** carrying `data-platform="windows"` with text `Windows 即将推出` (both in hero AND download card).
- macOS requirement copy: `macOS 10.15+` (verified `minimumSystemVersion` in `apps/desktop/src-tauri/tauri.conf.json:57`), `≈ 80 MB`, universal.
- Version string throughout: `v0.3.38`.
- Chinese copy verbatim from spec §Decisions (hero H1/lede, stats tokens, 6 capability cards, 6 frontend cards, download meta, footer).
- No analytics, no language toggle, no multi-page.
- Reference file for visual idiom (READ-ONLY, never modify): `/Users/qinyujie/xdev/github/open-termi-proj/open-termi/website/index.html`.
- Visual verification: `open website/index.html` (darwin). Browser opens on the implementer's machine — do it, look, then move on.

---

### Task 1: Scaffold — head, tokens, glow background, sticky header, favicon

**Files:**
- Create: `website/index.html`
- Create: `website/assets/favicon.svg`

**Interfaces:**
- Produces: `<header id="top">` (anchor target for 首页), `<main class="wrap">` container with placeholder comments where Tasks 2–5 insert sections, `assets/favicon.svg` referenced by `<link rel="icon">`. All CSS custom properties in `:root` that later tasks consume (`var(--card)`, `var(--grad)`, …).

- [ ] **Step 1: Write the structural check (it must fail — file absent)**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
test -f website/index.html && grep -q '<title>wudao-harness — 从零打造的生产级 agent harness</title>' website/index.html
echo "exit=$?"   # expect non-zero (nothing exists yet)
```

- [ ] **Step 2: Create `website/assets/favicon.svg`**

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#22d3ee"/>
      <stop offset="1" stop-color="#3b82f6"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="#060a13"/>
  <rect x="3" y="3" width="58" height="58" rx="12" fill="none" stroke="url(#g)" stroke-width="3"/>
  <text x="32" y="43" font-size="30" text-anchor="middle" fill="url(#g)"
        font-family="-apple-system, PingFang SC, Microsoft YaHei, sans-serif" font-weight="700">悟</text>
</svg>
```

- [ ] **Step 3: Create `website/index.html` with head + tokens + glow + header**

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>wudao-harness — 从零打造的生产级 agent harness</title>
<meta name="description" content="从零打造的生产级 agent harness，为国产推理模型（DeepSeek / 悟道 / GLM / Qwen）而生。免费下载，支持 macOS / Windows。" />
<meta property="og:title" content="wudao-harness — 从零打造的生产级 agent harness" />
<meta property="og:description" content="为国产推理模型而生的 runtime harness：Agent Loop + Tool Interface + Context Management + Control。" />
<meta property="og:image" content="assets/og.png" />
<meta property="og:type" content="website" />
<meta name="twitter:card" content="summary_large_image" />
<link rel="icon" type="image/svg+xml" href="assets/favicon.svg" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  :root {
    --bg: #060a13;
    --bg-soft: #0c1220;
    --card: #121a2e;
    --card-border: #2e4166;
    --text: #e2e9f5;
    --text-dim: #93a4bd;
    --text-faint: #5f7290;
    --cyan: #35d5f0;
    --blue: #5b9bf8;
    --green: #4ade80;
    --amber: #fbbf24;
    --grad: linear-gradient(100deg, #22d3ee, #3b82f6);
  }
  html { scroll-behavior: smooth; }
  body {
    background: var(--bg); color: var(--text);
    font-family: -apple-system, "Segoe UI", "Microsoft YaHei", "PingFang SC", sans-serif;
    line-height: 1.65; overflow-x: hidden;
  }
  a { color: var(--blue); text-decoration: none; }
  .wrap { max-width: 1080px; margin: 0 auto; padding: 0 24px; }
  .mono { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; }

  /* ── 背景氛围：顶部光晕 + 细网格 ─────────────────── */
  .glow-bg { position: fixed; inset: 0; z-index: -1; overflow: hidden; }
  .glow-bg::before {
    content: ""; position: absolute; inset: -30% -10% auto; height: 90vh;
    background:
      radial-gradient(42% 55% at 68% 30%, rgba(34, 211, 238, .13), transparent 70%),
      radial-gradient(50% 60% at 30% 15%, rgba(59, 130, 246, .15), transparent 70%);
    animation: breathe 9s ease-in-out infinite alternate;
  }
  .glow-bg::after {
    content: ""; position: absolute; inset: 0;
    background-image:
      linear-gradient(rgba(94, 140, 220, .04) 1px, transparent 1px),
      linear-gradient(90deg, rgba(94, 140, 220, .04) 1px, transparent 1px);
    background-size: 44px 44px;
    mask-image: linear-gradient(to bottom, rgba(0,0,0,.9), transparent 75%);
    -webkit-mask-image: linear-gradient(to bottom, rgba(0,0,0,.9), transparent 75%);
  }
  @keyframes breathe { from { opacity: .8; } to { opacity: 1; } }

  /* ── 顶栏 ─────────────────────────────────────────── */
  header {
    position: sticky; top: 0; z-index: 10;
    background: rgba(6, 10, 19, .82); backdrop-filter: blur(10px);
    border-bottom: 1px solid #2e4166;
  }
  .nav { display: flex; align-items: center; justify-content: space-between; height: 58px; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
  .brand .logo {
    color: var(--cyan); font-size: 17px;
  }
  .nav .links { display: flex; gap: 24px; font-size: 14px; }
  .nav .links a { color: var(--text-dim); }
  .nav .links a:hover { color: var(--text); }
  .nav .links a.gh { color: var(--cyan); }
</style>
</head>
<body>

<div class="glow-bg"></div>

<header id="top">
  <div class="wrap nav">
    <div class="brand mono"><span class="logo">悟</span> wudao-harness</div>
    <nav class="links">
      <a href="#top">首页</a>
      <a href="#capabilities">特性</a>
      <a href="#frontends">前端</a>
      <a href="#downloads">下载</a>
      <a class="gh" href="https://github.com/feiniaojin/wudao-harness" target="_blank" rel="noopener">GitHub ↗</a>
    </nav>
  </div>
</header>

<main class="wrap">
  <!-- TASK2: hero + stats -->
  <!-- TASK3: capabilities -->
  <!-- TASK4: frontends -->
  <!-- TASK5: downloads + footer -->
</main>

</body>
</html>
```

- [ ] **Step 4: Run the structural check (must pass now) + visual smoke**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q '<title>wudao-harness — 从零打造的生产级 agent harness</title>' website/index.html
grep -q 'lang="zh-CN"' website/index.html
grep -q 'id="top"' website/index.html
grep -q 'href="#capabilities"' website/index.html
test -f website/assets/favicon.svg
echo "all-present"
open website/index.html   # visual: sticky dark header, glow, grid — compare vibe to the reference
```

- [ ] **Step 5: Commit**

```bash
git add website/index.html website/assets/favicon.svg
git commit -m "feat(website): scaffold landing page — tokens, glow bg, sticky header, favicon"
```

---

### Task 2: Hero (copy + CSS-mock TUI) + stats band

**Files:**
- Modify: `website/index.html` (replace the `<!-- TASK2 -->` comment; append hero/stats CSS before the closing `</style>`)

**Interfaces:**
- Consumes: `:root` tokens, `.wrap`, `.mono` from Task 1.
- Produces: `.hero`, `.pill`, `.btns`/`.btn.primary`/`.btn.ghost`/`.btn.disabled` (reused by nothing else, but `.btn.disabled` is the exact Windows contract), `.stats-band`/`.stat .n`/`.stat .l`, `.shot` mock classes.

- [ ] **Step 1: Write the failing check**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q '从零打造的生产级 agent harness' website/index.html && grep -q 'data-platform="windows"' website/index.html
echo "exit=$?"   # expect 1 (hero not written yet — title tag has the string? NOTE: title DOES contain it…
```

⚠️ The `<title>` already contains the H1 string — so grep for the H1 **tag** instead:

```bash
grep -q '<h1>' website/index.html && grep -q 'data-platform="windows"' website/index.html
echo "exit=$?"   # expect 1
```

- [ ] **Step 2: Add hero + stats CSS (insert before `</style>`)**

```css
  /* ── Hero：左文右图 ──────────────────────────────── */
  .hero { display: grid; grid-template-columns: 1.05fr .95fr; gap: 56px; align-items: center; padding: 84px 0 56px; }
  .hero h1 {
    font-size: 46px; line-height: 1.18; letter-spacing: -1px; font-weight: 700;
    background: var(--grad); -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .hero .tagline { font-size: 16.5px; color: var(--text-dim); margin-top: 16px; max-width: 32em; }
  .hero .pill {
    display: inline-flex; align-items: center; gap: 8px; margin-bottom: 18px;
    padding: 5px 14px; border-radius: 999px; font-size: 12.5px;
    border: 1px solid rgba(53, 213, 240, .3); color: var(--cyan);
    background: rgba(53, 213, 240, .08);
  }
  .hero .pill .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--green); }
  .btns { margin-top: 32px; display: flex; gap: 14px; flex-wrap: wrap; }
  .btn { display: inline-flex; align-items: center; gap: 8px; padding: 12px 28px; border-radius: 10px; font-size: 15px; font-weight: 600; transition: .18s; }
  .btn.primary {
    background: var(--grad); color: #04101d;
    box-shadow: 0 4px 28px rgba(34, 211, 238, .3), 0 2px 10px rgba(59, 130, 246, .25);
  }
  .btn.primary:hover { transform: translateY(-2px); box-shadow: 0 8px 40px rgba(34, 211, 238, .45), 0 4px 14px rgba(59, 130, 246, .3); }
  .btn.ghost { border: 1px solid var(--card-border); color: var(--text); }
  .btn.ghost:hover { border-color: rgba(53, 213, 240, .5); background: rgba(53, 213, 240, .06); }
  .btn.disabled { background: rgba(95, 114, 144, .15); color: var(--text-faint); cursor: not-allowed; }
  .hero .meta { margin-top: 22px; font-size: 12.5px; color: var(--text-faint); }

  /* ── 截图展示框（CSS 仿真 TUI mock）───────────────── */
  .shot {
    position: relative; border-radius: 14px; padding: 10px;
    background: linear-gradient(160deg, rgba(34, 211, 238, .25), rgba(59, 130, 246, .08) 45%, rgba(34, 211, 238, .18));
    box-shadow: 0 24px 80px rgba(2, 8, 20, .7), 0 8px 30px rgba(34, 211, 238, .1);
    animation: floaty 7s ease-in-out infinite;
  }
  @keyframes floaty { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-7px); } }
  .shot-frame { border-radius: 9px; overflow: hidden; background: #070d1a; border: 1px solid rgba(56, 89, 161, .3); }
  .mock-titlebar { display: flex; align-items: center; gap: 7px; padding: 10px 14px; background: #0b1322; border-bottom: 1px solid rgba(56, 89, 161, .25); }
  .mock-titlebar .dot { width: 11px; height: 11px; border-radius: 50%; }
  .mock-titlebar .t { margin-left: 8px; font-size: 11.5px; color: var(--text-faint); }
  .mock-sess { padding: 16px 16px 12px; font-size: 12px; line-height: 2; min-height: 292px; }
  .mock-sess .ln.u { color: var(--text); }
  .mock-sess .ln.t { color: var(--cyan); }
  .mock-sess .ln.t .dim { color: var(--text-faint); }
  .mock-sess .ln.d .del { color: #f87171; }
  .mock-sess .ln.d .add { color: var(--green); }
  .mock-sess .ln.ok { color: var(--green); }
  .mock-sess .ln.a { color: var(--text-dim); }
  .mock-sess .ln.u .c { color: var(--text-dim); }
  .cursor { display: inline-block; width: 5.5px; height: 12px; background: var(--cyan); vertical-align: -2px; animation: blink 1.05s steps(1) infinite; }
  @keyframes blink { 50% { opacity: 0; } }
  .mock-status { display: flex; gap: 14px; padding: 7px 14px; font-size: 10px; color: var(--text-faint); background: #0b1322; border-top: 1px solid rgba(56, 89, 161, .25); }
  .mock-status .ok { color: var(--green); }

  /* ── 数字带 ───────────────────────────────────────── */
  .stats-band {
    display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap;
    margin: 8px 0 24px; padding: 22px 28px;
    background: var(--bg-soft); border: 1px solid var(--card-border); border-radius: 14px;
  }
  .stat { text-align: center; flex: 1; min-width: 120px; }
  .stat .n {
    font-size: 26px; font-weight: 700; letter-spacing: -.5px;
    background: var(--grad); -webkit-background-clip: text; background-clip: text; color: transparent;
  }
  .stat .l { margin-top: 4px; font-size: 12.5px; color: var(--text-faint); }
```

- [ ] **Step 3: Add hero + stats markup (replace `<!-- TASK2: hero + stats -->`)**

```html
  <!-- ── Hero ─────────────────────────────────────── -->
  <div class="hero">
    <div>
      <span class="pill mono"><span class="dot"></span>开源免费 · v0.3.38</span>
      <h1>从零打造的<br />生产级 agent harness</h1>
      <p class="tagline">
        为国产推理模型而生 · Agent Loop + Tool Interface + Context Management + Control
        · TypeScript / Node，从零实现的 runtime harness
      </p>
      <div class="btns">
        <a class="btn primary" data-platform="mac" href="#downloads">⬇ 下载 macOS</a>
        <button class="btn disabled" data-platform="windows" disabled>Windows 即将推出</button>
        <a class="btn ghost" href="https://github.com/feiniaojin/wudao-harness" target="_blank" rel="noopener">查看源码 →</a>
      </div>
      <p class="meta">当前版本 v0.3.38 · ≈80 MB · Apache 2.0</p>
    </div>

    <div class="shot" aria-label="wudao-harness TUI 会话预览">
      <div class="shot-frame">
        <div class="mock-titlebar">
          <span class="dot" style="background:#ff5f57"></span>
          <span class="dot" style="background:#febc2e"></span>
          <span class="dot" style="background:#28c840"></span>
          <span class="t mono">wudao — ~/dev/api</span>
        </div>
        <div class="mock-sess mono">
          <div class="ln u">wudao&gt; <span class="c">给 divide 加除零守卫并补测试</span></div>
          <div class="ln t">⏺ Read <span class="dim">lib/math.ts · 42 行</span></div>
          <div class="ln t">⏺ Edit <span class="dim">lib/math.ts</span></div>
          <div class="ln d"><span class="del">-  return a / b</span></div>
          <div class="ln d"><span class="add">+  if (b === 0) throw new RangeError("divide by zero")</span></div>
          <div class="ln t">⏺ Bash <span class="dim">pnpm vitest run math.test.ts</span></div>
          <div class="ln ok">  ✓ math.test.ts · 6 passed · 12ms</div>
          <div class="ln a">· 已完成：2 处修改 · 1 条命令 · 测试全绿 <span class="cursor"></span></div>
        </div>
        <div class="mock-status mono">
          <span class="ok">● accept</span>
          <span>deepseek-v4-flash</span>
          <span>v0.3.38</span>
        </div>
      </div>
    </div>
  </div>

  <!-- ── 数字带 ───────────────────────────────────── -->
  <div class="stats-band">
    <div class="stat"><div class="n mono">M0–M48</div><div class="l">里程碑已完成</div></div>
    <div class="stat"><div class="n mono">1887</div><div class="l">tests 全绿</div></div>
    <div class="stat"><div class="n mono">36</div><div class="l">eval suites</div></div>
    <div class="stat"><div class="n mono">6</div><div class="l">个前端</div></div>
    <div class="stat"><div class="n mono">v4-flash</div><div class="l">DeepSeek 真机实测</div></div>
  </div>
```

NOTE on the hero mac CTA: it links to `#downloads` (in-page anchor), NOT `href="#"` — the placeholder `href="#"` + `data-platform="mac"` contract lives in the **download card** (Task 5). The hero button's job is to scroll visitors to the download section. Spec decision 9's `href="#"` markup applies to the downloads section; hero keeps `data-platform="mac"` so the README swap instructions can target `[data-platform="mac"]` uniformly if the user later wants the hero to deep-link R2 directly.

- [ ] **Step 4: Run the check (must pass) + visual smoke**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q '<h1>' website/index.html
grep -q 'data-platform="mac"' website/index.html
grep -q 'data-platform="windows"' website/index.html
grep -q 'disabled>Windows 即将推出' website/index.html
grep -q 'M0–M48' website/index.html && grep -q '1887' website/index.html && grep -q '36' website/index.html
grep -q '个前端' website/index.html && grep -q 'v4-flash' website/index.html && grep -q 'DeepSeek' website/index.html
echo "hero+stats ok"
open website/index.html   # gradient H1, floating TUI mock, stats band
```

- [ ] **Step 5: Commit**

```bash
git add website/index.html
git commit -m "feat(website): hero with CSS-mock TUI preview + trust stats band"
```

---

### Task 3: Capabilities grid (6 cards)

**Files:**
- Modify: `website/index.html` (replace `<!-- TASK3: capabilities -->`; append section CSS before `</style>`)

**Interfaces:**
- Consumes: `:root` tokens.
- Produces: `section#capabilities` (header anchor target), `.feat-grid`/`.feat` (Task 4 does NOT reuse these — frontends use their own `.fx` classes to keep grep counts unambiguous).

- [ ] **Step 1: Write the failing check**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
test "$(grep -c 'class="feat"' website/index.html)" -eq 6
echo "exit=$?"   # expect 1 (0 cards now)
```

- [ ] **Step 2: Add section CSS (insert before `</style>`)**

```css
  /* ── 区块通用 ─────────────────────────────────────── */
  section { padding: 64px 0; }
  h2 { font-size: 26px; text-align: center; letter-spacing: -.5px; }
  .sec-desc { text-align: center; color: var(--text-dim); font-size: 14px; margin: 10px 0 40px; }

  /* ── 能力卡 ───────────────────────────────────────── */
  .feat-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
  .feat {
    border-radius: 14px; padding: 24px;
    background: var(--card); border: 1px solid var(--card-border); transition: .2s;
  }
  .feat:hover { transform: translateY(-3px); border-color: rgba(53, 213, 240, .45); box-shadow: 0 12px 44px rgba(2, 8, 20, .45); }
  .feat .ico {
    width: 42px; height: 42px; border-radius: 11px; display: flex; align-items: center; justify-content: center;
    background: rgba(53, 213, 240, .1); border: 1px solid rgba(53, 213, 240, .25);
  }
  .feat .ico svg { width: 21px; height: 21px; stroke: var(--cyan); }
  .feat h3 { font-size: 15.5px; margin: 14px 0 6px; }
  .feat p { font-size: 13px; color: var(--text-dim); }
  .feat p code {
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 12px;
    color: var(--cyan); background: rgba(53, 213, 240, .08); padding: 1px 5px; border-radius: 4px;
  }
```

- [ ] **Step 3: Add capabilities markup (replace `<!-- TASK3: capabilities -->`)**

```html
  <!-- ── 核心能力 ─────────────────────────────────── -->
  <section id="capabilities">
    <h2>六件事，做对做干净</h2>
    <p class="sec-desc">harness 的构成性定义 —— 让模型能力最大化传递到任务上</p>
    <div class="feat-grid">
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg></div>
        <h3>Agent Loop</h3>
        <p>纯异步生成器 + 每轮类型化 transition，退出信号 = 收到 tool_use 块，非递归、每轮可取消。</p>
      </div>
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 3 7 13h5l-1.5 8L18 11h-5l1.5-8Z"/></svg></div>
        <h3>Tool Interface</h3>
        <p>单一 <code>buildTool()</code> 工厂 + fail-closed 默认值（<code>isReadOnly:false</code>），参数校验在副作用之前。</p>
      </div>
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="5" rx="1.3"/><path d="M3 9v9.5A1.5 1.5 0 0 0 4.5 20H12"/><path d="M12 9v4"/><ellipse cx="5.5" cy="12" rx="2.5" ry="3.5"/><ellipse cx="18.5" cy="12" rx="2.5" ry="3.5"/></svg></div>
        <h3>Context 四层</h3>
        <p>Session / AgentState / AgentContext / ModelInput，每次模型调用前快照；投影只改模型所见，永不改写历史。</p>
      </div>
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 20 5v6c0 5-3.4 8.6-8 11-4.6-2.4-8-6-8-11V5l8-3Z"/><path d="M9 12l2 2 4-4"/></svg></div>
        <h3>Permissions</h3>
        <p>5 层管线 + bypass 免疫硬步骤：deny / ask / check / 安全检查先于 mode 与 hook，headless 默认拒绝。</p>
      </div>
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Z"/><path d="M4 7v10c0 1.7 3.6 3 8 3s8-1.3 8-3V7"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg></div>
        <h3>Prompt-Cache</h3>
        <p>字节级前缀稳定是架构不变量：append-only 历史 + 确定性序列化，国产推理模型前缀缓存命中不打折。</p>
      </div>
      <div class="feat">
        <div class="ico"><svg viewBox="0 0 24 24" fill="none" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3.5 9h17M3.5 15h17M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18"/></svg></div>
        <h3>国产推理模型</h3>
        <p>前缀缓存字节稳定 + <code>reasoning_content</code> 流式 + <code>reasoning_effort</code>，reasoning 只在 tool-call 轮回放。</p>
      </div>
    </div>
  </section>
```

- [ ] **Step 4: Run the check (must pass) + visual smoke**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
test "$(grep -c 'class="feat"' website/index.html)" -eq 6
grep -q 'id="capabilities"' website/index.html
grep -q 'Agent Loop' website/index.html && grep -q 'buildTool()' website/index.html
grep -q 'Context 四层' website/index.html && grep -q '5 层管线' website/index.html
grep -q 'Prompt-Cache' website/index.html && grep -q 'reasoning_content' website/index.html
echo "capabilities ok"
open website/index.html
```

- [ ] **Step 5: Commit**

```bash
git add website/index.html
git commit -m "feat(website): six capability cards from harness design DNA"
```

---

### Task 4: Frontends grid (6 cards)

**Files:**
- Modify: `website/index.html` (replace `<!-- TASK4: frontends -->`; append `.fx` CSS before `</style>`)

**Interfaces:**
- Consumes: `:root` tokens, section/h2 conventions from Task 3.
- Produces: `section#frontends` (header anchor target), `.fx` cards with `.entry` mono command chips.

- [ ] **Step 1: Write the failing check**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
test "$(grep -c 'class="fx"' website/index.html)" -eq 6
echo "exit=$?"   # expect 1
```

- [ ] **Step 2: Add frontend card CSS (insert before `</style>`)**

```css
  /* ── 前端卡 ───────────────────────────────────────── */
  .fx-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
  .fx {
    border-radius: 14px; padding: 22px 24px;
    background: var(--card); border: 1px solid var(--card-border); transition: .2s;
  }
  .fx:hover { transform: translateY(-3px); border-color: rgba(53, 213, 240, .45); box-shadow: 0 12px 44px rgba(2, 8, 20, .45); }
  .fx h3 { font-size: 15.5px; display: flex; align-items: center; justify-content: space-between; }
  .fx p { font-size: 13px; color: var(--text-dim); margin-top: 8px; }
  .fx .entry {
    font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 11.5px;
    color: var(--cyan); background: rgba(53, 213, 240, .08);
    border: 1px solid rgba(53, 213, 240, .22); padding: 2px 8px; border-radius: 6px; white-space: nowrap;
  }
```

- [ ] **Step 3: Add frontends markup (replace `<!-- TASK4: frontends -->`)**

```html
  <!-- ── 六个前端 ─────────────────────────────────── -->
  <section id="frontends">
    <h2>一套内核，六个入口</h2>
    <p class="sec-desc">同一个 agent session，从终端到浏览器到 Slack 到桌面</p>
    <div class="fx-grid">
      <div class="fx">
        <h3>One-shot <span class="entry">wudao "&lt;prompt&gt;"</span></h3>
        <p>单条提示 → 工具 → 答案 → 退出。可脚本化，CI 友好。</p>
      </div>
      <div class="fx">
        <h3>TUI <span class="entry">wudao</span></h3>
        <p>Ink 交互体验：流式渲染、steering 插话、plan 审阅、rewind 回溯。</p>
      </div>
      <div class="fx">
        <h3>REPL <span class="entry">wudao --no-tui</span></h3>
        <p>纯 readline 循环，同款斜杠命令，无 steering。</p>
      </div>
      <div class="fx">
        <h3>Web <span class="entry">wudao ui</span></h3>
        <p>浏览器前端，TUI 全 parity：diff、todo 板、权限弹窗、断线重连。</p>
      </div>
      <div class="fx">
        <h3>Slack <span class="entry">wudao slack</span></h3>
        <p>Bolt Socket Mode：线程即会话，ask 变 Block Kit 按钮。</p>
      </div>
      <div class="fx">
        <h3>Desktop <span class="entry">.dmg / .exe</span></h3>
        <p>Tauri v2 桌面壳，内置设置页：供应商、权限档、persona 管理。</p>
      </div>
    </div>
  </section>
```

- [ ] **Step 4: Run the check (must pass) + visual smoke**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
test "$(grep -c 'class="fx"' website/index.html)" -eq 6
grep -q 'id="frontends"' website/index.html
grep -q 'One-shot' website/index.html && grep -q 'wudao ui' website/index.html && grep -q 'wudao slack' website/index.html
grep -q 'Tauri v2' website/index.html
echo "frontends ok"
open website/index.html
```

- [ ] **Step 5: Commit**

```bash
git add website/index.html
git commit -m "feat(website): six frontend entry cards"
```

---

### Task 5: Downloads + footer

**Files:**
- Modify: `website/index.html` (replace `<!-- TASK5: downloads + footer -->`; append download/footer CSS before `</style>`; add `<footer>` after `</main>`)

**Interfaces:**
- Consumes: `:root` tokens, `.mono`.
- Produces: `section#downloads` (header anchor target + hero CTA target), the `data-platform="mac"` placeholder `<a href="#">` (THE URL the user swaps to R2), the disabled `data-platform="windows"` button, `<footer>`.

- [ ] **Step 1: Write the failing check**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q 'data-platform="mac" href="#"' website/index.html && grep -q '<footer>' website/index.html
echo "exit=$?"   # expect 1
```

- [ ] **Step 2: Add download/footer CSS (insert before `</style>`)**

```css
  /* ── 下载区 ───────────────────────────────────────── */
  .dl-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 18px; max-width: 720px; margin: 0 auto; }
  .dl-card {
    position: relative; border-radius: 14px; padding: 26px 24px 22px;
    background: var(--card); border: 1px solid var(--card-border);
    transition: .2s;
  }
  .dl-card:hover { transform: translateY(-3px); border-color: rgba(53, 213, 240, .5); box-shadow: 0 12px 44px rgba(2, 8, 20, .5); }
  .dl-card.reco { border-color: var(--cyan); animation: recopulse 3.2s ease-in-out infinite; }
  @keyframes recopulse {
    0%, 100% { box-shadow: 0 0 0 1px rgba(34, 211, 238, .3), 0 10px 44px rgba(34, 211, 238, .12); }
    50% { box-shadow: 0 0 0 1px rgba(34, 211, 238, .55), 0 10px 58px rgba(34, 211, 238, .24); }
  }
  .reco-tag {
    position: absolute; top: -11px; right: 18px; padding: 3px 12px; border-radius: 999px;
    background: var(--grad); color: #04101d; font-size: 11px; font-weight: 700;
  }
  .dl-card .os { display: flex; align-items: center; gap: 12px; }
  .dl-card .os svg { width: 30px; height: 30px; }
  .dl-card .os .name { font-size: 17px; font-weight: 700; }
  .dl-card .ver { margin-top: 6px; font-size: 12px; color: var(--text-faint); }
  .dl-btn {
    display: block; text-align: center; margin-top: 18px; padding: 11px 0; border-radius: 9px;
    background: var(--grad); color: #04101d; font-size: 14px; font-weight: 700; transition: .18s;
    box-shadow: 0 3px 18px rgba(34, 211, 238, .2);
  }
  .dl-btn:hover { transform: translateY(-1px); box-shadow: 0 6px 26px rgba(34, 211, 238, .34); }
  .dl-btn.disabled { background: rgba(95, 114, 144, .15); color: var(--text-faint); cursor: not-allowed; box-shadow: none; }
  .dl-sub { margin-top: 12px; text-align: center; font-size: 12.5px; color: var(--text-faint); }
  .dl-sub .na { color: var(--text-faint); }
  .dl-note { text-align: center; color: var(--text-faint); font-size: 13px; margin-top: 28px; }
  .dl-note a { color: var(--text-dim); border-bottom: 1px dotted var(--text-faint); }
  .dl-note a:hover { color: var(--cyan); border-color: var(--cyan); }

  footer { border-top: 1px solid rgba(46, 65, 102, .4); padding: 30px 0; text-align: center; color: var(--text-faint); font-size: 13px; }
  footer a { color: var(--text-dim); }
  footer a:hover { color: var(--cyan); }
```

- [ ] **Step 3: Add downloads markup (replace `<!-- TASK5: downloads + footer -->`)**

```html
  <!-- ── 下载 ─────────────────────────────────────── -->
  <section id="downloads">
    <h2>立即下载</h2>
    <p class="sec-desc">开源免费 · Apache 2.0 · 无需注册</p>
    <div class="dl-grid">

      <div class="dl-card reco" data-os="macos">
        <span class="reco-tag">推荐</span>
        <div class="os">
          <svg viewBox="0 0 24 24" fill="none"><path d="M16.7 13.2c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.1-2.8.9-3.5.9-.7 0-1.8-.9-3-.9-1.5 0-2.9.9-3.7 2.3-1.6 2.7-.4 6.8 1.1 9 .8 1.1 1.7 2.3 2.9 2.3 1.2 0 1.6-.7 3-.7s1.8.7 3 .7c1.3 0 2.1-1.1 2.8-2.2.9-1.3 1.3-2.5 1.3-2.6-.1 0-2.5-1-2.5-3.5ZM14.4 5.6c.6-.8 1-1.9.9-3-1 0-2.2.7-2.9 1.5-.6.7-1.1 1.8-.9 2.9 1.1.1 2.2-.6 2.9-1.4Z" fill="#e2e8f0"/></svg>
          <span class="name">macOS</span>
        </div>
        <div class="ver mono">v0.3.38 · ≈80 MB · macOS 10.15+ · Intel / Apple Silicon 通用</div>
        <a class="dl-btn" data-platform="mac" href="#">下载 .dmg</a>
        <div class="dl-sub"><span class="na">.dmg 安装镜像</span></div>
      </div>

      <div class="dl-card" data-os="windows">
        <div class="os">
          <svg viewBox="0 0 24 24" fill="none"><path d="M3 5.5 10.5 4.4V11.5H3V5.5Zm0 13 7.5 1.1V12.5H3v6Zm9 1.24L21 21V12.5h-9v7.24ZM12 4.26V11.5h9V3l-9 1.26Z" fill="#4cc2ff"/></svg>
          <span class="name">Windows</span>
        </div>
        <div class="ver mono">v0.3.38 · x64 · Windows 10/11</div>
        <button class="dl-btn disabled" data-platform="windows" disabled>Windows 即将推出</button>
        <div class="dl-sub"><span class="na">.exe 安装包 · 敬请期待</span></div>
      </div>

    </div>
    <p class="dl-note">也可从 <a href="https://github.com/feiniaojin/wudao-harness/releases" target="_blank" rel="noopener">GitHub Releases</a> 获取全部产物（dmg / tgz / MD5）。</p>
  </section>
```

- [ ] **Step 4: Add footer (insert between `</main>` and `</body>`)**

```html
<footer>
  <div class="wrap">
    wudao-harness · 从零打造的生产级 agent harness ·
    <a href="https://github.com/feiniaojin/wudao-harness" target="_blank" rel="noopener">GitHub</a> ·
    Apache 2.0 · © 2026
    <!-- 公众号占位：拿到 gzh.jpg 后放 assets/ 并在此加
         <img src="assets/gzh.jpg" alt="微信公众号" style="width:120px;border-radius:8px;vertical-align:middle;margin-left:12px"> -->
  </div>
</footer>
```

- [ ] **Step 5: Run the check (must pass) + visual smoke**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q 'data-platform="mac" href="#"' website/index.html
grep -q 'disabled>Windows 即将推出' website/index.html
grep -q 'macOS 10.15+' website/index.html
grep -q 'id="downloads"' website/index.html && grep -q '<footer>' website/index.html
grep -q 'Apache 2.0' website/index.html
echo "downloads+footer ok"
open website/index.html
```

- [ ] **Step 6: Commit**

```bash
git add website/index.html
git commit -m "feat(website): download cards (mac placeholder + windows disabled) and footer"
```

---

### Task 6: Responsive + reduced-motion + README + acceptance sweep

**Files:**
- Modify: `website/index.html` (append media queries before `</style>`)
- Create: `website/README.md`

**Interfaces:**
- Consumes: every class produced by Tasks 1–5.
- Produces: final page meeting ALL spec acceptance criteria; `website/README.md` maintenance contract.

- [ ] **Step 1: Write the failing checks**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
grep -q 'prefers-reduced-motion' website/index.html && test -f website/README.md
echo "exit=$?"   # expect 1
```

- [ ] **Step 2: Add media queries (insert before `</style>`)**

```css
  /* ── 动效关闭 ─────────────────────────────────────── */
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation: none !important; transition: none !important; } }

  /* ── 响应式 ───────────────────────────────────────── */
  @media (max-width: 960px) {
    .hero { grid-template-columns: 1fr; gap: 44px; padding-top: 60px; }
    .hero h1 { font-size: 36px; }
    .stats-band { flex-direction: row; flex-wrap: wrap; }
    .stat { min-width: 30%; }
    .feat-grid, .fx-grid { grid-template-columns: 1fr 1fr; }
    .dl-grid { grid-template-columns: 1fr; max-width: 460px; margin: 0 auto; }
    .dl-card.reco { order: -1; }
  }
  @media (max-width: 640px) {
    .hero { padding-top: 44px; }
    .hero h1 { font-size: 30px; }
    .btns .btn { width: 100%; justify-content: center; }
    .stats-band { flex-direction: column; padding: 18px; }
    .stat { min-width: 100%; }
    .feat-grid, .fx-grid { grid-template-columns: 1fr; }
    .nav .links { gap: 14px; font-size: 13px; }
    .nav .links a:first-child { display: none; }  /* 首页 anchor is redundant on mobile */
    section { padding: 48px 0; }
  }
```

- [ ] **Step 3: Create `website/README.md`**

```markdown
# wudao-harness 官网（静态单页）

`index.html` 是自包含的单文件落地页（内嵌 CSS，零 JS）。本文件是唯一的维护手册。

## 发版时要改什么

### 1. 版本号（3 处）
- hero 胶囊：`开源免费 · v0.3.38`
- hero meta 行：`当前版本 v0.3.38 · ≈80 MB · Apache 2.0`
- 两张下载卡的 `.ver` 行：`v0.3.38 · …`（mac 与 windows 各一）
- （可选）TUI mock 状态栏里的 `v0.3.38`

### 2. 下载链接
- **mac**：把下载卡里的
  `<a class="dl-btn" data-platform="mac" href="#">下载 .dmg</a>`
  的 `href="#"` 换成 R2 直链。
- **Windows 上线时**：把
  `<button class="dl-btn disabled" data-platform="windows" disabled>Windows 即将推出</button>`
  整体替换为
  `<a class="dl-btn" data-platform="windows" href="你的R2直链">下载 .exe</a>`，
  并把 hero 区同样的 disabled 按钮换成
  `<a class="btn primary" data-platform="windows" href="你的R2直链">⬇ 下载 Windows</a>`。

### 3. og:image
`<meta property="og:image" content="assets/og.png" />` 目前是相对路径占位。
**对外分享前**必须换成部署域名的绝对 URL（如 `https://你的域名/assets/og.png`），
并把 1200×630 的 og.png 放进 `assets/`。

## 公众号二维码
拿到 `gzh.jpg` 后：复制到 `assets/`，取消 footer 里 `<!-- 公众号占位 -->` 注释。

## 本地预览
直接双击 `index.html`，或 `open index.html`。无需构建。

## 部署（任选）
- **GitHub Pages**：Settings → Pages → 从 `main` 分支 `/ (root)` 或 `/website` 目录发布；如在 root 发布需加 `.nojekyll`。
- **Cloudflare R2 / Pages**：把 `website/` 目录整目录上传。
- 注意：产物（dmg/exe）走 R2 直链，与本页面托管无关。
```

- [ ] **Step 4: Full acceptance sweep (all must pass)**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
set -e
F=website/index.html
# no JS at all
test "$(grep -c '<script' $F)" -eq 0
# head contract
grep -q '<!DOCTYPE html>' $F
grep -q 'lang="zh-CN"' $F
grep -q '<title>wudao-harness — 从零打造的生产级 agent harness</title>' $F
# header anchors
grep -q 'href="#top"' $F; grep -q 'href="#capabilities"' $F
grep -q 'href="#frontends"' $F; grep -q 'href="#downloads"' $F
grep -q 'github.com/feiniaojin/wudao-harness' $F
# section order top→bottom
awk '/id="capabilities"/{c=NR} /id="frontends"/{f=NR} /id="downloads"/{d=NR} END{exit !(c>0 && c<f && f<d)}' $F
# hero copy
grep -q '从零打造的' $F && grep -q '生产级 agent harness' $F
grep -q '为国产推理模型而生' $F
# stats tokens
grep -q 'M0–M48' $F; grep -q '1887' $F; grep -q 'eval suites' $F; grep -q '个前端' $F
grep -q 'v4-flash' $F && grep -q 'DeepSeek' $F
# grids
test "$(grep -c 'class="feat"' $F)" -eq 6
test "$(grep -c 'class="fx"' $F)" -eq 6
# downloads contract
grep -q 'data-platform="mac" href="#"' $F
grep -q 'disabled>Windows 即将推出' $F
grep -q 'macOS 10.15+' $F
# a11y/motion/responsive
grep -q 'prefers-reduced-motion' $F
grep -q 'max-width: 960px' $F && grep -q 'max-width: 640px' $F
# size budget
test "$(wc -l < $F)" -le 600
echo "ALL ACCEPTANCE CHECKS PASS"
```

- [ ] **Step 5: Visual spot-check at 4 viewports**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
open website/index.html
```
In the browser DevTools device toolbar check: 1920×1080 (hero two-column, 3-col grids), 1280×800, 768×1024 (2-col grids, stacked download), 375×667 (1-col everything, full-width CTAs). Confirm sticky header, glow breathing, TUI mock float animation.

- [ ] **Step 6: Commit**

```bash
git add website/index.html website/README.md
git commit -m "feat(website): responsive breakpoints, reduced-motion guard, maintenance README"
```

---

## Self-Review (completed during planning)

1. **Spec coverage** — Location (`website/` + favicon + README): Tasks 1/6. Title/anchors: Task 1. Hero copy + CTAs + version: Task 2. Stats: Task 2. Capabilities 6 cards: Task 3. Frontends 6 cards: Task 4. Downloads (mac placeholder `href="#"`, disabled Windows, 10.15+, 80 MB): Task 5. Footer + 公众号 placeholder: Task 5. Reduced-motion + responsive (960/640): Task 6. README maintenance contract (URL swap, version bump, og absolute, gzh, hosting): Task 6. Acceptance items 1–7 from spec → Task 6 sweep + Task 1/5 visual smokes. Lighthouse ≥95 is structurally guaranteed (no JS, no external resources beyond favicon) — spot-verified visually; formal Lighthouse run deferred to user's deploy time (needs a served URL).
2. **Placeholder scan** — all code blocks are complete, copy-pasteable content; the only "placeholders" are the spec-mandated download `href="#"` and og.png (user-owned, documented in README).
3. **Type consistency** — class names used across tasks: `.feat` (capabilities) vs `.fx` (frontends) deliberately distinct for grep-able counts; `data-platform` values `mac`/`windows` identical in hero + download card; anchor ids match header links (`#top/#capabilities/#frontends/#downloads`).
