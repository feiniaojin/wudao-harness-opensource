# UI 打磨弧 G 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 摘要条并入会话流 + composer 工具行永不折行且 chip 定宽 + 发送钮 busy 两态 + Provider 页纯 CRUD（spec: `docs/superpowers/specs/2026-12-16-ui-polish-arc-g-design.md`）。

**Architecture:** 四件独立小弧，全部在 `packages/web`。①②改 BootSummaryBar 的样式与挂载位（组件逻辑不动）；③④是 CSS/组件减法与条件分支。每件独立测试、独立提交，收口统一跑仓库级门。

**Tech Stack:** React 18 + vite + vitest（jsdom）+ `tests/css-test-utils.ts` 的 `decl()` 样式声明钉。

## Global Constraints

- 只在 `wudao-harness/` 写代码；参考项目只读。
- CSS：间距/圆角/字号一律 `var(--sp-N)`/`var(--radius-*)`/`var(--fs-*)` token（代码库既有纪律）；色彩三系（text/surface/accent + warn），不引入新色。
- 测试夹具用中性值（`/Users/tester/`、`example.com`），绝不出现真实个人路径/机器名/竞品名（同步清洗变换不变式）。
- 每任务收尾跑：本任务的定向测试 + 全套件最后统一跑（`pnpm --filter @wudao-org/web test`）+ `npx tsc -p tsconfig.json --noEmit`。
- 收口必跑仓库级门：web 全量 + cli 三扫描钉族（`npx vitest run tests/omega99-165-driver-copy.test.ts tests/omega99-207-cn-warn-receipts.test.ts tests/file-size-discipline.test.ts`，在 `packages/cli`）+ 普查钉随源演进（arc116b content-max / arc119 圆角）。
- 提交用显式文件清单 `git add <files>`，绝不 `git add -A`。
- 中文注释风格与既有文件一致（弧号+理由）。

---

### Task 1: 摘要条流内行形态（CSS 改造）

**Files:**
- Modify: `packages/web/src/styles/20-composer.css`（`.bootbar` 全族，当前在「摘要条（BootSummaryBar）」注释块，约 643-745 行）
- Test: `packages/web/tests/walkthrough-146-arc-a.test.tsx`（BootSummaryBar describe 的 CSS 钉）
- Test: `packages/web/tests/arc119-visual-unification.test.tsx`（md 圆角普查）

**Interfaces:**
- Produces: `.bootbar` 新形态（流内安静行：无卡底/无圆角/无阴影/text-3/caption 档）。Task 2 的挂载迁移依赖此形态。
- 不改 BootSummaryBar.tsx 的 DOM 结构与类名（只改 CSS）——Task 2 才动挂载位。

- [ ] **Step 1: 写失败的 CSS 钉**

在 `tests/walkthrough-146-arc-a.test.tsx` 的 BootSummaryBar describe 里，把 0.5.93 的「融合」钉（`.bootbar[data-open="true"]` 组，含 gap/圆角/发丝分界四断言）**替换**为流内行钉：

```tsx
  // 弧 G ①：流内安静系统行——卡底/圆角/阴影全退役，text-3 caption 档。
  it("流内行形态：无卡底无圆角，text-3 色阶 caption 档", () => {
    expect(decl(".bootbar", "background")).toBe("none");
    expect(decl(".bootbar-head", "background")).toBe("none");
    expect(decl(".bootbar-head", "color")).toBe("var(--text-3)");
    expect(decl(".bootbar-head", "border-radius")).toBeUndefined();
    expect(decl(".bootbar-detail", "background")).toBe("none");
  });
```

注意 `decl()` 对缺失声明抛错——`border-radius` 缺席钉用 try/catch 或查 `decl` 是否有「无规则」断言辅助；若 `decl` 只能抛错，改为：

```tsx
    let radiusGone = false;
    try { decl(".bootbar-head", "border-radius"); } catch { radiusGone = true; }
    expect(radiusGone).toBe(true);
```

- [ ] **Step 2: 跑测试确认红**

