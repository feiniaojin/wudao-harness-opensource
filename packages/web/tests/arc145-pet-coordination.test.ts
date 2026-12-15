// 145 终审记档 M2 清偿 — 宠物面设计语言协调的确定性验收门
// （docs/research/145-ui-arc-review.md §2 根因①「+宠物窗」半边、§5-1 下弧
// 候选 1；蓝图 144-ui-audit-blueprint P4-3）。协调=对齐而非重造：宠物保
// 有自己的视觉人格（品牌绿通道 / 精灵节拍 / 紧凑微刻度），共享的是基元
// 与节奏。宠物窗只加载 tokens.css + pet.css（ω99-97 的 JS 隔离），主窗
// 00-base 的 P1 交互基线、toast 家族、tokens-conformance census 全部够不
// 着本窗——本套件把同族律在第四面钉死：
//   ① 动效 token 消费钉：交互面动效（linger 淡出/拖起/toast 入场/思考
//      呼吸）消费 var(--dur-*)+var(--ease)；PET_BUBBLE_FADE_MS 与
//      --dur-med 跨文件同值。角色生命体征（idle/blink/sway/working 等
//      环境循环）与 TS 耦合的一次性反馈（squash=POKE_SQUASH_MS /
//      release=releaseFlash 450ms）走冻结节拍表——新时长字面量必须先
//      入表（入表=显式决策记名，不是漏网）。
//   ② 交互基线钉：button/input/textarea 颜色四属性 fast 档过渡 +
//      :active brightness(.96)（00-base 同律的本窗自持面）；无 transform
//      弹跳；disabled 恒不参与。
//   ③ hover 钉：实底 CTA 走主窗 button.wudao.primary 同款 brightness
//      (1.08)；低调文字钮提亮族单点持有（五条同体规则归并）；:hover 出现
//      次数 ≥10（145 审计基线 9——归并是规则数减少不是 selector 减少）。
//   ④ 游离值 census：字号零字面量（0.92em 清偿，主窗 code.inline 同款
//      calc 形）；行高/间距存量字面量走冻结清单——on-ladder 间距必须
//      var(--sp-*)；{1,2,3,5,6,10,14,22}px 是 104-220px Rust 固定小窗的
//      宠物紧凑微刻度（主窗 4px 栅格无一档能表达，同主窗白名单光学例外
//      的纪律）；行高 1.65 是迷你聊天面 one-off（omega99-300 同款纪律，
//      与折叠钳制 calc(3 * 1.65em) 数值耦合，不并轨）。
//   ⑤ toast 同族钉：pet 的 toast-in keyframes 与主窗 00-base 字节同形
//      （145 §3.1 同族律延伸到第四面）；.pet-toast 形（radius-lg/elev-2/
//      fs-ui/lh-ui）与 .app-toast 同族不并实现；reduce 直切；底走
//      --surface 不走 glass（透明背 OS 浮窗无窗内内容可糊——裁定记档）。
//   ⑥ 密度档裁定记档：data-density 挂在主窗 .app 子树（tokens.css 密度
//      覆写块的作用域），宠物窗是另一文档（Rust 固定尺寸微窗）——结构上
//      不接入是裁定不是遗漏；零 data-density 消费即 receipts。
//   ⑦ Bubble 输入面裁定 receipts：placeholder 保宠物语气（「问点什么…」
//      是追问/划词快问面；主面 composer 的构建任务语不搬——对齐而非重
//      造）；发送语义已同族（Enter 即发 + IME 组合让位，ω99-309 同
//      ime-guard 模块，行为面在 omega99-201/292 既有钉）。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const srcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");

const petCss = srcOf("pet/pet.css");
const tokensCss = srcOf("tokens.css");
const baseCss = srcOf("styles/00-base.css");
const bubbleTs = srcOf("pet/Bubble.tsx");

/** 注释剥离（census 管线：示例值不算违规）。 */
const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, "");

/** 选择器规则体（`{`…首个 `}`）——单层规则块专用；沿 omega99-278 范式。 */
const ruleBody = (css: string, selector: string): string => {
  const at = css.indexOf(selector);
  if (at === -1) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf("{", at);
  return css.slice(open, css.indexOf("}", open));
};

/** 括号配平的整块提取（@keyframes/@media 嵌套体用）。 */
const block = (css: string, head: string): string => {
  const at = css.indexOf(head);
  if (at === -1) throw new Error(`block not found: ${head}`);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(at, i + 1);
    }
  }
  throw new Error(`unbalanced block: ${head}`);
};

