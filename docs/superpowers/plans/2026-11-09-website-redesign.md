# wudao-harness 官网重设计 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 单文件重写官网为「用户的一天」四幕叙事（浅亮底+墨绿主色，零产品分类学），部署上线。

**Architecture:** 在既有 `website/index.html`（536 行，CSS 变量体系成熟）上做**原地改造**：变量层反转出浅色主题，正文区按 spec 骨架重排，下载链接/平台脚本/资产原样继承。git 历史即备份，不另存副本。

**Tech Stack:** 纯 HTML/CSS 单文件（零框架零新增 JS），scp 部署到自管 nginx。

**Spec:** `docs/superpowers/specs/2026-11-09-website-redesign-design.md`（review 定稿，四幕例句已核真实能力）。

## Global Constraints

- **零产品分类学**：区块标题禁用 特性/能力/形态/agent/harness/模型/Provider/上下文（验收 grep 钉死）。
- 下载直链沿用（一字不动）：mac `https://github.com/feiniaojin/wudao-harness-opensource/releases/download/v0.5.1/Harness_0.5.1_universal.dmg`、win `…/Harness_0.5.1_x64-setup.exe`；meta 行含 `v0.5.1` 与 `npm i -g wudao-harness`。
- 锚点 id：`#scenes` / `#home` / `#wondering`（旧 #capabilities/#frontends/#faq 退役）。
- 主 CTA=深 jade（`#0c9d72` 族）底白字；页面底 `#f7f9f7` 族暖白；「带它回家」=整幅墨绿反白横条（页面唯一大面积深色块）。
- 单文件、零框架、零新增 JS（既有平台自动切换脚本保留）、≤600 行目标、`assets/` 不动（icon.png 沿用）。
- 移动端单列降级（四幕纵排/mock 缩窄/按钮全宽）。
- 文案一律简体中文；每幕三行结构（你说的→它做的→你拿到的）。

---

### Task 1: 视觉迁移 + 新骨架（tokens/Header/Hero/移除旧区）

**Files:**
- Modify: `website/index.html`（原地改造）

**Interfaces:**
- Produces: 浅色 token 体系（后续任务的类名/变量依赖）：`--bg:#f7f9f7` 族、`--card:#ffffff`、`--ink:#163324`（正文墨绿灰）、`--jade:#0c9d72`（深，主 CTA/链接）、`--jade-bright:#3ce6ae`（点缀）、`.btn.primary`（深 jade 底白字）、`.btn.ghost`（白底 jade 字 jade 描边）、`.mock`（白卡投影容器）、`.chip-step`（过程条 chip）、Hero 区块 `<section class="hero" id="top">`。

- [ ] **Step 1: 变量层反转**

在既有 `:root` 上改值（类名不动，全文样式随变量翻转）：

```css
:root {
  --bg: #f7f9f7;          /* 暖白纸感（原 #04100b 深底） */
  --card: #ffffff;         /* 卡片纯白 */
  --surface: #eef3ef;      /* 浅表面（浅灰绿气泡底） */
  --ink: #163326;         /* 标题墨绿近黑 */
  --text: #234134;         /* 正文墨绿灰 */
  --text-dim: #5b7265;
  --text-faint: #8aa093;
  --hair-1: #dfe8e1;
  --hair-2: #c9d8cd;
  --jade: #0c9d72;         /* 主强调（深，可作按钮底） */
  --jade-bright: #3ce6ae;  /* 点缀高亮（不作按钮底） */
}
```

（对照旧变量名逐个替换值；旧页若有 `--cyan` 残名一并归到 `--jade`。全文把"深底白字"的硬编码色若有，逐处改走变量。）

- [ ] **Step 2: Header 锚点换新**

```html
<nav class="links">
  <a href="#scenes">场景</a>
  <a href="#home">带它回家</a>
  <a href="#wondering">你可能正在想</a>
</nav>
```

- [ ] **Step 3: Hero 重写**（标题+主张+mock+按钮+meta——按钮 href/meta 内容原样搬今晨版）