Run: `cd packages/web && npx vitest run tests/walkthrough-146-arc-a.test.tsx`
Expected: 新钉 FAIL（当前 .bootbar-head background 是 var(--surface-2)）。

- [ ] **Step 3: 改 CSS**

`20-composer.css` 的 bootbar 块整体替换为（保留原注释块头并追加弧 G 注记）：

```css
/* 弧 G ①（用户报障 12-16「割裂感」）：摘要条从输入框上方的独立卡改为
   会话流内的安静系统行——无卡底/无圆角/无阴影，text-3 caption 档；明细
   展开为缩进块，行间发丝线分隔（119 画布律）。0.5.93 的限宽居中/融合
   圆角/toast-in 随卡形态一并退役（挂载位由弧 G Task 2 迁入流内）。 */
.bootbar {
  display: flex;
  flex-direction: column;
  gap: var(--sp-1);
  color: var(--text-3);
}
.bootbar-head {
  display: flex;
  align-items: center;
  gap: var(--sp-2);
  width: 100%;
  padding: var(--sp-1) 0;
  border: 0;
  background: none;
  color: var(--text-3);
  font-family: var(--font);
  font-size: var(--fs-caption);
  line-height: var(--lh-ui);
  cursor: pointer;
  text-align: left;
}
.bootbar-head:hover { color: var(--text-2); }
.bootbar-head:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.bootbar[data-variant="warn"] .ic { color: var(--warn); flex: none; }
.bootbar-line { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bootbar-caret { margin-left: auto; flex: none; color: var(--text-3); font-size: var(--fs-caption); }
.bootbar-detail {
  display: flex;
  flex-direction: column;
  gap: var(--sp-2);
  padding: 0 0 0 var(--sp-3); /* 缩进代替卡框 */
}
.bootbar-item { display: flex; align-items: flex-start; gap: var(--sp-2); }
.bootbar-item + .bootbar-item { border-top: 1px solid var(--hair-1); padding-top: var(--sp-2); } /* 行间发丝线 */
.bootbar-item .ic { color: var(--warn); flex: none; margin-top: calc(var(--sp-1) / 2); }
.bootbar-item-body { display: flex; flex-direction: column; gap: calc(var(--sp-1) / 2); min-width: 0; }
.bootbar-item-line { color: var(--text-2); font-size: var(--fs-ui); line-height: var(--lh-ui); }
.bootbar-item-note { color: var(--text-3); font-size: var(--fs-caption); line-height: 1.5; white-space: normal; }
.bootbar-item[data-variant="warn"] .bootbar-item-line { color: var(--warn); }
```

同时**删除**这些既有规则（卡形态专属）：`.bootbar` 的 `animation: toast-in`；`.simple .bootbar { max-width: none }`；`.bootbar[data-open="true"]` 三条融合规则（gap/头行上圆角/明细下圆角+border-top）；`.bootbar-detail` 的旧 padding/border-radius/background/animation: pop。`.bootbar-act`、`.bootbar-tools`、`.bootbar-tool` 三块**原样保留**（明细内嵌物，职责不变）。

**注**：`.bootbar` 的 `max-width`/`margin: 0 auto` 本任务**保留不动**——挂载位仍在 composer 区（Task 2 才迁入流内），此时拆限宽会让摘要条重回满宽（提交间回归）。限宽与 content-max 普查位点 7→6 的随迁归 Task 2。

