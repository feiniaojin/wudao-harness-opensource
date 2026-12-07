# 高级模式：代码高亮扩展 + 预览窗可编辑 — 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 高级模式双轨——① 会话/工具卡/Diff 全面关键字高亮（SQL/HTML/CSS 三族新词法 + 点击打开文件 chip）；② 预览窗可编辑（fileWrite op 链 + 零依赖 overlay 编辑器）。

**Architecture:** 轨 1 纯前端：highlight.ts 增三族专用 tokenizer + `languageFromPath`，DiffView/HistoryList 接共享 `TokenSpans` 渲染器，路径 chip 经 App 的 openTab seam。轨 2 additive op 链：protocol `fileWrite(path, content, base)`（CAS 乐观锁）→ server 可选 driver 方法 → agent-driver `fileWriteContent`（读侧守卫全量 + 同目录 tmp+rename 原子写）→ FileViewer 编辑门控 + CodeEditor overlay。

**Tech Stack:** TypeScript/ESM strict、React 18、vitest（jsdom 组件测试）、零新依赖。

**Spec:** `docs/superpowers/specs/2026-08-27-advanced-highlight-editable-preview-design.md`（main@b3f5162，已批 + 自审修订）。本计划的「spec §N」均指它。

## Global Constraints

- **零新依赖**——不引 CodeMirror/Monaco/highlight.js；高亮复用既有五个 token 类（`tok-key/tok-str/tok-com/tok-num/tok-fn`），不加新 CSS 色类（spec §2/§6）。
- **样式全走 token/既有变量，无新 hex 字面量**——CSS 注释里也不能出现 `#`（hex 门扫描注释；spec §5 CSS 门行）。
- **fileWrite 是 additive wire**：不改任何既有 op 的请求序列化（前缀缓存红线不涉及——数据面板 op 不碰模型历史）。
- **用户手编不走模型权限门**（spec §1 裁定 1）；server/driver 侧读侧守卫全量适用：`resolveWorkspacePath` 逃逸 → 敏感门（`.git/.ssh` 段、`.env/credentials` 前缀 basename，**拒绝在存在性检查之前**）→ `content` >1MB 拒 → CAS 比对 → 原子写（spec §3）。
- **driver 方法可选**（`fileWrite?`）：缺席即降级（编辑按钮隐藏），同 `recentWorkspaces?` 先例（spec §1 裁定 5）。
- **fileWrite 不 vault**：CAS `base` 使重放只会收敛成 conflict 回复（对用户编辑是噪音）——`isRetryableMutation`（web）与 `isVaultedMutation`（server）都**不加 case**（走 default:false），但 protocol.test.ts 的 action 枚举测试必须把新 op 计入并更新计数注释。
- **简洁模式不做 viewer/chip**（spec §1 裁定 3）：SimpleMode 不传 `onOpenFile`，不渲染编辑入口。
- **文件变更探测照常注入**（spec §1 裁定 4）：viewer 编辑的 notice 不抑制。
- 测试 vitest、TDD（先失败后通过）；每任务一个 commit，`git add` 只列显式路径（禁 `git add -A`）；git 一律 `git -C <绝对路径>`（shell cwd 会重置）。
- shell 注意：zsh 下 `echo ===X===` 会触发 `=cmd` 展开——测试/脚本里的分界标记用 `---X---` 形式。
- 全量测试只在用户明示或发版仪式时跑；任务内跑聚焦测试（Task 9 给出聚焦清单）。

---

### Task 1: highlight.ts — SQL/HTML/CSS 三族词法 + clike 增补 + languageFromPath

**Files:**
- Modify: `packages/web/src/highlight.ts`
- Test: `packages/web/tests/markdown-diff.test.ts`（追加两个 describe）

**Interfaces:**
- Consumes: 既有 `Token`、`WORD`/`NUMBER`/`CALL` 正则、`classify`、`LANGS`、`LANG_FAMILY`。
- Produces: `export function languageFromPath(path: string): string | undefined`；`highlightLine(line, lang)` 的 lang 取值集扩大（`sql/psql/mysql、htm/html/xml/svg/vue、css/scss/less、php/m/mm/hpp/cc/hh` 全部路由成功）。Task 2/7/8 消费 `languageFromPath`。

**背景（实现者需要知道的）：** 现结构是「LANG_FAMILY: ext/语言名 → family → LANGS[family]: LangSpec → classify 单遍扫描」。三族新词法与通用 LangSpec 形状不合（HTML 无关键词、CSS 行位置敏感、SQL 大小写不敏感 + `''` 转义 + 行内块注释），所以**三个族各写一个专用 tokenizer 函数**，`highlightLine` 里按 family 分派；通用路径（clike/shell/python + JSON 兜底）零改动——既有测试不动即回归保护。

- [ ] **Step 1: 写失败测试**

在 `packages/web/tests/markdown-diff.test.ts` 追加（放在既有 `describe("highlighter (zero-dep)")` 之后；同时在文件头 import 行加 `languageFromPath`）：

```ts
import { highlightLine, languageFromPath } from "../src/highlight.js";

describe("highlighter: SQL / HTML / CSS families (高亮 spec §2)", () => {
  it("SQL: keywords case-insensitive; -- and /* */ comments; '' escape strings; ident( → fn", () => {
    const toks = highlightLine("SELECT name FROM users WHERE id = count(1)", "sql");
    expect(toks.find((t) => t.cls === "tok-key")?.text).toBe("SELECT");
    expect(toks.find((t) => t.text === "FROM")?.cls).toBe("tok-key");
    expect(toks.find((t) => t.text === "count")?.cls).toBe("tok-fn");
    expect(toks.find((t) => t.text === "1")?.cls).toBe("tok-num");
    expect(highlightLine("x = 1 -- trailing note", "sql").at(-1)).toEqual({ text: "-- trailing note", cls: "tok-com" });
    expect(highlightLine("/* one line */ SELECT 1", "sql").find((t) => t.cls === "tok-com")?.text).toBe("/* one line */");
    expect(highlightLine("/* unterminated runs to EOL", "sql").find((t) => t.cls === "tok-com")?.text).toBe("/* unterminated runs to EOL");
    expect(highlightLine("s = 'it''s'", "sql").find((t) => t.cls === "tok-str")?.text).toBe("'it''s'");
  });

  it("HTML/XML: tag names key, attribute names fn, quoted values str, comments, entities num", () => {
    const toks = highlightLine('<div class="box">a &amp; b</div>', "html");
    expect(toks.find((t) => t.text === "<div")?.cls).toBe("tok-key");
    expect(toks.find((t) => t.text === "class")?.cls).toBe("tok-fn");
    expect(toks.find((t) => t.text === '"box"')?.cls).toBe("tok-str");
    expect(toks.find((t) => t.text === "&amp;")?.cls).toBe("tok-num");
    expect(toks.find((t) => t.text === "</div>")?.cls).toBe("tok-key");
    expect(highlightLine("<!-- note -->", "html").at(-1)).toEqual({ text: "<!-- note -->", cls: "tok-com" });
  });

  it("CSS/SCSS: selector key, property fn, values/hex/$var num, comments, @directive key", () => {
    const toks = highlightLine(".sel { color: #fff; }", "css");
    expect(toks.find((t) => t.text === ".sel ")?.cls).toBe("tok-key");
    expect(toks.find((t) => t.text === "color")?.cls).toBe("tok-fn");
    expect(toks.find((t) => t.text === "#fff")?.cls).toBe("tok-num");
    expect(highlightLine("margin: 12px auto;", "css").find((t) => t.text === "margin")?.cls).toBe("tok-fn");
    expect(highlightLine("margin: 12px auto;", "css").find((t) => t.text === "12")?.cls).toBe("tok-num");
    expect(highlightLine("$primary: red;", "scss").find((t) => t.text === "$primary")?.cls).toBe("tok-num");
    expect(highlightLine("/* note */", "css").at(-1)).toEqual({ text: "/* note */", cls: "tok-com" });
    expect(highlightLine("@media (max-width: 600px) {", "css").find((t) => t.cls === "tok-key")?.text).toBe("@media ");
  });

  it("languageFromPath: lowercase final extension; dotfile/无扩展名/trailing dot → undefined", () => {
    expect(languageFromPath("src/db/USERS.SQL")).toBe("sql");
    expect(languageFromPath("a.vue")).toBe("vue");
    expect(languageFromPath(".gitignore")).toBeUndefined();
    expect(languageFromPath("dir/")).toBeUndefined();
    expect(languageFromPath("a.")).toBeUndefined();
    expect(languageFromPath("noext")).toBeUndefined();
  });

  it("clike 增补: php/m/mm/hpp/cc/hh 路由到 clike 家族", () => {
    expect(highlightLine("NSString *s = nil;", "m").find((t) => t.text === "nil")?.cls).toBe("tok-key");
    expect(highlightLine("echo $x;", "php").find((t) => t.cls !== undefined)).toBeUndefined();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/markdown-diff.test.ts --run`
Expected: FAIL——`languageFromPath is not a function` / sql、html、css 未路由（token 无 cls）。

- [ ] **Step 3: 实现**

`packages/web/src/highlight.ts`：

(a) `LANG_FAMILY` 类型放宽并增补（保持既有条目不动）：

```ts
type Family = keyof typeof LANGS | "sql" | "html" | "css";

const LANG_FAMILY: Record<string, Family | undefined> = {
  // …既有全部条目原样保留…
  // 高亮 spec §2 —— 三族新映射 + clike 增补：
  sql: "sql", psql: "sql", mysql: "sql",
  htm: "html", html: "html", xml: "html", svg: "html", vue: "html",
  css: "css", scss: "css", less: "css",
  php: "clike", m: "clike", mm: "clike", hpp: "clike", cc: "clike", hh: "clike",
};
```

(b) `highlightLine` 分派（替换现函数体）：

```ts
export function highlightLine(line: string, lang: string | undefined): Token[] {
  const family = lang !== undefined ? LANG_FAMILY[lang.toLowerCase()] : undefined;
  // 高亮 spec §2: 三族专用 tokenizer（形状不合通用 LangSpec——HTML 无关键词、
  // CSS 行位置敏感、SQL 大小写不敏感 + '' 转义 + 行内块注释）。
  if (family === "html") return tokenizeHtml(line);
  if (family === "css") return tokenizeCss(line);
  if (family === "sql") return tokenizeSql(line);
  const spec = family === undefined ? undefined : LANGS[family];
  if (spec === undefined) {
    // JSON and unknown languages: strings + numbers only (# lines in yaml
    // already route to the shell family above).
    return classify(line, { lineComment: [], keywords: [] });
  }
  return classify(line, spec);
}

/** 路径派生语言：小写末段扩展名（无/点开头/尾点 → undefined）。
 *  LANG_FAMILY 同一张表既吃围栏语言名也吃扩展名——一处派生两处用。 */
export function languageFromPath(path: string): string | undefined {
  const base = path.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return undefined;
  return base.slice(dot + 1).toLowerCase();
}
```

