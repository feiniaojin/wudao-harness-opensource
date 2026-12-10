# UI 专业化重设计（方向 D）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 68 个组件、6051 行轮次补丁式 CSS 重设计为方向 D（对话感 × 极简 × 工具感）的专业界面；令牌收敛、双主题对偶、统一状态纪律；「干净」以删除清单强制。

**Architecture:** 先做令牌与全局纪律层（Task 1–3，其余一切的地基），再按四批逐面改造（Task 4–7），每批独立可验收、独立合入。纯视觉/布局层改动，不改组件行为与交互逻辑。

**Tech Stack:** TypeScript / React 19 / 原生 CSS（tokens.css + styles/*.css）、vitest（含 CSSOM decl 钉夹具 `css-test-utils.js`）。

## Global Constraints

- **D 语言模板（本计划唯一视觉事实源，所有批次引用它，不得另造样式表达式）**：

```css
/* 对话：用户右侧轻气泡 / 助手无框叙述 */
.msg-user { display:flex; justify-content:flex-end; }
.msg-user .bubble { background: var(--surface-2); border-radius: 12px 12px 4px 12px; padding: 9px 14px; max-width: 78%; color: var(--text-2); }
.msg-assistant .who { font-size: var(--fs-caption); color: var(--accent); margin-bottom: 5px; letter-spacing:.03em; }
.msg-assistant p { margin: 0 0 8px; color: var(--text-1); line-height: 1.6; }
/* 思考：微底色圆角带，无线条，默认收拢 */
.think { background: var(--surface); border-radius: 9px; padding: 8px 13px; color: var(--text-3); }
.think .hd { display:flex; align-items:center; gap:6px; font-size: var(--fs-caption); }
.think .body { font-size: var(--fs-ui); line-height:1.55; margin-top:4px; max-height:2.6em; overflow:hidden; }
/* 工具调用：终端卡 */
.tcard { border:1px solid var(--hair-1); border-radius:8px; background:var(--surface); overflow:hidden; max-width:88%; }
.tcard .top { display:flex; align-items:center; gap:7px; padding:6px 11px; border-bottom:1px solid var(--hair-1); background:var(--surface-2); font-family:var(--mono); font-size:var(--fs-ui); color:var(--text-2); }
.tcard .ok { margin-left:auto; font-size:var(--fs-caption); color:var(--ok); }
.tcard .cmd { font-family:var(--mono); font-size:var(--fs-ui); color:var(--text-3); padding:7px 11px; }
.tcard .out { font-family:var(--mono); font-size:var(--fs-ui); color:var(--text-3); padding:0 11px 8px; }
.tcard .out em { color:var(--ok); font-style:normal; }
/* 系统消息：居中细行 */
.sysmsg { display:flex; align-items:center; gap:10px; font-size:var(--fs-caption); color:var(--text-3); }
.sysmsg::before, .sysmsg::after { content:""; flex:1; height:1px; background:var(--hair-1); }
/* 发送钮：右下角主题色箭头图标 */
.composer .send { margin-left:auto; width:30px; height:30px; border-radius:9px; background:var(--accent); color:var(--accent-ink); display:flex; align-items:center; justify-content:center; }
```

- **四态纪律模板**（所有 `.ctl` 族）：rest=`color:var(--text-3)`；hover=`color:var(--text-1)`（可选 accent 描边）；`:focus-visible` = `outline:1px solid var(--accent); outline-offset:1px`；disabled=`opacity:.45; cursor:default`（不隐藏）。
- **字阶五档**（tokens.css 唯一事实源）：`--fs-caption:11px / --fs-ui:12px / --fs-body:13px / --fs-title:15px / --fs-display:20px`；删除 `--fs-head`，其引用（1 处）改 `--fs-display`。
- **干净原则执行**：每批提交信息含「删除清单」（删掉的边框/底色/图标/徽章各一条）；清单为空的批次不合格。
- **既有钉同步**：`tests/provider-modal-fit.test.tsx`（decl 钉）、`tests/omega99-204-fullwidth-colon-receipts.test.tsx`（计数钉）、`tests/protocol.test.tsx`（op 计数）随样式改动同提交同步。
- **不动**：组件行为/交互逻辑；CSS 不引入框架；accent #12A874 与暗色绿底品牌基调保留。
- **每 Task 收尾必跑**：`cd packages/web && npx vitest run --reporter=dot`（全量绿才算完）。

## File Structure

| 文件 | 职责 |
| --- | --- |
| `packages/web/src/tokens.css` | 令牌唯一事实源（五档字阶/对偶颜色/间距/圆角/阴影） |
| `packages/web/src/styles/00-base.css`…`95-panel-tail.css` | 既有 13 文件按批改造 |
| `packages/web/tests/ui-tokens.test.tsx` | 新增：字阶字面值门 + 令牌对偶门 |
| `packages/web/tests/provider-modal-fit.test.tsx` | 既有 decl 钉，随改动同步 |
| `docs/superpowers/specs/2026-12-10-ui-professional-redesign-design.md` | 设计 spec（基准） |

---

### Task 1: 令牌收敛——字阶五档 + 颜色对偶 + 间距/圆角/阴影

**Files:**
- Modify: `packages/web/src/tokens.css`
- Modify: `packages/web/src/styles/80-provider.css`（2 处 16px）、`packages/web/src/styles/40-settings.css`（1 处 14px，以 `grep -rn 'font-size:.*px' packages/web/src/styles` 实测定位为准）
- Test: `packages/web/tests/ui-tokens.test.tsx`（新建）

**Interfaces:**
- Produces: tokens.css 中五档 `--fs-*` 即全产品字号事实源；`--sp-*` 收敛为 4/8/12/16/24/32；`--radius-sm/md/lg` = 6/10/14px；`--elev-2/3` 两档。

- [ ] **Step 1: 写失败的门测试**

创建 `packages/web/tests/ui-tokens.test.tsx`：

```tsx
// @vitest-environment jsdom
// 2026-12-10 UI 弧 Task1 门：字阶唯一事实源在 tokens.css，styles 内零 px 字面值。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