- [ ] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/walkthrough-146-arc-a.test.tsx`
Expected: PASS（DOM 行为钉——折叠/展开/去重/零渲染——不动，仍绿）。

- [ ] **Step 5: 普查钉随源演进**

`tests/arc119-visual-unification.test.tsx` md 档清单**移除**四项：`".bootbar-detail"`、`".bootbar-head"`、`".bootbar[data-open=\"true\"] .bootbar-detail"`、`".bootbar[data-open=\"true\"] .bootbar-head"`（含 146 弧 A 注释行），注记改为「弧 G ①：摘要条入流为无圆角系统行，退出 md 档」。

Run: `npx vitest run tests/arc119-visual-unification.test.tsx`
Expected: PASS。

（content-max 普查 7→6 归 Task 2——本任务 `.bootbar` 仍持 max-width。）

- [ ] **Step 6: Commit**

```bash
git add packages/web/src/styles/20-composer.css packages/web/tests/walkthrough-146-arc-a.test.tsx packages/web/tests/arc119-visual-unification.test.ts packages/web/tests/arc116b-layout-skeleton.test.ts
git commit -m "feat(web): 弧 G ①——摘要条流内行形态（卡底/圆角/toast-in 退役）"
```

---

### Task 2: 摘要条挂载位迁移（三面入流）

**Files:**
- Modify: `packages/web/src/components/SimpleMode.tsx`（~393 行 summaryBar 装配 + ~298 行 hero 渲染区）
- Modify: `packages/web/src/components/SimpleComposer.tsx`（拆 summaryBar 缝）
- Modify: `packages/web/src/components/ChatColumn.tsx`（~316 行 composer 片段的 BootSummaryBar 移入 `.chat` 内 EmptyHero 之后）
- Test: `packages/web/tests/walkthrough-146-arc-a.test.tsx`（装配位钉）
- Test: `packages/web/tests/walkthrough-147-arc-e.test.tsx`、`packages/web/tests/walkthrough-148-arc-f.test.tsx`（高级/buddy 面装配钉）

**Interfaces:**
- Consumes: Task 1 的 `.bootbar` 流内行形态。
- Produces: BootSummaryBar 只在会话流容器内渲染（简洁面 `.chat` 流、高级/buddy 面 `.chat` 内），`SimpleComposer` 的 `summaryBar` prop 拆除。

- [ ] **Step 1: 写失败的装配位钉**

`walkthrough-146-arc-a.test.tsx` 里「SimpleMode 欢迎面装配」describe 的「摘要条挂在输入卡正上方（.simple-composer 首位）」测试改为：

```tsx
  it("空会话：摘要条在会话流内（hero 之下、史区之前），不在 composer 区", () => {
    const c = mount(<SimpleMode {...MODE_PROPS} history={bootHistory} />);
    expect(c.querySelector(".chat .bootbar")).not.toBeNull(); // 流内
    expect(c.querySelector(".simple-composer .bootbar")).toBeNull(); // 不再贴输入卡
    const chat = c.querySelector(".chat") as HTMLElement;
    const hero = c.querySelector(".empty-hero") as HTMLElement | null; // EmptyHero 根类名，以实际为准（见 Step 3 注）
    if (hero !== null) {
      expect(chat.children.indexOf(hero)).toBeLessThan(chat.children.indexOf(c.querySelector(".bootbar") as HTMLElement));
    }
    expect(c.querySelector(".chat .msg-inject")).not.toBeNull(); // 既有钉保形
  });
```

同文件 `arc-e`（高级面）与 `arc-f`（buddy 面）测试里的装配断言同律改：`.ide-right > .chat .bootbar` 在场 + composer 片段（`.inputarea` 同级兄弟）不再有 `.bootbar`。

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/walkthrough-146-arc-a.test.tsx tests/walkthrough-147-arc-e.test.tsx tests/walkthrough-148-arc-f.test.tsx`
Expected: 新装配位 FAIL。

- [ ] **Step 3: 迁移挂载**

- `SimpleMode.tsx`：删 `summaryBar={...}` 装配（~393 行）；在 `{empty ? <EmptyHero /> : null}` 之后、`<SimpleHistoryList ...>` 之前插入：

```tsx
        {/* 弧 G ①：摘要条入流——欢迎态在 hero 之下作为流首条（割裂感
            报障的根治：它属于会话流的系统输出，不是输入卡的附件）。 */}
        {empty && bootNotices.length > 0 ? (
          <BootSummaryBar notices={bootNotices} {...(onTrustAction !== undefined ? { onTrustAction } : {})} />
        ) : null}
```

