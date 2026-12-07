# 墨线工艺升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** packages/web 全表面升到 Linear 级工艺（墨线语言：无阴影、色阶+发丝线分层），配色一个 hex 不动。

**Architecture:** 5 批交付——地基（令牌第二层+图标+全局态）→ 对话流+输入区 → 侧栏+顶栏 → 高级右栏 → 设置/向导/弹层。所有新 CSS 只消费 tokens.css 的 var()；每个任务带确定性测试（vitest，jsdom）；hover 态不可类断言，走批内截图对照。视觉真源：`.superpowers/brainstorm/93034-1787333937/content/full-app.html`（对话中整屏 mockup）；spec：`docs/superpowers/specs/2026-08-22-ui-craft-polish-design.md`（6ce0d7a）。

**Tech Stack:** React 18 + 自写 CSS（styles.css 单文件分区制）+ vitest + @testing-library/react。**零 npm 新依赖。**

## Global Constraints

- **配色冻结**：tokens.css 现有 hex 一律不改；唯一删除项是 `--shadow-1/--shadow-2`（rgba 投影，墨线律退役，经用户批准）
- 排版 5 档（唯一合法字号）：caption `11px mono /1.35 /400` · ui `12.5px /1.35 /400|500` · body `14px /1.55 /400` · title `16px /1.4 /600` · head `20px /1.3 /650`；字距 head/title `-0.2px`、caption mono `+0.4px`、其余 `0`
- 间距：`--sp-1..8 = 4/8/12/16/20/24/32`；styles.css 的 margin/padding/gap 字面量必须 4 的倍数（白名单 0/1px/-1px）
- 动效：`--dur-fast:120ms / --dur-med:180ms / --dur-slow:240ms`，缓动 `cubic-bezier(.2,.8,.2,1)`；全局尊重 `prefers-reduced-motion`
- 圆角四档：`--radius-sm:6px / --radius-md:8px / --radius-lg:12px / --radius-composer:14px`；旧 `--radius-pill/--radius-card/--radius-chip` 删除、引用一次改净、无别名层
- 墨线律：无 box-shadow、无 glow；分层只有 bg→surface→surface-2 色阶 + `--line` 发丝线
- 状态语言：hover=`surface→surface-2`/`line→line-2`；选中=`--accent-weak` 底+text-1；禁用=`opacity:.4`
- 图标：16px 网格、strokeWidth **1.5**（icons.tsx 现 1.75 要统一改）、currentColor、`aria-hidden` 由 base() 挂
- 焦点环：`:focus-visible` = 2px `--accent-weak` 外环 + 1px accent 描边 + 2px offset（全局规则一条）
- 不动：双栏结构、WS 协议、driver 逻辑、组件数据流、TUI 端、主题/模式切换入口位置
- 测试命令：`pnpm --filter @wudao-org/web exec vitest run <file>`；每任务后跑 touched 测试；每批后跑 `pnpm --filter @wudao-org/web test` + `pnpm -r build`（vitest 剥类型，tsc 必跑）
- git 律：只 `git add <触碰文件>`，绝不 `git add -A`

---

# Batch ① 地基

### Task 1: tokens.css 第二层令牌 + 旧圆角/阴影迁移净

**Files:**
- Modify: `packages/web/src/tokens.css`（全文 48 行）
- Modify: `packages/web/src/styles.css`（12 处 radius 引用、10 处 shadow 引用、字号/时长字面量随区迁移）
- Create: `packages/web/tests/inkline-tokens.test.ts`（纯文本断言套件；现有 tokens.test.ts 是 CSSOM/jsdom 套件（decl/mount/prop seam），风格不同不混写）

**Interfaces:**
- Produces（后续所有任务消费的 CSS 变量，名字精确）:
  `--fs-caption:11px; --fs-ui:12.5px; --fs-body:14px; --fs-title:16px; --fs-head:20px;`
  `--lh-caption:1.35; --lh-ui:1.35; --lh-body:1.55; --lh-title:1.4; --lh-head:1.3;`
  `--sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:20px; --sp-6:24px; --sp-8:32px;`
  `--dur-fast:120ms; --dur-med:180ms; --dur-slow:240ms; --ease:cubic-bezier(.2,.8,.2,1);`
  `--radius-sm:6px; --radius-md:8px; --radius-lg:12px; --radius-composer:14px;`
  `--mono:"SF Mono",Menlo,Consolas,monospace;`
  删除：`--radius-pill` `--radius-card` `--radius-chip` `--shadow-1` `--shadow-2`

- [ ] **Step 1: 写失败测试**（新建 `tests/inkline-tokens.test.ts`，全文如下）

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// tokens v2 — 墨线地基（spec §1.1-1.3/1.6）：字号五档/间距/动效/圆角四档齐备，
// 旧 pill|card|chip 圆角与 shadow 令牌退役。纯文本断言（CSSOM 断言在 tokens.test.ts）。
const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");

