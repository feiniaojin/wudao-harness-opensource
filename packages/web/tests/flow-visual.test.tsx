// @vitest-environment jsdom
// M64-visual §3 — the conversation-flow restyle: user bubbles (.msg-user
// .bub), the assistant signature row (墨线 §2/task-6: .msg-a = 悟徽标 +
// 「悟道」署名 + .msg-body, no bubble), the tool cards（工具卡弧 T7 收口：
// 旧 .act 活动卡退役——两面均渲染统一卡 ToolCallCard，本套件随迁改钉
// 统一卡契约），the token-derived diff red/green, and the hero
// (52px accent 悟 logo + task chips).
//
// jsdom does not resolve var()/color-mix in getComputedStyle, so color
// assertions read the MOUNTED stylesheet (css:true) through the CSSOM —
// `decl()` returns a rule's declared value, which pins the token derivation
// (var(--accent), color-mix on tokens) exactly; custom properties on <html>
// resolve through getComputedStyle like a browser.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { stylesCss } from "./styles-source.js";
import tokensCss from "../src/tokens.css?raw";
import "../src/styles.css";
import "../src/tokens.css";
import { applyTheme } from "../src/theme.js";
import type { DriverStatus, LiveState } from "../src/protocol.js";
import { HistoryItem } from "../src/components/HistoryList.js";
import { StatusBar } from "../src/components/StatusBar.js";
import { LiveArea, ReasoningBlock } from "../src/components/LiveArea.js";
import { EmptyHero } from "../src/components/EmptyHero.js";
import { DiffView } from "../src/components/DiffView.js";
// F9: the shared visual-suite seams (mount/unmount/decl/prop).
import { decl, mount, prop, unmount } from "./css-test-utils.js";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  unmount();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accent;
});

/** The raw sheet text — the no-raw-color regression guard reads the source,
 *  not the CSSOM (which silently drops what it cannot parse). */
const STYLES_CSS = stylesCss;
const TOKENS_CSS = tokensCss;

// ---------------------------------------------------------------------------
// §3.1 — user bubbles: accent bg, accent-ink text, 16/16/4/16 radii (fix
// round 1: mockup-v2 的精确值回归——墨线 14px 的中间态退役; padding 10px 14px
// is the sheet's whitelisted optical exception), right-aligned, max-width 78%.
// ---------------------------------------------------------------------------
describe("M64-visual §3 — user bubble (.msg-user .bub)", () => {
  it("renders the text inside .msg-user .bub; the prompt-marker chrome is gone", () => {
    const c = mount(<HistoryItem entry={{ kind: "user", text: "帮我修登录页的 bug" }} />);
    const bub = c.querySelector(".msg-user .bub") as HTMLElement;
    expect(bub).not.toBeNull();
    expect(bub.textContent).toContain("帮我修登录页的 bug");
    expect(c.querySelector(".entry-user")).toBeNull();
    expect(c.querySelector(".prompt")).toBeNull();
  });

  it("keeps the first-line echo for multi-line user text (pre-existing behavior)", () => {
    const c = mount(<HistoryItem entry={{ kind: "user", text: "fix the bug\nsecond line" }} />);
    const bub = c.querySelector(".msg-user .bub") as HTMLElement;
    expect(bub.textContent).toContain("fix the bug …");
    expect(bub.textContent).not.toContain("second line");
  });

  // ω99-275: #13 — 气泡底/字改走专用 token（浅色=accent 淡染形；decl 读声明
  // 值不解析 var()——实际色值的对比度由 omega99-275 测试的直算门守）。
  it("rides the tokens: the T5 accent bubble (accent bg + accent-ink), the composed bubble tier, 78% cap, right-aligned", () => {
    mount(<HistoryItem entry={{ kind: "user", text: "x" }} />);
    // 2026-12-10 Task3（D 语言）：轻气泡——中性 surface-2 轻底 + text-2。
    // 弧 T5 用户裁定 12-17 会话流主题色：升 accent 实底 + accent-ink——
    // 官网 .bubble.user 的绿色用户块锚点回归（ink-on-accent 对比由
    // tokens-contrast 的「14px 用户气泡」门执法）。生效值走 00-base 尾部
    // T5 加法覆写块（later-wins），decl() 首匹配缝读到的仍是基线——基线
    // 在场 + 覆写块正则双钉（T2 的 .msg-user margin 同款手法）。
    expect(decl(".msg-user .bub", "background")).toBe("var(--surface-2)"); // 基线规则原样在场
    expect(STYLES_CSS).toMatch(/\.msg-user \.bub\s*\{[^}]*background:\s*var\(--accent\)/);
    expect(STYLES_CSS).toMatch(/\.msg-user \.bub\s*\{[^}]*color:\s*var\(--accent-ink\)/);
    // 排队态（未送达）回落中性轻底——已送达=绿块、未送达=灰块。
    expect(STYLES_CSS).toMatch(/\.msg-user\[data-queued\] \.bub\s*\{[^}]*background:\s*var\(--surface-2\)/);
    // 2026-12-10 Task3（D 语言）：复合角回位（尾角落回对话侧，D 模板钦定；
    // 语义档 --radius-bubble 单名承载）。弧 T1 用户裁定 12-17 官网视觉
    // 语言：主角升官网「气泡 20」档，尾角签名保留。
    expect(decl(".msg-user .bub", "border-radius")).toBe("var(--radius-bubble)");
    expect(prop("--radius-bubble")).toBe("20px 20px 4px 20px");
    expect(decl(".msg-user .bub", "padding")).toBe("9px 14px"); // spec §2 2px-offset optical exception（Task3 D 值）
    expect(decl(".msg-user .bub", "max-width")).toBe("78%");
    expect(decl(".msg-user", "justify-content")).toBe("flex-end");
  });
});