(c) 三个专用 tokenizer（追加在 `classify` 之后；顶部注释块同步一句「SQL/HTML/CSS 三族为专用单行 tokenizer」）：

```ts
// ---- 高亮 spec §2: 三族专用单行 tokenizer（同 per-line 合同：跨行结构近似）----

const SQL_KEYWORDS = [
  "select", "from", "where", "join", "left", "right", "inner", "outer", "full",
  "cross", "on", "group", "order", "by", "having", "limit", "offset", "insert",
  "into", "values", "update", "set", "delete", "create", "table", "index",
  "view", "drop", "alter", "add", "column", "primary", "foreign", "key",
  "references", "unique", "null", "not", "default", "as", "and", "or", "in",
  "between", "like", "is", "exists", "case", "when", "then", "else", "end",
  "union", "all", "distinct", "asc", "desc", "with", "returning", "conflict",
  "do", "nothing",
];

function tokenizeSql(line: string): Token[] {
  if (line === "") return [];
  const out: Token[] = [];
  let plain = "";
  const flush = (): void => {
    if (plain !== "") { out.push({ text: plain }); plain = ""; }
  };
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    if (rest.startsWith("--")) { flush(); out.push({ text: rest, cls: "tok-com" }); break; }
    if (rest.startsWith("/*")) {
      const close = rest.indexOf("*/", 2);
      const end = close === -1 ? rest.length : close + 2;
      flush(); out.push({ text: rest.slice(0, end), cls: "tok-com" }); i += end; continue;
    }
    const ch = rest[0] ?? "";
    if (ch === "'") {
      let j = 1;
      while (j < rest.length) {
        if (rest[j] === "'") {
          if (rest[j + 1] === "'") { j += 2; continue; } // '' 转义
          j += 1; break;
        }
        j += 1;
      }
      const end = Math.min(j, rest.length);
      flush(); out.push({ text: rest.slice(0, end), cls: "tok-str" }); i += end; continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = NUMBER.exec(rest);
      if (m !== null) { flush(); out.push({ text: m[0], cls: "tok-num" }); i += m[0].length; continue; }
    }
    if (/[A-Za-z_]/.test(ch)) {
      const w = WORD.exec(rest)?.[0];
      if (w !== undefined) {
        if (SQL_KEYWORDS.includes(w.toLowerCase())) { flush(); out.push({ text: w, cls: "tok-key" }); }
        else if (CALL.test(rest) && CALL.exec(rest)?.[1] === w) { flush(); out.push({ text: w, cls: "tok-fn" }); }
        else plain += w;
        i += w.length; continue;
      }
    }
    plain += ch; i += 1;
  }
  flush();
  return out;
}

function tokenizeHtml(line: string): Token[] {
  if (line === "") return [];
  const out: Token[] = [];
  let plain = "";
  let inTag = false;
  const flush = (): void => {
    if (plain !== "") { out.push({ text: plain }); plain = ""; }
  };
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    if (!inTag && rest.startsWith("<!--")) {
      const close = rest.indexOf("-->", 4);
      const end = close === -1 ? rest.length : close + 3;
      flush(); out.push({ text: rest.slice(0, end), cls: "tok-com" }); i += end; continue;
    }
    if (!inTag && (rest[0] ?? "") === "<") {
      inTag = true;
      const m = /^<\/?[A-Za-z][\w:.-]*/.exec(rest);
      if (m !== null) { flush(); out.push({ text: m[0], cls: "tok-key" }); i += m[0].length; continue; }
      flush(); out.push({ text: "<", cls: "tok-key" }); i += 1; continue;
    }
    if (inTag) {
      const ch = rest[0] ?? "";
      if (ch === ">") { inTag = false; flush(); out.push({ text: ">", cls: "tok-key" }); i += 1; continue; }
      if (ch === "\"" || ch === "'") {
        let j = 1;
        while (j < rest.length && rest[j] !== ch) j += 1;
        const end = Math.min(j + 1, rest.length);
        flush(); out.push({ text: rest.slice(0, end), cls: "tok-str" }); i += end; continue;
      }
      if (/[A-Za-z_]/.test(ch)) {
        const w = /^[A-Za-z_][\w:.-]*/.exec(rest)?.[0];
        if (w !== undefined) { flush(); out.push({ text: w, cls: "tok-fn" }); i += w.length; continue; }
      }
      plain += ch; i += 1; continue;
    }
    if ((rest[0] ?? "") === "&") {
      const m = /^&[A-Za-z][A-Za-z\d]{0,10};/.exec(rest) ?? /^&#\d{1,7};/.exec(rest);
      if (m !== null) { flush(); out.push({ text: m[0], cls: "tok-num" }); i += m[0].length; continue; }
    }
    plain += rest[0] ?? ""; i += 1;
  }
  if (plain !== "") out.push({ text: plain });
  return out;
}

// CSS 行位置启发（per-line）：第一个 { 之前的整段是选择器/指令（tok-key）；
// 其后及无 brace 行按「属性: 值」扫描——属性 tok-fn，值内字符串/数字/hex/$var
// 着色。跨行选择器近似为纯文本（合同内）。
function tokenizeCss(line: string): Token[] {
  if (line === "") return [];
  const out: Token[] = [];
  let i = 0;
  while (i < line.length) {
    const rest = line.slice(i);
    if (rest.startsWith("/*")) {
      const close = rest.indexOf("*/", 2);
      const end = close === -1 ? rest.length : close + 2;
      out.push({ text: rest.slice(0, end), cls: "tok-com" }); i += end; continue;
    }
    const brace = rest.indexOf("{");
    if (brace > -1) {
      const head = rest.slice(0, brace);
      if (head === "") {
        // 行首即 brace（上一行的选择器续接）——无 head 段。
      } else if (head.trim() === "") {
        out.push({ text: head }); // 纯空白 head 不着色
      } else {
        out.push({ text: head, cls: "tok-key" }); // 选择器 / @directive 整段
      }
      out.push({ text: "{" }); i += brace + 1; continue;
    }
    out.push(...cssPropValue(rest));
    i = line.length;
  }
  return out;
}

function cssPropValue(run: string): Token[] {
  const out: Token[] = [];
  const head = /^(\s*)([-\w]+)(\s*:)/.exec(run);
  let i = 0;
  if (head !== null) {
    out.push({ text: head[1] ?? "" });
    out.push({ text: head[2] ?? "", cls: "tok-fn" });
    out.push({ text: head[3] ?? "" });
    i = head[0]?.length ?? 0;
  }
  const v = run.slice(i);
  let j = 0;
  let plain = "";
  const flush = (): void => {
    if (plain !== "") { out.push({ text: plain }); plain = ""; }
  };
  while (j < v.length) {
    const rest = v.slice(j);
    const ch = rest[0] ?? "";
    if (ch === "\"" || ch === "'") {
      let k = 1;
      while (k < rest.length && rest[k] !== ch) k += 1;
      const end = Math.min(k + 1, rest.length);
      flush(); out.push({ text: rest.slice(0, end), cls: "tok-str" }); j += end; continue;
    }
    if (/[0-9]/.test(ch)) {
      const m = NUMBER.exec(rest);
      if (m !== null) { flush(); out.push({ text: m[0], cls: "tok-num" }); j += m[0].length; continue; }
    }
    if (ch === "#" || ch === "$" || ch === "@") {
      const m = /^[$@]?[-\w]+/.exec(rest.slice(1));
      if (m !== null) { flush(); out.push({ text: ch + m[0], cls: "tok-num" }); j += 1 + m[0].length; continue; }
    }
    plain += ch; j += 1;
  }
  flush();
  return out;
}
```

注意 `tokenizeCss` 的选择器分支写法：上面三元链有笔误风险，实现时直接写清楚——`head.trim() === ""`（纯空白）→ `[{ text: head }]`（无 cls）；否则 `head === ""` → `[]`；否则 `[{ text: head, cls: "tok-key" }]`。测试 `@media (max-width: 600px) {` 断言 key token 文本是 `"@media "`——即 head 段整体（含尾空白）为 key。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/markdown-diff.test.ts --run`
Expected: PASS（既有 describe 全绿 = 通用路径零回归）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/highlight.ts packages/web/tests/markdown-diff.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): highlight 三族词法 SQL/HTML/CSS + languageFromPath（高亮 spec §2）"
```

---

### Task 2: 共享 TokenSpans + DiffView 行着色 + path chip + 围栏 DOM 钉

**Files:**
- Create: `packages/web/src/components/Tokens.tsx`
- Modify: `packages/web/src/components/DiffView.tsx`、`packages/web/src/components/FileViewer.tsx`（本地 Tokens 换用共享件）
- Test: `packages/web/tests/diff-view-highlight.test.tsx`（新建）

**Interfaces:**
- Consumes: Task 1 的 `languageFromPath`；既有 `highlightLine`。
- Produces: `export function TokenSpans({ text, lang }: { text: string; lang: string | undefined }): React.JSX.Element | null`（Task 3/7 消费）；`DiffView` 新可选 prop `onOpenFile?(path: string): void`（Task 3 消费）。

- [ ] **Step 1: 写失败测试**

`packages/web/tests/diff-view-highlight.test.tsx`（mount 惯例照抄 `file-viewer.test.tsx`：`@vitest-environment jsdom` + `act`/`createRoot` + `IS_REACT_ACT_ENVIRONMENT`）：