（`bootNotices`/`onTrustAction` 取自该组件既有变量——与原 393 行装配同源；若变量名不同以现场为准。）
- `SimpleComposer.tsx`：删 `summaryBar` prop 声明（~60 行）、解构（~78 行）与 `{summaryBar}` 渲染位（~81 行）及其注释。
- `ChatColumn.tsx`：删 composer 片段里的 `{bootNotices.length > 0 ? <BootSummaryBar notices={bootNotices} /> : null}`（~316 行，含注释）；在 `.chat` div 内 EmptyHero 块（`{isConversationEmpty(history) ? (<EmptyHero ... />) : null}`，~190 行）之后插入：

```tsx
        {/* 弧 G ①：高级/buddy 面同律——摘要条入流（简洁面 SimpleMode
            同位；onTrustAction 缝不接，明细退指路文案兜底）。 */}
        {welcomeEmpty && bootNotices.length > 0 ? <BootSummaryBar notices={bootNotices} /> : null}
```

（`welcomeEmpty`/`bootNotices` 是 ChatColumn 既有变量——~130/131 行。）

- [ ] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/walkthrough-146-arc-a.test.tsx tests/walkthrough-147-arc-e.test.tsx tests/walkthrough-148-arc-f.test.tsx tests/simple-mode.test.tsx`
Expected: PASS（若 simple-mode/components 等既有套件有 `.simple-composer .bootbar` 断言一并随迁）。

- [ ] **Step 5: 限宽拆除 + 普查随迁**

`20-composer.css` 的 `.bootbar` 删 `max-width: calc(var(--content-max) + var(--sp-8))` 与 `margin: 0 auto`（挂载已入流，流容器限宽）；`.simple .bootbar { max-width: none }` 若 Task 1 未删则此处删。
`tests/arc116b-layout-skeleton.test.tsx` content-max 普查：位点 7→**6**，删 `.bootbar` 的 decl 断言，census 注记补「弧 G ①：摘要条入流，退出限宽族」。

Run: `npx vitest run tests/arc116b-layout-skeleton.test.tsx tests/walkthrough-146-arc-a.test.tsx`
Expected: PASS。

- [ ] **Step 6: tsc + Commit**

Run: `npx tsc -p tsconfig.json --noEmit`（SimpleComposer 拆 prop 后无残留引用）

```bash
git add packages/web/src/components/SimpleMode.tsx packages/web/src/components/SimpleComposer.tsx packages/web/src/components/ChatColumn.tsx packages/web/src/styles/20-composer.css packages/web/tests/walkthrough-146-arc-a.test.tsx packages/web/tests/walkthrough-147-arc-e.test.tsx packages/web/tests/walkthrough-148-arc-f.test.tsx packages/web/tests/arc116b-layout-skeleton.test.tsx
git commit -m "feat(web): 弧 G ①——摘要条挂载位迁入会话流（三面同律）"
```

---

### Task 3: 工具行永不折行 + chip 定宽

**Files:**
- Modify: `packages/web/src/styles/20-composer.css`（~53 行 `.composer-tools`；~119 行 `.chip.model`；附件徽标新增）
- Modify: `packages/web/src/components/ShieldSelector.tsx`（~135 行 chip 类名加 `shield`）
- Modify: `packages/web/src/components/EffortSelector.tsx`（~82 行 chip 类名加 `effort`）
- Test: `packages/web/tests/composer-chips.test.tsx`（或新钉进 `arc116b-layout-skeleton.test.tsx`，任择一处集中）

**Interfaces:**
- Produces: 工具行单行恒定；`.chip.shield`/`.chip.effort` 新类名供 CSS 定宽；附件计数徽标 `.chip.attach .n` 绝对定位。Task 4 的「busy 行宽零变化」依赖本任务的 nowrap。

- [ ] **Step 1: 写失败的 CSS 钉**

```tsx
  // 弧 G ②：工具行永不折行 + chip 定宽（值变宽度不变，行内零 reflow）。
  it("工具行 nowrap + chip 定宽", () => {
    expect(decl(".composer-tools", "flex-wrap")).toBe("nowrap");
    expect(decl(".composer-tools .chip.model", "width")).toBe("11rem");
    expect(decl(".composer-tools .chip.shield", "width")).toBe("4.5rem");
    expect(decl(".composer-tools .chip.effort", "width")).toBe("6.5rem");
    expect(decl(".composer-tools .chip.attach", "position")).toBe("relative");
    expect(decl(".composer-tools .chip.attach .n", "position")).toBe("absolute");
  });