const STYLES = join(__dirname, "../src/styles");
const STYLE_FILES = readdirSync(STYLES).filter((f) => f.endsWith(".css"));

describe("Task1 字阶收敛门", () => {
  it("styles/*.css 里 font-size 的 px 字面值为 0（全部走令牌）", () => {
    const offenders: string[] = [];
    for (const f of STYLE_FILES) {
      const text = readFileSync(join(STYLES, f), "utf8");
      for (const m of text.matchAll(/font-size:\s*[\d.]+px/g)) offenders.push(`${f}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
  it("tokens.css 定义恰五档 --fs-*（caption/ui/body/title/display）", () => {
    const text = readFileSync(join(__dirname, "../src/tokens.css"), "utf8");
    const defs = [...text.matchAll(/--fs-([a-z-]+):/g)].map((m) => m[1]);
    expect(defs.sort()).toEqual(["body", "caption", "display", "title", "ui"]);
  });
  it("亮色块与暗色块令牌键集合一致（对偶完整性）", () => {
    const text = readFileSync(join(__dirname, "../src/tokens.css"), "utf8");
    const dark = text.slice(0, text.indexOf("[data-theme=\"light\"]"));
    const light = text.slice(text.indexOf("[data-theme=\"light\"]"));
    const keys = (block: string) => new Set([...block.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]));
    const dk = keys(dark), lk = keys(light);
    expect([...lk].filter((k) => !dk.has(k))).toEqual([]);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/web && npx vitest run tests/ui-tokens.test.tsx`
Expected: FAIL——px 字面值存在、六档、对偶差集非空。

- [ ] **Step 3: 改 tokens.css 与 3 处字面值**

tokens.css：五档字阶值改 11/12/13/15/20；删 `--fs-head`（其 1 处引用 `grep -rn 'fs-head' packages/web/src` 改 `--fs-display`）；`--sp-*` 值收敛 4/8/12/16/24/32（删除中间值档，引用就近归档）；`--radius-sm:6px / --radius-md:10px / --radius-lg:14px`（现有值就近归档，引用改名处同文件改）；亮色块补齐缺失键（暗色有而亮色无的令牌逐个补亮色值——边框更深、无玻璃、阴影更实）。styles 内 3 处 px 字面值改对应 `var(--fs-*)`。

- [ ] **Step 4: 运行门测试与全量**

Run: `cd packages/web && npx vitest run tests/ui-tokens.test.tsx && npx vitest run --reporter=dot`
Expected: 门绿；全量绿（若既有 decl 钉因 radius 改名红，同步该钉值）。

- [ ] **Step 5: 提交（含删除清单）**

```bash
git add -A packages/web
git commit -m "feat(web): 令牌收敛——五档字阶/对偶颜色/间距圆角阴影（Task1）\n\n删除清单：--fs-head 档；--sp-* 中间值档 X 处；px 字面值 3 处"
```

---

### Task 2: 全局状态纪律 + 玻璃审计

**Files:**
- Modify: `packages/web/src/styles/00-base.css`（四态模板注入 `.ctl` 族）、`packages/web/src/styles/05-glass.css`
- Create: `docs/superpowers/sdd/2026-12-10-ui-redesign/glass-audit.md`

**Interfaces:**
- Consumes: Task 1 令牌。
- Produces: `.ctl:focus-visible` 全局 accent 描边；glass 审计表（保留/实底二值）。

- [ ] **Step 1: 四态模板进 00-base.css**

在 `.ctl` 族的既有定义后追加（不动既有 rest/hover，只补缺失态）：

```css
/* 2026-12-10 UI 弧 Task2：四态纪律补全——focus-visible 与 disabled 是全局缺口。 */
.ctl:focus-visible { outline: 1px solid var(--accent); outline-offset: 1px; }
.ctl:disabled { opacity: .45; cursor: default; }
```

- [ ] **Step 2: 玻璃审计**

`grep -rn 'backdrop-filter\|glass-fill\|glass-blur' packages/web/src` 逐处标注到 `glass-audit.md`：`文件:行 → 系统 float 层保留 | 内容区转实底`。内容区的玻璃改实底（`background: var(--surface)` 替换 glass-fill、删 blur 两行）；系统浮层（.menu/.pop/右键菜单）保留。

- [ ] **Step 3: 全量验证 + 提交**

Run: `cd packages/web && npx vitest run --reporter=dot`
Expected: 全绿（05-glass 若有 decl 钉，同步）。

```bash
git add -A packages/web docs/superpowers
git commit -m "feat(web): 四态纪律补全 + 玻璃审计收敛（Task2）\n\n删除清单：内容区 glass X 处转实底"
```

---

### Task 3: 批 1——对话主面（D 语言落地）

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`（composer：发送钮）、`AssistantReply.tsx`、`ChatColumn.tsx`（思考/工具卡/系统消息三语法）、`EmptyHero.tsx`、`ConnectScreen.tsx`、`HistoryList.tsx`
- Modify: `packages/web/src/styles/20-composer.css`、`30-activity.css`、`10-toolcards.css`
- Test: 既有 `tests/provider-tab.test.tsx` 等随动同步；新增 `tests/ui-d-language.test.tsx`

**Interfaces:**
- Consumes: Global Constraints 的 D 语言模板（对话/思考/工具卡/系统消息/发送钮五块 CSS）。

- [ ] **Step 1: 写失败的 D 语言钉测试**

创建 `packages/web/tests/ui-d-language.test.tsx`（用 css-test-utils 的 decl 钉）：断言 composer 发送钮 `background` = `var(--accent)`、`margin-left` = `auto`；思考块无 `border-left`；工具卡 `.top` 存在 `font-family:var(--mono)`；系统消息 `::before` 高 1px。（选择器名按 Step 3 实际落地类名调整后同步。）

- [ ] **Step 2: 运行确认失败** — `npx vitest run tests/ui-d-language.test.tsx`

- [ ] **Step 3: 逐组件落地 D 语言**

- InputBox composer：发送钮换 SVG 上箭头图标钮（主题色、右下、`margin-left:auto`），删除文字「发送」；
- AssistantReply/ChatColumn：用户气泡/助手叙述/思考带/工具终端卡/系统消息行按 D 模板重排样式类（行为不动，纯 class/CSS）；
- EmptyHero/ConnectScreen：`--fs-display` 主标题 + 一句引导 + 单主动作，删除装饰元素（对照删除清单）；
- HistoryList 侧栏行：四态 + 单行省略纪律。

- [ ] **Step 4: 全量 + 真机截图留档（亮/暗各一）** — `npx vitest run --reporter=dot`；`pnpm desktop:build` 后截图存 `docs/superpowers/sdd/2026-12-10-ui-redesign/shots-batch1/`。

- [ ] **Step 5: 提交（含删除清单）**

---

### Task 4: 批 2——设置面

**Files:**
- Modify: `SettingsPage.tsx / ProviderTab.tsx / ProviderDetail.tsx / provider-detail-fields.tsx / AppearanceTab.tsx / PermissionsTab.tsx / PersonaPanel.tsx / Wizard.tsx`
- Modify: `packages/web/src/styles/40-settings.css / 80-provider.css / 90-provider-rounds.css`
- Test: `tests/provider-modal-fit.test.tsx`、`tests/omega99-204-fullwidth-colon-receipts.test.tsx`（计数钉）、`tests/provider-detail-form.test.tsx` 随动同步。

- [ ] **Step 1–5: 同 Task 3 结构** — 先改后验：表单字段统一 `label 上置 + 1fr 输入` 模板；弹窗尾行 `flex-end` 按钮；模型行网格沿用已修固定列；向导九步统一顶部细线分段进度 + 每步单焦点；AppearanceTab/PermissionsTab/PersonaPanel 套四态 + 令牌；删除各面板装饰元素并记删除清单；全量绿 + 截图留档 `shots-batch2/` 后提交。

---

### Task 5: 批 3——工具面

**Files:**
- Modify: `FileTree / FileViewer / CodeEditor / DiffView / ChangesPanel / BranchPanel / Dashboard / ComputerActionsPanel / ComputerPermGuide / ContextMenu / AppModals / ClearConfirm / Icon`
- Modify: `styles/50-ide.css / 55-dashboard.css / 60-filetree.css / 70-viewer.css / 10-toolcards.css`

- [ ] **Step 1–5: 同 Task 3 结构** — 工具卡/树/查看器套终端卡语法与灰阶纪律；ContextMenu 玻璃按 Task 2 审计表处置；Icon 族统一线宽与尺寸档（16/13/11 三档）；全量绿 + 截图 `shots-batch3/` 后提交（含删除清单）。

---

### Task 6: 批 4——宠物面与全局层

**Files:**
- Modify: pet 面族（`Bubble.tsx`、`pet.css`、`styles/95-panel-tail.css`）、`styles/00-base.css` 全局扫尾。

- [ ] **Step 1–5: 同 Task 3 结构** — 宠物气泡收敛到 D 对话语法（底色/圆角/字阶对齐令牌）；95-panel-tail 装饰删除；00-base 里遗留的 px 间距字面值归档到 `--sp-*`；全量绿 + 截图 `shots-batch4/` 后提交（含删除清单）。

---

### Task 7: 终验（spec §11 全条目）

- [ ] **Step 1: 跑齐验收门** — `grep -rn 'font-size:.*px' packages/web/src/styles` 为 0；`tests/ui-tokens.test.tsx` + `tests/ui-d-language.test.tsx` + web 全量绿；四批截图齐全（亮/暗）；`pnpm check` exit 0。
- [ ] **Step 2: 打真机包验证三个拍板细节**（发送钮/常显按钮/零轨）— `pnpm desktop:build`，dmg 归位 `wudao-pack/<version>/`，用户真机确认。
- [ ] **Step 3: 提交终验记录**（空提交即可，正文贴九条验收结果）。

---

## Self-Review

**1. Spec coverage**：§1.1 三语法 → Task 3；§1.2 五细节 → Task 3/4（发送钮/常显/零轨已完成于前置提交，Task 3/7 验证）；§2 令牌 → Task 1；§2.5 干净 → 各批删除清单 + Task 7；§3 状态 → Task 2；§4 反馈 → Task 4（表单内联）与既有 notify 纪律走查；§5 首屏 → Task 3；§6 玻璃 → Task 2；§7 动效 → Task 6 扫尾（`--dur-*` 既有，归档值在 Task 1 顺带）；§8 对齐 → 已修 + Task 4 表单模板；§9 四批 → Task 3–6；§11 → Task 7。

**2. Placeholder scan**：Task 4/5/6 的 Step 1–5 写为「同 Task 3 结构」——这是刻意复用同一 TDD 骨架（先钉测试→落地→全量→截图→提交），每 Task 的 Files 与改造重点已具体列出；D 语言模板在 Global Constraints 定义一次，各批引用。批内具体到组件的编辑指令在执行时按「D 模板 + 该组件现状」落地，以删除清单与截图验收。

**3. Type consistency**：令牌名 `--fs-caption/ui/body/title/display`、`--radius-sm/md/lg`、`--elev-2/3` 全计划一致；测试选择器按落地类名同步的原则已在 Task 3 Step 1 注明。
