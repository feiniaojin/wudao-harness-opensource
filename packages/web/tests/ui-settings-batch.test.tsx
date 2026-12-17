// @vitest-environment jsdom
// 2026-12-10 UI 批2（Task 4 设置面）钉：表单字段统一「label 上置 + 1fr 输入」
// 模板；弹窗尾行 flex-end；模型行网格沿用已修固定列；向导顶部细线分段进度；
// 装饰删除（test-result 卡铬 / 徽章边框 / warn 底徽章 / party-popper 字形 /
// 死断点）。先红后绿（css-test-utils 的 decl 钉范式）。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

// vitest 的 jsdom 环境下 import.meta.url 不落盘——测试进程 cwd 恒为
// packages/web（omega 计数钉同域），按 cwd 解析源文件。
const srcOf = (rel: string): string => readFileSync(resolve(rel), "utf8");

/** decl 的布尔姊妹（删除钉用）：selector 族里是否有任何规则声明 prop。 */
const hasDecl = (selector: string, prop: string): boolean => declsOf(selector, prop).length > 0;

/** decl 的收集姊妹（cascade 守卫用）：selector 族里声明 prop 的全部值
 *  （decl 只读首条声明值，看不见 cascade——谁在声明、声明了什么，得整族收）。 */
/** 与 css-test-utils 的 decl 同限：只走顶层 cssRules，@media/@supports
 *  内嵌规则不可见（wizard 媒询钉用源正则绕行——final-fix 备注）。 */
function declsOf(selector: string, prop: string): string[] {
  const out: string[] = [];
  for (const sheet of [...document.styleSheets] as CSSStyleSheet[]) {
    for (const rule of [...sheet.cssRules]) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(selector)) {
        const v = rule.style.getPropertyValue(prop);
        if (v !== "") out.push(v);
      }
    }
  }
  return out;
}

describe("批2 — 表单模板：label 上置 + 1fr 输入", () => {
  it(".detail-field 单列网格：标签在上、输入占满 1fr（6.5rem 侧标签列退役）", () => {
    expect(decl(".provider-detail .detail-field", "grid-template-columns")).toBe("minmax(0, 1fr)");
    expect(decl(".provider-detail .detail-field", "row-gap")).toBe("calc(var(--sp-1) / 2)");
  });
  it("上置标签降 caption 弱档（text-3 + --fs-caption）", () => {
    // 评审修复1 后声明者是 (0,3,0) 的 .detail-group 级规则——钉也升到同形。
    expect(decl(".provider-detail .detail-group .detail-field-label", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".provider-detail .detail-group .detail-field-label", "color")).toBe("var(--text-3)");
  });
  it("评审修复1 —— 弱档色真落渲染层：声明者唯一（无更高特异性的 text-2 反杀）", () => {
    // decl 只读首条声明值，看不见 cascade；整族收集后，color 的声明者必须
    // 只有批2 的 (0,3,0) 规则一条——旧的 .detail-group 级 text-2/min-width
    // 覆写（0,3,0 且位置在前恒胜 0,2,0）已删，无第二个声明者即无反杀。
    expect(declsOf(".detail-field-label", "color")).toEqual(["var(--text-3)"]);
    expect(declsOf(".detail-field-label", "font-size")).toEqual(["var(--fs-caption)"]);
    expect(declsOf(".detail-field-label", "min-width")).toEqual([]); // 4.5rem 旧覆写退役
  });
  it("persona 表单 prefrow 同律：纵向堆叠、标签不设 min-width", () => {
    expect(decl(".persona-form .prefrow", "flex-direction")).toBe("column");
    expect(decl(".persona-form .prefrow .pref-label", "min-width")).toBe("0");
  });
});

describe("批2 — 弹窗尾行 flex-end 按钮", () => {
  it(".pvd-foot 尾行右对齐（既有事实，钉住不回退）", () => {
    expect(decl(".pvd-foot", "justify-content")).toBe("flex-end");
  });
  it("persona 表单提交排同律：右对齐 + hairline 上缘", () => {
    expect(decl(".persona-form > .keyrow", "justify-content")).toBe("flex-end");
    expect(decl(".persona-form > .keyrow", "border-top")).toContain("var(--hair-1)");
  });
});