```tsx
// @vitest-environment jsdom
// 高亮 spec §2 落点 1/3 —— DiffView 行级 token 着色（词级 wchg 外层与 token
// 内层并存）+ path chip（回调缺席退化纯文本）；围栏代码块 DOM 钉（防回归）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { DiffView } from "../src/components/DiffView.js";
import { Markdown } from "../src/markdown.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  document.body.replaceChildren();
});

const OLD = "const a = 1;\nrest\n";
const NEW = "let a = 2;\nrest\n";

describe("DiffView token 着色 + chip（高亮 spec §2 落点 1）", () => {
  it(".ts 路径：del/add/ctx 行出现 tok span；wchg 与 token 并存", () => {
    const c = mount(<DiffView path="src/a.ts" oldString={OLD} newString={NEW} />);
    expect(c.querySelector(".add .tok-key")?.textContent).toBe("let");
    expect(c.querySelector(".del .tok-key")?.textContent).toBe("const");
    expect(c.querySelector(".del .wchg")).not.toBeNull(); // 词级标注仍在
    expect(c.querySelectorAll(".ctx").length).toBeGreaterThan(0);
  });

  it("语言由路径推导：.sql diff 的关键字着色", () => {
    const c = mount(<DiffView path="db/q.sql" oldString="select 1\n" newString="SELECT 2\n" />);
    expect(c.querySelector(".add .tok-key")?.textContent).toBe("SELECT");
  });

  it("onOpenFile 存在：path 头是 chip 按钮，点击回调带路径", () => {
    const spy = vi.fn();
    const c = mount(<DiffView path="src/a.ts" oldString={OLD} newString={NEW} onOpenFile={spy} />);
    const chip = c.querySelector(".diff .path button.fv-chip");
    expect(chip?.textContent).toBe("src/a.ts");
    act(() => { (chip as HTMLButtonElement).click(); });
    expect(spy).toHaveBeenCalledWith("src/a.ts");
  });

  it("onOpenFile 缺席：无按钮，纯文本路径（简洁模式退化）", () => {
    const c = mount(<DiffView path="src/a.ts" oldString={OLD} newString={NEW} />);
    expect(c.querySelector(".diff .path button")).toBeNull();
    expect(c.querySelector(".diff .path")?.textContent).toContain("src/a.ts");
  });
});

describe("会话围栏代码块 DOM 钉（高亮 spec §2 落点 3）", () => {
  it("sql 围栏渲染出 tok-key span（0.3.16 已有着色的防回归钉）", () => {
    const c = mount(<Markdown source={"```sql\nSELECT 1 FROM t;\n```"} />);
    expect(c.querySelector(".pre .tok-key")?.textContent).toBe("SELECT");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/diff-view-highlight.test.tsx --run`
Expected: FAIL——`Cannot find module '../src/components/Tokens.js'`。

- [ ] **Step 3: 实现**

(a) 新建 `packages/web/src/components/Tokens.tsx`：

```tsx
// 高亮 spec §2 —— 三个展示代码的面（viewer 源码行 / diff 行 / 工具卡参数行）
// 共用的 token 渲染器：cls 缺席渲染纯文本、有 cls 一个 span，markup 处处一致。
import React from "react";
import { highlightLine } from "../highlight.js";

export function TokenSpans({ text, lang }: { text: string; lang: string | undefined }): React.JSX.Element | null {
  return (
    <>
      {highlightLine(text, lang).map((t, k) =>
        t.cls === undefined ? t.text : <span key={k} className={t.cls}>{t.text}</span>,
      )}
    </>
  );
}
```

(b) `DiffView.tsx`：import 区加 `languageFromPath`（from `"../highlight.js"`）与 `TokenSpans`；`Spans` 加 `lang` 参数（wchg 外层、token 内层）；`DiffView` props 加 `onOpenFile?`；行渲染接 `TokenSpans`：

```tsx
function Spans({ spans, lang }: { spans: readonly WordSpan[]; lang: string | undefined }): React.JSX.Element {
  return (
    <>
      {spans.map((s, k) =>
        s.changed ? (
          <span key={k} className="wchg">
            <TokenSpans text={s.text} lang={lang} />
          </span>
        ) : (
          <TokenSpans key={k} text={s.text} lang={lang} />
        ),
      )}
    </>
  );
}

export function DiffView({ path, oldString, newString, onOpenFile }: {
  path: string;
  oldString: string;
  newString: string;
  onOpenFile?(path: string): void;
}): React.JSX.Element {
  const rows = collapseContext(computeDiff(oldString, newString));
  const pairs = wordPairs(rows);
  const lang = languageFromPath(path);
  return (
    <div className="diff">
      <div className="path">
        <IconFileText size={13} />{" "}
        {onOpenFile !== undefined ? (
          <button type="button" className="fv-chip" title={path} onClick={() => onOpenFile(path)}>
            {path}
          </button>
        ) : (
          path
        )}
      </div>
      {rows.map((l, i) =>
        l.kind === "gap" ? (
          <div key={i} className="ctx">{`  ⋯ ${l.count} unchanged lines ⋯`}</div>
        ) : l.kind === "del" ? (
          <div key={i} className="del">
            {`- `}
            {pairs.has(i) ? <Spans spans={pairs.get(i)?.old ?? []} lang={lang} /> : <TokenSpans text={l.text} lang={lang} />}
          </div>
        ) : l.kind === "add" ? (
          <div key={i} className="add">
            {`+ `}
            {pairs.has(i - 1) ? <Spans spans={pairs.get(i - 1)?.new ?? []} lang={lang} /> : <TokenSpans text={l.text} lang={lang} />}
          </div>
        ) : (
          <div key={i} className="ctx">{`  `}<TokenSpans text={l.text} lang={lang} /></div>
        ),
      )}
    </div>
  );
}
```

(c) `styles.css`：追加 `.fv-chip`（放在既有 `.diff` 规则附近，约 :526 后）：

```css
/* 高亮 spec §2 落点 4: the click-to-open path chip (edit heads + write_file
   cards; absent callback degrades to plain text — no button rendered). */
.fv-chip {
  border: none;
  background: transparent;
  padding: 0;
  font: inherit;
  color: var(--accent);
  cursor: pointer;
  text-decoration: underline dotted;
}
.fv-chip:hover { color: var(--text-1); }
```

(d) `FileViewer.tsx`：删本地 `Tokens`（:51-61），import `TokenSpans`，调用点 `<Tokens line={ln} language={r.language} />` 改 `<TokenSpans text={ln} lang={r.language} />`（语言源切换到 `languageFromPath` 留 Task 8）。

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/diff-view-highlight.test.tsx tests/file-viewer.test.tsx tests/markdown-diff.test.ts --run`
Expected: PASS（file-viewer 全绿 = Tokens 换用无回归）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/components/Tokens.tsx packages/web/src/components/DiffView.tsx packages/web/src/components/FileViewer.tsx packages/web/src/styles.css packages/web/tests/diff-view-highlight.test.tsx
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): DiffView 行级高亮 + path chip + 共享 TokenSpans（高亮 spec §2 落点 1/3）"
```

---

### Task 3: HistoryList — run_command 参数行着色 + write_file/read_file chip + App 接线

**Files:**
- Modify: `packages/web/src/components/HistoryList.tsx`、`packages/web/src/components/App.tsx`
- Test: `packages/web/tests/history-tool-chips.test.tsx`（新建）

**Interfaces:**
- Consumes: Task 2 的 `TokenSpans` 与 `DiffView` 的 `onOpenFile?`。
- Produces: `export const TOOL_ARG_LANG: Readonly<Record<string, string>>`（`{ run_command: "shell" }`）；`HistoryList` 新可选 prop `onOpenFile?(path: string): void`（App 消费）。

**背景：** `summarizeToolCall`（`packages/cli/src/log.ts`）对 run_command 的 summary 是命令文本、对 write_file/read_file/edit 是路径——常量按工具名分流即可。HistoryList 是 `React.memo`：App 侧回调必须引用稳定（latest-ref 惯例，照抄同文件 `dropTabRef` 先例），否则每次流式帧重建全列表。

- [ ] **Step 1: 写失败测试**

`packages/web/tests/history-tool-chips.test.tsx`（mount 惯例同 Task 2）：

```tsx
// @vitest-environment jsdom
// 高亮 spec §2 落点 2/4 —— 工具卡参数行着色（TOOL_ARG_LANG 命中）+ 路径 chip
// （write_file/read_file 卡 + edit 条目头；回调缺席退化纯文本）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HistoryList, TOOL_ARG_LANG } from "../src/components/HistoryList.js";
import type { HistoryEntry } from "../src/protocol.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  document.body.replaceChildren();
});

const HISTORY: readonly HistoryEntry[] = [
  { kind: "tool", name: "run_command", summary: "grep -rn foo src/" },
  { kind: "tool", name: "write_file", summary: "src/a.ts" },
  { kind: "edit", path: "src/b.ts", oldString: "x", newString: "y" },
];

describe("TOOL_ARG_LANG 常量", () => {
  it("run_command → shell；不含路径型工具（裸路径着色是噪音）", () => {
    expect(TOOL_ARG_LANG["run_command"]).toBe("shell");
    expect(TOOL_ARG_LANG["write_file"]).toBeUndefined();
    expect(TOOL_ARG_LANG["read_file"]).toBeUndefined();
  });
});

describe("工具卡参数行 + chip（高亮 spec §2 落点 2/4）", () => {
  it("run_command 参数行 shell 着色（tok span 出现在 .args 内）", () => {
    const c = mount(<HistoryList history={HISTORY} />);
    expect(c.querySelector(".toolcard .args .tok-key")?.textContent).toBe("grep");
  });

  it("write_file summary 是 chip：点击回调路径；onOpenFile 缺席退化纯文本", () => {
    const spy = vi.fn();
    const c = mount(<HistoryList history={HISTORY} onOpenFile={spy} />);
    const chip = c.querySelectorAll(".toolcard .args .fv-chip")[0] ?? null;
    expect(chip?.textContent).toBe("src/a.ts");
    act(() => { (chip as HTMLButtonElement).click(); });
    expect(spy).toHaveBeenCalledWith("src/a.ts");
    const c2 = mount(<HistoryList history={HISTORY} />);
    expect(c2.querySelector(".toolcard .args .fv-chip")).toBeNull();
    expect(c2.querySelector(".toolcard .args")?.textContent).toContain("src/a.ts");
  });

  it("edit 条目：diff path 头的 chip 点击回调；缺席时无按钮", () => {
    const spy = vi.fn();
    const c = mount(<HistoryList history={HISTORY} onOpenFile={spy} />);
    const chip = c.querySelector(".diff .path .fv-chip");
    act(() => { (chip as HTMLButtonElement).click(); });
    expect(spy).toHaveBeenCalledWith("src/b.ts");
    const c2 = mount(<HistoryList history={HISTORY} />);
    expect(c2.querySelector(".diff .path button")).toBeNull();
  });
});
```

注：`HistoryEntry` 的 tool/edit 变体字段名以 `packages/web/src/protocol.ts` 为准（tool: `kind/name/summary/isError?/resultPreview?/durationMs?`；edit: `kind/path/oldString/newString`）。若 edit 条目还有必填字段（如 `written?`），按类型补齐。

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/history-tool-chips.test.tsx --run`
Expected: FAIL——`TOOL_ARG_LANG` 未导出 / `.args .tok-key` 不存在。

- [ ] **Step 3: 实现**

(a) `HistoryList.tsx`：import 加 `TokenSpans`；组件区顶部（`COLLAPSIBLE_TOOLS` 附近）加：

```ts
/** 高亮 spec §2 落点 2: the tool-card arg lines that ARE code, keyed by tool
 *  name (today: run_command's summary is the command text). Anything absent
 *  renders plain — a bare path colored per-word is noise. */
export const TOOL_ARG_LANG: Readonly<Record<string, string>> = { run_command: "shell" };

/** 高亮 spec §2 落点 4: the tools whose summary IS a workspace path — the
 *  head renders it as a chip opening the file (advanced mode only; the
 *  callback threads down from the App's tab seam, absent → plain text). */