// ---------------------------------------------------------------------------
// §3.2 — assistant: NO bubble; the 墨线 §2/task-6 signature row (16px 小精灵
// 头像 + 「悟道」name); inline code on var(--surface-2).
// ---------------------------------------------------------------------------
describe("墨线 §2 — assistant (.msg-a)", () => {
  it("renders the pet-sprite avatar mount + 悟道 signature above the markdown; no bubble", () => {
    const c = mount(<HistoryItem entry={{ kind: "assistant", text: "修好了 `src/a.ts`" }} />);
    // ω99-275（续，标记见上）— 悟字徽标退役为 .sig-avatar 空挂点（肤图由
    // html[data-pet-skin] 的 CSS 规则给；.sig-glyph 规则保留给「注」徽标，
    // 下方 CSSOM 断言照旧绿）。
    expect(c.querySelector(".msg-a .sig-avatar")).not.toBeNull();
    expect(c.querySelector(".msg-a .sig-glyph")).toBeNull();
    expect(c.querySelector(".msg-a .sig-name")?.textContent).toBe("悟道Harness");
    expect(c.querySelector(".msg-a .bub")).toBeNull();
    // 2026-08-26 §3.1 → 116 弧 B 去框化：正文入 .reply-card 容器（平铺裸底，
    // 卡壳退役——DOM 不变、容器零 border）。
    const card = c.querySelector(".msg-a .reply-card") as HTMLElement;
    expect(card).not.toBeNull();
    expect(decl(".reply-card", "border-radius")).toBe("0");
    expect(decl(".reply-card", "background")).toBe("none");
    expect(decl(".reply-card", "padding")).toBe("0");
    expect(c.querySelector(".msg-a code.inline")?.textContent).toBe("src/a.ts");
  });

  // 墨玉 §D6（2026-11-25）：署名降噪——字重 600→500、色 text-2→text-3：
  // 署名是路标不是标题；名字只在会话首回合出现（AssistantReply.showName）。
  it("the signature row is the D-language .who: fs-caption on --accent; inline code rides var(--surface-2), not the accent", () => {
    mount(<HistoryItem entry={{ kind: "assistant", text: "`x`" }} />);
    // 2026-12-10 Task3（D 语言 .who）：署名=accent 路标、caption 档
    //（旧 fs-ui/text-3 中性路标退役）；字重与头像不变。
    expect(decl(".msg-sig", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".msg-sig", "font-weight")).toBe("var(--fw-medium)"); // P2 §2.5 字重令牌化 → 墨玉 §D6 降噪
    expect(decl(".msg-sig", "color")).toBe("var(--accent)");
    expect(decl(".sig-glyph", "background")).toBe("var(--surface-2)");
    expect(decl(".sig-glyph", "color")).toBe("var(--accent)");
    expect(decl("code.inline", "background-color")).toBe("var(--surface-2)");
  });
});