describe("批2 — 模型行网格沿用已修固定列", () => {
  // 弧 G ④→终审修（弧 H 钉随迁）：状态槽（9rem state 列）随「当前/使用/
  // ☆ 设为默认」退场——四轨收缩为三轨，✕ 回 1.9rem 尾轨。
  it(".model-row 三列固定（1fr / 8rem / 1.9rem），name/ctx 列线不漂移", () => {
    expect(decl(".provider-detail .model-row", "grid-template-columns")).toBe(
      "minmax(0, 1fr) 8rem 1.9rem",
    );
  });
  // 2026-12-10 真机反馈「供应商弹窗：模型名称/上下文长度区域凌乱，添加行与
  // 各行对不齐」——.model-add 原用 max-content×2 收尾，按钮簇宽度不同于行内
  // 列块，把共享的 1fr name 列与 8rem ctx 列顶到不同 x 位置。添加行必须与
  // .model-row 同列线：两模板完全一致；弧 G 终审修后按钮簇 span 起轨由
  // 3/-1 改 2/-1（三轨下占 ctx+✕ 两轨宽，grid 自动排到次行）。
  it("热修：.model-add 与 .model-row 同列线（模板完全一致）", () => {
    const rowTpl = decl(".provider-detail .model-row", "grid-template-columns");
    const addTpl = decl(".provider-detail .model-add", "grid-template-columns");
    expect(addTpl).toBe("minmax(0, 1fr) 8rem 1.9rem");
    // 钉住“共享同一列系统”本身：任一模板改轨，这里先红。
    expect(addTpl).toBe(rowTpl);
    expect(decl(".provider-detail .model-add-actions", "grid-column")).toBe("2 / -1");
    expect(decl(".provider-detail .model-add-actions", "justify-content")).toBe("flex-end");
  });
});

describe("批2 — 向导顶部细线分段进度", () => {
  it("评审修复2 —— 刻度铺满 track 域（卡片顶缘 overlay），段宽=卡宽/步数", () => {
    expect(decl(".wiz-bar", "background")).toBe("var(--accent)");
    // 刻度不再锚在 fill 上（fill 的 inline width 只是 step/total 段，
    // 挂它身上会把 N 个刻度挤进 1/N 宽里）。
    expect(hasDecl(".wiz-bar", "position")).toBe(false);
    const css = srcOf("src/styles/40-settings.css");
    // overlay 在 .wiz 卡上：left/right 撑满卡宽（track），2px 与轨道同高。
    expect(css).toMatch(/\.wiz::after\s*\{[^}]*left:\s*0;[^}]*right:\s*0;[^}]*height:\s*2px;[^}]*--wiz-total/s);
    expect(css).toMatch(/\.wiz::after\s*\{[^}]*background-size:\s*calc\(100% \/ var\(--wiz-total/s);
    expect(css).not.toMatch(/\.wiz-bar::after/);
    // 定位锚：.wiz 卡 relative（decl 会撞 .wizard-overlay 的子串匹配，走源钉）。
    expect(css).toMatch(/\.wiz\s*\{[^}]*position:\s*relative;/s);
  });
  it("Wizard 把步数传给卡片（--wiz-total 只出现在 .wiz 的内联样式上）", () => {
    const wiz = srcOf("src/components/Wizard.tsx");
    expect(wiz.match(/"--wiz-total"/g)?.length).toBe(1); // 字符串字面量恰一次（注释提及不算）
    expect(wiz).toMatch(/className="wiz pop-in" style=\{\{ "--wiz-total"/);
  });
});

describe("批2 — 设置面组头统一", () => {
  it(".model-manager-head 并入 .detail-group-title 语言（caption 档 + text-3 + 字距）", () => {
    expect(decl(".model-manager-head", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".model-manager-head", "color")).toBe("var(--text-3)");
  });
});

describe("批2 — 四态纪律随动", () => {
  it("persona-prompt 的 disabled 态归队全局 .45（原 .5 私值退役）", () => {
    expect(decl(".persona-form textarea.persona-prompt:disabled", "opacity")).toBe(".45");
  });
});

describe("批2 — 删除钉（装饰元素退役）", () => {
  it("test-result 卡铬退役：border-left 状态脊线 + surface-2 底删除（纯语义文本）", () => {
    expect(hasDecl(".provider-detail .test-result", "border-left")).toBe(false);
    expect(hasDecl(".provider-detail .test-result", "background")).toBe(false);
  });
  it("徽章边框退役：.meta.tag 与 .persona-src plain 化", () => {
    expect(hasDecl(".meta.tag", "border-radius")).toBe(false);
    expect(hasDecl(".persona-row .persona-src", "border-radius")).toBe(false);
  });
  it("wizard-badge 的 warn 底徽章退役（纯 warn 文本）", () => {
    expect(hasDecl(".wizard-badge", "background")).toBe(false);
    expect(hasDecl(".wizard-badge", "border-radius")).toBe(false);
  });
  it("完成步 party-popper 装饰字形删除", () => {
    expect(srcOf("src/components/Wizard.tsx")).not.toContain('name="party-popper"');
  });
  it("死断点删除：detail-field 的 720px 堆叠与 420px 行距媒体块退役（基座已单列）", () => {
    const css = srcOf("src/styles/80-provider.css");
    const mediaBlocks = [...css.matchAll(/@media[^{]*\{([\s\S]*?)\n\}/g)].map((m) => m[1] ?? "");
    expect(mediaBlocks.filter((b) => b.includes(".detail-field"))).toEqual([]);
  });
});
