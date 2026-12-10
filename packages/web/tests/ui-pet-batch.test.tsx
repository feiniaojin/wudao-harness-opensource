// @vitest-environment jsdom
// 2026-12-10 UI 专业重设计 Task6 批4 —— 宠物面与全局层钉。
// 范围（brief + carried finding）：① 宠物气泡收敛到 D 对话语法（q 气泡
// surface-2 底 / text-2 字 / --radius-bubble 复合角；字阶全走 --fs-*，pet.css
// 零 px 字号字面量——含 font: 简写）；② 95-panel-tail 装饰删除（accent 左饰条
// /虚线 accent 边/淡染底/徽章底色）；③ 00-base 遗留 px 间距归档 --sp-*；
// ④ 侧栏会话行（.sb-i/.sb-arch-i）四态 + 单行省略 carried-finding 验证钉；
// ⑤ 宠物窗不加载主窗 styles.css——键盘焦点环在 pet.css 自持。
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "../src/styles.css";
import "../src/tokens.css";
import "../src/pet/pet.css";
import { decl } from "./css-test-utils.js";

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

const petCss = readFileSync(join(__dirname, "../src/pet/pet.css"), "utf8");
/** 注释剥离后的 pet.css（说明文字里的退役令牌名不算消费）。 */
const petCode = petCss.replace(/\/\*[\s\S]*?\*\//g, "");

/** 精确选择器版 decl（substring 版会被 .chip.sideqa.on 这类前位同尾类规则截胡）。 */
const declExact = (sel: string, prop: string): string => {
  for (const sheet of [...document.styleSheets] as CSSStyleSheet[]) {
    for (const rule of [...sheet.cssRules]) {
      if (rule instanceof CSSStyleRule && rule.selectorText === sel) {
        const v = rule.style.getPropertyValue(prop);
        if (v !== "") return v;
      }
    }
  }
  throw new Error(`no exact rule ${sel} declares ${prop}`);
};

describe("Task6 批4 —— 宠物气泡 D 对话语法", () => {
  it("q 气泡：surface-2 底 + text-2 字 + --radius-bubble 复合角（与主窗 .bub 同族）", () => {
    expect(decl(".pet-bubble-q", "background")).toBe("var(--surface-2)");
    expect(decl(".pet-bubble-q", "color")).toBe("var(--text-2)");
    expect(decl(".pet-bubble-q", "border-radius")).toBe("var(--radius-bubble)");
  });
  it("pet.css 零 --bubble-user-* 消费（主窗退役的 accent 淡染底不在宠物窗还魂）", () => {
    expect(petCode.includes("--bubble-user")).toBe(false);
  });
  it("ask 卡工具角标：surface-2 底（同 q 气泡族）", () => {
    expect(decl(".pet-bubble-ask-tool", "background")).toBe("var(--surface-2)");
  });
});

describe("Task6 批4 —— pet.css 字阶令牌门", () => {
  it("font-size 与 font: 简写里的 px 字面值为 0（全部走 --fs-*）", () => {
    const offenders: string[] = [];
    for (const m of petCode.matchAll(/font-size:\s*[\d.]+px/g)) offenders.push(m[0]);
    for (const m of petCode.matchAll(/\bfont:\s*[^;{}\n]*[\d.]+px/g)) offenders.push(m[0]);
    expect(offenders).toEqual([]);
  });
  it("气泡容器/阅读面/输入面字阶：ui 档基座、title 档阅读、body 档输入", () => {
    expect(decl('.pet-bubble[data-bubble-state="stream"]', "font-size")).toBe("var(--fs-title)");
    expect(decl('.pet-bubble[data-bubble-state="input"]', "font-size")).toBe("var(--fs-body)");
    expect(decl(".pet-md-heading[data-level=\"1\"]", "font-size")).toBe("var(--fs-title)");
  });
});

describe("Task6 批4 —— 宠物窗键盘焦点环（不加载主窗全局环，pet.css 自持）", () => {
  it("button:focus-visible = 1px accent 描边 + 1px 偏移", () => {
    expect(decl("button:focus-visible", "outline")).toBe("1px solid var(--accent)");
    expect(decl("button:focus-visible", "outline-offset")).toBe("1px");
  });
});

describe("Task6 批4 —— 95-panel-tail 装饰删除", () => {
  it("memory-review-card 的 3px accent 左饰条退役（边框删除）", () => {
    expect(() => decl(".memory-review-card", "border-left")).toThrow();
  });
  it("sideqa：虚线 accent 边 → hair-1 发丝线；accent 淡染底 → 透明", () => {
    expect(declExact(".sideqa", "border")).toBe("1px solid var(--hair-1)");
    expect(declExact(".sideqa", "background")).toBe("transparent");
  });
  it("fork-badge 徽章底色/圆角盒退役（⑂ 裸字符化）", () => {
    expect(() => decl(".fork-badge", "background")).toThrow();
    expect(() => decl(".fork-badge", "border-radius")).toThrow();
  });
  it("sch-session 的 accent 淡染底退役", () => {
    expect(() => decl(".sch-session", "background")).toThrow();
  });
});

describe("Task6 批4 —— 00-base 间距归档", () => {
  it("会话列宽帽的 32px 字面值 → var(--sp-8)", () => {
    expect(decl(".chat", "max-width")).toBe("calc(var(--content-max) + var(--sp-8))");
  });
});

describe("Task6 批4 —— 侧栏会话行四态 + 单行省略（Task3 review carried finding）", () => {
  it(".sb-i 行：rest text-2 / hover text-1；键盘焦点环走全局 :focus-visible", () => {
    expect(decl(".sb-i", "color")).toBe("var(--text-2)");
    expect(decl(".sb-i:hover", "color")).toBe("var(--text-1)");
    expect(decl(":focus-visible", "outline")).toBe("1.5px solid var(--accent)");
  });
  it(".sb-i / .sb-arch-i 标题单行省略（nowrap + ellipsis 链）", () => {
    expect(decl(".sb-i", "white-space")).toBe("nowrap");
    expect(decl(".sb-i .sb-t", "text-overflow")).toBe("ellipsis");
    expect(decl(".sb-arch-i", "white-space")).toBe("nowrap");
    expect(decl(".sb-arch-i .sb-t", "text-overflow")).toBe("ellipsis");
  });
});