const CHIP_TOOLS: ReadonlySet<string> = new Set(["write_file", "read_file"]);
```

(b) `HistoryList` 组件签名与透传（`React.memo` 函数加一个可选 prop；`HistoryItem` 同样加 `onOpenFile?` 并在 `case "tool"` / `case "edit"` 两个分支下传）：

```tsx
export const HistoryList = React.memo(function HistoryList({ history, onAction, onOpenFile }: {
  history: readonly HistoryEntry[];
  onAction?: (text: string) => void;
  /** 高亮 spec §2 落点 4: edit 头 / write_file 卡的路径 chip → 文件 tab。 */
  onOpenFile?(path: string): void;
}): React.JSX.Element {
```

（`HistoryItem` 内 `case "tool": return <ToolCard entry={entry} onOpenFile={onOpenFile} />;`、`case "edit": return <DiffView path={entry.path} oldString={entry.oldString} newString={entry.newString} onOpenFile={onOpenFile} />;`；`ToolGroup` 展开行的 `HistoryItem` 调用同步加 prop。）

(c) `ToolCard` 的 `.args` 段替换为三分支：

```tsx
{entry.summary ? (
  <span className="args">
    {`(`}
    {TOOL_ARG_LANG[entry.name] !== undefined ? (
      <TokenSpans text={entry.summary} lang={TOOL_ARG_LANG[entry.name]} />
    ) : CHIP_TOOLS.has(entry.name) && onOpenFile !== undefined ? (
      <button
        type="button"
        className="fv-chip"
        title={entry.summary}
        onClick={() => onOpenFile(entry.summary ?? "")}
      >
        {entry.summary}
      </button>
    ) : (
      entry.summary
    )}
    {`)`}
  </span>
) : null}
```

(d) `App.tsx`：在 `onTabReadFailed` 的 `useCallback` 之后（latest-ref，同 `dropTabRef` 惯例）加：

```tsx
// 高亮 spec §2 落点 4: history chips open file tabs. The latest-ref keeps
// the callback identity STABLE (HistoryList is React.memo — a fresh closure
// per render would rebuild every row on each streaming frame); the
// dropTabRef precedent two blocks up.
const openFileRef = useRef<(path: string) => void>(() => {});
openFileRef.current = (path: string): void => { openTab(path, false); };
const onHistoryOpenFile = useCallback((path: string): void => { openFileRef.current(path); }, []);
```

渲染点（约 :1956）改为：

```tsx
<HistoryList history={history} onAction={onErrorAction} onOpenFile={onHistoryOpenFile} />
```

（SimpleMode 的渲染路径不动——简洁模式不传回调，chip 自动退化。）

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/history-tool-chips.test.tsx tests/m72-history-collapse.test.tsx tests/diff-view-highlight.test.tsx --run`
Expected: PASS（m72 折叠组测试全绿 = 透传无回归）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/components/HistoryList.tsx packages/web/src/components/App.tsx packages/web/tests/history-tool-chips.test.tsx
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): 工具卡参数行着色 + 路径 chip 点击打开（高亮 spec §2 落点 2/4）"
```

---

### Task 4: protocol + file-ops 客户端 — fileWrite wire（additive）

**Files:**
- Modify: `packages/web/src/protocol.ts`、`packages/web/src/file-ops.ts`、`packages/web/tests/protocol.test.ts`
- Test: 同 `packages/web/tests/protocol.test.ts`

**Interfaces:**
- Produces: op `| { op: "fileWrite"; path: string; content: string; base: string }`；`export type FileWriteResult = { readonly written: true } | { readonly conflict: true; readonly current: string }`（protocol.ts 与 file-ops.ts 各一份镜像）；`WudaoClient.fileWrite(path, content, base): Promise<FileWriteResult>`；`FileOpsClient.fileWrite?(...)` 可选方法（Task 8 消费）。

**背景：** op 分类双镜像——`isRetryableMutation`（protocol.ts:831）与 server 的 `isVaultedMutation` 都**不加 case**（default:false）。但 `protocol.test.ts` 有 action 枚举测试（约 :460-525）断言 ClientOp 全集与计数注释（23 mutations + 16 reads + 2 dual-form = 41）——fileWrite 归入 **reads 列表**（非重试分类），计数 41→42，注释同步。`mock-ws.ts` 的 fakeServer 无需改（op 透传）。

- [ ] **Step 1: 写失败测试**

`protocol.test.ts` 的 action 枚举测试里，`reads` 数组 `fileRead` 行之后加：

```ts
      // 高亮/编辑 spec §3: user-hand save — CAS base makes replay converge
      // to a conflict (noise for a user edit), so it is NOT retryable.
      { op: "fileWrite", path: "a.ts", content: "x", base: "" },
```

同时把该测试里的计数注释 `23 unconditional mutations + 16 reads + the 2 dual-form ops = the full 41-action ClientOp union` 更新为 `23 … + 17 reads + the 2 dual-form ops = the full 42-action ClientOp union`，并 grep 该文件中 `41` 的显式断言（`expect(actions.size).toBe(41)` 一类）改为 `42`。

另加一个客户端方法往返测试（沿用该文件 `connected` + op/result 惯例；若 fakeServer 需要显式 op 应答，用其既有的应答注册面——参考同文件任一 `fileRead`/`settingsStatus` 用例）：

```ts
it("fileWrite round-trips the CAS payload and unwraps the reply", async () => {
  // 按 fakeServer 的 op 应答惯例注册 { written: true }，然后：
  const p = h.client.fileWrite("a.ts", "new", "old");
  // 断言发出的 op 帧（fakeServer 收帧面）形如 { op: "fileWrite", path: "a.ts", content: "new", base: "old" }
  await expect(p).resolves.toEqual({ written: true });
});
```

（以 mock-ws.ts 实际 API 为准调整断言方式；关键是钉住 wire 字段名与 reply 解包。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/protocol.test.ts --run`
Expected: FAIL——`fileWrite` 不在 ClientOp / 方法不存在 / actions.size 42≠41。

- [ ] **Step 3: 实现**

(a) `protocol.ts` op union（`fileRead` 行后，约 :234）：

```ts
  /** 高亮/编辑 spec §3: the viewer's save — user-hand edit, NOT a model
   *  action (never rides the permission pipeline). `base` is the content
   *  the editor opened with; the driver compares it to disk
   *  (compare-and-swap), so a replay can never double-write. NOT vaulted:
   *  the CAS makes an auto-replay converge to a conflict reply, which is
   *  noise for a user edit — the 保存 button is the retry. */
  | { op: "fileWrite"; path: string; content: string; base: string }
```

(b) `FileReadResult` 接口后（约 :476）加结果类型：

```ts
/** The fileWrite reply: `written` = the save landed; `conflict` = disk no
 *  longer matches `base` (nothing written; `current` is the 100KB-capped
 *  prefix of what IS on disk — the editor's 重开 draft). */
export type FileWriteResult =
  | { readonly written: true }
  | { readonly conflict: true; readonly current: string };
```

(c) `WudaoClient` 方法（`fileRead` 后，约 :1310）：

```ts
  /** 高亮/编辑 spec §3: the viewer's save — user-hand edit with a
   *  compare-and-swap `base`. written | conflict(current) | rejects on the
   *  read-side guards / IO. */
  fileWrite(path: string, content: string, base: string): Promise<FileWriteResult> {
    return this.sendOp<FileWriteResult>({ op: "fileWrite", path, content, base });
  }
```

(d) `file-ops.ts`：接口镜像 + 可选方法（`recentWorkspaces?` 之后）：

```ts
/** The fileWrite reply (高亮/编辑 spec §3): written, or the conflict shape
 *  with the disk content's 100KB-capped prefix (nothing written). */
export type FileWriteResult =
  | { readonly written: true }
  | { readonly conflict: true; readonly current: string };

export interface FileOpsClient {
  // …既有三方法不动…
  /** 高亮/编辑 spec §3: the viewer's save. OPTIONAL like the server port's
   *  method — a client (or mock) without it hides the 编辑 button. */
  fileWrite?(path: string, content: string, base: string): Promise<FileWriteResult>;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/protocol.test.ts --run`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/protocol.ts packages/web/src/file-ops.ts packages/web/tests/protocol.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): fileWrite op wire + 客户端方法（高亮/编辑 spec §3，additive 不 vault）"
```

---

### Task 5: server — UiDriverPort.fileWrite? + case（镜像 fileRead）

**Files:**
- Modify: `packages/server/src/index.ts`、`packages/server/tests/settings-ops.test.ts`、`packages/server/PROTOCOL.md`
- Test: 同 `packages/server/tests/settings-ops.test.ts`

**Interfaces:**
- Consumes: Task 4 的 wire 形状（server 侧 `Promise<unknown>`，无需 import web 类型）。
- Produces: `UiDriverPort.fileWrite?(path: string, content: string, base: string): Promise<unknown>`（Task 6 的 cli 装配实现它）。

**背景：** 既有 `case "fileTree"/"fileRead"`（server/src/index.ts:835-864）是同型模板：可选方法检查 → 参数类型检查 → `reply(result)` / `reply(undefined, errText(err))`。测试宿主是 settings-ops.test.ts（`createUiServer({ driver: baseDriver(), token })` + `opRoundTrip(port, token, op)` 惯例，文件头已有全部工具函数）。

- [ ] **Step 1: 写失败测试**

`settings-ops.test.ts` 末尾追加：

```ts
describe("fileWrite op (高亮/编辑 spec §3)", () => {
  it("round-trips written:true from the driver handler", async () => {
    const server = await createUiServer({
      driver: { ...baseDriver(), fileWrite: async () => ({ written: true }) },
      token: "t",
    });
    servers.push(server);
    const r = await opRoundTrip(server.port, "t", { op: "fileWrite", path: "a.ts", content: "x", base: "" });
    expect(r.ok).toEqual({ written: true });
  });

  it("passes the conflict shape through untouched (current prefix)", async () => {
    const server = await createUiServer({
      driver: { ...baseDriver(), fileWrite: async () => ({ conflict: true, current: "disk" }) },
      token: "t",
    });
    servers.push(server);
    const r = await opRoundTrip(server.port, "t", { op: "fileWrite", path: "a.ts", content: "x", base: "old" });
    expect(r.ok).toEqual({ conflict: true, current: "disk" });
  });

  it("no driver method → the friendly not-supported error", async () => {
    const server = await createUiServer({ driver: baseDriver(), token: "t" });
    servers.push(server);
    const r = await opRoundTrip(server.port, "t", { op: "fileWrite", path: "a.ts", content: "x", base: "" });
    expect(r.ok).toBeUndefined();
    expect(r.err).toMatch(/not supported/);
  });

  it("non-string params → the validation error (even with the method present)", async () => {
    const server = await createUiServer({
      driver: { ...baseDriver(), fileWrite: async () => ({ written: true }) },
      token: "t",
    });
    servers.push(server);
    const r = await opRoundTrip(server.port, "t", { op: "fileWrite", path: 1, content: "x", base: "" });
    expect(r.err).toMatch(/path, content and base strings/);
  });

  it("driver rejection → the error text (guards live driver-side)", async () => {
    const server = await createUiServer({
      driver: {
        ...baseDriver(),
        fileWrite: async () => { throw new Error("sensitive path"); },
      },
      token: "t",
    });
    servers.push(server);
    const r = await opRoundTrip(server.port, "t", { op: "fileWrite", path: ".env", content: "x", base: "" });
    expect(r.err).toBe("sensitive path");
  });
});
```

（`server.port` 的取法以同文件既有用例为准——若字段名不同按实际改。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/server test -- tests/settings-ops.test.ts --run`
Expected: FAIL——`not supported` 断言失败（case 不存在，op 会走未知 op 分支）。

