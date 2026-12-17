// 146 真机走查弧 A — 欢迎屏焦点三件的确定性钉（docs/research/
// 146-visual-walkthrough-1.md 主面问题 2/3/5）：
//   ① 状态卡重做（问题 2）：欢迎面的系统通知收进系统通知行组
//      （BootSummaryBar——12-18 用户裁定方案 B「通栏浅灰底行 + 点击展
//      开」：每条通知一行、占满行宽的浅灰底（--pill 族映射 surface-2）、
//      小圆角、无边框无阴影无浮卡；默认单行截断，行内零图标；**有隐藏载
//      荷才展开**（工具清单/实质补充句）——行尾右贴「展开/收起」文字指示，
//      用户裁定 12-18「最好有个『展开』」，▸/▾ 字形被否「太难看太小气」，
//      两报障定则后字数阈值退役（工具短摘句也展开、纯摘句长文本也不展
//      开；trust [去信任] 钮例外行内直出）；行内英文原文译人话、mcp__ 桥
//      名等宽小字、内部词
//      （小精灵）出清、树形字符（↳）弃用。
//   ② 工具行收敛（问题 3）：简洁面常驻控件 ≤4（含发送）——附件（双钮
//      合一）+「⋯ 更多」+ 发送；次级控件（工作区/权限/模型/强度/顺便问）
//      全收进 ⋯ 弹出；发送钮与主 CTA 同族（radius-sm + accent 同色）。
//   ③ 垂直构图（问题 5）：问候块下沉（hero 不对称内边距）+ 摘要条贴输入框
//      （.simple-composer 纵列）——整屏动线「问候→CTA→输入」一条线。
// 弧 G ①（12-16 割裂感报障）：摘要条挂载位迁入会话流（hero 之下），①/③
// 的「贴输入框」构图随之演进——装配钉与宽度钉已随迁（下文）。
// 保持清单红线（同走查档）：色彩三系/欢迎层级（大问候→价值主张→主次双
// CTA）/输入框本体质感——本套件同时钉「没动坏」。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DriverStatus, HistoryEntry } from "../src/protocol.js";
import type { FileOpsClient } from "../src/file-ops.js";
import {
  digestBootNotices,
  digestNoticeText,
  humanizeReasoningLine,
} from "../src/boot-digest.js";
import { BootSummaryBar, sysRowExpandable } from "../src/components/BootSummaryBar.js";
import { ComposerMore } from "../src/components/ComposerMore.js";
import { SimpleMode } from "../src/components/SimpleMode.js";
import { decl } from "./css-test-utils.js";
import { stylesCss } from "./styles-source.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 无 blob URL——附件分道测试要铸缩略图（m79b 同款 stub；beforeEach
// 重挂——afterEach 删净不外溢）。
let urlSeq = 0;
beforeEach(() => {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: (): string => `blob:mock-146-${(urlSeq += 1)}`,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    writable: true,
    value: (): void => {},
  });
});
afterEach(() => {
  delete (URL as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
});

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(el);
  });
  return container;
};
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