```html
<div class="hero">
  <div>
    <h1>今天，把不想干的活交出去</h1>
    <p class="tagline">你只管说，活交给它：写稿、理表、跑腿、盯着的，都行。干完的活，全程看得见。</p>
    <div class="mock" aria-label="wudao-harness 桌面端会话预览">
      <div class="mock-head">wudao-harness</div>
      <div class="bubble user">把这周的拜访记录理成一份周报，给老板看的那种</div>
      <div class="chip-steps">
        <span class="chip-step">读访问记录</span><span class="chip-step">挑出重点</span><span class="chip-step">起草周报</span>
      </div>
      <div class="artifact">
        <div class="artifact-name">周报.md</div>
        <div class="artifact-body">本周拜访 12 家：成交 3 / 跟进 7 / 暂缓 2。<br>重点：华东两家客户进入比价阶段…<br>下周建议：优先跟进入围的三家。</div>
        <div class="artifact-foot">已保存到你的文件夹</div>
      </div>
    </div>
    <!-- 下载双按钮 + meta 行：从今晨版本原样剪切至此（href/文案一字不动） -->
  </div>
</div>
```

配套 CSS（追加在既有样式区，命名贴旧页习惯）：
`.mock{background:var(--card);border:1px solid var(--hair-1);border-radius:12px;box-shadow:0 12px 40px rgba(12,60,40,.10);padding:18px;max-width:520px}`
`.bubble.user{background:var(--jade);color:#fff;border-radius:14px 14px 4px 14px;padding:10px 14px;display:inline-block}`
`.chip-step{background:var(--surface);color:var(--text-dim);border-radius:999px;padding:3px 10px;font-size:12px}`
`.artifact{border:1px solid var(--hair-2);border-radius:10px;margin-top:12px}`（name 条 surface 底、body 14px 正文、foot 12px text-faint）

- [ ] **Step 4: 移除旧正文区**——`#capabilities` 四卡、`#frontends` 六卡、旧 FAQ `<details>` 区、旧 stats/FAQ 的一切 CSS 类随用随清（无引用即删）。平台自动切换 `<script>` **保留**。

- [ ] **Step 5: 验收**

Run: `cd website && grep -c "0\.5\.1" index.html`（≥2：两直链）＋ `grep -cE "#scenes|#home\b|#wondering" index.html`（≥3）＋ `grep -ciE "id=\"(capabilities|frontends|faq)\"" index.html`（=0）＋ `open index.html` 肉眼过浅色 Hero。
Expected: 四项全过。

- [ ] **Step 6: Commit** `git commit -m "site(重设计): 浅底墨绿 token 反转 + Hero 对话 mock + 旧产品分类学区移除"`

---

### Task 2: 四幕场景 + 带它回家 + 你可能正在想 + 开发者条

**Files:**
- Modify: `website/index.html`

**Interfaces:**
- Consumes: Task 1 的 token/类名（`.mock/.chip-step/.artifact` 可复用于幕内小卡）。
- Produces: `<section id="scenes">`（四幕）、`<section id="home">`（CTA 横条）、`<section id="wondering">`（问答）、`.dev-strip`。

- [ ] **Step 1: 四幕区**（每幕=act 卡：标题/你说的/它做的/你拿到的/副例小字；②③ 幕内小卡可复用 `.artifact` 结构简化版）

四幕文案**逐字**取自 spec §3 表（①写作「把这份录音稿整理成一篇文章，语气别那么生硬」→ 一篇能直接发的文章（原稿要点一个没丢）；②办公「把这个月报销按部门汇总，标出超标的三笔」→ 一张汇总表 + 三笔超标清单；③陪伴「帮我把这段话翻成英文，语气正式一点」→ 角落小精灵直接给答案；④自动化「每晚十点，把明天的日程和待办整理给我」→ 每晚一份摘要（长活跑完小精灵来报信））。副例：改 PPT 汇报版 / 纪要→待办清单 / 划词即问 / 一句话交代跑一晚。