- [ ] **Step 3: 实现**

(a) `UiDriverPort`（`fileRead?` 声明后，约 :97）：

```ts
  /** 高亮/编辑 spec §3: the viewer's save — user-hand edit, no permission
   *  pipeline; the driver enforces the read-side guards + the base
   *  compare-and-swap + the atomic write. */
  fileWrite?(path: string, content: string, base: string): Promise<unknown>;
```

(b) case（`case "fileRead"` 块后，约 :864）：

```ts
        // 高亮/编辑 spec §3 — the viewer's save. Same op contract as the
        // reads above (auth-gated, exactly one result, optional driver
        // method); shape validation only — containment/sensitive/CAS live
        // in the driver handler (agent-driver.ts fileWriteContent).
        case "fileWrite": {
          if (opts.driver.fileWrite === undefined) {
            reply(undefined, "file ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || typeof o.content !== "string" || typeof o.base !== "string") {
            reply(undefined, "fileWrite needs path, content and base strings");
            return;
          }
          void opts.driver.fileWrite(o.path, o.content, o.base).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
```

（`isVaultedMutation` 不加 case——Global Constraints 的不 vault 裁定。）

(c) `PROTOCOL.md` op 表——`fileRead` 行后追加一行（同表三列风格：op / request / 行为说明）：

```markdown
| fileWrite | `{"op":"fileWrite","path":"src/index.ts","content":"…","base":"…"}` | 高亮/编辑 spec §3: the viewer's save — user-hand edit, no permission pipeline. `base` is the optimistic lock (CAS): the driver re-reads immediately before writing; disk ≠ base → `{conflict:true, current}` (current = first 100KB byte-prefix, nothing written); equal — or ENOENT with base `""` (create) — → atomic same-dir tmp+rename, `{written:true}`. Read-side guards run BEFORE the compare: escape, sensitive (`.git`/`.ssh` segments, `.env*`/`credentials*` basename prefix, checked before existence), content over 1MB rejected. Optional on the driver (absent → err `"file ops not supported by this driver"`); non-string params → `"fileWrite needs path, content and base strings"` |
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/server test -- --run`
Expected: PASS（server 全量 60 个，秒级——顺带钉 idempotency/vaulted-mirror 不受新 op 影响）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/server/src/index.ts packages/server/tests/settings-ops.test.ts packages/server/PROTOCOL.md
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(server): fileWrite case + UiDriverPort 可选方法（高亮/编辑 spec §3）"
```

---

### Task 6: agent-driver — fileWriteContent 守卫链 + CAS + 原子写 + 装配

**Files:**
- Modify: `packages/cli/src/driver/agent-driver.ts`、`packages/cli/src/driver/settings-ops.ts`
- Test: `packages/cli/tests/file-ops.test.ts`（追加 describe）

**Interfaces:**
- Consumes: 既有 `resolveWorkspacePath`（@wudao-org/core，`{ok:true,absPath}|{ok:false,error}`）、`isSensitiveRelPath`/`relWithinWorkspace`/`readExistingForDiff` 邻域、driver 的 `panelRoot`。
- Produces: `export type FileWriteResult`（agent-driver 内镜像）；driver 方法 `fileWrite(path, content, base): Promise<FileWriteResult>`（接口 + impl）；settings-ops 端口装配 `fileWrite: (path, content, base) => driver.fileWrite(...)`。

**背景：** 守卫顺序是 spec §3 的硬要求——**逃逸 → 敏感（在存在性之前）→ >1MB → 重读比对（ENOENT=`""`）→ 同目录 tmp+rename**。`readFile`/`join`/`randomUUID` 已在 import 集；需补 `writeFile`、`rename`（node:fs/promises）与 `basename`（node:path）——先看文件头 import 区按既有风格合并。CAS 语义：磁盘 ≠ base → `{conflict:true, current}`（current 帽 100KB **字节**前缀）且**不落盘**；相等才写。

- [ ] **Step 1: 写失败测试**

`packages/cli/tests/file-ops.test.ts` 末尾追加（复用文件头既有 `makeDriver`/beforeEach/afterEach 结构，新 describe 自建一套）：

```ts
describe("高亮/编辑 spec §3 fileWrite (driver handler)", () => {
  let root: string;
  let driver: AgentDriver;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "wudao-filewrite-"));
    driver = makeDriver(root);
  });

  afterEach(async () => {
    driver.dispose();
    await rm(root, { recursive: true, force: true });
  });

  it("disk matches base → written:true; 盘上内容验证；无 tmp 残留（原子写）", async () => {
    await writeFile(join(root, "a.ts"), "old", "utf8");
    const r = await driver.fileWrite("a.ts", "new", "old");
    expect(r).toEqual({ written: true });
    expect(await readFile(join(root, "a.ts"), "utf8")).toBe("new");
    const residue = (await readdir(root)).filter((n) => n.includes(".wudao-"));
    expect(residue).toEqual([]);
  });

  it("ENOENT + base '' → 新建文件", async () => {
    const r = await driver.fileWrite("created.txt", "hello", "");
    expect(r).toEqual({ written: true });
    expect(await readFile(join(root, "created.txt"), "utf8")).toBe("hello");
  });

  it("conflict: disk ≠ base → {conflict, current}，盘上不动", async () => {
    await writeFile(join(root, "a.ts"), "disk-truth", "utf8");
    const r = await driver.fileWrite("a.ts", "mine", "stale-base");
    expect(r).toEqual({ conflict: true, current: "disk-truth" });
    expect(await readFile(join(root, "a.ts"), "utf8")).toBe("disk-truth");
  });

  it("ENOENT + base 非空 → conflict with current ''", async () => {
    const r = await driver.fileWrite("missing.ts", "mine", "was-here");
    expect(r).toEqual({ conflict: true, current: "" });
  });

  it("path escape rejected", async () => {
    await expect(driver.fileWrite("../out.ts", "x", "")).rejects.toThrow(/escapes workspace/);
  });

  it("sensitive paths reject BEFORE existence（.env 与 .git/x 在文件不存在时也拒）", async () => {
    await expect(driver.fileWrite(".env", "x", "")).rejects.toThrow("sensitive path");
    await expect(driver.fileWrite(".git/config", "x", "")).rejects.toThrow("sensitive path");
  });

  it("content 超 1MB 拒绝，盘上不动", async () => {
    await writeFile(join(root, "a.ts"), "old", "utf8");
    const big = "x".repeat(1024 * 1024 + 1);
    await expect(driver.fileWrite("a.ts", big, "old")).rejects.toThrow(/1MB/);
    expect(await readFile(join(root, "a.ts"), "utf8")).toBe("old");
  });
});
```

（文件头 import 若缺 `readFile`/`readdir` 就补：`import { mkdtemp, mkdir, rm, writeFile, readFile, readdir } from "node:fs/promises";`）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/cli test -- tests/file-ops.test.ts --run`
Expected: FAIL——`driver.fileWrite is not a function`。

- [ ] **Step 3: 实现**

(a) 类型（`FileReadResult` 接口定义之后）：

```ts
/** 高亮/编辑 spec §3: the fileWrite result — written, or the conflict
 *  shape with the disk content's 100KB-capped prefix (nothing written). */
export type FileWriteResult = { readonly written: true } | { readonly conflict: true; readonly current: string };
```

(b) 常量（`FILE_READ_PREFIX_BYTES` 后）：

```ts
/** fileWrite caps (高亮/编辑 spec §3): 1MB content limit; the conflict
 *  reply's current prefix. */
const FILE_WRITE_LIMIT_BYTES = 1024 * 1024;
const FILE_WRITE_CURRENT_PREFIX_BYTES = 100 * 1024;
```

(c) `fileReadContent` 函数之后：

```ts
// 高亮/编辑 spec §3: the viewer's save. User-hand edit — NOT a model
// action, no permission pipeline — but the READ side's guards all apply
// (containment, the sensitive list BEFORE existence, the size limit), then
// the base compare-and-swap and the same-dir tmp+rename atomic write. An
// ENOENT disk reads as "" (base "" creates the file).
async function fileWriteContent(workspaceRoot: string, path: string, content: string, base: string): Promise<FileWriteResult> {
  const resolved = await resolveWorkspacePath(workspaceRoot, path);
  if (!resolved.ok) throw new Error(resolved.error);
  const rootReal = await realpath(workspaceRoot).catch(() => undefined);
  if (rootReal === undefined) throw new Error("workspace root not found");
  const rel = relWithinWorkspace(rootReal, resolved.absPath);
  if (isSensitiveRelPath(rel)) throw new Error("sensitive path");
  if (Buffer.byteLength(content, "utf8") > FILE_WRITE_LIMIT_BYTES) throw new Error("content exceeds 1MB limit");
  let disk: string;
  try {
    disk = await readFile(resolved.absPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") disk = "";
    else throw err;
  }
  if (disk !== base) {
    const current = Buffer.byteLength(disk, "utf8") > FILE_WRITE_CURRENT_PREFIX_BYTES
      ? Buffer.from(disk, "utf8").subarray(0, FILE_WRITE_CURRENT_PREFIX_BYTES).toString("utf8")
      : disk;
    return { conflict: true, current };
  }
  const tmp = join(resolved.absPath, `.${basename(resolved.absPath)}.wudao-${randomUUID()}.tmp`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, resolved.absPath);
  return { written: true };
}
```

(d) driver 接口声明（`fileRead` 声明后）：

```ts
  /** 高亮/编辑 spec §3: the viewer's save (PROTOCOL "fileWrite") — see
   *  fileWriteContent for the guard order and the CAS semantics. */
  fileWrite(path: string, content: string, base: string): Promise<FileWriteResult>;
```

(e) driver impl（`async fileRead(...)` 之后）：

```ts
    async fileWrite(path: string, content: string, base: string): Promise<FileWriteResult> {
      return fileWriteContent(panelRoot, path, content, base);
    },
```

