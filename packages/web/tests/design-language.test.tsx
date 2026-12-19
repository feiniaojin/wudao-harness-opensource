// @vitest-environment jsdom
// 墨玉 §L（docs/design/DESIGN-LANGUAGE.md）——设计语言的机器执法。
// 这套件钉的不是「某个值」而是「气质律」：玉灰中性、受光的浮起面、青玉配给、
// 字阶有顶、块有呼吸、回执不是卡、精灵落地。改律先改 DESIGN-LANGUAGE.md，
// 再改这里，再改代码——顺序不可倒（本文件是那段文字的可执行形态）。
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { censusText, convertSource } from "../scripts/cjk-punct.js";
import { createElement } from "react";
import { stylesCss } from "./styles-source.js";
import "../src/styles.css";
import "../src/tokens.css";
import { applyTheme } from "../src/theme.js";
import { decl, mount, prop, unmount } from "./css-test-utils.js";
import { isReceiptNotice } from "../src/receipt-shape.js";
import { AssistantReply } from "../src/components/AssistantReply.js";

afterEach(() => {
  unmount();
  delete document.documentElement.dataset.theme;
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 环境里 import.meta.url 不是 file: 协议（inkline-tokens 能这么读是因为它在
// node 环境跑）——本套件用 cwd（vitest 的 cwd = 包根）解析。
const tokensCss = readFileSync(resolve(process.cwd(), "src/tokens.css"), "utf8");
const petCss = readFileSync(resolve(process.cwd(), "src/pet/pet.css"), "utf8");
// 注释剥离：执法扫的是声明，不是注释里的历史叙述（多次栽在这上面）。
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const stylesCode = stripComments(stylesCss);
const channels = (hex: string): [number, number, number] => {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

// 墨玉 §A1 —— 中性阶梯主题指纹。弧 T1 用户裁定 12-17 官网视觉语言：
// dark=玉灰青相指纹（G 最高、B≥R、差值 1~10——暗色色值本弧逐字未动）；
// light=官网暖灰指纹（#F5F5F2/#F6F6F2 是 R=G>B 的暖灰白：R/G 均 ≥B 且
// R−B ∈ 1~10，可感的暖、不到米黄）。
describe("墨玉 §A1 —— 中性阶梯主题指纹（dark=玉灰青相，light=官网暖灰）", () => {
  for (const theme of ["dark", "light"] as const) {
    it(`${theme}: ${theme === "dark" ? "G 恒为最高通道、B≥R（玉灰不是蓝灰）、差值 1~10（可感不到军绿）" : "R/G 均 ≥B（暖灰不是蓝灰）、R−B 1~10（可感不到米黄）"}`, () => {
      applyTheme(theme);
      for (const token of ["--bg", "--surface", "--surface-2"]) {
        const hex = prop(token);
        if (hex === "#FFFFFF") continue; // 纯白卡面锚：三通道相等，指纹不适用
        const [r, g, b] = channels(hex);
        if (theme === "dark") {
          expect(g, `${token} ${hex}: G 最高`).toBeGreaterThanOrEqual(r);
          expect(g, `${token} ${hex}: G 最高`).toBeGreaterThanOrEqual(b);
          expect(b, `${token} ${hex}: B≥R`).toBeGreaterThanOrEqual(r);
          const spread = g - Math.min(r, b);
          expect(spread, `${token} ${hex}: 青可感`).toBeGreaterThanOrEqual(1);
          expect(spread, `${token} ${hex}: 不到军绿`).toBeLessThanOrEqual(10);
        } else {
          expect(r, `${token} ${hex}: R≥B（弧 T1 官网暖灰）`).toBeGreaterThanOrEqual(b);
          expect(g, `${token} ${hex}: G≥B（弧 T1 官网暖灰）`).toBeGreaterThanOrEqual(b);
          const warm = r - b;
          expect(warm, `${token} ${hex}: 暖可感`).toBeGreaterThanOrEqual(1);
          expect(warm, `${token} ${hex}: 不到米黄`).toBeLessThanOrEqual(10);
        }
      }
    });
  }
});

describe("墨玉 §B —— 受光（反塑料承重律）", () => {
  it("顶光/浅影两枚令牌在场（inset 形态）", () => {
    expect(tokensCss).toContain("--edge-hi:inset 0 1px 0 0");
    expect(tokensCss).toContain("--inset-sh:inset 0 1px 2px 0");
  });
  it("每一档 elevation 都带顶光（var(--edge-hi) 前置）", () => {
    for (const tier of ["--elev-2", "--elev-3"]) /* 2026-12-10 Task1：elev 收敛两档 */ {
      expect(prop(tier).startsWith("var(--edge-hi)"), tier).toBe(true);
    }
  });
  it("三态分派：代码块=凹下面（surface-2 + 浅影），工具卡=静止面（surface + 发丝线）", () => {
    expect(decl(".pre", "background")).toBe("var(--surface-2)");
    expect(decl(".pre", "box-shadow")).toBe("var(--inset-sh)");
    expect(decl(".toolcard", "background")).toBe("var(--surface)");
  });
});

describe("墨玉 §A2 —— 青玉配给", () => {
  it("输入/编辑面聚焦不着色（composer 中性环；拖放=进行中的动作保留 accent）", () => {
    expect(decl(".composer:focus-within", "box-shadow")).not.toContain("accent");
    expect(decl(".composer:focus-within", "box-shadow")).toContain("var(--hair-2)");
    expect(decl(".composer.dragover", "box-shadow")).toContain("accent");
    expect(decl("textarea.wudao-input:focus", "border-color")).toBe("var(--hair-3)");
  });
  it("跳底钮是中性导航，不配青玉", () => {
    expect(decl(".jump-bottom", "background")).toBe("var(--surface)");
    expect(decl(".jump-bottom", "background")).not.toContain("accent");
  });
  it("实底青玉配额：全站规则数 ≤ 12（主 CTA/开关/仪式/选中/状态徽标/用户气泡——枚举制，防扩散）", () => {
    // 弧 T5 用户裁定 12-17 会话流主题色：用户气泡入册（官网绿色用户块
    // 锚点），配额位由 button.wudao.primary:disabled 的字节冗余退役让渡
    // （与基值逐字节相等，零视觉变化）——总数仍 ≤12，不扩门。
    // 12-18 回合总结卡（v5a 终形）：主绿消费面=模型色点（实底一条声明，
    // 环弧走 stroke 不计配额正则），配额位由 .sb-unread/.sb-await 的字节
    // 冗余合并让渡（50-ide，弧 T5 同款交易——两规则体逐字节相等，零视觉
    // 变化）。
    const solid = stylesCode.match(/background: var\(--accent\);/g) ?? [];
    expect(solid.length).toBeLessThanOrEqual(12);
    // 禁用形态：聚焦环带 accent（旧 composer 环的真身）。
    expect(stylesCode).not.toMatch(/focus(-within)?[^{]{0,60}\{[^}]{0,200}rgb\(var\(--accent-rgb\)/);
  });
});

describe("墨玉 §C —— 字", () => {
  it("字阶有顶：display 28 在场；hero 骑 display；正文骑 body", () => {
    expect(tokensCss).toContain("--fs-display:20px");
    expect(decl(".hero h1", "font-size")).toBe("var(--fs-display)");
    expect(decl("body", "font-size")).toBe("var(--fs-body)");
    expect(tokensCss).toContain("--fs-body:14px");
  });
  it("块有呼吸：markdown 块距 sp-4（弧 T2 升档，段距合成 24=官网块间档）、标题再加 sp-2（旧 .35rem≈5.6px 退役）", () => {
    // 弧 T2 用户裁定 12-17（官网视觉语言·区块呼吸）：.md gap sp-3→sp-4——
    // 基线规则主权在并行车道（00-base 只加规则不改既有行），生效值走
    // 00-base 尾部 T2 加法覆写块，decl() 首匹配缝读到基线，故钉随源改
    // 源正则钉覆写块；.md-para margin-bottom sp-2 不动 → 段距 16+8=24px。
    expect(stylesCode).toMatch(/\.md\s*\{[^}]*gap:\s*var\(--sp-4\)/);
    expect(decl(".md", "gap")).toBe("var(--sp-3)"); // 基线规则原样在场
    expect(decl(".md > .md-heading", "margin-top")).toBe("var(--sp-2)");
    expect(stylesCode).not.toContain("gap: .35rem");
  });
  it("人话用人字：文件查看器空态文案不走 mono 栈", () => {
    expect(decl(".viewer-empty", "font-family")).toBe("var(--font)");
  });
});

describe("墨玉 §D —— 形", () => {
  it("回执识别（D4）：耗时/恢复=回执；其余通知不误判", () => {
    expect(isReceiptNotice("耗时 12.4s · 模型 8.1s · 工具 4.3s (2 次)")).toBe(true);
    expect(isReceiptNotice("已恢复 ui-audit · 9 条消息")).toBe(true);
    // 服务端的恢复回执带箭头字形前缀（agent-driver：「↩ 已恢复 …」）——识别前剥掉。
    expect(isReceiptNotice("↩ 已恢复 ui-audit · 9 条消息——这一轮开始前它是这个样子")).toBe(true);
    expect(isReceiptNotice("⚠️ 保存失败：密钥格式不对")).toBe(false);
    expect(isReceiptNotice("")).toBe(false);
  });
  it("回执的上屏形态是安静 meta 行（无底、text-3），不是满宽卡", () => {
    expect(decl(".notice-bub[data-receipt]", "background")).toBe("none");
    expect(decl(".notice-bub[data-receipt]", "color")).toBe("var(--text-3)");
  });
  it("署名恒显（用户令 12-18）：每条 assistant 回复都带「悟道Harness」名（旧 D6 首回合门退役）", () => {
    const c = mount(
      <div>
        <AssistantReply><p>第一条</p></AssistantReply>
        <AssistantReply><p>第二条</p></AssistantReply>
      </div>,
    );
    const names = c.querySelectorAll(".sig-name");
    expect(names).toHaveLength(2);
    for (const n of [...names]) expect(n.textContent).toBe("悟道Harness");
  });
});

describe("墨玉 §F —— 精灵落地（画稿不动，呈现改）", () => {
  it("精灵脚下有地：drop-shadow 沿 alpha 剪影，走通道令牌", () => {
    expect(petCss).toContain("drop-shadow(0 6px 5px rgb(var(--pet-shadow-rgb) / .38))");
    expect(petCss).toContain("--pet-shadow-rgb: 0 0 0;");
  });
  it("审批卡配给：只「允许」实底青玉，次级键中性", () => {
    const always = petCss.slice(petCodeIndex(petCss, "button[data-ask-always]"));
    expect(always.slice(0, 200)).toContain("border: 1px solid var(--hair-2)");
    expect(always.slice(0, 200)).not.toContain("var(--pet-accent);");
  });
});

function petCodeIndex(css: string, sel: string): number {
  const at = css.indexOf(sel);
  if (at < 0) throw new Error(`pet.css missing ${sel}`);
  return at;
}

describe("引擎红线（macOS 12 WKWebView）", () => {
  it("全部 CSS 零 color-mix / :has() / @container", () => {
    const all = stripComments(`${tokensCss}\n${stylesCss}\n${petCss}`);
    expect(all).not.toContain("color-mix(");
    expect(all).not.toContain(":has(");
    expect(all).not.toContain("@container");
  });
});

describe("墨玉 §C1（续）—— 状态条与分组头人话用人字", () => {
  it(".statusline 整条 mono 退役：比例栈为底，机器值经 .mono / seg 类钉回等宽", () => {
    expect(decl(".statusline", "font-family")).toBe("var(--font)");
    expect(decl(".statusline", "font-variant-numeric")).toBe("tabular-nums");
    expect(decl(".statusline .mono", "font-family")).toBe("var(--mono)");
    expect(decl(".statusline .seg-branch", "font-family")).toBe("var(--mono)");
  });
  it("侧栏日期组头（今天/昨天/更早）走比例栈", () => {
    expect(decl(".sb-g", "font-family")).toBe("var(--font)");
  });
});

describe("墨玉 §G —— 中文文案全角标点（ratchet，2026-11-25 起只准减不准增）", () => {
  // census 口径 = scripts/cjk-punct.ts：按词法边界只数「文案区间」（字符串/模板段/
  // JSX 文本）里汉字语境下的半角 , ; : ( )；注释、代码括号、URL、时间不算。
  const SRC = resolve(process.cwd(), "src");
  const walk = (d: string, acc: string[] = []): string[] => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p, acc);
      else if (/\.(tsx|ts)$/.test(f)) acc.push(p);
    }
    return acc;
  };
  it("半角标点处数 ≤ 基线（新增文案一律全角；存量按文件逐批清偿）", () => {
    let total = 0;
    const per: string[] = [];
    for (const f of walk(SRC)) {
      const n = censusText(readFileSync(f, "utf8"), f);
      if (n > 0) {
        total += n;
        per.push(`${relative(SRC, f)} ×${n}`);
      }
    }
    expect(
      total,
      `中文文案里出现了新的半角标点——请用全角（，；：（））。存量清单（前 8）：\n${per.slice(0, 8).join("\n")}`,
    ).toBeLessThanOrEqual(315);
  });
  it("首屏清零：首跑向导与权限选择器（新用户最先读到的两屏）", () => {
    for (const rel of ["components/Wizard.tsx", "components/ShieldSelector.tsx"]) {
      const f = join(SRC, rel);
      expect(censusText(readFileSync(f, "utf8"), f), rel).toBe(0);
    }
  });
  it("census 工具自身的判据：括号按配对、注释与代码不数", () => {
    const sample = [
      "// 注释里的,半角:不数",
      'const a = "测试通过,Key 已保存";',
      'const b = "只读命令(git status 等)放行;其余"; /* 块注释,不数 */',
      "const c = foo(bar(1), \"表情 :)\");",
      'const d = "时间 12:30 https://x.y/a,b";',
      "const e = `accept(默认档) ${x}(已持久化)`;",
    ].join("\n");
    expect(censusText(sample, "x.tsx")).toBe(8); // a:1 b:3 e:4（e 的括号两对）
    expect(convertSource(sample, "x.tsx").out).toContain("只读命令（git status 等）放行；其余");
    expect(convertSource(sample, "x.tsx").out).toContain('foo(bar(1), "表情 :)")'); // 代码与表情不动
  });
});

describe("墨玉 §D（续）—— 设置卡密度", () => {
  it("供应商行是定高单行五列 grid（密度再上一档：两行流式卡也被 2026-12-01 §1 的行列表取代）", () => {
    // 墨玉 §D 的目标是密度（五段纵向卡 162px → 两行流式卡）。本弧再进一步：
    // `.provider-card` 整体退役，换成 `.provider-row` 定高单行（发丝线分隔）。
    // 断言随之迁移到新形态——同一条「密度阶梯」的更高一级，不是回退。
    expect(decl(".provider-row", "display")).toBe("grid");
    expect(decl(".provider-row", "grid-template-columns")).toBe("auto max-content max-content minmax(0, 1fr) max-content");
    // 端点列吃剩余空间且单行省略——「陈旧脆弱」的折行根因修复（§1.2）。
    expect(decl(".provider-row .row-endpoint", "white-space")).toBe("nowrap");
    expect(decl(".provider-row .row-endpoint", "text-overflow")).toBe("ellipsis");
  });
});