describe("inkline tokens v2", () => {
  it("has the 5-step type scale + line-heights", () => {
    for (const v of ["--fs-caption:11px", "--fs-ui:12.5px", "--fs-body:14px",
      "--fs-title:16px", "--fs-head:20px", "--lh-body:1.55"]) {
      expect(css).toContain(v);
    }
  });
  it("has the spacing grid, motion tokens, and 4 radii", () => {
    for (const v of ["--sp-1:4px", "--sp-8:32px", "--dur-fast:120ms", "--dur-med:180ms",
      "--dur-slow:240ms", "--ease:cubic-bezier(.2,.8,.2,1)",
      "--radius-sm:6px", "--radius-md:8px", "--radius-lg:12px", "--radius-composer:14px"]) {
      expect(css).toContain(v);
    }
  });
  it("retires the old radii + shadows (墨线律: 无阴影)", () => {
    expect(css).not.toMatch(/--radius-(pill|card|chip)/);
    expect(css).not.toMatch(/--shadow-[12]/);
  });
  it("leaves every existing color hex untouched (配色冻结)", () => {
    // 抓提交前快照比对在 Step 5；这里静态保证语义色都在
    for (const v of ["--accent: #0E9F6E", "--danger: #F87171", "--bg: #171716"]) {
      expect(css).toContain(v);
    }
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/inkline-tokens.test.ts`
Expected: FAIL — 新套件三处断言红（v2 变量不存在）

- [ ] **Step 3: 实现** —— tokens.css 顶部（`--overlay` 行之前）插入工艺层；删除 `--radius-card/--radius-pill/--radius-chip/--shadow-1/--shadow-2` 五行：

```css
  /* —— 墨线工艺层（2026-08-22 spec §1）—— 字号五档/行高 */
  --fs-caption:11px; --fs-ui:12.5px; --fs-body:14px; --fs-title:16px; --fs-head:20px;
  --lh-caption:1.35; --lh-ui:1.35; --lh-body:1.55; --lh-title:1.4; --lh-head:1.3;
  /* 间距网格 4px 基数；组件内 2-3 档、组件间 3-4 档、区块间 6-8 档 */
  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:20px; --sp-6:24px; --sp-8:32px;
  /* 动效三档 + 统一缓动（快出慢停）；prefers-reduced-motion 见 styles.css */
  --dur-fast:120ms; --dur-med:180ms; --dur-slow:240ms; --ease:cubic-bezier(.2,.8,.2,1);
  /* 圆角四档：工具感不是气泡感（旧 pill22/card12/chip8 退役） */
  --radius-sm:6px; --radius-md:8px; --radius-lg:12px; --radius-composer:14px;
  --mono:"SF Mono",Menlo,Consolas,monospace;
```

然后 styles.css 全文迁移：`var(--radius-pill)`/`var(--radius-card)`/`var(--radius-chip)` 按语义替换（芯片/列表行→`--radius-sm`；工具卡/菜单/代码块→`--radius-md`；弹层→`--radius-lg`；输入卡区→`--radius-composer`）；`box-shadow: var(--shadow-1|2)` **整行删除**（墨线：无阴影）。

- [ ] **Step 4: 跑测试确认过 + 全包测试回归**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/inkline-tokens.test.ts && pnpm --filter @wudao-org/web test`
Expected: 全绿（tokens-contrast.test.ts 不受影响——没动颜色）

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/tokens.css packages/web/src/styles.css packages/web/tests/inkline-tokens.test.ts
git commit -m "feat(web): 墨线地基 tokens v2 — 字阶/间距/动效/圆角四档，旧圆角与阴影退役"
```

### Task 2: 全局态语言 —— 焦点环 + 微动效 + reduced-motion

**Files:**
- Modify: `packages/web/src/styles.css`（第 1 分区「wudao ui」头部追加全局规则）
- Test: `packages/web/tests/tokens.test.ts`（追加）或新建 `tests/inkline-global.test.ts`

**Interfaces:**
- Produces: 全局 `:focus-visible` 规则、`@media (prefers-reduced-motion: reduce)` 全局降级、transition 基线 `transition: background-color var(--dur-fast) var(--ease), border-color var(--dur-fast) var(--ease), color var(--dur-fast) var(--ease), opacity var(--dur-fast) var(--ease)`

- [ ] **Step 1: 写失败测试**（新建 `tests/inkline-global.test.ts`）

```ts
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

// 墨线全局态（spec §1.3/1.4）：键盘焦点环一条规则全覆盖 + reduced-motion 降级。
describe("inkline global states", () => {
  it("has the one :focus-visible ring rule", () => {
    expect(css).toMatch(/:focus-visible\s*{[^}]*--accent-weak[^}]*outline[^}]*--accent/s);
  });
  it("reduces all motion when the user asks", () => {
    const m = css.match(/@media \(prefers-reduced-motion: reduce\)\s*{([\s\S]*?)\n}/);
    expect(m?.[1]).toMatch(/animation-duration:\s*\.01ms/);
    expect(m?.[1]).toMatch(/transition-duration:\s*\.01ms/);
  });
  it("uses token durations everywhere it transitions (no raw ms)", () => {
    const raws = [...css.matchAll(/transition:[^;]*\b(\d+)ms/g)].map((m) => m[1]);
    expect(raws).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/inkline-global.test.ts`
Expected: FAIL（规则不存在；styles.css 现无任何 transition）

- [ ] **Step 3: 实现** —— styles.css 分区 1 尾部追加：

```css
/* —— 墨线全局态（2026-08-22 spec §1.3/1.4）—— 键盘焦点环：唯一规则，全可交互元素 */
:focus-visible {
  outline: 1px solid var(--accent);
  outline-offset: 2px;
  box-shadow: 0 0 0 2px var(--accent-weak); /* 唯一合法 box-shadow：焦点环本身 */
}
/* 交互基线：颜色/透明度变化一律走 fast 档（背景类 hover 全局生效） */
button, .sb-i, .chip, .icobtn, .tb-ico, a {
  transition: background-color var(--dur-fast) var(--ease),
    border-color var(--dur-fast) var(--ease),
    color var(--dur-fast) var(--ease),
    opacity var(--dur-fast) var(--ease);
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: .01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: .01ms !important;
  }
}
```

- [ ] **Step 4: 跑测试确认过**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/inkline-global.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/styles.css packages/web/tests/inkline-global.test.ts
git commit -m "feat(web): 全局态语言 — focus-visible 焦点环 + 微动效基线 + reduced-motion"
```

### Task 3: icons.tsx 统一 1.5 描边 + 补缺图标 + 图标位替换

**Files:**
- Modify: `packages/web/src/components/icons.tsx`（base() strokeWidth 1.75→1.5；新增 6 个图标）
- Modify: `packages/web/src/components/App.tsx`（顶栏 `+`/`◐`/`⚙` → IconPlus/IconTheme/IconSettings）
- Modify: `packages/web/src/components/SessionSidebar.tsx`（⚙ 图标位）、`HistoryList.tsx`（✏ 图标位）、`DiffView.tsx`（✏）、`ModelPicker.tsx`（⌄ 图标位 → IconChevronDown）
- Test: `packages/web/tests/components.test.tsx`（追加图标渲染断言）

**Interfaces:**
- Produces: `IconSearch(props:{size?:number;className?:string})`、`IconArrowUp`、`IconSlash`、`IconShield`、`IconCheck`、`IconSpinner`（后四个 Task 7/8 消费）；既有 14 个导出签名不变
- 注意：**只替换图标位**；文案字符串里的 ⚠ 等是内容，保留（spec §1.5）

- [ ] **Step 1: 写失败测试**

```tsx
// components.test.tsx 追加 —— 图标位不再有裸 Unicode（spec §1.5）。
import { render } from "@testing-library/react";
import { IconSearch, IconArrowUp, IconSlash, IconShield, IconCheck, IconSpinner } from "../src/components/icons";

describe("inkline icons v2", () => {
  it("ships the 6 new glyphs at stroke 1.5", () => {
    for (const I of [IconSearch, IconArrowUp, IconSlash, IconShield, IconCheck, IconSpinner]) {
      const { container } = render(<I />);
      const svg = container.querySelector("svg")!;
      expect(svg.getAttribute("stroke-width")).toBe("1.5");
    }
  });
});
```

以及一个 grep 型断言（App.tsx 里 ◐/⚙ 全部是图标位、无文案用法，可整文件查；topbar 锚点在该文件 :1810 `className="topbar"`）：

```ts
it("App.tsx icon slots use SVG, not unicode glyphs (◐×8/⚙×5 are all icon positions)", () => {
  const src = readFileSync(new URL("../src/components/App.tsx", import.meta.url), "utf8");
  expect(src).not.toMatch(/[◐⚙]/);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/components.test.tsx`
Expected: FAIL（新图标未导出；顶栏仍是 ◐/⚙ 文本）

- [ ] **Step 3: 实现**

base() 一行改：`strokeWidth: 1.5,`。文件尾追加（同 base 惯例，路径手写 lucide 语系 24 viewBox）：

```tsx
export function IconSearch(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <circle cx="11" cy="11" r="7" />
      <path d="M16.5 16.5 21 21" />
    </svg>
  );
}
export function IconArrowUp(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
    </svg>
  );
}
export function IconSlash(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M5 19 19 5" />
      <circle cx="12" cy="12" r="9.5" />
    </svg>
  );
}
export function IconShield(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M12 2.5 4.5 5.5v6c0 4.5 3 7.5 7.5 9 4.5-1.5 7.5-4.5 7.5-9v-6z" />
    </svg>
  );
}
export function IconCheck(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M4.5 12.5 9.5 17.5 19.5 7" />
    </svg>
  );
}
export function IconSpinner(props: { size?: number; className?: string }): React.JSX.Element {
  return (
    <svg {...base(props)}>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  );
}
```

图标位替换（App.tsx 顶栏为例，其余文件同法）：`{"+"}`→`<IconPlus size={13} />`；`{"◐"}`→`<IconTheme size={14} />`；`{"⚙"}`→`<IconSettings size={14} />`；`⌄`→`<IconChevronDown size={12} />`；`✏`→`<IconFileText size={13} />`。按钮 aria-label 已有，保持。

- [ ] **Step 4: 跑测试确认过 + 快照级回归**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/components.test.tsx && pnpm --filter @wudao-org/web test`
Expected: 全绿（若有旧测试断言 ◐ 文本，更新其为 IconTheme 断言——图标替换是本任务语义）

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/icons.tsx packages/web/src/components/App.tsx packages/web/src/components/SessionSidebar.tsx packages/web/src/components/HistoryList.tsx packages/web/src/components/DiffView.tsx packages/web/src/components/ModelPicker.tsx packages/web/tests/components.test.tsx
git commit -m "feat(web): 图标系统统一 1.5 描边 + 6 新图标 + 全图标位去 Unicode"
```

### Task 4: 令牌符合性正则门（终局执法，写死在测试里）

**Files:**
- Create: `packages/web/tests/tokens-conformance.test.ts`

**Interfaces:**
- Consumes: Task 1 的变量名全集（硬编码在本测试 = 执法清单）
- Produces: 全仓 CSS/TSX 的静态门；Task 5-14 每一步都被它约束（违反即红）

- [ ] **Step 1: 写测试（它现在就该红在存量违规上）**

```ts
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.url.replace("file://", ""), "../../src");
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const cssFiles = [join(SRC, "styles.css")];
const codeFiles = walk(join(SRC, "components")).filter((p) => p.endsWith(".tsx"));

// 墨线执法门（spec §7.1）：禁裸 hex / 禁令牌外字号与时长 / 间距 4 倍数。
describe("tokens conformance gate", () => {
  it("no bare hex colors outside tokens.css/icons", () => {
    for (const f of [...cssFiles, ...codeFiles]) {
      const src = readFileSync(f, "utf8");
      const stripped = src.replace(/\/\*[\s\S]*?\*\//g, ""); // 注释里的示例色不算
      expect(stripped, f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }
  });
  const FONT_OK = new Set(["11px", "12.5px", "14px", "16px", "20px"]); // 五档
  it("styles.css font-size literals ∈ 五档 (var() 引用不受限)", () => {
    const css = readFileSync(cssFiles[0], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/font-size:\s*([\d.]+)px/g)) {
      expect(FONT_OK.has(m[1] + "px"), `font-size ${m[1]}px`).toBe(true);
    }
  });
  it("styles.css spacing literals are multiples of 4 (whitelist 0/1/-1)", () => {
    const css = readFileSync(cssFiles[0], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(/(?:margin|padding|gap)[^:;{}]*:\s*([^;}]+)/g)) {
      for (const v of m[1].matchAll(/(-?[\d.]+)px/g)) {
        const n = Math.abs(parseFloat(v[1]));
        expect(Number.isInteger(n) && (n % 4 === 0 || n <= 1), `${m[0]} @ ${v[0]}`).toBe(true);
      }
    }
  });
  it("transition durations only via var(--dur-*)", () => {
    const css = readFileSync(cssFiles[0], "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect([...css.matchAll(/(?:transition|animation)[^;]*\b(\d+)ms/g)].map((m) => m[0])).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试看存量违规清单**

Run: `pnpm --filter @wudao-org/web exec vitest run tests/tokens-conformance.test.ts`
Expected: FAIL —— 把每一处存量违规（裸 hex、非五档字号、非 4 倍数间距）**在本任务内清零**（这是地基批的「一次改净」：字号→五档最近档；间距→4 倍数最近值；hex→语义 token）。若某处确属例外（如 -webkit- 计算、细线 1px 已白名单），改测试白名单并在注释里写明理由。

- [ ] **Step 3: 全包回归绿**

Run: `pnpm --filter @wudao-org/web test && pnpm --filter @wudao-org/web exec tsc -p tsconfig.json --noEmit`
Expected: 全绿

- [ ] **Step 4: Commit**

```bash
git add packages/web/src/styles.css packages/web/src/components packages/web/tests/tokens-conformance.test.ts
git commit -m "feat(web): 令牌符合性正则门 — 存量违规一次清零（hex/字号/间距/时长）"
```

---

# Batch ② 对话流 + 输入区

### Task 5: 活动卡 —— 32px 折叠单行 + 时间线语言（两模式同构）

**Files:**
- Modify: `packages/web/src/components/SimpleActivityCard.tsx`（195 行，重排 DOM）
- Modify: `packages/web/src/styles.css`「tool cards」区（174-213 行）+「live area」区折叠行
- Test: `packages/web/tests/simple-mode.test.tsx`（追加结构断言）

**Interfaces:**
- Consumes: Task 1 `--fs-ui/--fs-caption/--sp-2/--radius-md`；Task 3 `IconCheck/IconSpinner/IconChevronDown`
- Produces: 活动卡 DOM 契约 `div.act > div.act-row[(status, verb, file, tail)] + div.act-body?`；status 三值 `ok|run|err`（data-status 属性驱动色，不改语义色 token）

- [ ] **Step 1: 写失败测试**（simple-mode.test.tsx 现有断言升级——该文件 :217 已钉旧类名 `.act .head`/`.act .body`，本任务将其一并改名）

```tsx
// simple-mode.test.tsx —— 墨线活动卡契约（spec §2）。夹具沿用该文件现有形状。
const toolEntry = { kind: "tool", name: "read_file", summary: "src/a.ts", resultPreview: "line1\nline2" } as const;

it("activity card collapsed = one row with data-status + verb + mono file + tail", () => {
  const c = mount(<SimpleActivityCard entry={toolEntry} />);
  const row = c.querySelector(".act .act-row") as HTMLButtonElement;
  expect(row.getAttribute("data-status")).toBeTruthy();
  expect(row.querySelector(".act-verb")).toBeTruthy();
  expect(row.querySelector(".act-file")).toBeTruthy(); // mono 文件名
  expect(c.querySelector(".act .act-body")).toBeNull();
});
it("expanding reveals the typed body under .act-body", async () => {
  const c = mount(<SimpleActivityCard entry={toolEntry} />);
  await act(async () => {
    (c.querySelector(".act .act-row") as HTMLButtonElement).click();
  });
  const body = c.querySelector(".act .act-body") as HTMLElement;
  expect(body.textContent).toContain("line1");
});
```

（`mount`/`act` 沿用该文件现有 import；:217 的旧断言 `.head`→`.act-row`、`.body`→`.act-body` 同步改。）

- [ ] **Step 2: 确认失败** — Run: `pnpm --filter @wudao-org/web exec vitest run tests/simple-mode.test.tsx` → FAIL

- [ ] **Step 3: 实现** —— SimpleActivityCard 已有 ActHead（status/verb/file/note/err + useState open），**类名重排不重写组件**：`className="head"`→`"act-row"`、状态符 span→`.act-st`、动词→`.act-verb`、文件→`.act-file`、右缘注记→`.act-tail`、chevron→`.act-chev`、展开体 `.body`→`.act-body`；`.act` 根元素在现有 `data-kind` 之外**新增** `data-status={ok|run|err}`（由现有 status 判定导出，别删 data-kind——它是工具语义信息）。结构对齐：

```tsx
<button type="button" className="act-row" data-status={statusKind} aria-expanded={open} onClick={onToggle}>
  <span className={`act-st st-${statusKind}`}>
    {statusKind === "ok" ? <IconCheck size={13} /> : statusKind === "run" ? <IconSpinner size={13} className="spin" /> : "✕"}
  </span>
  <span className="act-verb">{verb}</span>
  <span className="act-file">{file}</span>
  <span className="act-tail">{note}</span>
  <IconChevronDown size={12} className="act-chev" />
</button>
```

styles.css「tool cards」区整区重写：

```css
/* --- 墨线活动卡（spec §2）：32px 折叠行，时间线元素不是卡片堆 --- */
.act { border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); overflow: hidden; }
.act-row { display: flex; align-items: center; gap: var(--sp-2); height: 32px; padding: 0 calc(var(--sp-2) + 2px); border: 0; background: none; color: var(--text-2); font-size: var(--fs-ui); width: 100%; cursor: pointer; }
.act-row:hover { background: var(--surface-2); color: var(--text-1); }
.act-row[data-status="ok"] .act-st { color: var(--ok); }
.act-row[data-status="run"] .act-st { color: var(--accent); }
.act-row[data-status="err"] .act-st { color: var(--danger); }
.act-verb, .act-file, .act-tail { font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; }
.act-file { color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.act-tail { margin-left: auto; color: var(--text-3); flex: none; }
.act-chev { color: var(--text-3); flex: none; transition: transform var(--dur-fast) var(--ease); }
.act[data-open="true"] .act-chev { transform: rotate(180deg); }
.act-body { border-top: 1px solid var(--line); padding: var(--sp-2) var(--sp-3); font-family: var(--mono); font-size: var(--fs-caption); line-height: var(--lh-caption); color: var(--text-2); max-height: calc(8 * 1.65em); overflow-y: auto; }
.spin { animation: spin var(--dur-slow) linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
```

高级模式工具流里同类折叠行（styles.css「M72 §3 collapsed observation-tool runs」区）套同 `.act-row` 类（复用，不复制）。

- [ ] **Step 4: 过测 + 回归** — `pnpm --filter @wudao-org/web exec vitest run tests/simple-mode.test.tsx tests/flow-visual.test.tsx` → 全绿（flow-visual 若钉旧类名，按新契约更新——本任务语义）

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/SimpleActivityCard.tsx packages/web/src/styles.css packages/web/tests/simple-mode.test.tsx packages/web/tests/flow-visual.test.tsx
git commit -m "feat(web): 活动卡墨线化 — 32px 折叠行 + 状态符 + mono 文件名 + 展开动效"
```

### Task 6: 消息排版 —— 助手署名/徽标 + 行内 code 五件套 + 代码块 mono 头

**Files:**
- Modify: `packages/web/src/components/HistoryList.tsx:47-54`（`case "assistant"`——两模式共用 HistoryItem，改一处两边生效）
- Modify: `packages/web/src/markdown.tsx`（`Markdown` 增可选 `meta` prop 驱动代码块头部条；现签名只有 `{ source }`）
- Modify: `packages/web/src/styles.css`「conversation flow」区（102-173 行）+「markdown」区
- Create: `packages/web/tests/inkline-message.test.tsx`

**Interfaces:**
- Produces: 助手消息 DOM（HistoryItem assistant 分支）`.msg-a > .msg-sig[(.sig-glyph「悟」, .sig-name「悟道」)] + .msg-body`；`Markdown({ source, meta }: { source: string; meta?: { file?: string; line?: number } })`；代码块 `.pre > .pre-head[(.pre-file, .pre-ln)] + pre code`（meta 缺省不渲染头）

- [ ] **Step 1: 写失败测试**

```tsx
// inkline-message.test.tsx —— 消息排版契约（spec §2）。CSSOM 断言沿用 css-test-utils seam。
import { mount, decl, unmount } from "./css-test-utils.js";
import { HistoryItem } from "../src/components/HistoryList.js";
import { Markdown } from "../src/markdown.js";
import "../src/styles.css";

it("assistant message: 16px glyph badge + signature + 14px/1.55 body (HistoryItem)", () => {
  const c = mount(<HistoryItem entry={{ kind: "assistant", text: "两层根因。" }} />);
  expect(c.querySelector(".sig-glyph")?.textContent).toBe("悟");
  expect(c.querySelector(".sig-name")?.textContent).toBe("悟道");
  expect(decl(".msg-body", "font-size")).toBe("14px");
  expect(decl(".msg-a code", "background-color")).toContain("var(--surface-2)"); // 行内 code 五件套
});
it("code block renders the mono head when meta is provided", () => {
  const c = mount(<Markdown source={"```rs\nlet x = 1;\n```"} meta={{ file: "main.rs", line: 276 }} />);
  expect(c.querySelector(".pre-file")?.textContent).toBe("main.rs");
  const bare = mount(<Markdown source={"```rs\nlet x = 1;\n```"} />);
  expect(bare.querySelector(".pre-head")).toBeNull();
});
```

- [ ] **Step 2: 确认失败** — `pnpm --filter @wudao-org/web exec vitest run tests/inkline-message.test.tsx` → FAIL

- [ ] **Step 3: 实现** —— styles.css「conversation flow」+「markdown」区按 spec §2 重写（关键规则）：

```css
/* 助手消息：无气泡，徽标+署名+正文 */
.msg-sig { display: flex; align-items: center; gap: var(--sp-1); margin-bottom: var(--sp-1); font-size: var(--fs-ui); font-weight: 600; color: var(--text-2); }
.sig-glyph { width: 16px; height: 16px; border-radius: 5px; background: var(--surface-2); color: var(--accent); display: inline-flex; align-items: center; justify-content: center; font-size: var(--fs-caption); font-weight: 700; }
.msg-body { font-size: var(--fs-body); line-height: var(--lh-body); color: var(--text-1); }
/* 行内 code 五件套 */
.ic { background: var(--surface-2); border: 1px solid var(--line); border-radius: 5px; padding: 1px 5px; font-family: var(--mono); font-size: calc(var(--fs-body) - 2px); color: var(--tok-str); }
/* 代码块：mono 头 + 8px 卡 */
.pre { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; }
.pre-head { display: flex; justify-content: space-between; padding: var(--sp-1) var(--sp-3); font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); border-bottom: 1px solid var(--line); }
.pre code { display: block; padding: var(--sp-2) var(--sp-3); font-family: var(--mono); font-size: calc(var(--fs-body) - 2px); line-height: 1.6; color: var(--text-1); }
/* 用户气泡：14/14/4/14 圆角 + 78% */
.msg-u { align-self: flex-end; max-width: 78%; background: var(--accent); color: var(--accent-ink); font-size: var(--fs-body); line-height: var(--lh-body); padding: 10px 14px; border-radius: 14px 14px 4px 14px; }
```

（用户气泡 padding 10px/14px 是 2px 偏移例外——圆角半径的一半，注释写明；如门报警，进 Task 4 白名单。）

HistoryList.tsx:47-54 `case "assistant"` 改为（`.msg-ai/.who` 退役）：

```tsx
case "assistant":
  // 墨线 §2: 无气泡 — 16px 悟徽标 + 署名 + 14/1.55 正文。
  return (
    <div className="msg-a">
      <div className="msg-sig">
        <span className="sig-glyph">悟</span>
        <span className="sig-name">悟道</span>
      </div>
      <div className="msg-body">
        <Markdown source={entry.text} />
      </div>
    </div>
  );
```

markdown.tsx：`<pre>` 包一层 `.pre`，`meta` prop 存在且含 file 时渲染 `.pre-head`（缺省不渲染头）。行内 code 不加新类——现有 inline `<code>` 选择器（styles.css L150 区）直接改规则体到五件套即可，`.msg-a code` 断言走它。

- [ ] **Step 4: 过测 + 回归** — vitest 该文件 + `tests/markdown-diff.test.ts` 全绿

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/styles.css packages/web/src/markdown.tsx packages/web/src/components/HistoryList.tsx packages/web/tests/inkline-message.test.tsx
git commit -m "feat(web): 消息排版墨线化 — 署名徽标/行内code五件套/代码块mono头"
```

### Task 7: 输入卡重构 —— 14px 工具圆角 + 工具行内嵌 + 芯片语言 + 28px 发送钮

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`、`packages/web/src/components/SimpleComposer.tsx`（119 行）
- Modify: `packages/web/src/components/ContextMeter.tsx`（20px 环 → 12px 环 + mono 数字）
- Modify: `packages/web/src/styles.css`「input area」区（377-470 行）
- Test: `packages/web/tests/composer-visual.test.tsx`（升级断言）

**Interfaces:**
- Consumes: Task 1 全部；Task 3 `IconArrowUp/IconShield/IconSlash`
- Produces: 输入卡 DOM `.composer > .composer-ta + .composer-tools[(.chip…, .composer-right[(.ctx, .send)])]`；ContextMeter props 契约不变（`{ ctx }: { ctx: DriverStatus["ctxTokens"] }`），渲染为 `.ctx` 行内元素

- [ ] **Step 1: 写失败测试**（composer-visual.test.tsx 升级）

```tsx
it("composer card: radius-composer + tools row inside (no external rows)", () => {
  const css = readFileSync(...styles.css);
  expect(css).toMatch(/\.composer\s*{[^}]*var\(--radius-composer\)/s);
  expect(css).toMatch(/\.composer-tools/s);
});
it("send button 28px square-round, disabled .4 when empty", () => {
  const { container } = render(<SimpleComposer {...props} value="" />);
  expect(container.querySelector(".send")?.classList.contains("off")).toBe(true);
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现** —— styles.css「input area」区重写：

```css
.composer { width: calc(var(--content-max) + 32px); margin: 0 auto; background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--radius-composer); padding: var(--sp-1) var(--sp-1) var(--sp-1) calc(var(--sp-2) + 6px); }
.composer-ta { font-size: var(--fs-body); line-height: var(--lh-body); color: var(--text-1); padding: var(--sp-2) 0 var(--sp-1); background: none; border: 0; outline: 0; resize: none; width: 100%; }
.composer-ta::placeholder { color: var(--text-3); }
.composer-tools { display: flex; align-items: center; gap: var(--sp-1); }
.composer-right { margin-left: auto; display: flex; align-items: center; gap: var(--sp-2); }
.chip { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 calc(var(--sp-2) + 1px); border-radius: var(--radius-sm); font-size: calc(var(--fs-ui) - 1px); color: var(--text-2); background: var(--bg); border: 1px solid var(--line); }
.chip:hover { border-color: var(--line-2); color: var(--text-1); }
.chip.on { background: var(--accent-weak); border-color: color-mix(in srgb, var(--accent) 28%, transparent); color: var(--text-1); }
.ctx { display: inline-flex; align-items: center; gap: 5px; font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); }
.send { width: 28px; height: 28px; border-radius: var(--radius-sm); background: var(--accent); color: var(--accent-ink); display: inline-flex; align-items: center; justify-content: center; border: 0; }
.send.off { opacity: .4; pointer-events: none; }
```

SimpleComposer/InputBox 的 JSX 对齐该 DOM（现有工具行逻辑/权限芯片交互/排队芯片不动，只换壳）；ContextMeter 改为 `▲N.Nk` 行内 `.ctx`（12px SVG 环或 mono 百分比，props 契约不变，既有测试改渲染断言）。

- [ ] **Step 4: 过测 + 回归** — composer 两测试 + shield-selector + input-machine 全绿

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/InputBox.tsx packages/web/src/components/SimpleComposer.tsx packages/web/src/components/ContextMeter.tsx packages/web/src/styles.css packages/web/tests/composer-visual.test.tsx packages/web/tests/composer-tips.test.tsx
git commit -m "feat(web): 输入卡墨线化 — 14px 工具圆角/工具行内嵌/芯片语言/28px 发送钮"
```

**Batch ② 完成门:** `pnpm --filter @wudao-org/web test` 全绿 + 桌面 dev 打开截图对照 mockup 对话区（记录到批工作区）。

---

# Batch ③ 侧栏 + 顶栏

### Task 8: 侧栏信息架构 —— 新对话第一公民 + 紧凑搜索 + 条目三态 + 模型行

**Files:**
- Modify: `packages/web/src/components/SessionSidebar.tsx`、`packages/web/src/components/HistoryList.tsx`
- Modify: `packages/web/src/styles.css` 侧栏区
- Test: `packages/web/tests/m72-history-collapse.test.tsx`（升级）+ `tests/components.test.tsx`

**Interfaces:**
- Consumes: Task 3 `IconPlus/IconSearch/IconChevronDown`；Task 1 字阶
- Produces: 侧栏 DOM `.sb > .sb-new(button) + .sb-search(div) + .sb-list[(.sb-g, .sb-i.on?)…] + .sb-f > .sb-model`；条目选中 = `.on`（accent-weak + 左缘 2px accent 条，纯 CSS）

- [ ] **Step 1: 写失败测试**

```tsx
it("sidebar: new-chat is the first 28px citizen button with IconPlus", () => {
  const { container } = render(<SessionSidebar {...props} />);
  expect(container.querySelector(".sb-new svg")).toBeTruthy();
});
it("session item selected state carries .on (accent-weak + left bar via CSS)", () => {
  const { container } = render(<HistoryList {...props} activeId={first.id} />);
  expect(container.querySelector(".sb-i.on")).toBeTruthy();
});
it("date group header is 11px mono (css pin)", () => {
  const css = readFileSync(...);
  expect(css).toMatch(/\.sb-g\s*{[^}]*var\(--fs-caption\)[^}]*var\(--mono\)/s);
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现**

```css
.sb-new { display: flex; align-items: center; gap: var(--sp-1); width: 100%; height: 28px; padding: 0 var(--sp-2); border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface); color: var(--text-2); font-size: var(--fs-ui); }
.sb-new:hover { border-color: var(--line-2); color: var(--text-1); background: var(--surface-2); }
.sb-search { display: flex; align-items: center; gap: var(--sp-1); height: 26px; padding: 0 var(--sp-2); border: 1px solid transparent; border-radius: var(--radius-sm); color: var(--text-3); font-size: calc(var(--fs-ui) - .5px); }
.sb-search:hover { background: var(--surface); border-color: var(--line); }
.sb-g { font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); padding: calc(var(--sp-2) + 2px) var(--sp-2) var(--sp-1); }
.sb-i { display: flex; align-items: center; height: 28px; padding: 0 var(--sp-2); border-radius: var(--radius-sm); font-size: var(--fs-ui); color: var(--text-2); white-space: nowrap; overflow: hidden; }
.sb-i:hover { background: var(--surface); color: var(--text-1); }
.sb-i.on { background: var(--accent-weak); color: var(--text-1); box-shadow: inset 2px 0 0 var(--accent); } /* 左缘条=inset，不违反无阴影律（非投影） */
.sb-model { display: flex; align-items: center; gap: var(--sp-1); height: 26px; padding: 0 var(--sp-2); border-radius: var(--radius-sm); font-size: var(--fs-ui); color: var(--text-2); }
.sb-model:hover { background: var(--surface); color: var(--text-1); }
```

组件 JSX 对齐（搜索框缩为 26px 行；「新对话」按钮逻辑沿用现有 new-chat 回调与确认弹层——数据流不动）。

- [ ] **Step 4: 过测 + 回归** → 全绿

- [ ] **Step 5: Commit** — `git add <上述文件>` + `git commit -m "feat(web): 侧栏信息架构墨线化 — 新对话第一公民/紧凑搜索/条目三态/模型行"`

### Task 9: 顶栏 —— 会话名 + 运行态 mono 徽标 + 图标钮（两模式）

**Files:**
- Modify: `packages/web/src/components/App.tsx`（topbar 区，1795-1850 行附近）+ `packages/web/src/components/SimpleMode.tsx`（简洁模式顶栏接线）
- Modify: `packages/web/src/styles.css` topbar 区（38-80 行）
- Test: `packages/web/tests/shell-visual.test.tsx`（升级）

**Interfaces:**
- Consumes: `DriverStatus`/ctxInfo（StatusBar 同源 props，App 已持有）；Task 3 图标
- Produces: `.tb > .tb-name + .tb-run[(·tools, ·ctx)] + .tb-ico[(3 icobtn)]`；`.tb-run` 信号缺失整段省略（StatusBar 惯例）

- [ ] **Step 1: 写失败测试**

```tsx
it("topbar shows session name + mono run badge (tools/ctx) when status present", () => {
  const { container } = render(<App {...propsWithStatus} />);
  expect(container.querySelector(".tb-name")?.textContent).toBeTruthy();
  expect(container.querySelector(".tb-run")).toBeTruthy();
});
it("run badge omits entirely when no status (StatusBar 惯例)", () => {
  const { container } = render(<App {...propsWithoutStatus} />);
  expect(container.querySelector(".tb-run")).toBeNull();
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现**

```css
.tb { height: 34px; display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-3) 0 calc(var(--sp-4) + 84px); border-bottom: 1px solid var(--line); }
/* 桌面壳 84px 红绿灯 inset 沿用现有 shell-gated 规则，不重造 */
.tb-name { font-size: var(--fs-ui); color: var(--text-1); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tb-run { display: inline-flex; align-items: center; gap: 5px; font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); }
.tb-ico { margin-left: auto; display: flex; gap: 2px; }
.tb-ico .icobtn { width: 26px; height: 26px; border-radius: var(--radius-sm); display: inline-flex; align-items: center; justify-content: center; color: var(--text-3); background: none; border: 0; }
.tb-ico .icobtn:hover { background: var(--surface); color: var(--text-1); }
```

App.tsx topbar JSX：`<span className="tb-name">{sessionTitle}</span>` + `<span className="tb-run">{toolsCount !== undefined ? `✓ ${toolsCount} tools · ${ctxK} ctx` : null}</span>`（数据从现有 status 快照取；`data-tauri-drag-region` 与 onMouseDown 拖拽/双击逻辑**原样保留**——拖拽修复 9d80c91 的语义不许动）。SimpleMode 顶栏同构接线。

- [ ] **Step 4: 过测 + 回归**（含 tauri-invoke 测试 + new-chat 测试——确认拖拽/清空逻辑没被动）→ 全绿

- [ ] **Step 5: Commit** — `feat(web): 顶栏墨线化 — 会话名+运行态徽标+图标钮（拖拽语义不动）`

**Batch ③ 完成门:** 全包测试绿 + 截图对照 mockup 侧栏/顶栏区。

---

# Batch ④ 高级右栏

### Task 10: 工具流时间线 + 面板头计数 + 状态线收编

**Files:**
- Modify: `packages/web/src/components/LiveArea.tsx`、`packages/web/src/components/StatusBar.tsx`（收编为面板底缘）
- Modify: `packages/web/src/styles.css`「live area」「statusline」区（235-285 行）
- Test: `packages/web/tests/flow-visual.test.tsx`（升级）

**Interfaces:**
- Consumes: Task 5 `.act-row` 行契约（复用类，不复制）
- Produces: `.panel > .panel-head[(.panel-title, .panel-count)] + .panel-list(.act…列表) + .statusline(28px 并入底部)`；StatusBar props 契约不变（App 传法不动），只换容器位置与皮肤

- [ ] **Step 1: 写失败测试**

```tsx
it("tool panel: head carries title + mono count; rows share .act-row", () => {
  const { container } = render(<LiveArea {...events} />);
  expect(container.querySelector(".panel-count")?.textContent).toMatch(/\d+ events/);
  expect(container.querySelectorAll(".act-row").length).toBe(events.length);
});
it("statusline lives at panel bottom (28px, mono caption)", () => {
  const css = readFileSync(...);
  expect(css).toMatch(/\.statusline\s*{[^}]*var\(--fs-caption\)[^}]*var\(--mono\)/s);
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现** —— LiveArea 列表容器从「卡片堆」改「发丝线分隔的时间线」：外层 `.panel`（border-left 发丝线沿用 340px 双栏），行复用 Task 5 `.act/.act-row`，行间 `border-bottom: 1px solid var(--line)`（.panel-list 直接子元素规则）。面板头：

```css
.panel-head { display: flex; align-items: center; justify-content: space-between; height: 34px; padding: 0 var(--sp-3); border-bottom: 1px solid var(--line); }
.panel-title { font-size: var(--fs-ui); font-weight: 500; color: var(--text-1); }
.panel-count { font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); }
.panel-list { overflow-y: auto; }
.panel-list > * + * { border-top: 1px solid var(--line); }
```

StatusBar 移入面板底部（styles.css statusline 区改皮肤：28px、`--fs-caption` mono、`color: var(--text-3)`，段分隔符沿用 `SEGMENT_SEP`；去 surface 底色——墨线下它就是面板的底缘行）。

- [ ] **Step 4: 过测 + 回归** → 全绿

- [ ] **Step 5: Commit** — `feat(web): 工具流时间线化 — 面板头计数/发丝线列表/状态线收编面板底`

### Task 11: 任务板 + 文件树/预览过堂

**Files:**
- Modify: `packages/web/src/components/TodoBoard.tsx`（20 行壳）、`packages/web/src/components/FileTree.tsx`、`packages/web/src/components/FileViewer.tsx`
- Modify: `packages/web/src/styles.css`「todo board」「file tree/viewer」区
- Test: `packages/web/tests/file-tree.test.tsx`、`tests/file-viewer.test.tsx`（升级断言）

**Interfaces:**
- Consumes: Task 1；Task 3 `IconCheck/IconClose`
- Produces: `.todo > .todo-bar(2px accent 进度线) + .todo-item[(.todo-box[.done], span)]`；树行 `.ft-row[(.ft-indent*, icon, span)][.on?]`；预览头 `.fv-head[(.fv-file, .fv-close)]`

- [ ] **Step 1: 写失败测试**

```tsx
it("todo: 2px accent progress bar on top + 16px square checkbox", () => {
  const { container } = render(<TodoBoard {...items} />);
  expect(container.querySelector(".todo-bar")).toBeTruthy();
  expect(container.querySelector(".todo-box")).toBeTruthy();
});
it("file tree row 24px, active file carries .on", () => {
  const { container } = render(<FileTree {...props} activeId="a" />);
  expect(container.querySelector(".ft-row.on")).toBeTruthy();
});
it("viewer head: mono filename + IconClose button", () => {
  const { container } = render(<FileViewer {...props} />);
  expect(container.querySelector(".fv-close svg")).toBeTruthy();
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现**

```css
.todo-bar { height: 2px; background: var(--accent); transition: width var(--dur-med) var(--ease); }
.todo-box { width: 16px; height: 16px; border-radius: 4px; border: 1px solid var(--line-2); display: inline-flex; align-items: center; justify-content: center; color: var(--accent); background: none; }
.todo-box.done { background: var(--accent-weak); border-color: color-mix(in srgb, var(--accent) 28%, transparent); }
.ft-row { display: flex; align-items: center; gap: var(--sp-1); height: 24px; font-size: var(--fs-ui); color: var(--text-2); border-radius: var(--radius-sm); padding-right: var(--sp-2); }
.ft-row:hover { background: var(--surface); color: var(--text-1); }
.ft-row.on { background: var(--accent-weak); color: var(--text-1); }
.ft-row .indent { width: var(--sp-3); flex: none; }
.fv-head { display: flex; align-items: center; gap: var(--sp-2); height: 34px; padding: 0 var(--sp-2) 0 var(--sp-3); border-bottom: 1px solid var(--line); }
.fv-file { font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-2); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fv-close { margin-left: auto; width: 26px; height: 26px; border-radius: var(--radius-sm); display: inline-flex; align-items: center; justify-content: center; color: var(--text-3); background: none; border: 0; }
.fv-close:hover { background: var(--surface); color: var(--text-1); }
```

（既有勾选/展开/预览逻辑与回调不动。）

- [ ] **Step 4: 过测 + 回归** → 全绿

- [ ] **Step 5: Commit** — `feat(web): 任务板/文件树/预览墨线化 — 进度线/16px勾选框/24px树行/预览头`

**Batch ④ 完成门:** 全包测试绿 + 截图对照 mockup 右栏（时间线密度参考）。

---

# Batch ⑤ 设置 / 向导 / 弹层

### Task 12: 设置页 —— 左导航 + 表单控件统一

**Files:**
- Modify: `packages/web/src/components/SettingsPage.tsx`（506 行：布局分区改左导航+右表单）
- Modify: `packages/web/src/styles.css` settings 区
- Test: `packages/web/tests/settings-page.test.tsx`（升级）+ `tests/settings-tabpanel-a11y.test.tsx`（回归）

**Interfaces:**
- Consumes: Task 1 字阶/控件高 28px；`.sb-i.on` 选中语言（导航复用侧栏条目类）
- Produces: `.set > .set-nav(.sb-i 复用) + .set-body > .set-sec[(h3.set-title, 控件组)]`；`.ctl`（28px 控件基类：input/select/button 统一）

- [ ] **Step 1: 写失败测试**

```tsx
it("settings: left nav reuses sidebar item language (.sb-i)", () => {
  const { container } = render(<SettingsPage {...props} />);
  expect(container.querySelector(".set-nav .sb-i.on")).toBeTruthy();
});
it("form controls share the .ctl 28px base (css pin)", () => {
  const css = readFileSync(...);
  expect(css).toMatch(/\.ctl\s*{[^}]*height:\s*28px[^}]*var\(--radius-sm\)/s);
  expect(css).toMatch(/\.set-title\s*{[^}]*var\(--fs-title\)[^}]*600/s);
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现** —— SettingsPage 骨架改为左导航（现有 tab 机制与 a11y tabpanel 语义不动，只换视觉容器）+ 右表单列；节标题 16px/600、节间距 `--sp-8`；三选芯片（主题/主色）复用 Task 7 `.chip.on` 语言并加选中 2px accent 边（`.chip.pick.on { border-color: var(--accent); }`）：

```css
.set { display: flex; height: 100%; }
.set-nav { width: 180px; border-right: 1px solid var(--line); padding: var(--sp-2); }
.set-body { flex: 1; overflow-y: auto; padding: var(--sp-6) var(--sp-8); }
.set-sec + .set-sec { margin-top: var(--sp-8); }
.set-title { font-size: var(--fs-title); font-weight: 600; line-height: var(--lh-title); letter-spacing: -0.2px; color: var(--text-1); margin: 0 0 var(--sp-3); }
.ctl { height: 28px; padding: 0 var(--sp-2); border: 1px solid var(--line); border-radius: var(--radius-sm); background: var(--surface); color: var(--text-1); font-size: var(--fs-ui); }
.ctl:hover { border-color: var(--line-2); }
.chip.pick.on { border-color: var(--accent); }
```

- [ ] **Step 4: 过测 + 回归**（settings 两个测试文件全绿）→ Done

- [ ] **Step 5: Commit** — `feat(web): 设置页墨线化 — 左导航/28px控件基类/节排版/三选芯片选中边`

### Task 13: 向导 —— 进度线 + mono 步号

**Files:**
- Modify: `packages/web/src/components/Wizard.tsx`（497 行）
- Modify: `packages/web/src/styles.css` wizard/scrim 区
- Test: `packages/web/tests/wizard.test.tsx`（升级）

**Interfaces:**
- Consumes: Task 1；弹层进出动效类（Task 14 同款 `--dur-med` fade+scale——本任务先内联，Task 14 统一抽公共）
- Produces: `.wiz > .wiz-bar(2px accent) + .wiz-head[(.wiz-step mono `01/04`, .wiz-title)] + .wiz-body`

- [ ] **Step 1: 写失败测试**

```tsx
it("wizard: 2px accent progress line + mono step counter", () => {
  const { container } = render(<Wizard {...props} step={1} total={4} />);
  expect(container.querySelector(".wiz-bar")).toBeTruthy();
  expect(container.querySelector(".wiz-step")?.textContent).toBe("01/04");
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现**

```css
.wiz { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-lg); overflow: hidden; animation: pop var(--dur-med) var(--ease); }
@keyframes pop { from { opacity: 0; transform: scale(.98); } to { opacity: 1; transform: scale(1); } }
.wiz-bar { height: 2px; background: var(--accent); transition: width var(--dur-med) var(--ease); }
.wiz-head { display: flex; align-items: baseline; gap: var(--sp-2); padding: var(--sp-3) var(--sp-4); border-bottom: 1px solid var(--line); }
.wiz-step { font-family: var(--mono); font-size: var(--fs-caption); letter-spacing: .4px; color: var(--text-3); }
.wiz-title { font-size: var(--fs-title); font-weight: 600; color: var(--text-1); }
```

（Wizard 状态机/表单逻辑不动；scrim 沿用 `--overlay`。）

- [ ] **Step 4: 过测 + 回归** → 全绿

- [ ] **Step 5: Commit** — `feat(web): 向导墨线化 — accent进度线/mono步号/弹入动效`

### Task 14: 弹层家族统一 —— scrim/居中卡/进出场/菜单

**Files:**
- Modify: `packages/web/src/components/PermissionModal.tsx`、`ContextMenu.tsx`、`ResumePicker.tsx`、`AskUserCards.tsx`、`ModelPicker.tsx`
- Modify: `packages/web/src/styles.css`「banners / modals」「picker lists」区（286-376 行）
- Test: `packages/web/tests/context-menu.test.tsx`、`tests/session-picker.test.tsx`（升级）

**Interfaces:**
- Consumes: Task 13 `pop` keyframes（提升为通用 `.pop-in` 类，Wizard 一并改用）
- Produces: 弹层四件套公共类 `.scrim`（overlay 全屏）+ `.modal-card`（surface+hairline+radius-lg+pop-in）+ `.menu`（surface-2+radius-md+26px 条目）+ `.menu-kbd`（右对齐 mono caption）

- [ ] **Step 1: 写失败测试**

```tsx
it("context menu: surface-2 pop, 26px items, mono kbd hints right-aligned", () => {
  const { container } = render(<ContextMenu {...props} items={[{ label: "复制", kbd: "⌘C" }]} />);
  expect(container.querySelector(".menu")).toBeTruthy();
  expect(container.querySelector(".menu-kbd")?.textContent).toBe("⌘C");
  const css = readFileSync(...);
  expect(css).toMatch(/\.menu\s*{[^}]*var\(--surface-2\)[^}]*var\(--radius-md\)/s);
});
it("modal family shares .modal-card (scrim + hairline + radius-lg + pop-in)", () => {
  const { container } = render(<PermissionModal {...props} />);
  expect(container.querySelector(".scrim .modal-card")).toBeTruthy();
});
```

- [ ] **Step 2: 确认失败** → FAIL

- [ ] **Step 3: 实现**

```css
.pop-in { animation: pop var(--dur-med) var(--ease); }
.scrim { position: fixed; inset: 0; background: var(--overlay); display: flex; align-items: center; justify-content: center; animation: fade var(--dur-med) var(--ease); }
@keyframes fade { from { opacity: 0; } }
.modal-card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-lg); max-width: 480px; width: calc(100% - var(--sp-8)); overflow: hidden; }
.menu { background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-md); padding: var(--sp-1); min-width: 180px; }
.menu-item { display: flex; align-items: center; height: 26px; padding: 0 var(--sp-2); border-radius: var(--radius-sm); font-size: var(--fs-ui); color: var(--text-2); }
.menu-item:hover { background: var(--surface); color: var(--text-1); }
.menu-kbd { margin-left: auto; font-family: var(--mono); font-size: var(--fs-caption); color: var(--text-3); }
```

五个组件 JSX 换公共类（交互/键盘导航/a11y 逻辑一律不动）。

- [ ] **Step 4: 过测 + 回归** → 全绿

- [ ] **Step 5: Commit** — `feat(web): 弹层家族统一 — scrim/居中卡/pop-in/菜单26px条目+mono快捷键`

### Task 15: 终门 —— 三态断言升级 + 截图对照 + 桌面重打包

**Files:**
- Modify: `packages/web/tests/`（受影响组件测试补 selected/disabled 类名断言）
- 无产品码（本任务是门，不是功能）

**Interfaces:**
- Consumes: 全部前序任务

- [ ] **Step 1: 三态断言补齐** —— 对 `.sb-i`（default/.on）、`.chip`（default/.on）、`.send`（default/.off）、`.todo-box`（default/.done）、`.act-row`（ok/run/err）各补一条类名断言（分散在对应测试文件，写法同各 Task 的 Step 1 风格）
- [ ] **Step 2: 全量门** — `pnpm --filter @wudao-org/web test && pnpm --filter @wudao-org/web exec tsc -p tsconfig.json --noEmit && pnpm -r build`
  Expected: 全绿（vitest 剥类型，tsc 必须单独过）
- [ ] **Step 3: 桌面截图对照** — `pnpm desktop:build` 后装到 /Applications，`screencapture` 截图（空态 + 对话中 + 高级模式 + 设置），与 `.superpowers/brainstorm/93034-1787333937/content/full-app.html` 并排评审，偏差记录到批工作区
- [ ] **Step 4: evals 触碰检查** — 本计划只动 packages/web 与其测试，不触 eval 字节钉 seam；若终门发现任何 eval 引用 web 细节（grep `packages/evals` 中 `packages/web`），复跑 `pnpm --filter @wudao-org/evals test`
- [ ] **Step 5: Commit + 汇报** — `git add <触碰文件>` + `git commit -m "test(web): 墨线终门 — 三态断言补齐/截图对照/tsc+全量绿"`

---

## Self-Review 记录

1. **Spec 覆盖**：§1.1-1.7→T1/T2/T3/T4；§2→T5/T6/T7；§3→T8；§4→T9；§5→T10/T11；§6→T12/T13/T14；§7→T4（正则门）+T15（三态/截图/回归门）；§8 批次=本计划五批标题；§9 边界=Global Constraints。无缺口。（备注：§0 审计缺陷#1「空态 hero」spec 各节未立要求——EmptyHero 现状沿用，不在本计划范围；如需过堂另立小任务。）
2. **占位符**：无 TBD/TODO；每步有真代码或精确 CSS 值。
3. **命名一致性**：`.act-row/.act-st/.act-verb/.act-file/.act-tail/.act-chev/.act-body/.msg-a/.msg-sig/.sig-glyph/.sig-name/.msg-body/.chip.on/.send.off/.sb-i.on/.tb-run/.panel-count/.todo-box/.ctl/.menu-kbd` 前后引用一致；icons 六新名与 T5/T7/T8/T11 引用一致；tokens 变量名 T1 产出=T4 执法清单一致。
4. **代码核对修正**（写计划时逐项对过源码，非凭记忆）：①tokens.test.ts 实为 CSSOM/jsdom 套件 → T1 新断言落新文件 inkline-tokens.test.ts；②不存在 AssistantMessage 组件 → 助手消息改落在 HistoryList.tsx:47-54 `case "assistant"`（HistoryItem 两模式共用，一处改两边生效）；③`Markdown` 现签名仅 `{ source }` → T6 明确扩为 `{ source, meta? }`；④SimpleActivityCard 实为 `{ entry }` 单 prop + useState open → T5 测试用真夹具 `{ kind:"tool", name:"read_file", summary, resultPreview }` + click 交互，并同步升级 simple-mode.test.tsx:217 旧类名断言；⑤ContextMeter 实为 `{ ctx: DriverStatus["ctxTokens"] }`；⑥全部引用的测试文件名（simple-mode/m72-history-collapse/settings-page/file-tree/file-viewer/wizard/context-menu/session-picker/composer-visual/composer-tips/input-machine/shield-selector/tauri-invoke/new-chat/markdown-diff/shell-visual/flow-visual/components）经 ls 核实存在；⑦App.tsx topbar 锚点核实于 :1810。
5. **已知张力（留给审查）**：①用户气泡 padding 10px/14px 非 4 倍数——圆角半径一半的排版惯例，进白名单（T6 注释）。②`.sb-i.on` 的 inset box-shadow 是「左缘条」非投影，与墨线「无投影」精神一致但字面用了 box-shadow——已在注释声明。③pop keyframes 在 T13 定义、T14 提升 `.pop-in`——T14 会改 Wizard 引用（跨任务接口已写明）。