(f) `settings-ops.ts` 端口装配（`fileRead:` 行后）：

```ts
    fileWrite: (path, content, base) => driver.fileWrite(path, content, base),
```

（`writeFile`/`rename`/`basename` import 按文件头既有分组风格补进 agent-driver.ts。）

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/cli test -- tests/file-ops.test.ts tests/panel-root.test.ts --run`
Expected: PASS（panel-root 顺带绿 = settings-ops 装配无回归）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/cli/src/driver/agent-driver.ts packages/cli/src/driver/settings-ops.ts packages/cli/tests/file-ops.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(cli): fileWriteContent 守卫链 + CAS + 原子写（高亮/编辑 spec §3）"
```

---

### Task 7: CodeEditor — 零依赖 overlay 编辑器组件 + 样式

**Files:**
- Create: `packages/web/src/components/CodeEditor.tsx`
- Modify: `packages/web/src/styles.css`
- Test: `packages/web/tests/code-editor.test.tsx`（新建）

**Interfaces:**
- Consumes: Task 2 的 `TokenSpans`。
- Produces: `export function CodeEditor(props)`——props 见下（Task 8 消费；受控组件，value/状态全在父层）。

**背景：** overlay 原理——一个透明 `textarea` 精确盖在 token 渲染的 `<pre>` 上，二者共用一条 CSS 规则保证字体/行高/padding 像素一致；**唯一滚动容器是 textarea**，`pre` 与行号 gutter 在 `onScroll` 里镜像 `scrollTop/scrollLeft`（二者 `overflow:hidden` 也能设 scrollTop）。受控事件模拟惯例（React 18 + jsdom）：改值用原生 value setter + `input` 事件，键盘用 `new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })`，都包在 `act()` 里。

- [ ] **Step 1: 写失败测试**

`packages/web/tests/code-editor.test.tsx`：

```tsx
// @vitest-environment jsdom
// 高亮/编辑 spec §4 —— CodeEditor: overlay 双层同步（textarea 值 ↔ 高亮层
// 文本）、Tab 两格、Esc 干净门、保存/放弃按钮态、冲突条两出口、滚动三联动。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CodeEditor } from "../src/components/CodeEditor.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
const rerender = (el: React.ReactElement): void => {
  act(() => { root?.render(el); });
};
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = null;
  document.body.replaceChildren();
});

/** React 18 受控 textarea 的原生改值惯例。 */
const setType = (ta: HTMLTextAreaElement, value: string): void => {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  act(() => {
    setter?.call(ta, value);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const key = (ta: HTMLTextAreaElement, k: string): void => {
  act(() => { ta.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
};

const fns = () => ({ onChange: vi.fn(), onSave: vi.fn(), onOverwrite: vi.fn(), onReopen: vi.fn(), onDiscard: vi.fn() });

const el = (value: string, dirty: boolean, h: ReturnType<typeof fns>, extra: Partial<Parameters<typeof CodeEditor>[0]> = {}) => (
  <CodeEditor
    path="src/a.ts"
    value={value}
    language="ts"
    dirty={dirty}
    saving={false}
    conflict={null}
    {...h}
    {...extra}
  />
);

describe("CodeEditor overlay（高亮 spec §4）", () => {
  it("双层同步：值渲染进高亮层，token span 存在；onChange 收新值后重渲染高亮层", () => {
    const h = fns();
    const c = mount(el("const a = 1;", false, h));
    const ta = c.querySelector("textarea.editor-ta") as HTMLTextAreaElement;
    const hl = c.querySelector("pre.editor-hl") as HTMLPreElement;
    expect(ta.value).toBe("const a = 1;");
    expect(hl.querySelector(".tok-key")?.textContent).toBe("const");
    setType(ta, "let a = 2;");
    expect(h.onChange).toHaveBeenCalledWith("let a = 2;");
    rerender(el("let a = 2;", true, h));
    expect((c.querySelector("pre.editor-hl") as HTMLPreElement).querySelector(".tok-key")?.textContent).toBe("let");
  });

  it("Tab 在光标处插两格（默认动作被拦）", () => {
    const h = fns();
    const c = mount(el("ab", false, h));
    const ta = c.querySelector("textarea.editor-ta") as HTMLTextAreaElement;
    act(() => { ta.setSelectionRange(1, 1); });
    key(ta, "Tab");
    expect(h.onChange).toHaveBeenCalledWith("a  b");
  });

  it("Esc 干净态退出；脏态忽略（离开脏文件必须点放弃）", () => {
    const hClean = fns();
    const c1 = mount(el("x", false, hClean));
    key(c1.querySelector("textarea.editor-ta") as HTMLTextAreaElement, "Escape");
    expect(hClean.onDiscard).toHaveBeenCalledTimes(1);
    const hDirty = fns();
    const c2 = mount(el("x", true, hDirty));
    key(c2.querySelector("textarea.editor-ta") as HTMLTextAreaElement, "Escape");
    expect(hDirty.onDiscard).not.toHaveBeenCalled();
  });

  it("保存按钮：干净或保存中禁用；点击触发 onSave", () => {
    const h = fns();
    const c = mount(el("x", false, h));
    const save = c.querySelectorAll("button")[0] as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    rerender(el("xy", true, h));
    const save2 = c.querySelectorAll("button")[0] as HTMLButtonElement;
    expect(save2.disabled).toBe(false);
    act(() => { save2.click(); });
    expect(h.onSave).toHaveBeenCalledTimes(1);
    rerender(el("xy", true, h, { saving: true }));
    expect((c.querySelectorAll("button")[0] as HTMLButtonElement).disabled).toBe(true);
  });

  it("冲突条：两出口回调；conflict null 时整条不渲染", () => {
    const h = fns();
    const c = mount(el("x", true, h, { conflict: "disk-truth" }));
    expect(c.querySelector(".fv-conflict")).not.toBeNull();
    const btns = c.querySelectorAll(".fv-conflict button");
    act(() => { (btns[0] as HTMLButtonElement).click(); });
    expect(h.onReopen).toHaveBeenCalledWith("disk-truth");
    act(() => { (btns[1] as HTMLButtonElement).click(); });
    expect(h.onOverwrite).toHaveBeenCalledTimes(1);
    rerender(el("x", true, h, { conflict: null }));
    expect(c.querySelector(".fv-conflict")).toBeNull();
  });

  it("滚动三联动：textarea 滚动驱动高亮层与 gutter", () => {
    const h = fns();
    const c = mount(el("l1\nl2\nl3\nl4\nl5", false, h));
    const ta = c.querySelector("textarea.editor-ta") as HTMLTextAreaElement;
    const hl = c.querySelector("pre.editor-hl") as HTMLPreElement;
    const gutter = c.querySelector(".editor-gutter") as HTMLDivElement;
    act(() => {
      ta.scrollTop = 16;
      ta.scrollLeft = 4;
      ta.dispatchEvent(new Event("scroll"));
    });
    expect(hl.scrollTop).toBe(16);
    expect(hl.scrollLeft).toBe(4);
    expect(gutter.scrollTop).toBe(16);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/code-editor.test.tsx --run`
Expected: FAIL——`Cannot find module '../src/components/CodeEditor.js'`。

- [ ] **Step 3: 实现**

(a) `packages/web/src/components/CodeEditor.tsx`：

```tsx
// 高亮/编辑 spec §4 — CodeEditor: the zero-dependency overlay editor. A
// transparent textarea rides EXACTLY over a token-rendered pre; the ONE
// scroller is the textarea — the pre and the gutter mirror its scroll
// offsets onscroll. Tab inserts two spaces; Esc exits only when clean
// (leaving a dirty file is 放弃's explicit job, never an accident). The
// conflict strip is this component's chrome; its two exits (重开 / 覆盖保存)
// are App-layer seams — the value/base state lives in the parent.
import React, { useRef } from "react";
import { TokenSpans } from "./Tokens.js";

export function CodeEditor({ path, value, language, dirty, saving, conflict, onChange, onSave, onOverwrite, onReopen, onDiscard }: {
  path: string;
  value: string;
  language: string | undefined;
  dirty: boolean;
  saving: boolean;
  /** null = 无冲突；非 null = 磁盘当前内容（重开的新底稿）。 */
  conflict: string | null;
  onChange(next: string): void;
  onSave(): void;
  /** 覆盖保存: 以 base = 磁盘当前内容重试。 */
  onOverwrite(): void;
  /** 用磁盘内容重开: 采纳磁盘内容为新底稿，放弃本地草稿。 */
  onReopen(current: string): void;
  /** 放弃 / Esc-干净: 退出编辑（只读视图保留原文）。 */
  onDiscard(): void;
}): React.JSX.Element {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const hlRef = useRef<HTMLPreElement | null>(null);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const lines = value.split("\n");
  const onScroll = (): void => {
    const ta = taRef.current;
    if (ta === null) return;
    if (hlRef.current !== null) {
      hlRef.current.scrollTop = ta.scrollTop;
      hlRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current !== null) gutterRef.current.scrollTop = ta.scrollTop;
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === "Tab") {
      e.preventDefault();
      const ta = e.currentTarget;
      const pos = ta.selectionStart;
      onChange(`${value.slice(0, pos)}  ${value.slice(ta.selectionEnd)}`);
      const caret = pos + 2;
      requestAnimationFrame(() => ta.setSelectionRange(caret, caret));
    } else if (e.key === "Escape" && !dirty) {
      e.preventDefault();
      onDiscard();
    }
  };
  return (
    <div className="editor-root">
      <div className="fv-edit">
        <button type="button" className="fv-btn primary" disabled={!dirty || saving} onClick={onSave}>保存</button>
        <button type="button" className="fv-btn" disabled={saving} onClick={onDiscard}>放弃</button>
        <span className="grow" />
        <span className="fv-edit-path">{path}</span>
      </div>
      {conflict !== null ? (
        <div className="fv-conflict" role="alert">
          <span>⚠ 文件已被外部修改</span>
          <button type="button" className="fv-btn" disabled={saving} onClick={() => onReopen(conflict)}>用磁盘内容重开</button>
          <button type="button" className="fv-btn primary" disabled={saving} onClick={onOverwrite}>覆盖保存</button>
        </div>
      ) : null}
      <div className="editor-wrap">
        <div className="editor-gutter" ref={gutterRef} aria-hidden={true}>
          {lines.map((_, i) => <div key={i}>{i + 1}</div>)}
        </div>
        <div className="editor-stack">
          <pre className="editor-hl" ref={hlRef} aria-hidden={true}>
            {lines.map((ln, i) => (
              <React.Fragment key={i}>
                {i > 0 ? "\n" : null}
                <TokenSpans text={ln} lang={language} />
              </React.Fragment>
            ))}
          </pre>
          <textarea
            className="editor-ta"
            ref={taRef}
            value={value}
            spellCheck={false}
            aria-label={`编辑 ${path}`}
            wrap="off"
            onChange={(e) => onChange(e.target.value)}
            onScroll={onScroll}
            onKeyDown={onKeyDown}
          />
        </div>
      </div>
    </div>
  );
}
```