const click = (el: Element | null | undefined): void => {
  act(() => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

function type(ta: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(ta, text);
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

const noop = (): void => {};
const stubClient = {} as FileOpsClient; // recentWorkspaces 缺席 → 弹出无 recents 行（行动道常在）。

/** The real boot strings the walkthrough saw (trust.ts:509 /
 *  agent-driver.ts landTools / reasoning-preflight.ts health line). */
const TRUST_NOTICE = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
const TOOLS_NOTICE = "↳ 工具已加载：mcp__MiniMax__web_search, mcp__MiniMax__understand_image, read_file（一次性工具集变更）";
const REASONING_NOTICE = "推理配置：主对话 high · 小精灵 同主对话 · 子代理 high";

// ---------------------------------------------------------------------------
// ① 人话翻译层（纯函数——BootSummaryBar 的数据源，文案逐字钉）
// ---------------------------------------------------------------------------
describe("146 ① boot-digest — 工程原文译人话", () => {
  it("工具已加载族：ok 变体 + 点名形「已加载 X 等 N 个工具」（146 弧 C）+ 工具名清单（明细用）", () => {
    const d = digestNoticeText(TOOLS_NOTICE);
    expect(d.variant).toBe("ok");
    expect(d.summary).toBe("已加载 MiniMax 联网搜索等 3 个工具");
    expect(d.detailTools).toEqual(["mcp__MiniMax__web_search", "mcp__MiniMax__understand_image", "read_file"]);
    // 树形字符退役：summary 不带 ↳。
    expect(d.summary).not.toContain("↳");
  });

  it("workspace not trusted → warn + 人话（英文原文不进摘要行）", () => {
    const d = digestNoticeText(TRUST_NOTICE);
    expect(d.variant).toBe("warn");
    expect(d.summary).toBe("工作区尚未信任");
    expect(d.detailText).toContain("已暂停"); // 146 弧 C：CLI 术语 /trust 出清，行动钮承接
    expect(d.action).toBe("trust"); // [去信任] 行动入口（渲染面）
    expect(d.summary).not.toMatch(/[a-z]{4,}/); // 英文原文只在明细的人话里被翻译掉
  });

  it("推理配置行：内部词出清——小精灵→桌面小窗、子代理→后台代理", () => {
    expect(humanizeReasoningLine(REASONING_NOTICE)).toBe("思考深度：主对话 high · 桌面小窗 随主对话 · 后台代理 high");
    const d = digestNoticeText(REASONING_NOTICE);
    expect(d.variant).toBe("info");
    expect(d.summary).not.toContain("小精灵");
    expect(d.summary).not.toContain("子代理");
  });

  it("未知通知诚实透传（不假装翻译过）", () => {
    const d = digestNoticeText("✅ 已复制");
    expect(d.variant).toBe("ok");
    expect(d.summary).toBe("已复制");
  });
});

// ---------------------------------------------------------------------------
// ① BootSummaryBar — 系统通知行组钉（12-18 方案 B：通栏浅灰底行 + 点击展开）
// ---------------------------------------------------------------------------
/** decl 的缺席形（负向钉用）：无该声明 = ""（decl 本体缺席时 throw）。 */
const declSafe = (sel: string, p: string): string => {
  try {
    return decl(sel, p);
  } catch {
    return "";
  }
};

describe("用户裁定 12-18 ① BootSummaryBar — 系统通知行组（方案 B：通栏浅灰底行 + 点击展开）", () => {
  it("行组形态：每条通知一行；非 .toolcard、无卡头「系统」、无图标——系统通知不是卡，是通知", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, TRUST_NOTICE]} />);
    const group = c.querySelector(".sysnotes") as HTMLElement;
    expect(group).not.toBeNull();
    // 去卡片化负钉：不吃工具卡皮（卡头/三明治/发丝边随 .toolcard 退役）。
    expect(group.classList.contains("toolcard")).not.toBe(true);
    expect(group.querySelector(".head")).toBeNull(); // 无卡头
    expect(c.textContent).not.toContain("系统"); // 卡头「系统」小标退役（⚡ 图标随卡头）
    // 图标墙退役：整组零 svg（warn 语义由成色承担，不用三角图标）。
    expect(group.querySelectorAll("svg")).toHaveLength(0);
    // 去折叠报障的负钉语义保持（12-18 方案 B 随迁；展开指示裁定后改述）：
    // 折叠**控件**不回潮——零 bootbar-caret、零折叠头行文案；行尾的「展开」
    // 文字（.sys-note-toggle，用户裁定 12-18「最好有个『展开』」——▸/▾ 字
    // 形被否「太难看太小气」）是行的展开指示，不是折叠控件。
    expect(group.querySelector(".bootbar-caret")).toBeNull();
    expect(c.textContent).not.toContain("系统状态"); // 旧折叠态短题退役
    expect(c.textContent).not.toContain("条注意"); // 旧计数头行退役
    // 方案 B 行级展开态（两报障定则：有隐藏载荷才展开）：TOOLS 行摘句再短
    // 也藏 3 个工具名清单 → 按钮行 + aria-expanded 收起 + 一枚「展开」；
    // trust 行行动钮行内直出 → 纯静态 DIV、零 aria、零指示。
    const lines = [...group.querySelectorAll(".sys-note-line")] as HTMLElement[];
    expect(lines).toHaveLength(2);
    expect(lines[0]?.tagName).toBe("BUTTON"); // 工具型：短摘句也可展开（报障 ①）
    expect(lines[0]?.getAttribute("aria-expanded")).toBe("false");
    expect(lines[1]?.tagName).toBe("DIV"); // trust：钮行内直出，不展开
    expect(lines[1]?.getAttribute("aria-expanded")).toBeNull();
    const toggles = [...group.querySelectorAll(".sys-note-toggle")] as HTMLElement[];
    expect(toggles).toHaveLength(1);
    expect(toggles[0]?.textContent).toBe("展开");
    expect(toggles[0]?.getAttribute("aria-hidden")).toBe("true");
    // trust 行的例外（配套裁定）：行动钮/指路小字行内直出，不藏展开态
    //（本挂载无 handler → 指路小字，/trust 出路常在）。
    expect(group.querySelector(".sys-note-line .sys-note-hint")?.textContent).toContain("/trust");
  });

  it("B 案行钉：通栏 stretch + 行底 surface-2 + 无边框声明 + 无阴影负向 + radius-sm", () => {
    // 通栏：占满 hero 行宽（原型 .b 段 display:block 的满行宽义）。
    expect(decl(".sysnotes", "align-self")).toBe("stretch");
    // 浅灰底：--pill 族映射到 surface-2（浅/深各取其档）。
    expect(decl(".sysnotes .sys-note", "background")).toBe("var(--surface-2)");
    expect(decl(".sysnotes .sys-note", "border")).toBe("0"); // 无边框（显式声明）
    expect(decl(".sysnotes .sys-note", "border-radius")).toBe("var(--radius-sm)"); // 6-8 档令牌位
    // 无阴影负向钉：行/组/行面全零 box-shadow（前一轮 wash 底 + --elev-2
    // 阴影随方案 B 整体退役——无边框、无阴影、无浮卡）。
    expect(declSafe(".sysnotes", "box-shadow")).toBe("");
    expect(declSafe(".sysnotes .sys-note", "box-shadow")).toBe("");
    expect(declSafe(".sysnotes .sys-note-line", "box-shadow")).toBe("");
    // 短行纯静态（追报裁定）：指针只在可展开（长行）的按钮形态；静态行
    // 零指针（纯文字不是控件）。
    expect(decl(".sysnotes .sys-note-line", "cursor")).toBe("default");
    expect(decl(".sysnotes button.sys-note-line", "cursor")).toBe("pointer");
  });

  it("默认只显示一行：单行截断（nowrap + ellipsis + hidden 在主句区）；展开态 natural + 底色深半档", () => {
    expect(decl(".sysnotes .sys-note-main", "white-space")).toBe("nowrap");
    expect(decl(".sysnotes .sys-note-main", "text-overflow")).toBe("ellipsis");
    expect(decl(".sysnotes .sys-note-main", "overflow")).toBe("hidden");
    // 展开态：主句自然换行（完整内容多行撑高）。
    expect(decl(".sysnotes .sys-note[data-open] .sys-note-main", "white-space")).toBe("normal");
    // 展开态底色深半档：--hover 洗叠在 surface-2 上（灰族内半步，零
    // color-mix——线性渐变叠洗是既有手法）。
    expect(decl(".sysnotes .sys-note[data-open]", "background")).toBe(
      "linear-gradient(var(--hover), var(--hover)), var(--surface-2)",
    );
  });

  it("展开指示随行右贴（用户裁定 12-18）：行面 flex，主句区让位，指示不参与截断区", () => {
    // 行面 = flex 行（主句截断区 + 行尾指示两件）；指示随行右贴。
    expect(decl(".sysnotes .sys-note-line", "display")).toBe("flex");
    // 主句区 min-width:0 让位（flex 子项默认 min-width:auto 会顶开容器、
    // 掐死 ellipsis——截断三件套因此落主句区不落行面）。
    expect(decl(".sysnotes .sys-note-main", "min-width")).toBe("0");
    // 指示不参与截断区（flex:none 恒显整词）；caption 档 + 降一档灰。
    expect(decl(".sysnotes .sys-note-toggle", "flex")).toBe("none");
    expect(decl(".sysnotes .sys-note-toggle", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".sysnotes .sys-note-toggle", "color")).toBe("var(--text-3)");
  });

  it("单行态：人话主句逐行直出、明细零渲染；工程原文不直出", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, TRUST_NOTICE, REASONING_NOTICE]} />);
    const items = [...c.querySelectorAll(".sys-note")] as HTMLElement[];
    expect(items).toHaveLength(3); // 一条通知一行
    // 主句钉在 .sys-note-main（行尾的「展开」指示不混进主句文本）。
    expect(items.map((i) => i.querySelector(".sys-note-main")?.textContent)).toEqual([
      "已加载 MiniMax 联网搜索等 3 个工具",
      "工作区尚未信任",
      "思考深度：主对话 high · 桌面小窗 随主对话 · 后台代理 high",
    ]);
    // 收起态零明细（两报障定则）：工具清单/补充句收进展开态；trust 无
    // handler → 行内指路小字（.sys-note-hint，非明细区成员）。
    expect(c.querySelector(".sys-note-text")).toBeNull();
    expect(c.querySelector(".sys-tools")).toBeNull();
    expect(c.querySelector(".sys-act")).toBeNull();
    expect(c.textContent).not.toContain("workspace not trusted");
    // 工程原文不进主句（工具名清单是展开态的有意机器语——下方独立钉）。
    expect(items.every((i) => !(i.querySelector(".sys-note-main")?.textContent ?? "").includes("mcp__"))).toBe(true);
    expect(c.textContent).not.toContain("小精灵");
    expect(c.textContent).not.toContain("↳");
  });

  it("工具行点击展开完整信息：明细句 + 工具名 mono 清单逐行列出；纯摘句行静态不受影响；再点收起回单行", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, REASONING_NOTICE]} />);
    const rows = [...c.querySelectorAll(".sys-note")] as HTMLElement[];
    const toolsRow = rows[0]!;
    const plainRow = rows[1]!;
    // 工具型（藏清单 = 隐藏载荷）是按钮——摘句再短也可展开（报障 ①）；
    // 纯摘句行（思考深度——summary 即全文）纯静态（报障 ②）。
    expect(toolsRow.querySelector(".sys-note-line")?.tagName).toBe("BUTTON");
    expect(plainRow.querySelector(".sys-note-line")?.tagName).toBe("DIV");
    // 展开工具行：aria-expanded=true + data-open + 明细句 + 逐行工具清单。
    click(toolsRow.querySelector(".sys-note-line"));
    expect(toolsRow.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBe("true");
    expect(toolsRow.getAttribute("data-open")).toBe("open");
    expect(toolsRow.querySelector(".sys-note-text")?.textContent).toContain("本次启动接入的工具");
    const tools = [...toolsRow.querySelectorAll(".sys-tool")] as HTMLElement[];
    expect(tools.map((t) => t.textContent)).toEqual([
      "mcp__MiniMax__web_search",
      "mcp__MiniMax__understand_image",
      "read_file",
    ]);
    expect(tools[0]?.className).toContain("machine");
    // 工具名清单逐行列出（纵列，不再 flex-wrap 抢行）。
    expect(decl(".sysnotes .sys-tools", "flex-direction")).toBe("column");
    // 行级独立：纯摘句行零展开语义，点它也无事发生（纯静态文字）。
    click(plainRow.querySelector(".sys-note-line"));
    expect(plainRow.getAttribute("data-open")).toBeNull();
    expect(plainRow.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBeNull();
    // 再点收起回单行（明细零渲染）。
    click(toolsRow.querySelector(".sys-note-line"));
    expect(toolsRow.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBe("false");
    expect(toolsRow.getAttribute("data-open")).toBeNull();
    expect(toolsRow.querySelector(".sys-tools")).toBeNull();
  });

  // 展开指示（用户裁定 12-18「最好有个『展开』」→ 两报障定则：**有隐藏
  // 载荷才展开**，字数阈值整体退役——报障 ① 工具摘句应可展开、报障 ②
  // 思考深度行 summary 即全文不应有展开）。
  it("展开指示：工具行（短摘句也）「展开」→ 展开后同位换「收起」→ 再收起回「展开」；纯摘句行（长文本也）零指示零可点", () => {
    // 长的纯摘句未知通知（兜底透传族：无路径、无词典命中、零明细）——
    // 长文本截断不构成展开理由（字数阈值已退役）。
    const LONG_PLAIN = `✅ 磁盘清理完成已释放空间 ${"很".repeat(60)}`;
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, LONG_PLAIN, REASONING_NOTICE]} />);
    const rows = [...c.querySelectorAll(".sys-note")] as HTMLElement[];
    const toggleOf = (row: HTMLElement): string | null =>
      row.querySelector(".sys-note-toggle")?.textContent ?? null;
    // 工具行（短摘句 23 字，藏 3 个工具名）→ 一枚「展开」；展开同位换
    //「收起」；再点回「展开」。
    expect(toggleOf(rows[0]!)).toBe("展开");
    click(rows[0]!.querySelector(".sys-note-line"));
    expect(toggleOf(rows[0]!)).toBe("收起");
    expect(rows[0]!.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBe("true");
    click(rows[0]!.querySelector(".sys-note-line"));
    expect(toggleOf(rows[0]!)).toBe("展开");
    expect(rows[0]!.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBe("false");
    // 纯摘句行负钉（报障 ②）：长文本（>60 字）与思考深度行都零指示；行
    // 面 DIV 纯静态、零 aria、点击无展开（data-open 恒缺席）。
    expect(toggleOf(rows[1]!)).toBeNull();
    expect(toggleOf(rows[2]!)).toBeNull();
    expect(rows[2]!.querySelector(".sys-note-line")?.tagName).toBe("DIV");
    expect(rows[2]!.querySelector(".sys-note-line")?.getAttribute("aria-expanded")).toBeNull();
    click(rows[2]!.querySelector(".sys-note-line"));
    expect(rows[2]!.getAttribute("data-open")).toBeNull();
  });

  it("展开指示判据（sysRowExpandable 纯函数，两报障定则）：工具清单恒可展开；纯摘句/trust 永不；补充句走实质比较", () => {
    // 工具型（报障 ①）：detailTools 非空 → 恒可展开——摘句再短也要「展
    // 开」（展开看的就是清单）。
    expect(sysRowExpandable({ variant: "ok", summary: "已加载 X 等 3 个工具", detailTools: ["t1", "t2", "t3"] })).toBe(true);
    expect(sysRowExpandable({ variant: "ok", summary: "短", detailTools: ["t1"] })).toBe(true);
    // 纯摘句型（报障 ②）：detailText 缺席 → 永不展开（长文本截断也不展
    // 开——字数阈值整体退役）。
    expect(sysRowExpandable({ variant: "info", summary: "短" })).toBe(false);
    expect(sysRowExpandable({ variant: "info", summary: "字".repeat(80) })).toBe(false);
    // trust 族：行动钮已行内直出，零隐藏载荷 → 不展开（即使带 detailText）。
    expect(sysRowExpandable({ variant: "warn", summary: "短", detailText: "已暂停一长串说明文字", action: "trust" })).toBe(false);
    // 补充句型（未来族）：detailText 实质长于 summary 的额外信息才可展开。
    expect(sysRowExpandable({ variant: "info", summary: "短", detailText: "这是实质长于摘句的补充说明" })).toBe(true);
    expect(sysRowExpandable({ variant: "info", summary: "摘句与补充同长", detailText: "补充句内容" })).toBe(false);
  });

  it("trust 行动钮行内直出（配套裁定）：[去信任] 免展开可见可点；缺席退行内指路小字", () => {
    const onTrustAction = vi.fn();
    const c1 = mount(<BootSummaryBar notices={[TRUST_NOTICE]} onTrustAction={onTrustAction} />);
    const btn = c1.querySelector(".sys-note-line .sys-act") as HTMLButtonElement;
    expect(btn?.textContent).toBe("去信任");
    expect(c1.querySelector(".sys-note-detail")).toBeNull(); // 零隐藏载荷 → 零展开态
    expect(c1.querySelector(".sys-note-toggle")).toBeNull(); // 零指示（钮已行内直出）
    click(btn);
    expect(onTrustAction).toHaveBeenCalledTimes(1);
    const c2 = mount(<BootSummaryBar notices={[TRUST_NOTICE]} />);
    expect(c2.querySelector(".sys-act")).toBeNull();
    expect(c2.querySelector(".sys-note-line .sys-note-hint")?.textContent).toContain("/trust"); // 指路兜底行内常在
  });

  it("零通知零渲染（零噪音门）", () => {
    const c = mount(<BootSummaryBar notices={[]} />);
    expect(c.querySelector(".sysnotes")).toBeNull();
  });

  // 弧 H 钉强度随形迁（12-18 方案 B 三次随迁）：全族负向 census（同文件源
  // 文本手法，先剥注释）——逐块扫 .sysnotes/.sys- 家族选择器，background
  // 族声明只许 none/transparent；白名单=三处有意底——.sys-note 自身（方案
  // B 通栏行的浅灰底 surface-2——用户裁定「--pill 族映射到既有 surface-2
  // 令牌」）、.sys-note[data-open]（展开态深半档的 --hover 洗）与
  // .sys-act:hover（交互 hover 档）。新成员带底即红；白名随形态退役须显式
  // 重钉。
  it("行组底色 census：.sysnotes 家族 background 只许白名（行底/展开洗/act hover 三白名）", () => {
    const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const bgOffenders: string[] = [];
    for (const m of STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = (m[1] ?? "").trim();
      if (!sel.startsWith(".sysnotes") && !sel.startsWith(".sys-")) continue;
      for (const d of (m[2] ?? "").matchAll(/(?:^|;)\s*(background(?:-color|-image)?)\s*:\s*([^;]+)/g)) {
        const value = (d[2] ?? "").trim();
        if (value !== "none" && value !== "transparent") {
          bgOffenders.push(`${sel} ${d[1] ?? ""}: ${value}`);
        }
      }
    }
    expect(bgOffenders.sort()).toEqual([
      ".sysnotes .sys-act:hover background: var(--surface-2)",
      ".sysnotes .sys-note background: var(--surface-2)",
      ".sysnotes .sys-note[data-open] background: linear-gradient(var(--hover), var(--hover)), var(--surface-2)",
    ]);
  });

  it("去卡片化退役钉：.syscard 家族 CSS 整体出清（orphan 门外的源文本负钉）", () => {
    const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(STYLES).not.toMatch(/\.syscard/);
  });

  it("去折叠退役钉：.bootbar 家族 CSS 整体出清（orphan 门外的源文本负钉）", () => {
    const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(STYLES).not.toMatch(/\.bootbar/);
  });
});

