# 命令改动回执收敛（方案 C）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 「命令改动 N 文件」回执不再平铺全部文件名——engine 侧文本收敛为目录分布摘要，web 侧原位「展开/展开全部/收起」内嵌清单（240px 滚动帽永不撑屏）。

**Architecture:** engine 收据构造（agent-driver.ts:3060）换成新纯函数 `cmdChangeSummaryText`（services/cmd-receipt.ts，一级目录计数分布）；web 侧 HistoryList 的 notice 分支识别本族（前缀 `命令改动 ` + `entry.changes` 在场）改渲染新组件 `CmdChangeReceipt`（摘要行 + 三态内嵌清单）。`changes` 载荷与改动面板零改动。

**Tech Stack:** TS/ESM engine+web、vitest（engine 单测 + web jsdom/CSSOM 钉）。

## Global Constraints

- 只动「命令改动」这一族回执（用户硬约束：不能影响其他组件）；stats/event/系统消息/错误 notice 零改动。
- 族识别契约：文本前缀 `命令改动 `（engine/web 双侧字面钉测试）。
- 展开清单序 = `changes` 载荷序；前 10 个；「其他 0」不渲染；根级文件归「其他」。
- 旧会话史的旧格式回执（文本含文件名）按现状原样渲染，不回填。
- CSS 值 token 优先；滚动帽 `max-height: 240px` 为几何帽字面量（仓内既有先例）。
- 提交显式文件清单 `git add`；中文注记「用户报障 12-18 命令改动回执收敛（方案C）」。
- 测试夹具用中性路径（fixture/dir 等），绝不出现真实个人路径/仓库名。

---

### Task 1: engine 收据文本收敛（纯函数 + 接线）

**Files:**
- Create: `packages/engine/src/services/cmd-receipt.ts`
- Modify: `packages/engine/src/driver/agent-driver.ts`（~3055-3060 收据构造）
- Test: `packages/engine/tests/cmd-receipt.test.ts`（新建）
- Test: 既有钉「命令改动」旧文本的测试随迁（grep `命令改动` packages/engine/tests/ 找齐）

**Interfaces:**
- Produces: `export function cmdChangeSummaryText(paths: readonly string[]): string`——入参相对路径列表，出参收据文本。
- Task 2 的 web 渲染消费同一文本形态（摘要直出），无代码依赖。

- [ ] **Step 1: 写失败的纯函数测试**

```ts
// packages/engine/tests/cmd-receipt.test.ts
// 用户报障 12-18（方案C）：命令改动收据文本收敛——文件名永不平铺，
// 目录分布摘要（一级目录计数，前4+其他；≤5 目录全列；根级归其他）。
import { describe, expect, it } from "vitest";
import { cmdChangeSummaryText } from "../src/services/cmd-receipt.js";

const many = (dir: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${dir}/f${i}.txt`);