（`pre` 的换号只在行间渲染 `\n`——末行补 `\n` 会造出 textarea 没有的幻影行。）

(b) `styles.css` 追加（放 `.fv-chip` 规则之后；**无 hex 字面量，注释也不带 `#`**）：

```css
/* --- 高亮/编辑 spec §4: the overlay editor chrome — .fv-btn (mirrors
     .mdmode's metrics), the .fv-edit toolbar, the conflict strip, and the
     .editor-wrap stack (gutter + pre + transparent textarea). --- */
.fv-btn {
  border: 1px solid var(--line-2);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-3);
  font-size: 11px;
  line-height: 1;
  padding: 4px 8px;
  cursor: pointer;
}
.fv-btn:hover:not(:disabled) { color: var(--text-1); background: var(--surface-2); }
.fv-btn:disabled { opacity: 0.5; cursor: default; }
.fv-btn.primary { color: var(--accent); border-color: var(--accent); }
.fv-btn.primary:hover:not(:disabled) { color: var(--accent); }
.editor-root { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.fv-edit {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-1) var(--sp-3);
  border-bottom: 1px solid var(--line);
}
.fv-edit .grow { flex: 1; }
.fv-edit-path { color: var(--text-3); font-size: var(--fs-caption); }
.fv-conflict {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  padding: var(--sp-1) var(--sp-3);
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 8%, transparent);
  border-bottom: 1px solid var(--line);
}
.editor-wrap { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.editor-gutter {
  flex: none;
  overflow: hidden;
  min-width: 3ch;
  text-align: right;
  color: var(--text-3);
  padding: 0 var(--sp-2) 0 var(--sp-3);
  user-select: none;
}
.editor-stack { position: relative; flex: 1; min-width: 0; overflow: hidden; }
/* 两层必须像素级同 metrics —— 一条规则同时设两层；高亮层禁止事件。 */
.editor-hl, .editor-ta {
  font-family: var(--mono);
  font-size: calc(var(--fs-body) - 2px);
  line-height: 1.6;
  tab-size: 2;
  margin: 0;
  padding: var(--sp-1) var(--sp-2) var(--sp-2) 0;
  white-space: pre;
  word-break: normal;
  overflow-wrap: normal;
}
.editor-hl {
  position: absolute;
  inset: 0;
  overflow: hidden;
  color: var(--text-1);
  pointer-events: none;
}
.editor-ta {
  position: absolute;
  inset: 0;
  overflow: auto;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  color: transparent;
  caret-color: var(--text-1);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/code-editor.test.tsx tests/tokens-conformance.test.ts --run`
Expected: PASS（tokens-conformance 绿 = 无新裸色值）。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/components/CodeEditor.tsx packages/web/src/styles.css packages/web/tests/code-editor.test.tsx
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): CodeEditor 零依赖 overlay 编辑器（高亮/编辑 spec §4）"
```

---

### Task 8: FileViewer — 编辑模式门控 + 保存/冲突流 + 语言源切换

**Files:**
- Modify: `packages/web/src/components/FileViewer.tsx`、`packages/web/src/styles.css`（一条 `.fv-saved`）
- Test: `packages/web/tests/file-viewer.test.tsx`（追加 describe）

**Interfaces:**
- Consumes: Task 4 的 `FileOpsClient.fileWrite?`；Task 7 的 `CodeEditor`；Task 1 的 `languageFromPath`；Task 2 的 `TokenSpans`。
- Produces: 无新对外接口（App 无需改——`client` 已传入，编辑入口/状态全在 viewer 内）。

**背景：** 编辑门控 = 文本 ∧ 非截断（`big = r.truncated || r.totalBytes > BIG_BYTES`，同现有显示帽）∧ 非二进制 ∧ `client.fileWrite` 存在（spec §4）。可编辑 ⇒ 内容必然完整（fileRead 只在 >1MB 时截断，100KB 门更严）。保存成功 → 回执「已保存 path · N 行」+ `selfEpoch` 自增触发 fetch effect 重读 + 退出编辑；冲突 → conflict 条两出口；守卫/IO 错 → 既有 `.viewer-err` 通道（编辑态下渲染在工具条下方，**不清草稿**）。`.md` 编辑态直接替换正文区，预览 toggle 在编辑期间隐藏（`showMdToggle && edit === null`），退出自动恢复——不动 `mdMode` 状态。语言源切到 `languageFromPath(path) ?? r.language`（客户端派生为准，server 字段留兼容——spec plan 注意 2）。

- [ ] **Step 1: 写失败测试**

`file-viewer.test.tsx` 追加（mock client 惯例照该文件既有写法——fileRead/fileTree 已有 mock；给 mock 对象加 `fileWrite: vi.fn()`；无 op 客端的用例直接不挂该方法）：

```tsx
describe("编辑模式（高亮/编辑 spec §4）", () => {
  const TEXT: ReadResult = { content: "old draft", truncated: false, totalBytes: 9, lines: 1, language: "text" };

  it("门控矩阵：文本✓；二进制/目录/截断(>100KB)/无 fileWrite 客端 ✗", () => {
    // 文本 + 有 fileWrite → fv-head 有「编辑」按钮
    // binary:true / isDir / totalBytes>100*1024 / client 不带 fileWrite 方法 → 无按钮
    // （四个负例各 mount 一次，断言 querySelector(".fv-head .fv-btn") 为 null）
  });

  it("进入编辑：textarea 出现且初值 = 文件内容；保存调用 fileWrite(path, value, base)", async () => {
    // mount → 点「编辑」→ textarea.editor-ta.value === "old draft"
    // setType 成 "new draft" → 点「保存」→ expect(client.fileWrite).toHaveBeenCalledWith("a.txt", "new draft", "old draft")
  });

  it("written → 退出编辑 + 重读（fileRead 第二次调用）+ 已保存回执", async () => {
    // fileWrite mock resolve {written:true}
    // 点保存 → await act(async () => {}) → 无 textarea；fileRead 调用数 2；.fv-saved 文本含「已保存 a.txt」
  });

  it("conflict → 冲突条出现且草稿保留；重开采纳磁盘内容为新底稿", async () => {
    // fileWrite mock resolve {conflict:true, current:"disk-truth"}
    // 保存 → .fv-conflict 可见；textarea 仍 "new draft"
    // 点「用磁盘内容重开」→ fileWrite 第二次调用若再保存则以 "disk-truth" 为 base
    //   （直接断言 textarea.value === "disk-truth" 亦可——重开即换底稿）
  });

  it("守卫错误 → .viewer-err 呈现且草稿保留", async () => {
    // fileWrite mock reject new Error("sensitive path") → .viewer-err 文本含 sensitive；textarea 仍在
  });

  it("放弃 → 退出编辑，只读视图回到原内容", () => {
    // 点「放弃」→ 无 textarea；.viewer-src 文本含 "old draft"
  });
});
```

（以上测试落成完整代码时用本文件既有的 `mount`/`rerender` helper 与 mock client 惯例；受控 textarea 改值用原生 setter + input 事件（Task 7 的 `setType` 惯例）；异步 resolve 用 `await act(async () => {})` 冲刷。完整参考实现：）

```tsx
  const editTextClient = (fw: ReturnType<typeof vi.fn>): FileOpsClient => ({
    fileTree: vi.fn(),
    fileRead: vi.fn().mockResolvedValue(TEXT),
    fileWrite: fw,
  });

  const findEditBtn = (c: HTMLElement): HTMLButtonElement | null =>
    Array.from(c.querySelectorAll(".fv-head .fv-btn")).find((b) => b.textContent === "编辑") ?? null;

  it("门控矩阵：文本✓；二进制/截断(>100KB)/无 fileWrite 客端 ✗", async () => {
    const withEdit = mount(<FileViewer client={editTextClient(vi.fn())} path="a.txt" isDir={false} />);
    await act(async () => {});
    expect(findEditBtn(withEdit)).not.toBeNull();

    const binClient: FileOpsClient = { fileRead: vi.fn().mockResolvedValue({ ...TEXT, binary: true, content: "" }), fileTree: vi.fn() };
    const bin = mount(<FileViewer client={binClient} path="a.png" isDir={false} />);
    await act(async () => {});
    expect(findEditBtn(bin)).toBeNull();

    const bigClient: FileOpsClient = { fileRead: vi.fn().mockResolvedValue({ ...TEXT, totalBytes: 101 * 1024 }), fileTree: vi.fn() };
    const bigc = mount(<FileViewer client={bigClient} path="a.txt" isDir={false} />);
    await act(async () => {});
    expect(findEditBtn(bigc)).toBeNull();

    const noOp: FileOpsClient = { fileRead: vi.fn().mockResolvedValue(TEXT), fileTree: vi.fn() }; // 无 fileWrite 方法
    const noc = mount(<FileViewer client={noOp} path="a.txt" isDir={false} />);
    await act(async () => {});
    expect(findEditBtn(noc)).toBeNull();
  });

  it("进入编辑：textarea 初值 = 文件内容；保存调用 fileWrite(path, value, base)", async () => {
    const fw = vi.fn().mockResolvedValue({ written: true });
    const c = mount(<FileViewer client={editTextClient(fw)} path="a.txt" isDir={false} />);
    await act(async () => {});
    act(() => { findEditBtn(c)?.click(); });
    const ta = c.querySelector("textarea.editor-ta") as HTMLTextAreaElement;
    expect(ta.value).toBe("old draft");
    setType(ta, "new draft");
    await act(async () => {});
    const save = Array.from(c.querySelectorAll(".fv-edit button")).find((b) => b.textContent === "保存") as HTMLButtonElement;
    act(() => { save.click(); });
    await act(async () => {});
    expect(fw).toHaveBeenCalledWith("a.txt", "new draft", "old draft");
  });

  it("written → 退出编辑 + 重读（fileRead 第二次）+ 已保存回执", async () => {
    const fw = vi.fn().mockResolvedValue({ written: true });
    const client = editTextClient(fw);
    const c = mount(<FileViewer client={client} path="a.txt" isDir={false} />);
    await act(async () => {});
    act(() => { findEditBtn(c)?.click(); });
    const ta = c.querySelector("textarea.editor-ta") as HTMLTextAreaElement;
    setType(ta, "new draft");
    const save = Array.from(c.querySelectorAll(".fv-edit button")).find((b) => b.textContent === "保存") as HTMLButtonElement;
    act(() => { save.click(); });
    await act(async () => {});
    expect(c.querySelector("textarea.editor-ta")).toBeNull();
    expect(client.fileRead).toHaveBeenCalledTimes(2); // selfEpoch 重读
    expect(c.querySelector(".fv-saved")?.textContent).toContain("已保存 a.txt");
  });

  it("conflict → 冲突条 + 草稿保留；重开换底稿为磁盘内容", async () => {
    const fw = vi.fn().mockResolvedValue({ conflict: true, current: "disk-truth" });
    const c = mount(<FileViewer client={editTextClient(fw)} path="a.txt" isDir={false} />);
    await act(async () => {});
    act(() => { findEditBtn(c)?.click(); });
    setType(c.querySelector("textarea.editor-ta") as HTMLTextAreaElement, "new draft");
    const save = Array.from(c.querySelectorAll(".fv-edit button")).find((b) => b.textContent === "保存") as HTMLButtonElement;
    act(() => { save.click(); });
    await act(async () => {});
    expect(c.querySelector(".fv-conflict")).not.toBeNull();
    expect((c.querySelector("textarea.editor-ta") as HTMLTextAreaElement).value).toBe("new draft");
    const reopen = Array.from(c.querySelectorAll(".fv-conflict button")).find((b) => b.textContent === "用磁盘内容重开") as HTMLButtonElement;
    act(() => { reopen.click(); });
    expect((c.querySelector("textarea.editor-ta") as HTMLTextAreaElement).value).toBe("disk-truth");
    expect(c.querySelector(".fv-conflict")).toBeNull();
  });

  it("守卫错误 → .viewer-err 呈现且草稿保留", async () => {
    const fw = vi.fn().mockRejectedValue(new Error("sensitive path"));
    const c = mount(<FileViewer client={editTextClient(fw)} path="a.txt" isDir={false} />);
    await act(async () => {});
    act(() => { findEditBtn(c)?.click(); });
    setType(c.querySelector("textarea.editor-ta") as HTMLTextAreaElement, "new draft");
    const save = Array.from(c.querySelectorAll(".fv-edit button")).find((b) => b.textContent === "保存") as HTMLButtonElement;
    act(() => { save.click(); });
    await act(async () => {});
    expect(c.querySelector(".viewer-err")?.textContent).toContain("sensitive path");
    expect(c.querySelector("textarea.editor-ta")).not.toBeNull();
  });

  it("放弃 → 退出编辑，只读视图回到原内容", async () => {
    const c = mount(<FileViewer client={editTextClient(vi.fn())} path="a.txt" isDir={false} />);
    await act(async () => {});
    act(() => { findEditBtn(c)?.click(); });
    setType(c.querySelector("textarea.editor-ta") as HTMLTextAreaElement, "scratch");
    const discard = Array.from(c.querySelectorAll(".fv-edit button")).find((b) => b.textContent === "放弃") as HTMLButtonElement;
    act(() => { discard.click(); });
    expect(c.querySelector("textarea.editor-ta")).toBeNull();
    expect(c.querySelector(".viewer-src")?.textContent).toContain("old draft");
  });