// ---------------------------------------------------------------------------
// ① 动效 token 消费钉
// ---------------------------------------------------------------------------
describe("145 ① — 交互面动效 token 消费", () => {
  it("linger 淡出走 med 档退场（旧 250ms ease 字面量清零）", () => {
    // 锚带次行 position: fixed——reduce 块里的同名 `.pet-bubble {` 更早
    // 出现（mfly-l12 记录的 indexOf 首中陷阱，同款规避）。
    expect(ruleBody(petCss, ".pet-bubble {\n  position: fixed")).toContain(
      "transition: opacity var(--dur-med) var(--ease)",
    );
    expect(stripComments(petCss)).not.toContain("250ms");
  });

  it("拖起（drag）走 fast 档（旧 0.16s ease-out 清零）；blink 恒伴不动", () => {
    const rule = ruleBody(petCss, '[data-pet-state="drag"] .pet-sprite-img');
    expect(rule).toContain("pet-drag var(--dur-fast) var(--ease) 1 forwards");
    expect(rule).toContain("pet-blink 9.6s steps(1, end) infinite");
    expect(stripComments(petCss)).not.toContain("0.16s");
  });

  it("toast 入场并轨 toast-in（dur-med + 单一 ease）", () => {
    // 同上：reduce 块的同名规则在主规则之前，锚带次行 position: fixed。
    expect(ruleBody(petCss, ".pet-toast {\n  position: fixed")).toContain(
      "animation: toast-in var(--dur-med) var(--ease)",
    );
  });

  it("「思考中…」呼吸并轨主窗加载语言 --dur-shimmer（两处；旧 1.2s 清零）", () => {
    const hits = stripComments(petCss).match(/pet-thinking-breath var\(--dur-shimmer\)/g) ?? [];
    expect(hits.length).toBe(2); // .pet-bubble-thinking + hint[data-bubble-thinking]
    expect(stripComments(petCss)).not.toContain("1.2s");
  });

  it("PET_BUBBLE_FADE_MS 与 --dur-med 跨文件同值（TS 定时器与 CSS 过渡不脱拍）", () => {
    const durMed = /--dur-med:\s*(\d+)ms/.exec(tokensCss)?.[1];
    expect(durMed).toBeDefined();
    const fade = /export const PET_BUBBLE_FADE_MS = (\d+);/.exec(bubbleTs)?.[1];
    expect(fade).toBeDefined();
    expect(fade).toBe(durMed);
  });
});