describe("cmdChangeSummaryText", () => {
  it("317 文件多目录：前4目录+其他；文本不含任何文件名", () => {
    const paths = [...many("server", 118), ...many("app", 96), ...many("admin", 41), ...many("docs", 25), ...many("play", 20), ...many("tool", 9), ...many("misc", 8)];
    const t = cmdChangeSummaryText(paths);
    expect(t).toBe("命令改动 317 文件 · server 118 · app 96 · admin 41 · docs 25 · 其他 37");
    expect(t).not.toContain("f0.txt");
  });
  it("≤5 目录：全列、无「其他」", () => {
    expect(cmdChangeSummaryText(["a/1", "a/2", "b/3"])).toBe("命令改动 3 文件 · a 2 · b 1");
  });
  it("根级文件归「其他」；同数目录按计数降序（稳定序破平手）", () => {
    expect(cmdChangeSummaryText(["x.txt", "d/1", "y.txt"])).toBe("命令改动 3 文件 · d 1 · 其他 2");
  });
  it("空清单防御：仍出「命令改动 0 文件」", () => {
    expect(cmdChangeSummaryText([])).toBe("命令改动 0 文件");
  });
});
```

- [ ] **Step 2: 跑红**

Run: `cd packages/engine && npx vitest run tests/cmd-receipt.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/engine/src/services/cmd-receipt.ts
// 用户报障 12-18（方案C）：shell-only 轮收据文本收敛——文件名永不平铺
// （317 文件曾整屏平铺），目录分布摘要由路径一级段计数派生。changes
// 载荷（完整清单，改动面板数据源）不受影响——文本只是展示摘要。
export function cmdChangeSummaryText(paths: readonly string[]): string {
  const dirs = new Map<string, number>();
  let rootFiles = 0;
  for (const p of paths) {
    const i = p.indexOf("/");
    if (i <= 0) rootFiles += 1; // 根级（无一级目录）归「其他」
    else dirs.set(p.slice(0, i), (dirs.get(p.slice(0, i)) ?? 0) + 1);
  }
  const ranked = [...dirs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shown = ranked.slice(0, 4);
  const rest = ranked.slice(4).reduce((n, [, c]) => n + c, 0) + rootFiles;
  const parts = ranked.length <= 5
    ? ranked.map(([d, n]) => `${d} ${n}`)
    : [...shown.map(([d, n]) => `${d} ${n}`), ...(rest > 0 ? [`其他 ${rest}`] : [])];
  return `命令改动 ${paths.length} 文件${parts.length > 0 ? ` · ${parts.join(" · ")}` : ""}`;
}
```

（注意 ≤5 目录分支中 rootFiles 的归位：目录数 ≤5 时根级文件并入尾「其他」——`rest` 计算保持，若 `ranked.length <= 5 && rootFiles > 0` 追加 `其他 N`。实现时把两分支统一为：`shown = ranked.length<=5 ? ranked : ranked.slice(0,4)`；`rest = 尾部计数和 + rootFiles`；`rest>0` 追加——上述测试 3 的期望「d 1 · 其他 2」即此语义，以测试为准修实现细节。）

- [ ] **Step 4: 跑绿**

Run: `cd packages/engine && npx vitest run tests/cmd-receipt.test.ts`
Expected: PASS 4/4。

- [ ] **Step 5: 接线 agent-driver**

`packages/engine/src/driver/agent-driver.ts` ~3060：

```ts
            // 用户报障 12-18（方案C）：收据文本收敛——目录分布摘要，文件名
            // 永不平铺（完整清单在 changes 载荷，改动面板照旧消费）。
            const receiptText =
              netFiles.length > 0 ? netRender.text : cmdChangeSummaryText([...fpRows.keys()]);
```

顶部 import 加 `cmdChangeSummaryText`（照文件既有 import 分组）。grep `命令改动` packages/engine/tests/ 与 packages/cli/tests/ 找既有钉旧文本（`${...} 文件：${join}` 形）的测试随迁为分布形。

- [ ] **Step 6: 全量 + 提交**

Run: `cd packages/engine && npx vitest run && npx tsc -p tsconfig.json --noEmit`
Expected: 全绿。

```bash
git add packages/engine/src/services/cmd-receipt.ts packages/engine/src/driver/agent-driver.ts packages/engine/tests/cmd-receipt.test.ts <随迁的测试文件，显式列出>
git commit -m "feat(engine): 命令改动收据文本收敛——目录分布摘要（用户报障 12-18 方案C）"
```

---

### Task 2: web 原位展开（CmdChangeReceipt 组件）

**Files:**
- Create: `packages/web/src/components/CmdChangeReceipt.tsx`
- Modify: `packages/web/src/components/HistoryList.tsx`（notice 分支族识别，~148 `NoticeBubble` 挂载处）
- Modify: `packages/web/src/styles/00-base.css`（尾部加法块）
- Test: `packages/web/tests/cmd-change-receipt.test.tsx`（新建）

**Interfaces:**
- Consumes: `entry.changes: readonly { path: string; ... }[]`（engine 协议 HistoryChange，web 侧 HistoryEntry.changes 既有字段）；Task 1 的文本形态（直出）。
- Produces: `<CmdChangeReceipt text={entry.text} changes={entry.changes} />`；CSS 类 `.cmd-receipt / .cmd-file / .cmd-files-full / .cmd-toggle`。

- [ ] **Step 1: 写失败的组件测试**

```tsx
// packages/web/tests/cmd-change-receipt.test.tsx
// 用户报障 12-18（方案C）：命令改动回执原位展开——摘要直出（无文件名平铺）、
// 展开见前10+其余M、展开全部有滚动帽、收起回摘要；非本族 notice 零沾染。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HistoryList } from "../src/components/HistoryList.js";
import { decl } from "./css-test-utils.js";
import type { HistoryEntry } from "../src/protocol.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  document.body.innerHTML = "";
});
const click = (el: Element | null): void => {
  act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
};