// ---------------------------------------------------------------------------
// ①+③ SimpleMode 欢迎面装配：摘要条入会话流（弧 G ① 自「贴输入框」迁入），
// 史区不再悬浮通知卡
// ---------------------------------------------------------------------------
describe("146 ①+③ SimpleMode — 欢迎面的摘要条装配与构图", () => {
  const MODE_PROPS = {
    status: null,
    history: [] as readonly HistoryEntry[],
    connected: true,
    commands: [],
    onSubmit: noop,
    onInterrupt: noop,
    onCycleMode: noop,
    onAnswerPermission: () => Promise.resolve(true),
    onShield: noop,
    notify: noop,
    onDraftApplied: noop,
    workspaceRoot: "/wudao",
    onSwitchWorkspace: noop,
    onOpenOtherWorkspace: noop,
    rootCard: null,
    onAgentRootSwitch: noop,
    onAgentRootKeep: noop,
    fileOpsClient: stubClient,
  } as const;

  const bootHistory: readonly HistoryEntry[] = [
    { kind: "notice", text: TRUST_NOTICE },
    { kind: "notice", text: TOOLS_NOTICE },
    { kind: "notice", text: REASONING_NOTICE },
  ];

  // 弧 G ①（Task 2）→ 12-18：系统通知行组在 hero 收尾（弧 T4 的并入
  // 语义保持），不再贴输入卡（割裂感报障的根治：它属于会话流的系统输出）。
  it("空会话：系统通知行组在 hero 收尾（hero 之下、史区之前），不在 composer 区", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "notice", text: "注入预览", card: true, detail: "全文" } as HistoryEntry]}
      />,
    );
    expect(c.querySelector(".chat .sysnotes")).not.toBeNull(); // 流内（hero 收尾）
    expect(c.querySelector(".simple-composer .sysnotes")).toBeNull(); // 不贴输入卡
    const chat = c.querySelector(".chat") as HTMLElement;
    // 弧 T4（用户报障 12-17「单独拎出来太难看」）→ 12-18 行组形态：系统
    // 通知组是 hero 列的收尾成员（不再是 .chat 直接子级）。
    const hero = c.querySelector(".chat > .hero") as HTMLElement | null; // EmptyHero 根类名 .hero（现场为准）
    if (hero !== null) {
      expect(hero.querySelector(".sysnotes")).not.toBeNull();
      expect(hero.lastElementChild?.classList.contains("sysnotes")).toBe(true);
    }
    expect(c.querySelector(".chat .msg-inject")).not.toBeNull(); // 既有钉保形
    // 史区通知胶囊退役（hidePlainNotices 门）+ hero 仍在（随挂载位迁移保形）。
    expect(c.querySelector(".chat .notice-bub")).toBeNull();
    expect(c.querySelector(".chat .hero")).not.toBeNull();
  });

  it("非空会话：系统通知行组零渲染，通知照旧走会话流胶囊（非空面零改）", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "user", text: "hi" } as HistoryEntry]}
      />,
    );
    expect(c.querySelector(".sysnotes")).toBeNull();
    expect(c.querySelectorAll(".chat .notice-bub").length).toBe(3);
    expect(c.querySelector(".hero")).toBeNull();
  });

  it("card:true 注入卡是内容不是系统状态——照旧在史区，不进系统通知行组", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "notice", text: "注入预览", card: true, detail: "全文" } as HistoryEntry]}
      />,
    );
    const lines = [...c.querySelectorAll(".chat .sysnotes .sys-note-main")].map((l) => l.textContent ?? "");
    expect(lines).toContain("已加载 MiniMax 联网搜索等 3 个工具");
    expect(c.querySelector(".chat .msg-inject")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ② 工具行收敛 — 常驻控件 ≤4（含发送）+ ⋯ 弹出
// ---------------------------------------------------------------------------
describe("146 ② ComposerMore — 「⋯ 更多」弹出", () => {
  const MORE_PROPS = {
    connected: true,
    client: stubClient,
    root: "/wudao",
    bootRoot: "/wudao-boot",
    onPickWorkspace: vi.fn(),
    onOpenOtherWorkspace: vi.fn(),
    mode: "workspace",
    onShield: vi.fn(),
    modelLabel: "deepseek-chat",
    modelProvider: "deepseek",
    modelChoices: [
      { provider: "deepseek", model: "deepseek-chat", source: "config" },
      { provider: "deepseek", model: "deepseek-reasoner", source: "config" },
    ],
    modelRecent: [],
    onPickModel: vi.fn(),
    onPersistModelDefault: vi.fn(),
    effort: "high",
    efforts: ["low", "medium", "high"],
    onPickEffort: vi.fn(),
    sideAskArmed: false,
    onToggleSideAsk: vi.fn(),
    sideAskAvailable: true,
  } as const;

  it("触发钮 + 分节弹出：工作区/权限/模型/思考强度/顺便问五节都在，一个 .menu 承载", () => {
    const c = mount(<ComposerMore {...MORE_PROPS} />);
    const trigger = c.querySelector(".pop.more-pop > button.chip.more") as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(c.querySelector(".composer-more")).toBeNull(); // 收起态
    click(trigger);
    const menu = c.querySelector(".pop .menu.composer-more") as HTMLElement;
    expect(menu).not.toBeNull();
    const sections = [...menu.querySelectorAll(".lang-head")].map((h) => h.getAttribute("data-section"));
    expect(sections).toEqual(["workspace", "shield", "model", "effort", "sideqa"]);
  });

  it("权限档平铺行：四档 + auto 需确认；点档位走 onShield 并收弹", () => {
    const c = mount(<ComposerMore {...MORE_PROPS} />);
    click(c.querySelector("button.chip.more"));
    const modes = [...c.querySelectorAll(".composer-more .mi[data-mode]")].map((m) => m.getAttribute("data-mode"));
    expect(modes).toEqual(["ask", "workspace", "auto", "plan"]);
    expect(c.querySelector('.composer-more .mi[data-mode="auto"] .warned')?.textContent).toContain("需确认");
    click(c.querySelector('.composer-more .mi[data-mode="plan"]'));
    expect(MORE_PROPS.onShield).toHaveBeenCalledWith("plan");
    expect(c.querySelector(".composer-more")).toBeNull(); // pick 即收
  });

  it("模型/强度行 + footers；顺便问 toggle 带说人话提示", () => {
    const c = mount(<ComposerMore {...MORE_PROPS} />);
    click(c.querySelector("button.chip.more"));
    click(c.querySelector('.composer-more .mi[data-model="deepseek-reasoner"]'));
    expect(MORE_PROPS.onPickModel).toHaveBeenCalledWith("deepseek-reasoner", "deepseek");
    click(c.querySelector("button.chip.more"));
    click(c.querySelector('.composer-more .mi[data-effort="low"]'));
    expect(MORE_PROPS.onPickEffort).toHaveBeenCalledWith("low");
    click(c.querySelector("button.chip.more"));
    const sideqa = c.querySelector(".composer-more .mi[data-sideqa-toggle]") as HTMLButtonElement;
    expect(sideqa.getAttribute("role")).toBe("menuitemcheckbox");
    expect(sideqa.getAttribute("aria-checked")).toBe("false");
    expect(sideqa.title).toContain("不打断主任务");
    click(sideqa);
    expect(MORE_PROPS.onToggleSideAsk).toHaveBeenCalledTimes(1);
  });
});

describe("146 ② 简洁面工具行 — 常驻控件收敛（≤4 含发送）", () => {
  const status: DriverStatus = {
    live: { reasoning: "", answer: "", busyTools: [] },
    busy: false,
    queued: [],
    boardProgress: null,
    ctxTokens: { used: 400, window: 1000, nearLimit: false },
    mode: "workspace",
    cachePercent: null,
    bg: { active: 0, spawned: 0 },
    pendingPermission: null,
    planBoard: null,
    sessionId: "s1",
    sidecar: null,
  };
  const MODE_PROPS = {
    status,
    history: [] as readonly HistoryEntry[],
    connected: true,
    commands: [],
    onSubmit: vi.fn(),
    onInterrupt: noop,
    onCycleMode: noop,
    onAnswerPermission: () => Promise.resolve(true),
    onShield: vi.fn(),
    notify: noop,
    onDraftApplied: noop,
    workspaceRoot: "/wudao",
    onSwitchWorkspace: noop,
    onOpenOtherWorkspace: noop,
    rootCard: null,
    onAgentRootSwitch: noop,
    onAgentRootKeep: noop,
    fileOpsClient: stubClient,
    modelLabel: "deepseek-chat",
    modelProvider: "deepseek",
    modelChoices: [{ provider: "deepseek", model: "deepseek-chat", source: "config" }],
    efforts: ["low", "high"],
    effort: "high",
    onPickModel: vi.fn(),
    onPickEffort: vi.fn(),
    onSideAsk: vi.fn(),
  } as const;

  it("常驻只有「附件 + ⋯ + 上下文环 + 发送」——工作区/权限/模型/强度/顺便问 chip 全部不在行内", () => {
    const c = mount(<SimpleMode {...MODE_PROPS} />);
    const tools = c.querySelector(".composer-tools") as HTMLElement;
    expect(tools).not.toBeNull();
    const controls = [...tools.querySelectorAll(":scope > button, :scope > .pop > button, :scope > .composer-right > button, :scope > .composer-right .ctx-btn")] as HTMLButtonElement[];
    // 附件 + ⋯ + ctx 读数 + 发送 = 4（含发送；≤4 钉）。
    expect(controls.length).toBe(4);
    expect(c.querySelector(".composer-tools .chip.work")).toBeNull();
    expect(c.querySelector(".composer-tools .chip.sideqa")).toBeNull();
    expect(c.querySelector(".composer-tools .pop > button.chip[data-mode]")).toBeNull(); // shield 内联退役
    expect(c.querySelector(".composer-tools .chip.model")).toBeNull();
    expect(c.querySelector(".composer-tools .chip .chip-label")).toBeNull(); // 强度内联退役
    expect(c.querySelector(".composer-tools .chip.attachfile")).toBeNull(); // 附件双钮合一
  });

  it("「顺便问」经 ⋯ 装填后，下一条文本 submit 走 onSideAsk 旁路（armed 受控对同源）", () => {
    const c = mount(<SimpleMode {...MODE_PROPS} />);
    click(c.querySelector(".composer-tools .chip.more"));
    click(c.querySelector(".composer-more .mi[data-sideqa-toggle]"));
    const ta = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    act(() => {
      type(ta, "这个报错什么意思？");
    });
    act(() => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(MODE_PROPS.onSideAsk).toHaveBeenCalledWith("这个报错什么意思？");
    expect(MODE_PROPS.onSubmit).not.toHaveBeenCalled();
  });

  it("附件双钮合一：一个 picker，图片/文件按类型分道（拖放同款路由）", () => {
    const c = mount(<SimpleMode {...MODE_PROPS} />);
    const inputs = [...c.querySelectorAll(".composer input[type=file]")] as HTMLInputElement[];
    expect(inputs.length).toBe(1);
    expect(inputs[0]?.hasAttribute("accept")).toBe(false); // 不限类型，按 MIME 分道
    const chip = c.querySelector(".composer-tools .chip.attach") as HTMLButtonElement;
    expect(chip.getAttribute("aria-label")).toBe("添加附件");
    const png = new File([new Uint8Array([1])], "a.png", { type: "image/png" });
    const txt = new File([new Uint8Array([2])], "b.txt", { type: "text/plain" });
    act(() => {
      Object.defineProperty(inputs[0], "files", { configurable: true, value: [png, txt] });
      inputs[0]!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(c.querySelectorAll(".composer .img-rail .img-thumb").length).toBe(1);
    expect(c.querySelectorAll(".composer .file-rail .file-card").length).toBe(1);
    expect(chip.querySelector(".n")?.textContent).toBe("2"); // 计数 = 两轨之和
  });
});

// ---------------------------------------------------------------------------
// ②+③ 发送钮/主 CTA 同族 + 构图（CSS 钉——走查「同屏两个主操作」的收口）
// ---------------------------------------------------------------------------
describe("146 ②+③ 发送钮与主 CTA 同族 · 欢迎屏构图（CSS）", () => {
  it("发送钮形状/色与主 CTA 同族：radius-sm + accent 同 token", () => {
    expect(decl(".composer .send", "border-radius")).toBe("var(--radius-sm)");
    expect(decl(".hero .hero-act", "border-radius")).toBe("var(--radius-sm)");
    expect(decl(".composer .send", "background")).toBe(decl(".hero .hero-act:first-child", "background"));
    expect(decl(".composer .send", "background")).toBe("var(--accent)");
  });

  it("主次双 CTA 形不坏（保持清单）：主 accent 实底、次描边、双钮同排", () => {
    expect(decl(".hero .hero-act:first-child", "background")).toBe("var(--accent)");
    expect(decl(".hero .hero-act:first-child", "color")).toBe("var(--accent-ink)");
    // 次行动：描边形（透明底）——同族对立面保持。
    expect(decl(".hero .hero-act", "background")).toBe("transparent");
    expect(decl(".hero .hero-act", "border")).toBe("1px solid var(--hair-2)");
    expect(decl(".hero .hero-actions", "display")).toBe("flex");
  });

  it("问候块下沉（问题 5）：hero 不对称内边距——下重上轻", () => {
    expect(decl(".hero", "padding")).toBe("var(--sp-4) var(--sp-4) calc(var(--sp-8) * 2)");
  });

  it("摘要条在会话流内（问题 5，弧 G ① 改述）：.simple-composer 纵列 sp-1 收束，输入卡不再自带 sp-3 顶距", () => {
    expect(decl(".simple .simple-composer", "display")).toBe("flex");
    expect(decl(".simple .simple-composer", "flex-direction")).toBe("column");
    expect(decl(".simple .simple-composer", "gap")).toBe("var(--sp-1)");
    expect(decl(".simple .simple-composer .composer", "margin-top")).toBe("0");
    expect(decl(".simple .simple-composer", "margin-top")).toBe("var(--sp-3)");
  });
});