```

（`setType` 从 Task 7 的测试文件复制同款 helper；若本文件尚无则加在 describe 前。）

- [ ] **Step 2: 跑测试确认失败**

Run: `pnpm -C packages/web test -- tests/file-viewer.test.tsx --run`
Expected: FAIL——无「编辑」按钮。

- [ ] **Step 3: 实现**

(a) import：`CodeEditor`、`languageFromPath`；删除已不用的 `highlightLine` import（Task 2 已换 `TokenSpans`）。

(b) 状态与 effect（`mdMode` 之后；fetch effect 的 key 数组与函数体同步补）：

```tsx
  // 高亮/编辑 spec §4: the edit session — value/base 双份（base 是 CAS 的
  // 底），conflict 携磁盘当前内容，selfEpoch 触发保存后的重读刷新。
  const [edit, setEdit] = useState<{ base: string; value: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [editErr, setEditErr] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const [selfEpoch, setSelfEpoch] = useState(0);
```

fetch effect：deps 加 `selfEpoch`；函数体在 `setMdMode("preview")` 后追加 `setEdit(null); setConflict(null); setEditErr(null); setSavedNote(null);`。

(c) file 分支（`const r = state.r;` 与 `big/lines/shown` 之后）：

```tsx
    const canEdit = r.binary !== true && !big && client.fileWrite !== undefined;
    const enterEdit = (): void => {
      setEdit({ base: r.content, value: r.content });
      setConflict(null);
      setEditErr(null);
      setSavedNote(null);
    };
    const doSave = (base: string): void => {
      if (edit === null || path === null || client.fileWrite === undefined) return;
      setSaving(true);
      client.fileWrite(path, edit.value, base).then(
        (res) => {
          setSaving(false);
          if (res.written) {
            setSavedNote(`已保存 ${path} · ${edit.value.split("\n").length} 行`);
            setEdit(null);
            setConflict(null);
            setEditErr(null);
            setSelfEpoch((n) => n + 1); // spec §4: 重读刷新
          } else {
            setConflict(res.current);
          }
        },
        (e) => {
          setSaving(false);
          setEditErr(errText(e));
        },
      );
    };
```

（`doSave` 里读 `edit.value` 闭包——保存中编辑态被冻结于点击帧，可接受；`saving` 期间输入仍进 `onChange`，但 `保存` 禁用防双发。）

(d) file 分支 body：编辑态优先渲染（`.md` 编辑 = 源码态，toggle 由 `showMdToggle && edit === null` 隐藏）：

```tsx
      body = (
        <>
          <div className="fv-head">
            <span className="fv-file">{path}</span>
            {edit === null && canEdit ? (
              <button type="button" className="fv-btn" onClick={enterEdit}>编辑</button>
            ) : null}
            {closeBtn}
          </div>
          {savedNote !== null && edit === null ? <div className="fv-saved">{savedNote}</div> : null}
          {edit !== null ? (
            <>
              {editErr !== null ? <div className="viewer-err">{`⚠️ ${editErr}`}</div> : null}
              <CodeEditor
                path={path}
                value={edit.value}
                language={languageFromPath(path) ?? r.language}
                dirty={edit.value !== edit.base}
                saving={saving}
                conflict={conflict}
                onChange={(v) => setEdit({ ...edit, value: v })}
                onSave={() => doSave(edit.base)}
                onOverwrite={() => doSave(conflict ?? edit.base)}
                onReopen={(cur) => { setEdit({ base: cur, value: cur }); setConflict(null); setEditErr(null); }}
                onDiscard={() => { setEdit(null); setConflict(null); setEditErr(null); }}
              />
            </>
          ) : showMdToggle && mdMode === "preview" ? (
            <div className="viewer-md">
              <Markdown source={r.content} />
            </div>
          ) : (
            <>
              <div className="viewer-code">
                {shown.map((ln, i) => (
                  <div className="viewer-line" key={i}>
                    <span className="viewer-gutter">{i + 1}</span>
                    <span className="viewer-src">
                      <TokenSpans text={ln} lang={languageFromPath(path) ?? r.language} />
                    </span>
                  </div>
                ))}
              </div>
              {big ? (
                <div className="viewer-truncated">{`截断:文件 ${r.totalBytes} bytes,仅显示前 ${MAX_LINES} 行`}</div>
              ) : null}
            </>
          )}
        </>
      );
```

（binary/dir/error 分支不动；`showMdToggle` 定义同步加 `&& edit === null`。）

(e) `styles.css`（`.fv-conflict` 后）：

```css
.fileviewer .fv-saved {
  flex: none;
  padding: var(--sp-1) var(--sp-3);
  color: var(--ok);
  border-bottom: 1px solid var(--line);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `pnpm -C packages/web test -- tests/file-viewer.test.tsx tests/code-editor.test.tsx tests/ide-layout.test.tsx --run`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/web/src/components/FileViewer.tsx packages/web/src/styles.css packages/web/tests/file-viewer.test.tsx
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(web): FileViewer 编辑模式——门控/保存/冲突流 + 客户端语言派生（高亮/编辑 spec §4）"
```

---

### Task 9: 集成验证（聚焦，非全量）

**Files:** 无新改动（发现问题回上游任务修）。

- [ ] **Step 1: web 全量 + server 全量 + cli 聚焦**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
pnpm -C packages/web test -- --run
pnpm -C packages/server test -- --run
pnpm -C packages/cli test -- tests/file-ops.test.ts tests/panel-root.test.ts --no-file-parallelism --run
grep -rn 'fileWrite' packages/cli/tests packages/web/tests packages/server/tests | wc -l
```

Expected: web 57+ 文件全绿（新增 3 个）；server 全绿；cli 两文件全绿；grep ≥ 12 处（新 op 三层都有测试钉）。

- [ ] **Step 2: 类型/构建门**

```bash
pnpm -C packages/web build && pnpm -C packages/server build && pnpm -C packages/cli build
```

Expected: 三个包 tsc 通过（strict）。cli 全量 2851 测试**不在此跑**——全量留发版仪式（用户门控）。

- [ ] **Step 3: CSS 门复核**

```bash
grep -n 'fv-btn\|fv-chip\|editor-\|fv-edit\|fv-conflict\|fv-saved' packages/web/src/styles.css
```

Expected: 全部新规则只用 `var(--…)`/`color-mix`/既有关键字，无 hex 字面量；`pnpm -C packages/web test -- tests/shell-visual.test.tsx tests/tokens-conformance.test.ts --run` 绿。

- [ ] **Step 4: 汇报**

不改代码的前提下汇报：各命令退出码、测试计数、grep 命中数。任何红 → 回对应任务修复后重跑本任务。

---

## 自审记录（writing-plans Self-Review）

1. **Spec 覆盖**：§2 三族词法+增补映射→T1；落点1 DiffView→T2；落点2 参数行→T3；落点3 围栏钉→T2；落点4 chip→T2/T3；§3 wire→T4、server case→T5、driver 守卫链→T6；§4 CodeEditor→T7、门控/保存流→T8；§5 测试表逐行映射到 T1-T9 各 Test 步（CSS 门→T7 Step4+T9 Step3）。plan 注意 1（装配点）落在 T6(f)；注意 2（语言源合一）落在 T8(a)(d)。
2. **占位符扫描**：T8 Step1 初稿为大纲式，自审后已落成完整参考实现（mock client + 门控矩阵 + 五条行为测试）；T1 的 CSS 选择器分支三元链也已展开为显式 if/else。全文无 TBD/「适当处理」类占位。
3. **类型一致性**：`FileWriteResult` 三处镜像（protocol/file-ops/agent-driver）字段一致 `written:true | conflict:true,current:string`；`TokenSpans({text, lang})` 在 T2 定义、T3/T7/T8 同签名消费；`onOpenFile?(path: string)` 在 DiffView/HistoryList/App 一致；`CodeEditor` props 在 T7 定义、T8 同名消费。