// ---------------------------------------------------------------------------
// §3.3 — tool cards（工具卡弧 T7 收口）: the retired .act family's pins went
// with the card — the unified ToolCallCard contract lives in
// tool-call-card*.test.tsx, and the surviving CSS pins below speak the
// unified card's own classes (.toolcard chrome, the .sr-only status word).
// ---------------------------------------------------------------------------
describe("M64-visual §3 — the unified tool card (.toolcard)", () => {
  it("the card chrome rides the tokens: surface card, hairline border, card radius, the 32px head row", () => {
    expect(decl(".toolcard", "background")).toBe("var(--surface)");
    expect(decl(".toolcard", "border-color")).toBe("var(--hair-1)");
    expect(decl(".toolcard", "border-radius")).toBe("var(--radius-md)");
    expect(decl(".toolcard .head", "min-height")).toBe("32px");
    expect(decl(".toolcard .head", "font-size")).toBe("var(--fs-ui)");
    expect(decl(".sr-only", "position")).toBe("absolute");
    expect(STYLES_CSS).toMatch(/\.sr-only\s*\{/);
  });

  // 弧 T5 用户裁定 12-17 会话流主题色：工具卡精美化——官网产物卡三明治
  // （灰带头/白身/灰带脚）+ elev 档轻柔影 + ✓ 完成态主绿 + 名深字。
  it("T5 sandwich: gray head band + white body + gray foot band, elev-2 soft shadow, ok ✓ in accent, name in text-1", () => {
    // 三明治：灰带头（基线 .head surface-2）+ 白身（tc-in 在 surface）+
    // 灰带脚（tc-out surface-2 + 上缘发丝线）。
    expect(decl(".toolcard .head", "background")).toBe("var(--surface-2)");
    expect(decl(".toolcard .tc-out", "background")).toBe("var(--surface-2)");
    expect(decl(".toolcard .tc-out", "border-top")).toBe("1px solid var(--hair-1)");
    // 卡身 1px hairline + T1 elev 档轻柔影（官网 .mock/.artifact 同用语言；
    // 116 exclusivity 枚举门不含 .toolcard——产物卡族按 T5 裁定例外）。
    expect(decl(".toolcard", "border-color")).toBe("var(--hair-1)");
    expect(decl(".toolcard", "box-shadow")).toBe("var(--elev-2)");
    expect(decl(".toolgroup", "box-shadow")).toBe("var(--elev-2)");
    // ✓ 完成态主绿（err ✕ danger / run sparkle accent 照旧）；名=深字。
    expect(decl('.toolcard[data-status="ok"] .head .st', "color")).toBe("var(--accent)");
    // 组头 ✓ 同律：decl() 首匹配缝会先撞共享几何规则（.toolcard .head .st,
    // .toolgroup > .grp-head .st 的 text-2 基线），组段自己的调色规则按
    // raw-sheet 正则钉（.wiz 同款手法）。
    expect(STYLES_CSS).toMatch(/\.toolgroup > \.grp-head \.st\s*\{[^}]*color:\s*var\(--accent\)/);
    expect(decl(".toolcard .name", "color")).toBe("var(--text-1)");
    expect(decl(".toolgroup .name", "color")).toBe("var(--text-1)");
    // 折叠组成员不吃影与灰带脚——组是卡、成员是列表行。
    expect(decl(".toolgroup .toolcard", "box-shadow")).toBe("none");
    expect(decl(".toolgroup .toolcard .tc-out", "background")).toBe("none");
    // 交付物文件名主色（mono 由 .act-file-card 根承担，T2 已钉）。
    expect(decl(".act-file-name", "color")).toBe("var(--accent)");
  });

  // UI-5 C7-A re-pin (unified card): a TOOL entry with no resultPreview is a
  // COMMITTED event on the wire — tool entries only land at
  // tool_call_finished, so completed reads ✓ ok (err stays ✕); the RUN glyph
  // belongs to the run cards and the running edit card.
  it("a tool entry without a result reads as COMPLETED ✓ (the M3 rule — run is the live surface's state)", () => {
    const c = mount(
      <HistoryItem entry={{ kind: "tool", name: "shell", summary: "npm t" }} />,
    );
    expect(c.querySelector(".toolcard")?.getAttribute("data-status")).toBe("ok");
    expect(c.querySelector(".toolcard .head .st svg.breathe")).toBeNull();
    expect(c.querySelector(".toolcard .head .sr-only")?.textContent).toBe("完成");
    // cssstyle drops var()-bearing `animation:` shorthands — pin the raw sheet
    // (the suite's no-raw-color guard precedent). Task8: the rotation idiom is
    // RETIRED — `.spin`/`@keyframes spin` must stay gone (zero-consumption
    // pin lives in ui-sparkle; this is the local mirror).
    expect(STYLES_CSS).not.toMatch(/\.spin\s*\{/);
    expect(STYLES_CSS).not.toMatch(/@keyframes spin\s*\{/);
  });

  it("the err variant: ✕ + .toolcard.err danger border and head text; the failure reads without expanding", () => {
    const c = mount(
      <HistoryItem entry={{ kind: "tool", name: "shell", summary: "npm t", isError: true, resultPreview: "exit 1: tests failed\nat spec:42" }} />,
    );
    expect(c.querySelector(".toolcard.err")).not.toBeNull();
    expect(c.querySelector(".toolcard")?.getAttribute("data-status")).toBe("err");
    expect(c.querySelector(".toolcard .head .st")?.textContent).toBe("✕"); // the deliberate text glyph
    expect(c.querySelector(".tc-out.err .tc-text")?.textContent).toContain("exit 1: tests failed");
    expect(decl(".toolcard.err", "border-color")).toBe("rgb(var(--danger-rgb) / .4)");
    expect(decl(".toolcard.err .head", "color")).toBe("var(--danger)");
  });

  // 0.3.82（0.3.81 凌乱反馈）→ 工具卡弧 T4：高级面的 edit 条目骑统一卡
  // ToolCallCard——头行（状态符+「edit」名）/ 入参行（path）/ 出参行（diff
  // 体，默认展开——与旧高级卡 default open 同语义）。running 骑
  // data-status="run" + sparkle 呼吸星（会话流四修 Task8 统一工作符号）。
  it("0.3.82→T4: a HistoryItem edit entry renders the unified card; running spins the sparkle", async () => {
    const entry = { kind: "edit", path: "car3d.html", oldString: "makeWheel(-1.42, .86);", newString: "makeWheel(-1.42, .8);" } as const;
    const settled = mount(<HistoryItem entry={{ ...entry }} />);
    const card = settled.querySelector(".toolcard") as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.getAttribute("data-status")).toBe("ok"); // no running flag → settled ✓
    expect(card.getAttribute("data-open")).toBe("true"); // default open — the diff rides the 出参 row
    expect(settled.querySelector(".head .name")?.textContent).toBe("edit");
    expect(settled.querySelector(".tc-in .tc-val")?.textContent).toBe("car3d.html");
    expect(settled.querySelector(".tc-diff .diff")).not.toBeNull(); // the diff body is in the DOM
    expect(settled.textContent).toContain("- makeWheel(-1.42, .86);");
    expect(settled.textContent).toContain("+ makeWheel(-1.42, .8);");
    // The running arm: the in-flight write reads ◐ (sparkle breathing star).
    const live = mount(<HistoryItem entry={{ ...entry }} running={true} />);
    const liveCard = live.querySelector(".toolcard[data-status='run']") as HTMLElement;
    expect(liveCard).not.toBeNull();
    expect(live.querySelector(".toolcard[data-status='run'] .head .st svg.breathe")).not.toBeNull();
    expect(live.querySelector(".toolcard[data-status='run'] .head .sr-only")?.textContent).toBe("进行中");
    // One click folds the diff (the head's toggle contract).
    await act(async () => {
      (live.querySelector(".toolcard .head") as HTMLButtonElement).click();
    });
    expect(live.querySelector(".toolcard")?.getAttribute("data-open")).toBe("false");
    expect(live.querySelector(".diff")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// §3.4 — DiffView: deleted-line tint derived from --danger, added-line from
// --ok (readable in both themes by construction).
// ---------------------------------------------------------------------------
describe("M64-visual §3 — diff red/green on the tokens", () => {
  it("row tints + word-level highlights are channel-token alpha forms on --danger/--ok, no raw rgba", () => {
    expect(decl(".diff .del", "color")).toBe("var(--danger)");
    expect(decl(".diff .del", "background")).toBe("rgb(var(--danger-rgb) / .1)");
    expect(decl(".diff .add", "color")).toBe("var(--ok)");
    expect(decl(".diff .add", "background")).toBe("rgb(var(--ok-rgb) / .1)");
    expect(decl(".diff .del .wchg", "background")).toBe("rgb(var(--danger-rgb) / .3)");
    expect(decl(".diff .add .wchg", "background")).toBe("rgb(var(--ok-rgb) / .3)");
  });

  it("the view still marks rows (behavior unchanged) through the unified card's diff body", async () => {
    // 工具卡弧 T7：挂载目标自退役活动卡换统一卡（出参行默认展开）。
    const c = mount(
      <HistoryItem entry={{ kind: "edit", path: "src/a.ts", oldString: "a\nb", newString: "a\nB" }} />,
    );
    expect(c.textContent).toContain("- b");
    expect(c.textContent).toContain("+ B");
  });
});

// ---------------------------------------------------------------------------
// §3.5 — the empty hero: 52px rounded accent 悟 logo, headline, subtitle,
// three task chips with the SAME prefill wiring.
// ---------------------------------------------------------------------------
describe("M64-visual §3 — EmptyHero", () => {
  it("renders the pet-frame logo (64×40, transparent sprite — 品牌弧 09-15 悟字退役) + welcome headline + intro", () => {
    const c = mount(<EmptyHero />);
    // 品牌弧补丁（09-15 用户令「这段文本上面的小精灵图标去掉」）：欢迎页
    // logo 整体退役——问候语直接领衔（连接卡 logo 是另一景保留）。
    expect(c.querySelector(".hero .logo")).toBeNull();
    // ω99-167: the hero introduces the buddy (用户令「搞点友好的欢迎或者自我介绍」).
    expect(c.querySelector(".hero h1")?.textContent).toContain("你好呀，我是悟道Harness");
    expect(c.querySelector(".hero p")?.textContent).not.toBe("");
  });

  it("ω99-167: NO preset chips of any kind — zero .hero buttons (anti-resurrection)", () => {
    const c = mount(<EmptyHero />);
    expect(c.querySelectorAll(".hero .task").length).toBe(0);
    expect(c.querySelectorAll(".hero .hero-ask").length).toBe(0);
    expect(c.querySelectorAll(".hero button").length).toBe(0); // 修个 bug/写个页面/常用吩咐 一颗都不许回来
    // 2026-12-10 Task3（D 语言·一句引导纪律）：hero-hint 第二行提示退役
    //（主标题 + 一句引导 .hero p + 单主动作；行动引导归 composer）。
    expect(c.querySelector(".hero .hero-hint")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 146 真机走查弧 A（问题 5——主区垂直构图）：欢迎屏动线「问候→CTA→输入」
// 一条线。问候块下沉到视觉中心线附近（hero 不对称内边距，下重上轻）；
// 摘要条贴输入框（.simple-composer 纵列）；发送钮与主 CTA 同族
// （radius-sm + accent——「同屏两个主操作」收口）。 receipts 详钉在
// walkthrough-146-arc-a.test.tsx；本节是布局家族的构图面钉。
// ---------------------------------------------------------------------------
describe("146 走查弧 A — 欢迎屏垂直构图（问题 5）", () => {
  it("问候块下沉：hero 上轻下重的不对称内边距（flex 居中锚点整体下移）", () => {
    expect(decl(".hero", "padding")).toBe("var(--sp-4) var(--sp-4) calc(var(--sp-8) * 2)");
    expect(decl(".hero", "display")).toBe("flex");
    expect(decl(".hero", "flex")).toBe("1");
  });

  it("摘要条贴输入框：.simple-composer 纵列（sp-1 收束），输入卡自带顶距退役", () => {
    expect(decl(".simple .simple-composer", "display")).toBe("flex");
    expect(decl(".simple .simple-composer", "flex-direction")).toBe("column");
    expect(decl(".simple .simple-composer", "gap")).toBe("var(--sp-1)");
    expect(decl(".simple .simple-composer .composer", "margin-top")).toBe("0");
  });

  it("发送钮与主 CTA 同族：同 radius 档 + 同 accent 底（双 CTA 形保持清单不坏）", () => {
    expect(decl(".composer .send", "border-radius")).toBe(decl(".hero .hero-act", "border-radius"));
    expect(decl(".composer .send", "background")).toBe(decl(".hero .hero-act:first-child", "background"));
    // 保持清单·主次双 CTA：主 accent 实底、次描边——对立面原样。
    expect(decl(".hero .hero-act:first-child", "background")).toBe("var(--accent)");
    expect(decl(".hero .hero-act", "border")).toBe("1px solid var(--hair-2)");
  });
});

// ---------------------------------------------------------------------------
// §3.6 — Task 1's deferred raw-color migration: styles.css carries NO raw
// hex/rgba (everything is token-derived — channel-token alpha forms included), the syntax
// palette + overlay live as per-theme tokens, and the red-discipline sweep
// holds: --danger on INTERACTIVE HOVER only at the three enumerated
// destructive sites.
// ---------------------------------------------------------------------------
describe("M64-visual §3 — deferred hex migration + red-discipline sweep", () => {
  // ui-review-r1 I6: the full CSS named-color roster. transparent and
  // currentcolor are DELIBERATELY absent — they are the sheet's sanctioned
  // alpha/inheriting idioms, not raw-color escapes.
  const NAMED_COLORS = [
    "aliceblue", "antiquewhite", "aqua", "aquamarine", "azure", "beige", "bisque", "black", "blanchedalmond",
    "blue", "blueviolet", "brown", "burlywood", "cadetblue", "chartreuse", "chocolate", "coral", "cornflowerblue",
    "cornsilk", "crimson", "cyan", "darkblue", "darkcyan", "darkgoldenrod", "darkgray", "darkgreen", "darkgrey",
    "darkkhaki", "darkmagenta", "darkolivegreen", "darkorange", "darkorchid", "darkred", "darksalmon",
    "darkseagreen", "darkslateblue", "darkslategray", "darkslategrey", "darkturquoise", "darkviolet", "deeppink",
    "deepskyblue", "dimgray", "dimgrey", "dodgerblue", "firebrick", "floralwhite", "forestgreen", "fuchsia",
    "gainsboro", "ghostwhite", "gold", "goldenrod", "gray", "green", "greenyellow", "grey", "honeydew", "hotpink",
    "indianred", "indigo", "ivory", "khaki", "lavender", "lavenderblush", "lawngreen", "lemonchiffon",
    "lightblue", "lightcoral", "lightcyan", "lightgoldenrodyellow", "lightgray", "lightgreen", "lightgrey",
    "lightpink", "lightsalmon", "lightseagreen", "lightskyblue", "lightslategray", "lightslategrey",
    "lightsteelblue", "lightyellow", "lime", "limegreen", "linen", "magenta", "maroon", "mediumaquamarine",
    "mediumblue", "mediumorchid", "mediumpurple", "mediumseagreen", "mediumslateblue", "mediumspringgreen",
    "mediumturquoise", "mediumvioletred", "midnightblue", "mintcream", "mistyrose", "moccasin", "navajowhite",
    "navy", "oldlace", "olive", "olivedrab", "orange", "orangered", "orchid", "palegoldenrod", "palegreen",
    "paleturquoise", "palevioletred", "papayawhip", "peachpuff", "peru", "pink", "plum", "powderblue",
    "purple", "rebeccapurple", "red", "rosybrown", "royalblue", "saddlebrown", "salmon", "sandybrown",
    "seagreen", "seashell", "sienna", "silver", "skyblue", "slateblue", "slategray", "slategrey", "snow",
    "springgreen", "steelblue", "tan", "teal", "thistle", "tomato", "turquoise", "violet", "wheat", "white",
    "whitesmoke", "yellow", "yellowgreen",
  ];

  it("styles.css declares no raw hex, rgb()/hsl()/hwb() literals, or bare named-color keywords (tokens only)", () => {
    expect(STYLES_CSS).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    // rgb( is legal ONLY as the channel-token alpha form rgb(var(--X-rgb) / a):
    // the old desktop WKWebView cannot compute color-mix, so every tint in the
    // sheet must reduce to this engine-safe form; a raw rgb(a,b,c) literal
    // with numeric channels stays banned.
    expect(STYLES_CSS).not.toMatch(/rgba?\((?!var\()/);
    expect(STYLES_CSS).not.toMatch(/\bhsla?\(/);
    expect(STYLES_CSS).not.toMatch(/\bhwb\(/);
    // I6: the keyword sweep scans DECLARATION VALUES only — a color word in
    // a comment, a property name (white-space), or a pseudo-class selector
    // segment (`:hover[data-accent="black"]`) is not a color. Comments are
    // stripped first, then only rule BODIES ({...} interiors) are scanned,
    // so selector/at-rule preludes never feed the roster.
    const noComments = STYLES_CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    const ruleBodies = noComments.match(/\{[^{}]*\}/g) ?? [];
    const declarations = ruleBodies.flatMap((b) => [...b.matchAll(/:\s*[^;{}]+/g)].map((m) => m[0] as string));
    const used = new Set<string>();
    for (const d of declarations) {
      for (const k of NAMED_COLORS) {
        if (new RegExp(`\\b${k}\\b`, "i").test(d)) used.add(k);
      }
    }
    expect([...used].sort(), "bare named-color keywords leaked into styles.css").toEqual([]);
    // The wizard scrim is an alpha form on the bg channel token now (the
    // legacy --shade operand stays archived in tokens.css, unreferenced).
    expect(decl(".wizard-overlay", "background")).toBe("rgb(var(--bg-rgb) / .86)");
    expect(TOKENS_CSS).toMatch(/--shade\s*:\s*#/);
  });

  it("the .tok-* syntax palette rides per-theme tokens", () => {
    expect(decl(".tok-key", "color")).toBe("var(--tok-key)");
    expect(decl(".tok-str", "color")).toBe("var(--tok-str)");
    expect(decl(".tok-com", "color")).toBe("var(--tok-com)");
    expect(decl(".tok-num", "color")).toBe("var(--tok-num)");
    expect(decl(".tok-fn", "color")).toBe("var(--tok-fn)");
    // Dark default resolves; light overrides with its own readable palette.
    expect(prop("--tok-key")).toBe("#c678dd");
    applyTheme("light");
    expect(prop("--tok-key")).not.toBe("#c678dd");
    expect(prop("--tok-key")).not.toBe("");
  });

  it("banner + overlay + simple-error tints are token-derived", () => {
    expect(decl(".banner", "background")).toBe("rgb(var(--warn-rgb) / .12)");
    // ω99-301: the legacy .overlay rule is retired — the family scrim carries
    // the same per-theme token.
    expect(decl(".scrim", "background")).toBe("var(--overlay)");
    expect(decl(".simple-error", "border-color")).toBe("rgb(var(--danger-rgb) / .4)");
    expect(prop("--overlay")).not.toBe("");
    applyTheme("light");
    expect(prop("--overlay")).not.toBe("");
    expect(TOKENS_CSS).toContain("--overlay");
  });

  it("red discipline: --danger on interactive :hover ONLY at the enumerated destructive sites", () => {
    const dangerHovers = new Set<string>();
    for (const sheet of [...document.styleSheets] as CSSStyleSheet[]) {
      for (const rule of [...sheet.cssRules]) {
        // The channel form rgb(var(--danger-rgb) / a) is the same discipline
        // (danger-tinted hover) — the sweep recognizes both spellings.
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(":hover") && (rule.style.cssText.includes("var(--danger)") || rule.style.cssText.includes("var(--danger-rgb)"))) {
          dangerHovers.add(rule.selectorText);
        }
      }
    }
    expect([...dangerHovers].sort()).toEqual([
      ".approval .deny:hover:not(:disabled)",
      // 弧 G ③：interrupt chip 退役（停止位并入发送主钮）——弧 H 死 CSS
      // 清账，规则与枚举行同批摘除。
      // ω99-55: the file-rail × — the image-rail ×'s file-lane twin.
      ".file-card .rm:hover",
      // M79b: the image-rail × — a small destructive affordance inside a
      // chip/thumb.
      ".img-thumb .rm:hover",
      // 2026-12-01 §2: the Key row's 删除 Key — the same small destructive
      // affordance family (removes the stored credential).
      ".provider-detail .key-del:hover:not(:disabled)",
      // round 6: the 0.3.24 model-table × → 2026-12-01 §2 the inline model
      // row's ✕ (the single-form rebuild retired the ModelConfigModal).
      ".provider-detail .model-row .model-remove:hover:not(:disabled)",
      // Task6: the queue-line recall (.recall) retired with the local queue
      // family — the ⏳ bubble's .bub-act owns the destructive affordance.
      // ω99-317: the schedules panel's row delete — the enumerated family's
      // breaker-panel member (same channel-token danger form).
      ".sch-act.sch-del:hover",
      // ω99-279 (516daab9): the search-pop session list's delete × and its
      // confirm-OK state — session deletion is the enumerated family's
      // newest member (del-cancel hover stays surface-2, not danger).
      ".search-pop .session-item .session-del-ok:hover",
      ".search-pop .session-item .session-del:hover",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Final-review F1 — the mockup's .col discipline: the conversation column
// caps to the SAME content width the composer/approval card centers on, so
// messages never misalign with the 752px card on wide windows.
// ---------------------------------------------------------------------------
describe("final-review F1 — the .chat column cap", () => {
  it(".chat's max-width IS the composer's (both center on --content-max + var(--sp-8))", () => {
    expect(decl(".chat", "max-width")).toBe(decl(".composer", "max-width"));
    expect(decl(".chat", "max-width")).toBe("calc(var(--content-max) + var(--sp-8))");
    // The column fills that cap and centers in the shell, like the card.
    expect(decl(".chat", "width")).toBe("100%");
    expect(decl(".chat", "margin")).toBe("0 auto");
  });
});

// ---------------------------------------------------------------------------
// M65-space §2 — edge-to-edge: the app shell fills the window (no 64rem cap
// — the topbar/statusbar strips span the full width and the body bg IS the
// window bg, no second band beside a capped shell), the conversation flow
// hugs the window edge (6px 16px, was .8rem 1rem), and the composer wrap
// sits 12px off the bottom (was 1rem).
// ---------------------------------------------------------------------------
describe("M65-space §2 — edge-to-edge flow", () => {
  it(".chat (the flow) rides the window edge: computed padding 8px 16px", () => {
    // ω99-300: 间距字面归队令牌（零视觉漂移——var 值即原 8px/16px）。
    expect(decl(".chat", "padding")).toBe("var(--sp-2) var(--sp-4)"); // 墨线间距:6→8 (4 的倍数)
  });

  it(".inputarea (the composer wrap) keeps a 12px bottom inset off the window edge", () => {
    expect(decl(".inputarea", "padding")).toBe("var(--sp-1) 0 var(--sp-1)"); // 09-27: 侧撤+底收紧（同宽+底对齐）
  });

  it(".app fills the window: no shell cap, no centering margin — the strips span the full width", () => {
    // The absence is pinned off the raw sheet (decl() throws on an undeclared
    // property, and jsdom cannot express "not declared" through the CSSOM).
    expect(STYLES_CSS).not.toMatch(/\.app\s*\{[^}]*max-width/s);
    expect(STYLES_CSS).not.toMatch(/\.app\s*\{[^}]*margin/s);
    expect(decl(".app", "display")).toBe("flex"); // the rule itself stays live
  });
});

// ---------------------------------------------------------------------------
// 墨线 T10 (spec §5) — the tool-flow timeline panel: LiveArea's list is a
// hairline-separated TIMELINE (.panel > .panel-head[.panel-title +
// .panel-count] + .panel-list), the busy rows riding the UNIFIED run card
// (工具卡弧 Task 5: RunToolCallCard — the same .toolcard shell the history
// commits; no forked CSS — the card chrome yields to the list seams via a
// scoped strip); the statusline is absorbed as the shell's bottom edge row
// (.statusline, 28px caption mono, NO surface band — 墨线下它就是底缘行).
// ---------------------------------------------------------------------------
describe("墨线 T10 — tool-flow timeline panel (.panel) + statusline skin", () => {
  /** The busy-turn snapshot the panel renders — three in-flight tools (one
   *  gating) are the "events" the head counts and the rows timelines. */
  const live: LiveState = {
    reasoning: "l1\nl2\nl3\nthinking hard about it",
    answer: "partial ans",
    busyTools: [
      { name: "read_file", summary: "src/a.ts", gating: false },
      { name: "grep", summary: "panel", gating: false },
      { name: "shell", summary: "npm t", gating: true },
    ],
  };

  it("tool panel: head carries title + mono count; rows are run cards", () => {
    const c = mount(<LiveArea live={live} history={[]}/>);
    expect(c.querySelector(".panel-head .panel-title")?.textContent).toBe("工具流");
    // ω99-160: 计数词随源中文化——钉的是计数与「工具流」标题同现，文案随源走。
    expect(c.querySelector(".panel-count")?.textContent).toMatch(/\d+ 项/);
    expect(c.querySelector(".panel-count")?.textContent).toBe(`${live.busyTools.length} 项`);
    expect(c.querySelectorAll(".panel-list > .toolcard").length).toBe(live.busyTools.length);
  });

  it("#451: no ghost panel — a tool-less turn renders NO 工具流 box", () => {
    // A pure answering turn (the 0.3.81 clutter report): no tools, no
    // reasoning block, nothing queued → the panel must not appear at all
    // (a 「工具流 0 项」head above a bare streaming answer is noise).
    const c = mount(<LiveArea live={{ reasoning: "", answer: "只有回答", busyTools: [] }} history={[]}/>);
    expect(c.querySelector(".panel")).toBeNull();
    expect(c.querySelector(".live-answer")).not.toBeNull(); // the answer still streams
    // …and a real content source alone still opens the panel (Task6: the
    // steering queue no longer opens it — its face is the ⏳ bubble).
    const withReasoning = mount(<LiveArea live={{ reasoning: "想", answer: "", busyTools: [] }} history={[]}/>);
    expect(withReasoning.querySelector(".panel")).not.toBeNull();
  });

  it("工具卡弧 T5: busy rows are RunToolCallCards — .toolcard[data-status=run] (sparkle + name + 入参行 + gating 右缘), head not a button, no 出参 without tail", () => {
    const c = mount(<LiveArea live={live} history={[]}/>);
    const roots = [...c.querySelectorAll(".panel-list > .toolcard")] as HTMLElement[];
    expect(roots.length).toBe(live.busyTools.length);
    expect(roots.map((r) => r.getAttribute("data-status"))).toEqual(["run", "run", "run"]);
    expect(c.querySelector(".toolcard[data-status='run'] .head .st svg.breathe")).not.toBeNull();
    expect(c.querySelector(".toolcard .head .name")?.textContent).toBe("read_file");
    expect(c.querySelector(".toolcard .tc-in .tc-val")?.textContent).toBe("src/a.ts");
    // ω99-160: gating 尾随源中文化——钉的是 gating 尾在场，文案随源走。
    expect(c.querySelector(".toolcard .head .dur.gating")?.textContent).toContain("检查中");
    expect((c.querySelector(".toolcard .head") as HTMLElement)?.tagName).toBe("DIV"); // not a button — nothing to expand while busy
    expect(c.querySelector(".toolcard .tc-out")).toBeNull(); // no tail in this snapshot
  });

  // T5 寄存项 (controller r1, T11 scope) → 会话流四修 Task8: the working
  // glyph is now the sparkle breathing star (`<Icon name="sparkle"
  // className="breathe" />` — 全应用唯一工作符号), not a forked animation.
  it("the busy glyph is the sparkle breathing star: svg.breathe, the slot carries no braille frames", () => {
    const c = mount(<LiveArea live={live} history={[]}/>);
    expect(c.querySelector(".toolcard[data-status='run'] .head .st svg.breathe")).not.toBeNull();
    // The glyph is the svg alone — the braille text frames are gone.
    expect(c.querySelector(".toolcard[data-status='run'] .head .st")?.textContent).toBe("");
  });

  it("the reasoning head / answer ride the same timeline (hairline children of .panel-list)", () => {
    const c = mount(<LiveArea live={live} history={[]}/>);
    expect(c.querySelector(".panel-list > details.reasoning")).not.toBeNull();
    // 2026-08-26 §3.2: the answer moved OUT of the timeline — it rides below
    // the panel in the same AssistantReply card the history commits.
    expect(c.querySelector(".panel-list .live-answer")).toBeNull();
    const ans = c.querySelector(".live-answer") as HTMLElement;
    expect(ans.closest(".panel-list")).toBeNull();
    expect(ans.querySelector(".reply-card")).not.toBeNull();
    expect(ans.querySelector(".reply-card")?.textContent).toBe("partial ans▌"); // byline excluded
    // Task6: the .steer queue line retired — the ⏳ bubble is the queue's face.
    expect(c.querySelector(".panel-list > .steer")).toBeNull();
  });

  it("panel chrome: border-left hairline, 34px head, mono count; separators are the adjacent-sibling rule (no dangling last border)", () => {
    // (border in LONGHANDs — the .act precedent: cssstyle drops var()-bearing
    // border-left: shorthands, so the pins read the longhands.)
    expect(decl(".panel", "border-left-width")).toBe("1px");
    expect(decl(".panel", "border-left-color")).toBe("var(--hair-1)");
    expect(decl(".panel-head", "height")).toBe("34px");
    expect(decl(".panel-head", "padding-left")).toBe("var(--sp-3)");
    // The head's border-bottom keeps the brief's shorthand form (cssstyle
    // drops var()-bearing shorthands) — pin it off the raw sheet.
    expect(STYLES_CSS).toMatch(/\.panel-head\s*\{[^}]*border-bottom:\s*1px solid var\(--hair-1\);/s);
    expect(decl(".panel-title", "font-size")).toBe("var(--fs-ui)");
    expect(decl(".panel-title", "font-weight")).toBe("var(--fw-medium)"); // P2 §2.5 字重令牌化
    expect(decl(".panel-title", "color")).toBe("var(--text-1)");
    expect(decl(".panel-count", "font-family")).toBe("var(--mono)");
    expect(decl(".panel-count", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".panel-count", "color")).toBe("var(--text-3)");
    expect(decl(".panel-list", "overflow-y")).toBe("auto");
    // Controller r1: the CSS-block form (adjacent-sibling border-top) beats the
    // prose's per-row border-bottom — no dangling hairline after the last row.
    expect(STYLES_CSS).toMatch(/\.panel-list > \* \+ \*\s*\{\s*border-top:\s*1px solid var\(--hair-1\);\s*\}/);
    // Reuse, not fork: the run card's chrome yields to the list seams via a
    // SCOPED strip (no copied declarations, the card rules stay one source).
    expect(decl(".panel-list > .toolcard", "border-width")).toBe("0");
    expect(decl(".panel-list > .toolcard", "border-radius")).toBe("0");
    expect(decl(".panel-list > .toolcard", "background")).toBe("none");
  });

  it("statusline lives at panel bottom (28px, proportional caption — 墨玉 §C1, no surface band)", () => {
    // 墨玉 §C1（2026-11-25）：状态条整条 mono 退役——中文走比例栈，机器值经
    // .mono/seg 类钉回等宽（下方 statusline .mono 规则）。
    expect(STYLES_CSS).toMatch(/\.statusline\s*\{[^}]*var\(--fs-caption\)[^}]*var\(--font\)/s);
    expect(STYLES_CSS).toMatch(/\.statusline \.mono,[\s\S]{0,160}\{ font-family: var\(--mono\); \}/);
    expect(decl(".statusline", "height")).toBe("28px");
    expect(decl(".statusline", "color")).toBe("var(--text-3)");
    expect(decl(".statusline", "border-top")).toContain("var(--hair-1)");
    // 去surface底色: the bottom edge row sits on the window bg — no band.
    expect(STYLES_CSS).not.toMatch(/\.statusline\s*\{[^}]*background/s);
  });
});

// ---------------------------------------------------------------------------
// UI-3 — 流式 pending 质感：C3 the statusline's right-edge busy segment
// (`▌思考中 · Ns`, mockup P4), C4 the live-answer typing cursor (one blink
// keyframes, accent, reduced-motion collapses to static), and the C1 scoped
// cursor pin for the simple face's busy rows (a busy tool has no body).
// ---------------------------------------------------------------------------
describe("UI-3 — streaming pending polish (C3 busy segment + C4 caret)", () => {
  const live: (over: Partial<{ reasoning: string; answer: string; busyTools: { name: string; summary: string }[] }>) => LiveState = (
    over,
  ) => ({ reasoning: "", answer: "", busyTools: [], ...over });

  const status: (over: Partial<DriverStatus>) => DriverStatus = (over) => ({
    live: live({}),
    busy: false,
    queued: [],
    boardProgress: null,
    ctxTokens: null,
    mode: "workspace",
    cachePercent: null,
    bg: { active: 0, spawned: 0 },
    pendingPermission: null,
    planBoard: null,
    sessionId: "wudao-test-0001",
    sidecar: null,
    ...over,
  });

  it("C4: the caret is LiveAnswer's tail — one aria-hidden ▌ span on the streaming text", () => {
    const c = mount(<LiveArea live={live({ answer: "流式中" })} history={[]}/>);
    const caret = c.querySelector(".live-answer .caret") as HTMLElement;
    expect(caret).not.toBeNull();
    expect(caret.textContent).toBe("▌");
    expect(caret.getAttribute("aria-hidden")).toBe("true");
    // The cursor rides INSIDE the answer element (padding unaffected), after the text.
    expect(caret.previousSibling?.textContent).toBe("流式中");
  });

  it("C4 pin: accent color, the ONE blink keyframes, hard steps — and no global blink utility", () => {
    expect(decl(".live-answer .caret", "color")).toBe("var(--accent)");
    expect(STYLES_CSS).toMatch(/\.live-answer \.caret\s*\{[^}]*color:\s*var\(--accent\);[^}]*animation:\s*blink 1s steps\(1\) infinite;/s);
    expect(STYLES_CSS).toMatch(/@keyframes blink\s*\{[^}]*50%\s*\{\s*opacity:\s*0;\s*\}/s);
    // 动画只此一处：exactly one consumer rule and one keyframes block, sheet-wide.
    expect(STYLES_CSS.match(/animation:[^;]*\bblink\b/g)?.length).toBe(1);
    expect(STYLES_CSS.match(/@keyframes blink\b/g)?.length).toBe(1);
    // prefers-reduced-motion keeps its global collapse (one iteration → static).
    expect(STYLES_CSS).toMatch(/prefers-reduced-motion[\s\S]*animation-iteration-count:\s*1\s*!important/);
  });

  it("C1 pin: the run card's head keeps the pointer honest — [data-status=run] .head never promises a body", () => {
    // 工具卡弧 T7：.turnlive .act-row 的 cursor 死样式随旧卡退役（T5 ⚠️
    // 挂账清账）；简洁面 turnlive 的 run 卡头行 cursor default 由
    // 10-toolcards.css 的统一规则钉住。
    expect(decl('.toolcard[data-status="run"] .head', "cursor")).toBe("default");
  });

  it("C3: busy (no ask) shows the right-edge segment after the 1s throttle; the label follows the phase; idle and asked turns stay quiet", async () => {
    vi.useFakeTimers();
    try {
      const c = mount(<StatusBar status={status({ busy: true, live: live({ reasoning: "想" }) })} />);
      expect(c.querySelector(".seg-busy")).toBeNull(); // the 1s throttle: nothing at t=0
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      const seg = c.querySelector(".statusline > .seg-busy") as HTMLElement;
      expect(seg).not.toBeNull();
      expect(seg.textContent).toBe("▌思考中 · 1s");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect((c.querySelector(".statusline > .seg-busy") as HTMLElement).textContent).toBe("▌思考中 · 3s");
      // It rides OUTSIDE the sep chain — the strip's last child (a trailing
      // sep would dangle mid-gap; the clock never emits one).
      expect(seg.nextElementSibling).toBeNull();
    } finally {
      vi.useRealTimers();
    }

    // The label follows the SAME phase derivation the simple turn status reads.
    vi.useFakeTimers();
    try {
      const tools = mount(<StatusBar status={status({ busy: true, live: live({ busyTools: [{ name: "grep", summary: "x" }] }) })} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(tools.querySelector(".seg-busy")?.textContent).toBe("▌执行中 · 1s");
      const answering = mount(<StatusBar status={status({ busy: true, live: live({ answer: "a" }) })} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(answering.querySelector(".seg-busy")?.textContent).toBe("▌回复中 · 1s");
      const working = mount(<StatusBar status={status({ busy: true })} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(working.querySelector(".seg-busy")?.textContent).toBe("▌处理中 · 1s");
    } finally {
      vi.useRealTimers();
    }

    // Idle: no segment, ever; a parked ASK hides it too — the turn waits on
    // the user, and the amber card owns the attention.
    vi.useFakeTimers();
    try {
      const idle = mount(<StatusBar status={status({})} />);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(idle.querySelector(".seg-busy")).toBeNull();
      const asked = mount(
        <StatusBar
          status={status({
            busy: true,
            live: live({ reasoning: "想" }),
            pendingPermission: { toolName: "shell", summary: "s", input: {} },
          })}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      expect(asked.querySelector(".seg-busy")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("C3 pin: the busy segment's geometry — right-edge auto margin, accent, flex-none", () => {
    expect(decl(".statusline .seg-busy", "margin-left")).toBe("auto");
    expect(decl(".statusline .seg-busy", "color")).toBe("var(--accent)");
    expect(decl(".statusline .seg-busy", "flex")).toBe("none");
  });
});

// ---------------------------------------------------------------------------
// 0.3.8 — thinking 可见化（用户反馈：think 过程要展示）：思考中自动展开、
// 正文开始自动收起、用户手动开合优先；落定回复卡携带思考流。
// ---------------------------------------------------------------------------
describe("0.3.8 — ReasoningBlock: the thought is visible while it streams", () => {
  it("streaming: auto-expanded with the 思考中 label; the full text rides the body", () => {
    const c = mount(<ReasoningBlock text={"第一步\n第二步"} streaming={true} />);
    const d = c.querySelector("details.reasoning") as HTMLDetailsElement;
    expect(d.open).toBe(true);
    expect(d.getAttribute("data-streaming")).toBe("true");
    expect(d.querySelector("summary")?.textContent).toContain("思考中");
    expect(d.querySelector(".body")?.textContent).toBe("第一步\n第二步");
    // 0.3.81 精修: NO ▌ in the streaming summary — the fake cursor is gone
    // (a ▌ that never blinks reads as a glyph, not a caret; the real one
    // lives on the streaming answer, the phase motion on the status row).
    expect(d.querySelector("summary")?.textContent).not.toContain("▌");
  });

  it("concluded (default): collapsed with the char-count label — old-server frames without the flag render identically", () => {
    const c = mount(<ReasoningBlock text="想了很多" />);
    const d = c.querySelector("details.reasoning") as HTMLDetailsElement;
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")?.textContent).toContain("思考过程");
    expect(d.querySelector("summary")?.textContent).toContain("4 字");
    expect(d.querySelector(".body")?.textContent).toBe("想了很多");
  });

  it("user toggles win: a user-collapsed thought stays collapsed across re-renders (no forced reopen mid-thought)", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const r = createRoot(container);
    act(() => r.render(<ReasoningBlock text="思考流" streaming={true} />));
    const d = container.querySelector("details.reasoning") as HTMLDetailsElement;
    expect(d.open).toBe(true);
    act(() => { (d.querySelector("summary") as HTMLElement).click(); });
    expect(d.open).toBe(false); // the details element toggled itself off
    // Same streaming=true re-render with more text: the user's choice holds —
    // the auto-open effect must not force it back open.
    act(() => r.render(<ReasoningBlock text="思考流变长" streaming={true} />));
    expect(d.open).toBe(false);
    act(() => r.unmount());
    container.remove();
  });

  it("the committed reply card carries its thought — OPEN block above the body (10-27 产品原则：LLM 返回的任何内容都展示；用户可收起)；reasoning-less replies unchanged", () => {
    const c = mount(<HistoryItem entry={{ kind: "assistant", text: "答案", reasoning: "思考全文" }} />);
    const d = c.querySelector(".reply-card > details.reasoning") as HTMLDetailsElement;
    expect(d).not.toBeNull();
    expect(d.open).toBe(true);
    expect(d.querySelector(".body")?.textContent).toBe("思考全文");
    expect(c.querySelector(".reply-card")?.textContent).toContain("答案");
    // The pre-0.3.8 shape (no reasoning field) renders no block — zero change.
    const c2 = mount(<HistoryItem entry={{ kind: "assistant", text: "plain" }} />);
    expect(c2.querySelector("details.reasoning")).toBeNull();
  });

  it("css pins: the D-language think band (2.6em collapsed cap; 220px internal scroll when open) with a seam inside the reply card", () => {
    // 2026-12-10 Task3（D 语言 .think）：无线条圆角带——默认收拢帽 2.6em，
    // 展开档 [open] 220px 内滚（流式 tail-follow 照旧）。
    expect(decl("details.reasoning .body", "max-height")).toBe("2.6em");
    expect(decl("details.reasoning .body", "overflow")).toBe("hidden");
    expect(decl("details.reasoning[open] .body", "max-height")).toBe("220px");
    expect(decl("details.reasoning[open] .body", "overflow-y")).toBe("auto");
    // 弧 T2 用户裁定 12-17（官网视觉语言·区块呼吸）：卡内区块 margin 上调
    // 一档——思考块与正文的缝 sp-2→sp-3。
    expect(decl(".reply-card > details.reasoning", "margin-bottom")).toBe("var(--sp-3)");
  });
});

// ---------------------------------------------------------------------------
// 0.3.9 — 注入上下文卡（meta_note card:true）：回复卡形态（署名「注 ·
// 系统注入」+ .reply-card），非居中胶囊；detail 展开机制照搬；胶囊专属
// harness 内部状态（用户裁定边界）。
// ---------------------------------------------------------------------------
describe("0.3.9 — InjectedCard: the model-visible context rides a reply card, not a capsule", () => {
  it("card notice renders the byline + reply-card preview row — no capsule", () => {
    const c = mount(
      <HistoryItem entry={{ kind: "notice", text: "You have superpowers. Below is the full content", card: true, detail: "full injected text" }} />,
    );
    expect(c.querySelector(".msg-inject .sig-glyph")?.textContent).toBe("注");
    expect(c.querySelector(".msg-inject .sig-name")?.textContent).toBe("系统注入");
    const card = c.querySelector(".msg-inject .reply-card") as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.querySelector(".inject-line")?.textContent).toContain("You have superpowers");
    expect(c.querySelector(".notice-bub")).toBeNull(); // 胶囊专属 harness 状态
    expect(c.querySelector(".entry-notice")).toBeNull();
  });

  it("clicking the head expands the full text inside the card; clicking again collapses", () => {
    const c = mount(
      <HistoryItem entry={{ kind: "notice", text: "preview", card: true, detail: "full injected text" }} />,
    );
    const head = c.querySelector("button.inject-head") as HTMLButtonElement;
    expect(head.getAttribute("aria-expanded")).toBe("false");
    expect(c.querySelector(".notice-detail")).toBeNull();
    act(() => { head.click(); });
    const detail = c.querySelector(".reply-card .notice-detail") as HTMLElement;
    expect(detail?.textContent).toBe("full injected text");
    expect(head.getAttribute("aria-expanded")).toBe("true");
    act(() => { head.click(); });
    expect(c.querySelector(".notice-detail")).toBeNull();
  });

  it("a detail-less card is a static row (div, not a button — nothing to expand)", () => {
    const c = mount(<HistoryItem entry={{ kind: "notice", text: "short injection", card: true }} />);
    expect(c.querySelector("button.inject-head")).toBeNull();
    expect(c.querySelector("div.inject-head")).not.toBeNull();
    expect(c.querySelector(".inject-chev")).toBeNull();
  });

  it("css pins: neutral byline glyph (no accent), single-line ellipsis preview, full-width detail in card", () => {
    expect(decl(".msg-inject .sig-glyph", "color")).toBe("var(--text-2)");
    expect(decl(".inject-head .inject-line", "text-overflow")).toBe("ellipsis");
    expect(decl(".inject-head .inject-line", "white-space")).toBe("nowrap");
    expect(decl(".reply-card .notice-detail", "max-width")).toBe("none");
  });

  // 0.3.10（用户反馈：「系统注入」太潦草，是什么钩子就标注清楚）：
  // source 字段渲染为卡的署名——具体机制名替代笼统回退。
  it("source label rides the byline — the card names its hook; fallback unchanged when absent", () => {
    const c = mount(
      <HistoryItem entry={{ kind: "notice", text: "You have superpowers…", card: true, source: "SessionStart 钩子（startup）" }} />,
    );
    expect(c.querySelector(".msg-inject .sig-name")?.textContent).toBe("SessionStart 钩子（startup）");
    // append-only：老条目（无 source）回退「系统注入」，形态不变。
    const c2 = mount(<HistoryItem entry={{ kind: "notice", text: "legacy injection", card: true }} />);
    expect(c2.querySelector(".msg-inject .sig-name")?.textContent).toBe("系统注入");
  });

  // 0.3.10（用户反馈：思考过程左侧两个三角）：WebKit 原生披露三角必须显式
  // 关闭——list-style:none 在 WKWebView 管不到 ::-webkit-details-marker，
  // 自绘 ▸/▾ 是唯一三角。
  it("css pin: the WebKit native disclosure marker is hidden (one triangle, not two)", () => {
    expect(decl("details.reasoning > summary::-webkit-details-marker", "display")).toBe("none");
  });
});