// ---------------------------------------------------------------------------
// ①b 时长字面量 census —— 角色生命体征/TS 耦合节拍冻结节
// ---------------------------------------------------------------------------
describe("145 ①b — 时长字面量冻结表（角色节拍入册，新值=显式决策）", () => {
  // 环境循环（idle super-cycle/blink 密眨/各态摆动/sway/脑波三档）与 TS
  // 耦合一次性反馈（squash 0.6s=POKE_SQUASH_MS / release 0.45s=releaseFlash）。
  // 这些是精灵的编舞值（D8 打扰纪律用户令 09-07 逐项裁定），不是 UI 动效
  // ——不并 dur-* 表；表外新时长必须先改这里并记名。
  const CHARACTER_RHYTHM = new Set([
    "12s", "9.6s", "2.2s", "0.6s", "1s", "1.6s", "0.7s",
    "0.45s", "4.8s", "4.2s", "2.6s", "1.4s",
  ]);

  it("pet.css 全部时长字面量 ∈ 冻结表（tokens-conformance 的 duration 门对第四面的延伸）", () => {
    const css = stripComments(petCss);
    const found: string[] = [];
    for (const m of css.matchAll(/(?:transition|animation)[^;{}]*;?/g)) {
      found.push(...[...m[0].matchAll(/\b(\d+)ms\b/g)].map((x) => x[1]! + "ms"));
      found.push(...[...m[0].matchAll(/\b\d*\.?\d+s\b/g)].map((x) => x[0]!));
    }
    expect(found.length).toBeGreaterThan(0); // 扫描面非空
    const stray = found.filter((d) => !CHARACTER_RHYTHM.has(d));
    expect(stray, `表外时长字面量：${stray.join(",")}`).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ② 交互基线（P1 基线的本窗自持面）
// ---------------------------------------------------------------------------
describe("145 ② — P1 交互基线自持面", () => {
  it("button/input/textarea 颜色四属性 fast 档过渡（00-base 同律；本窗实有控件族）", () => {
    expect(petCss).toMatch(
      /button, input, textarea \{\s*\n\s*transition: background-color var\(--dur-fast\) var\(--ease\), border-color var\(--dur-fast\) var\(--ease\),\s*\n\s*color var\(--dur-fast\) var\(--ease\), opacity var\(--dur-fast\) var\(--ease\);/,
    );
  });

  it("按压反馈 brightness(.96)；无 transform 弹跳；disabled 不参与", () => {
    expect(petCss).toMatch(/button:not\(:disabled\):active \{ filter: brightness\(\.96\); \}/);
    const active = /button:not\(:disabled\):active \{[^}]*\}/.exec(petCss)?.[0] ?? "";
    expect(active).not.toMatch(/transform/);
  });
});

// ---------------------------------------------------------------------------
// ③ hover 钉
// ---------------------------------------------------------------------------
describe("145 ③ — hover 律（CTA 死面起死 + 提亮族归并）", () => {
  it("实底 CTA hover：主窗 button.wudao.primary 同款 brightness(1.08)（send/ask/selection 三组）", () => {
    expect(petCss).toMatch(
      /\.pet-bubble-send:hover:not\(:disabled\),\s*\n\.pet-bubble-ask-actions button:hover:not\(:disabled\),\s*\n\.pet-bubble-selection button:hover:not\(:disabled\) \{\s*\n\s*filter: brightness\(1\.08\);/,
    );
  });

  it("低调文字钮提亮族单点持有（✕/chip 移除/清空/取消/菜单行五selector 同体归并）", () => {
    expect(petCss).toMatch(
      /\.pet-bubble-close:hover,\s*\n\.pet-bubble-chip button:hover,\s*\n\.pet-bubble-chip-clear:hover,\s*\n\.pet-bubble-cancel:hover,\s*\n\.pet-mi:hover \{\s*\n\s*color: var\(--text-1\);/,
    );
  });

  it(":hover 覆盖 ≥10 处（145 审计基线 9——归并减规则不减 selector）", () => {
    const count = (stripComments(petCss).match(/:hover/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(10);
  });
});

// ---------------------------------------------------------------------------
// ④ 游离值 census（字号清零 / 行高·间距冻结清单）
// ---------------------------------------------------------------------------
describe("145 ④ — 游离值 census", () => {
  it("字号零字面量：font-size 与 font 简写均无 px/em 数值（0.92em 清偿为主窗 calc 形）", () => {
    const css = stripComments(petCss);
    expect([...css.matchAll(/font-size\s*:\s*[\d.]/g)]).toEqual([]);
    expect([...css.matchAll(/\bfont:\s*[^;{}]*[\d.]+(px|em)/gi)]).toEqual([]);
    expect(ruleBody(petCss, ".pet-md-code {")).toContain(
      "font-size: calc(var(--fs-body) - 2px)",
    );
  });

  it("行高存量走冻结清单：控件几何（1/16/18/20px）+ 迷你聊天 one-off 1.65；其余全 var", () => {
    const allowed = new Set([
      "1", "16px", "18px", "20px", "1.65",
      "var(--lh-ui)", "var(--lh-body)", "var(--lh-caption)",
    ]);
    const css = stripComments(petCss);
    const values = [...css.matchAll(/line-height\s*:\s*([^;}\n]+)/g)].map((m) => m[1]!.trim());
    expect(values.length).toBeGreaterThan(5);
    const stray = values.filter((v) => !allowed.has(v));
    expect(stray, `清单外行高：${stray.join(",")}`).toEqual([]);
  });

  it("on-ladder 间距必须 var(--sp-*)：padding/margin/gap 声明里 4/8/12/16/24/32px 字面量归零", () => {
    const css = stripComments(petCss);
    const ladder = new Set([4, 8, 12, 16, 24, 32]);
    const found: string[] = [];
    for (const m of css.matchAll(/(?:margin|padding|gap)[a-z-]*\s*:\s*([^;}]+)/g)) {
      for (const v of m[1]!.matchAll(/(-?[\d.]+)px/g)) {
        const n = Math.abs(parseFloat(v[1]!));
        if (ladder.has(n)) found.push(`${m[0].trim()} @ ${v[0]}`);
      }
    }
    expect(found, `on-ladder 间距字面量：${found.join("; ")}`).toEqual([]);
  });

  it("宠物紧凑微刻度冻结：表外间距字面量归零（{1,2,3,5,6,10,14,22}px 是 104-220px 固定小窗的刻度）", () => {
    const compact = new Set([1, 2, 3, 5, 6, 10, 14, 22]);
    const css = stripComments(petCss);
    const found: number[] = [];
    for (const m of css.matchAll(/(?:margin|padding|gap)[a-z-]*\s*:\s*([^;}]+)/g)) {
      const bare = m[1]!.replace(/var\(--[a-z0-9-]+\)/g, "");
      for (const v of bare.matchAll(/(-?[\d.]+)px/g)) found.push(Math.abs(parseFloat(v[1]!)));
    }
    expect(found.length).toBeGreaterThan(20); // 扫描面非空
    const stray = [...new Set(found.filter((n) => !compact.has(n)))];
    expect(stray, `表外间距字面量档：${stray.join(",")}`).toEqual([]);
  });

  it("markdown 字重：标题并轨 --fw-strong；bold 保留真 700（主窗 .md .bold §2.5 豁免同款）", () => {
    expect(ruleBody(petCss, ".pet-md-heading {")).toContain("font-weight: var(--fw-strong)");
    expect(ruleBody(petCss, ".pet-md-bold {")).toContain("font-weight: 700");
  });
});

// ---------------------------------------------------------------------------
// ⑤ toast 家族同形
// ---------------------------------------------------------------------------
describe("145 ⑤ — toast 家族同族（不并实现，形状同源）", () => {
  it("toast-in keyframes 与主窗 00-base 字节同形（145 §3.1 同族律的第四面延伸）", () => {
    expect(block(petCss, "@keyframes toast-in")).toBe(block(baseCss, "@keyframes toast-in"));
    expect(block(petCss, "@keyframes toast-in")).toContain(
      "from { opacity: 0; transform: translateY(4px); }",
    );
  });

  it(".pet-toast 形与 .app-toast 同族：radius-lg / elev-2 / fs-ui+lh-ui / surface 底", () => {
    const body = ruleBody(petCss, ".pet-toast {\n  position: fixed");
    expect(body).toContain("border-radius: var(--radius-lg)");
    expect(body).toContain("box-shadow: var(--elev-2)");
    expect(body).toContain("font: var(--fs-ui)/var(--lh-ui) var(--font)");
    expect(body).toContain("background: var(--surface)");
    // 裁定记档：透明背 OS 浮窗无窗内内容可糊——glass 族是主窗层内语言。
    expect(stripComments(petCss)).not.toContain("var(--glass");
  });

  it("reduce 直切：.pet-toast 的入场在 prefers-reduced-motion 下灭灯（折进既有块）", () => {
    const reduce = block(petCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduce).toContain(".pet-toast");
    expect(ruleBody(reduce, ".pet-toast")).toContain("animation: none");
  });
});

// ---------------------------------------------------------------------------
// ⑥ 密度档裁定记档 + ⑦ Bubble 输入面裁定 receipts
// ---------------------------------------------------------------------------
describe("145 ⑥⑦ — 密度档与输入面裁定 receipts", () => {
  it("密度档不接入是结构裁定：pet 面零 data-density 消费（覆写作用域在主窗 .app 子树）", () => {
    expect(stripComments(petCss)).not.toContain("[data-density");
    expect(tokensCss).toMatch(/\.app\[data-density="roomy"\]/); // 作用域锚：主窗 .app 子树
    for (const f of ["pet/Bubble.tsx", "pet/PetApp.tsx", "pet/main.tsx"]) {
      expect(srcOf(f)).not.toContain("data-density");
    }
  });

  it("placeholder 保宠物语气（裁定 receipts）：快问面不搬主面 composer 构建语", () => {
    expect(bubbleTs).toContain('placeholder="问点什么…"');
    expect(bubbleTs).toContain('placeholder="想问它什么？"');
  });

  it("stream 阅读面行距并轨 --lh-body（旧 1.7 清零）；input 迷你聊天 1.65 one-off 留档", () => {
    expect(ruleBody(petCss, '.pet-bubble[data-bubble-state="stream"]')).toContain(
      "line-height: var(--lh-body)",
    );
    expect(ruleBody(petCss, '.pet-bubble[data-bubble-state="input"]')).toContain(
      "line-height: 1.65",
    );
  });
});