```

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/composer-chips.test.tsx`
Expected: FAIL（flex-wrap 当前 wrap；新类名/定宽缺位）。

- [ ] **Step 3: 实现**

CSS（`20-composer.css`）：

```css
.composer-tools { display: flex; align-items: center; gap: var(--sp-1); flex-wrap: nowrap; } /* 弧 G ②：wrap→nowrap——窄窗永不折两行 */
```

`.chip.model` 的 `max-width: 16rem` 改为 `width: 11rem`（弧 G ②：值变宽度不变——模型名变化不再整排 reflow；超长省略号既有 + title 全名既有）。新增：

```css
/* 弧 G ②：权限档/强度 chip 定宽——按最长档名取齐（shield: accept；effort:
   medium · 中），短档居中；类名由 ShieldSelector/EffortSelector 挂上。 */
.composer-tools .chip.shield { width: 4.5rem; justify-content: center; }
.composer-tools .chip.effort { width: 6.5rem; justify-content: center; }
/* 弧 G ②：附件计数徽标绝对定位右上——计数变化不占行宽。 */
.composer-tools .chip.attach { position: relative; flex: none; }
.composer-tools .chip.attach .n {
  position: absolute;
  top: calc(var(--sp-1) * -1);
  right: calc(var(--sp-1) * -1);
  min-width: 14px;
  height: 14px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--surface);
  font-size: 10px;
  line-height: 14px;
  text-align: center;
  padding: 0 3px;
}
```

工作区 chip：`.composer-tools .chip.work` 的 `max-width: 12rem` 改 `width: 12rem`（帽改定值，省略号+title 既有）。

组件：`ShieldSelector.tsx` ~135 行 `className={`chip${value !== "workspace" ? " sel" : ""}`}` 改 `chip shield${...}`；`EffortSelector.tsx` ~82 行同律加 `effort`。

- [ ] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/composer-chips.test.tsx tests/composer-visual.test.tsx tests/composer-tips.test.tsx`
Expected: PASS。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/styles/20-composer.css packages/web/src/components/ShieldSelector.tsx packages/web/src/components/EffortSelector.tsx packages/web/tests/composer-chips.test.tsx
git commit -m "feat(web): 弧 G ②——工具行 nowrap + chip 定宽（行内零 reflow）"
```

---