const files = Array.from({ length: 12 }, (_, i) => ({ path: `d/file-${i}.txt`, op: "edit" as const, writes: 1 }));
const receipt: HistoryEntry = { kind: "notice", text: "命令改动 12 文件 · d 12", changes: files };

describe("命令改动回执（方案C）", () => {
  it("默认摘要行：文本直出，零文件名平铺，带「展开」", () => {
    const c = mount(<HistoryList history={[receipt]} />);
    const row = c.querySelector(".cmd-receipt");
    expect(row?.textContent).toContain("命令改动 12 文件");
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(0);
    expect(row?.querySelector(".cmd-toggle")?.textContent).toBe("展开");
  });
  it("展开：前 10 文件 + 「其余 2 个文件」+ 展开全部；再展开全部见 12 行滚动帽；收起回摘要", () => {
    const c = mount(<HistoryList history={[receipt]} />);
    click(c.querySelector(".cmd-toggle"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(10);
    expect(c.textContent).toContain("其余 2 个文件");
    click(c.querySelector(".cmd-all"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(12);
    click(c.querySelector(".cmd-toggle"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(0);
    expect(c.querySelector(".cmd-receipt")).not.toBeNull();
  });
  it("非本族 notice（stats/event/系统消息）零沾染——无 cmd-* 类", () => {
    const c = mount(<HistoryList history={[
      { kind: "notice", text: "耗时 2.8s · 模型 2.6s" },
      { kind: "notice", text: "↪ 已恢复 demo · 9 条消息" },
    ]} />);
    expect(c.querySelector(".cmd-receipt")).toBeNull();
    expect(c.querySelectorAll(".notice-bub").length).toBeGreaterThanOrEqual(2);
  });
  it("旧史平铺形（带「：」）不误入——照旧 NoticeBubble 渲染", () => {
    const c = mount(<HistoryList history={[{ kind: "notice", text: "命令改动 3 文件：a/1.txt · a/2.txt · b/3.txt", changes: files.slice(0, 3) }]} />);
    expect(c.querySelector(".cmd-receipt")).toBeNull();
    expect(c.querySelector(".notice-bub")).not.toBeNull();
  });
  it("CSSOM：展开全部清单滚动帽 240px + overflow auto；摘要行浅灰底无边框", () => {
    expect(decl(".cmd-files-full", "max-height")).toBe("240px");
    expect(decl(".cmd-files-full", "overflow-y")).toBe("auto");
    expect(decl(".cmd-receipt", "background")).toBe("var(--surface-2)");
    expect(decl(".cmd-receipt", "border")).toBe("0px");
  });
});
```

- [ ] **Step 2: 跑红**

Run: `cd packages/web && npx vitest run tests/cmd-change-receipt.test.tsx`
Expected: FAIL（组件/类不存在；notice 走 NoticeBubble 无 cmd-* 类）。

- [ ] **Step 3: 实现组件**

```tsx
// packages/web/src/components/CmdChangeReceipt.tsx
// 用户报障 12-18（方案C）：「命令改动 N 文件」回执的原位展开形态——
// 摘要行（engine 目录分布文本直出）+ 内嵌清单三态（展开=前10；展开全部=
// 完整清单 240px 滚动帽；收起）。文件名永不默认平铺；完整结构化清单仍走
// 会话改动面板（changes 载荷零改动）。
import { useState } from "react";

const PREVIEW_N = 10;

/** 新格式识别（旧史回执同前缀也带 changes——但其文本是「文件：a · b」平铺形，
 *  不得误入本组件当摘要；新格式是「N 文件( · 分布)?」，无「：」）。 */
const CMD_RECEIPT_RE = /^命令改动 \d+ 文件( ·|$)/;

export function CmdChangeReceipt({ text, changes }: {
  readonly text: string;
  readonly changes: readonly { readonly path: string }[];
}): React.JSX.Element {
  const [open, setOpen] = useState<"closed" | "preview" | "full">("closed");
  const paths = changes.map((c) => c.path);
  const shown = open === "full" ? paths : paths.slice(0, PREVIEW_N);
  const rest = paths.length - PREVIEW_N;
  return (
    <div className="cmd-receipt-wrap">
      <button type="button" className="cmd-receipt" onClick={() => setOpen(open === "closed" ? "preview" : "closed")}>
        <span className="cmd-receipt-line">{text}</span>
        <span className="cmd-toggle">{open === "closed" ? "展开" : "收起"}</span>
      </button>
      {open !== "closed" ? (
        <div className={open === "full" ? "cmd-files-full" : "cmd-files"}>
          {shown.map((p) => <div key={p} className="cmd-file">{p}</div>)}
          {open === "preview" && rest > 0 ? (
            <button type="button" className="cmd-all" onClick={() => setOpen("full")}>{`… 其余 ${rest} 个文件 · 展开全部`}</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
```

**HistoryList 接线**（notice 分支，`<NoticeBubble entry={entry} ...>` 挂载前）：

```tsx
      // 用户报障 12-18（方案C）：命令改动族（前缀契约 + changes 在场）走
      // 原位展开形态；旧格式史条（文本含文件名、无 changes 或前缀不符）照旧。
      if (entry.changes !== undefined && CMD_RECEIPT_RE.test(entry.text)) {
        return <CmdChangeReceipt text={entry.text} changes={entry.changes} />;
      }
```

（放进 HistoryItem 的 notice case——与 NoticeBubble 分支同位；该函数能读到 entry.changes。）

**CSS**（00-base.css 尾部加法块）：

```css
/* --- 用户报障 12-18（方案C）——「命令改动」回执的原位展开形态 ------------ */
.cmd-receipt {
  display: flex; align-items: center; gap: var(--sp-2);
  width: 100%; padding: var(--sp-1) var(--sp-2);
  border: 0; border-radius: var(--radius-sm);
  background: var(--surface-2);
  color: var(--text-2); font-family: var(--font); font-size: var(--fs-caption);
  line-height: var(--lh-ui); cursor: pointer; text-align: left;
}
.cmd-receipt-line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cmd-toggle { margin-left: auto; flex: none; color: var(--text-3); font-size: var(--fs-caption); }
.cmd-file { font-family: var(--mono); font-size: var(--fs-caption); color: var(--text-2); padding: 0 var(--sp-2); }
.cmd-files { padding-top: var(--sp-1); }
.cmd-files-full { max-height: 240px; overflow-y: auto; padding-top: var(--sp-1); }
.cmd-all { border: 0; background: none; color: var(--accent); font-size: var(--fs-caption); padding: var(--sp-1) var(--sp-2); cursor: pointer; text-align: left; }
```

- [ ] **Step 4: 跑绿 + 邻域**

Run: `cd packages/web && npx vitest run tests/cmd-change-receipt.test.tsx tests/arcL-session-face.test.tsx tests/walkthrough-146-arc-a.test.tsx`
Expected: PASS（系统消息/回执分形族零回归）。

- [ ] **Step 5: 全量 + tsc + 提交**

Run: `cd packages/web && npx vitest run && npx tsc -p tsconfig.json --noEmit`
Expected: 全绿。

```bash
git add packages/web/src/components/CmdChangeReceipt.tsx packages/web/src/components/HistoryList.tsx packages/web/src/styles/00-base.css packages/web/tests/cmd-change-receipt.test.tsx
git commit -m "feat(web): 命令改动回执原位展开（用户报障 12-18 方案C——摘要+前10+全部240px滚动帽）"
```

---

### Task 3: 收口门

- [ ] **Step 1: 引擎重建后 cli 全量**（engine 源改动——跨包 dist 陈旧假红已知仓况）

Run: `cd packages/engine && pnpm build && cd ../cli && npx vitest run`
Expected: 全绿（有「命令改动」旧文本钉随迁漏网在此现形——随迁后复跑）。

- [ ] **Step 2: 扫描钉族**

Run: `cd packages/cli && npx vitest run tests/omega99-165-driver-copy.test.ts tests/omega99-207-cn-warn-receipts.test.ts tests/file-size-discipline.test.ts`
Expected: 全绿（agent-driver.ts 若过白名单帽随迁）。

- [ ] **Step 3: 真机复拍**（摘要+展开态各一张，WEB_DIR=$PWD/dist 先 build）入报告；有钉随迁则显式清单提交。