幕卡骨架（四份，标题+文案替换）：
```html
<section id="scenes" class="wrap">
  <h2>一天里，这些活都能交出去</h2>
  <div class="acts">
    <article class="act">
      <h3>写作：从一堆素材到能交的稿</h3>
      <p class="say">「把这份录音稿整理成一篇文章，语气别那么生硬」</p>
      <p class="does">通读素材 · 拎出要点 · 按你要的语气成稿</p>
      <p class="get">→ 一篇能直接发的文章（原稿要点一个没丢）</p>
      <p class="also">比如：把这 30 页 PPT 精简成 10 页汇报版</p>
    </article>
    <!-- ②③④ 同构 -->
  </div>
</section>
```

- [ ] **Step 2: 带它回家 CTA 横条**（整幅墨绿反白——页面唯一深色块；按钮=Hero 按钮的复制，同 href 双份）

```html
<section id="home">
  <div class="cta-band">
    <h2>把它带回你的电脑，今天就开始</h2>
    <!-- mac primary / win ghost 两按钮：href 与 Hero 逐字相同；ghost 在深底上改为透明白描边白字 -->
    <p class="cta-meta">免费开源 · macOS 与 Windows · 装好填个 Key 就能用</p>
  </div>
</section>
```

- [ ] **Step 3: 你可能正在想**（四条 details，文案逐字取 spec §4）+ **开发者顺手条**

```html
<section id="wondering" class="wrap">
  <h2>你可能正在想</h2>
  <details><summary>我的文件安全吗？</summary><p>都跑在你自己电脑上，文件不离开本机；你随时能看到它每一步在干什么。</p></details>
  <details><summary>要花多少钱？</summary><p>软件免费开源；它调用的大模型按用量计费（自己填 Key，用多少花多少）。</p></details>
  <details><summary>要会配置什么吗？</summary><p>下载、填一个模型 Key，就能开始；没有账号注册。</p></details>
  <details><summary>答错了怎么办？</summary><p>它给结论也给过程，你看得见每一步，不满意让它改。</p></details>
  <p class="dev-strip">写代码的也顺手：<span class="mono">npm i -g wudao-harness</span> · <a href="https://github.com/feiniaojin/wudao-harness-opensource" target="_blank" rel="noopener">GitHub</a></p>
</section>
```

- [ ] **Step 4: 响应式**——既有 media query 处追加：`@media (max-width: 720px){ .acts{grid-template-columns:1fr} .btns{flex-direction:column} .btn{width:100%} .mock{max-width:100%} }`

- [ ] **Step 5: 验收**

Run: `cd website && grep -ciE "特性|能力|形态|agent|harness 模型|provider|上下文" index.html`（正文标题位=0——注意 brand 名 `wudao-harness` 本身豁免，grep 时排除 `wudao-harness` 字样）＋ `grep -c "class=\"act\"" index.html`（=4）＋ `grep -c "details" index.html`（≥4）＋ `wc -l index.html`（≤600）＋ `open index.html` 全页肉眼。
Expected: 全过。

- [ ] **Step 6: Commit** `git commit -m "site(重设计): 四幕场景叙事 + 带它回家 CTA + 你可能正在想 + 开发者顺手条"`

---

### Task 3: 部署与线上验收

**Files:** 无代码改动（部署任务）。

- [ ] **Step 1: 本地终检** `open website/index.html`：浅色底/四幕/CTA 深绿横条/问答折叠/按钮链接 hover 状态/移动宽 375px（DevTools）单列。
- [ ] **Step 2: 部署** `scp -P <deploy-port> website/index.html root@<deploy-host>:/var/www/harness/index.html`（内部部署参数见团队记忆，不入库）
- [ ] **Step 3: 线上验收** `curl -s https://harness.wudaoxiezuo.com/ | grep -oE "今天，把不想干的活交出去|releases/download/v0.5.1/[A-Za-z0-9._-]+|npm i -g wudao-harness|class=\"act\""` → 四幕≥4、直链≥2、npm 命中、新标题命中。
- [ ] **Step 4: 通知用户浏览器验收**（推广前最后人眼把关）。