### Task 4: 发送钮两态（busy 空输入 → 停止）

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`（~936-960 行 interrupt chip 块退役 + send 钮两态）
- Modify: `packages/web/src/components/icons.tsx`（新增 IconSquare，照 IconArrowUp 模式）
- Test: `packages/web/tests/components.test.tsx`（~201 行「停止 (Esc)」钉随迁）

**Interfaces:**
- Consumes: Task 3 的 nowrap（busy 行宽零变化的最终保证）。
- Produces: busy+空输入时 `.send` 为停止钮（aria-label「停止」，onClick=onInterrupt）；busy+非空输入保持排队发送；工具行 interrupt chip 不存在。

- [ ] **Step 1: 写失败的两态钉**

```tsx
  // 弧 G ③：发送钮两态——busy 且空输入 → 停止（onInterrupt）；busy 且
  // 非空输入 → 排队发送保形。工具行 interrupt chip 退役。
  it("busy+空输入：主钮变停止（aria/接线）；busy+非空：排队发送保持", async () => {
    const onStop = vi.fn();
    // 挂载 busy=true、value="" 的 InputBox（照本文件既有挂载手法）
    const c = mount(<InputBox busy={true} /* …最小必填 props… */ onInterrupt={onStop} onSubmit={vi.fn()} /* … */ />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    expect(send.getAttribute("aria-label")).toBe("停止");
    act(() => { send.click(); });
    expect(onStop).toHaveBeenCalled();
    expect(c.querySelector(".chip.interrupt")).toBeNull();
  });
```

（第二个用例：busy=true 且 draft 塞非空文本 → aria-label 含「排队」、click 走 onSubmit 不走 onInterrupt——照现有排队钉扩展。挂载所需最小 props 以本测试文件既有 InputBox 挂载用例为准照抄。）

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/components.test.tsx`
Expected: 新钉 FAIL；既有 ~201 行「停止 (Esc)」钉也红（chip 将退役——本步一并改掉该断言为「停止钮在 send 位」）。

- [ ] **Step 3: 实现**

`icons.tsx` 新增（IconArrowUp 模式，正方形描边）：

```tsx
export function IconSquare(props: { size?: 16 | 13 | 11; className?: string }): React.JSX.Element {
  const { size = 13, className } = props;
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
```

`InputBox.tsx`：

1. 删工具行的 busy interrupt chip 块（`{busy ? (<button ... className="chip interrupt" ...>停止 (Esc)</button>) : null}`，~937-945 行，含 ω99-152 注释——注释迁至新两态处引注）。
2. send 钮改两态（在 render 前算）：

```tsx
        {/* 弧 G ③：busy 且空输入 → 主钮=停止（■，onInterrupt；Esc 键路径
            既有不动）；busy 且非空 → 排队发送保形（插话按钮入口不能被停止
            挤掉——spec 弧 G 自审裁定）。工具行独立停止 chip 退役（凭空多
            钮撑爆行宽的根治）。 */}
        {(() => {
          const inputEmpty = value.trim() === "" && images.length === 0 && fileDrafts.length === 0;
          const stopMode = busy && inputEmpty;
          return (
            <button
              type="button"
              className={`send${!busy && inputEmpty ? " off" : ""}`}
              onClick={stopMode ? onInterrupt : () => submit()}
              disabled={!connected || sending || (!busy && inputEmpty)}
              aria-label={stopMode ? "停止" : busy ? "排队发送" : "发送"}
            >
              {stopMode ? <IconSquare /> : busy ? <BreathingStar /> : <IconArrowUp size={13} />}
            </button>
          );
        })()}
```

（以现场既有 send 钮结构为准保形——`sending`/`off` 类等条件原样并入；`disabled` 里 busy 分支不再因 inputEmpty 禁用——stop 模式必须可点。）

- [ ] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/components.test.tsx tests/composer-chips.test.tsx tests/simple-mode.test.tsx`
Expected: PASS（~462-474 行的 Esc 钉不受影响——键路径未动）。

- [ ] **Step 5: Commit**

```bash
git add packages/web/src/components/InputBox.tsx packages/web/src/components/icons.tsx packages/web/tests/components.test.tsx
git commit -m "feat(web): 弧 G ③——发送钮两态（busy 空输入变停止，interrupt chip 退役）"
```

---

### Task 5: Provider 页纯 CRUD

**Files:**
- Modify: `packages/web/src/components/provider-detail-form.tsx`（ModelManagerSection 模型行：删「当前」徽标/「使用」钮/「☆ 设为默认」）
- Modify: `packages/web/src/components/ProviderDetail.tsx`（对应 props/onUseRow/onSetBootDefault 缝拆除）
- Modify: `packages/web/src/components/ProviderTab.tsx`（明细装配处的 onUseRow/onSetBootDefault 传参拆除）
- Test: `packages/web/tests/provider-detail-form.test.tsx`、`packages/web/tests/provider-detail.test.tsx`、`packages/web/tests/provider-tab.test.tsx`（既有钉随迁）+ 源缺席钉

**Interfaces:**
- Produces: `ModelManagerSection` props 删 `onUseRow`/`onSetBootDefault`/`defaultModel`（`currentProvider`/`currentModel` 若仅服务徽标也一并删）；模型行只有 名称/ctx/✕ + 添加行 + 拉取。ModelSelector 的「设为默认(下次启动)」footer（`onPersistDefault`）不动——使用决策唯一入口。

- [ ] **Step 1: 写失败的源缺席钉**

```tsx
  // 弧 G ④：Provider 页纯 CRUD——使用决策控件全部退场（唯一入口=会话面
  // 模型选择器）。「当前」「使用」「设为默认」字符串族在明细表单源缺席。
  it("模型行无「当前/使用/☆ 设为默认」——纯信息维护", () => {
    const src = readFileSync("src/components/provider-detail-form.tsx", "utf8");
    expect(src).not.toMatch(/当前会话正在使用/);
    expect(src).not.toMatch(/设为默认/);
    expect(src).not.toContain("onUseRow");
    expect(src).not.toContain("onSetBootDefault");
    // ModelSelector ☆ footer 仍在（使用决策的会话面入口未动）
    const ms = readFileSync("src/components/ModelSelector.tsx", "utf8");
    expect(ms).toContain("设为默认");
  });
```

（`readFileSync` 照 `walkthrough-146-arc-c.test.tsx` 的 `srcOf()` 手法；放 `provider-detail-form.test.tsx`。）

- [ ] **Step 2: 跑测试确认红**

Run: `npx vitest run tests/provider-detail-form.test.tsx`
Expected: FAIL（当前源含这些字符串/props）。

- [ ] **Step 3: 实现减法**

- `provider-detail-form.tsx`：模型行 JSX 删「当前」badge（`model-badge live`）、「使用」button、☆ 星标钮（`onUseRow`/`onSetBootDefault` 的行内消费点）及 props 声明/解构；「☆ 使用——行内即时生效」「☆ 设为默认」注释块随之退役；`useModelRowActions`（~292 行「使用 lane」helper，若仅此消费）整删。
- `ProviderDetail.tsx`：删 `onUseRow`/`onSetBootDefault`/`defaultModel`/`currentProvider`/`currentModel` 中仅为上述控件服务的透传链（~90/310 行注释与缝）。
- `ProviderTab.tsx`：明细装配处删对应实参（命令构造 `模型 → … 已切换` 一族随缝消失）。
- 既有测试（provider-detail-form/provider-detail/provider-tab）里钉「使用/当前/☆」的断言全部删除或反转为缺席钉；钉信息维护（增删行/拉取/密钥）的断言保形。

- [ ] **Step 4: 跑测试确认绿**

Run: `npx vitest run tests/provider-detail-form.test.tsx tests/provider-detail.test.tsx tests/provider-tab.test.tsx tests/provider-modal-fit.test.tsx tests/provider-draft-probe.test.tsx tests/omega99-200-provider-tail-receipts.test.tsx`
Expected: PASS。

- [ ] **Step 5: tsc + Commit**

Run: `npx tsc -p tsconfig.json --noEmit`（props 拆链后无残留引用）

```bash
git add packages/web/src/components/provider-detail-form.tsx packages/web/src/components/ProviderDetail.tsx packages/web/src/components/ProviderTab.tsx packages/web/tests/provider-detail-form.test.tsx packages/web/tests/provider-detail.test.tsx packages/web/tests/provider-tab.test.tsx
git commit -m "feat(web): 弧 G ④——Provider 页纯 CRUD（使用/当前/设为默认退场，入口归模型选择器）"
```

---

### Task 6: 收口门（全量 + 仓库级）

- [ ] **Step 1: web 全量**

Run: `cd packages/web && npx vitest run && npx tsc -p tsconfig.json --noEmit`
Expected: 全绿（普查钉/棘轮红则按「随源演进」协议改钉并归因注记）。

- [ ] **Step 2: cli 扫描钉族**

Run: `cd packages/cli && npx vitest run tests/omega99-165-driver-copy.test.ts tests/omega99-207-cn-warn-receipts.test.ts tests/file-size-discipline.test.ts`
Expected: 全绿（ω99-207 计数若因文案变动 ±1，先自数再改帽）。

- [ ] **Step 3: 提交（若有钉随迁）+ 汇报**

```bash
git add <随迁的测试文件，显式清单>
git commit -m "test(web): 弧 G 收口——普查/扫描钉随源演进"
```
