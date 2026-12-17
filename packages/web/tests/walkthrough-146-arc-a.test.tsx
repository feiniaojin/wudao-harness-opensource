// 146 真机走查弧 A — 欢迎屏焦点三件的确定性钉（docs/research/
// 146-visual-walkthrough-1.md 主面问题 2/3/5）：
//   ① 状态卡重做（问题 2）：欢迎面的系统通知收进输入框上方可折叠摘要条
//      （BootSummaryBar）——折叠一行「N 个工具已就绪 · M 条注意」（用户
//      指令 12-17：折叠头行的前导图标全退役——叹号让用户以为软件出问题，
//      状态语义由文案「N 条注意」与明细承载）；明细里英文原文译人话、
//      mcp__ 桥名等宽小字、内部词（小精灵）出清、树形字符（↳）弃用。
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
  digestCollapsedLine,
  digestNoticeText,
  humanizeReasoningLine,
} from "../src/boot-digest.js";
import { BootSummaryBar } from "../src/components/BootSummaryBar.js";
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

  it("折叠行计数（146 弧 C 点名形）：「已加载 MiniMax 联网搜索等 3 个工具 · 1 条注意」；空 → null", () => {
    const d = digestBootNotices([TOOLS_NOTICE, TRUST_NOTICE, REASONING_NOTICE]);
    expect(digestCollapsedLine(d)).toBe("已加载 MiniMax 联网搜索等 3 个工具 · 1 条注意");
    expect(digestCollapsedLine(digestBootNotices([]))).toBeNull();
    expect(digestCollapsedLine(digestBootNotices([REASONING_NOTICE]))).toBe("1 条动态");
  });

  it("未知通知诚实透传（不假装翻译过）", () => {
    const d = digestNoticeText("✅ 已复制");
    expect(d.variant).toBe("ok");
    expect(d.summary).toBe("已复制");
  });
});

// ---------------------------------------------------------------------------
// ① BootSummaryBar — 折叠/展开钉
// ---------------------------------------------------------------------------
describe("146 ① BootSummaryBar — 可折叠摘要条", () => {
  it("默认折叠：一行计数（头行无图标）；工程原文（英文/工具名/树形字符）不在折叠行", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, TRUST_NOTICE]} />);
    const bar = c.querySelector(".bootbar") as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute("data-open")).toBe("false");
    expect(c.querySelector(".bootbar-head .bootbar-line")?.textContent).toBe("已加载 MiniMax 联网搜索等 3 个工具 · 1 条注意"); // 146 弧 C 点名形
    // 用户指令 12-17：头行前导图标全退役（warn 三角与 ok 对勾两态都删——
    // 叹号让用户以为软件出问题；状态语义由文案「N 条注意」与明细承载）。
    // 折叠态无明细，全条零 svg.ic 才是钉（明细行内的 warn 三角另钉）。
    expect(bar.querySelector("svg.ic")).toBeNull();
    expect(bar.getAttribute("data-variant")).toBe("warn"); // data-variant 保留（语义通道不随图标走）
    expect(c.querySelector(".bootbar-detail")).toBeNull();
    expect(c.textContent).not.toContain("workspace not trusted");
    expect(c.textContent).not.toContain("mcp__");
    expect(c.textContent).not.toContain("↳");
  });

  it("点开见明细：人话句 + 工具名等宽小字；再点收起", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, TRUST_NOTICE, REASONING_NOTICE]} />);
    const head = c.querySelector(".bootbar-head") as HTMLButtonElement;
    expect(head.getAttribute("aria-expanded")).toBe("false");
    click(head);
    expect(head.getAttribute("aria-expanded")).toBe("true");
    const detail = c.querySelector(".bootbar-detail") as HTMLElement;
    expect(detail).not.toBeNull();
    // 人话文案钉：英文原文译掉；onTrustAction 缺席挂载 → 指路文案兜底（含 /trust）。
    expect(detail.textContent).toContain("工作区尚未信任");
    expect(detail.textContent).toContain("/trust");
    // 用户指令 12-17 的另一半：明细行内的 warn 三角保留（它是具体警示语境，
    // 不是状态行门面——退役的只有折叠头行的前导图标）。
    expect(detail.querySelector('.bootbar-item[data-variant="warn"] svg.ic')).not.toBeNull();
    // 工具名收进等宽小字（.bootbar-tool），不与人话同行抢行。
    const tools = [...detail.querySelectorAll(".bootbar-tool")] as HTMLElement[];
    expect(tools.map((t) => t.textContent)).toEqual(["mcp__MiniMax__web_search", "mcp__MiniMax__understand_image", "read_file"]);
    expect(tools[0]?.className).toContain("machine");
    // 内部词出清。
    expect(detail.textContent).not.toContain("小精灵");
    expect(detail.textContent).not.toContain("子代理");
    click(head);
    expect(c.querySelector(".bootbar-detail")).toBeNull();
  });

  it("零通知零渲染（零噪音门）", () => {
    const c = mount(<BootSummaryBar notices={[]} />);
    expect(c.querySelector(".bootbar")).toBeNull();
  });

  // 用户报障（12-16）：展开态头行与明细首条同句两现——展开时头行换中性
  // 短题「系统状态」，折叠摘要句只在折叠态出现（明细首条仍是它的家）。
  it("展开态头行换中性短题「系统状态」——不与明细首条重复", () => {
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE, TRUST_NOTICE, REASONING_NOTICE]} />);
    const head = c.querySelector(".bootbar-head") as HTMLButtonElement;
    const collapsedLine = c.querySelector(".bootbar-line")?.textContent ?? "";
    expect(collapsedLine).toContain("已加载"); // 前置：折叠态是摘要句
    click(head);
    const openLine = c.querySelector(".bootbar-line")?.textContent ?? "";
    expect(openLine).toBe("系统状态");
    // 工具摘要段全树仅明细一处（头行已换短题，不再两现——用户报障形）。
    const seg = "已加载 MiniMax 联网搜索等 3 个工具";
    expect((c.textContent ?? "").split(seg).length - 1).toBe(1);
    click(head);
    expect(c.querySelector(".bootbar-line")?.textContent).toBe(collapsedLine); // 收起恢复摘要句
  });

  // 弧 G ①（Task 2）：摘要条入流后限宽族退役——流容器（.chat）限宽居中，
  // 行满宽跟随；简洁面 .chat 本就全宽（arc119c 的 simple 门），「.simple
  // .bootbar 全宽例外」随之消解。decl() 子串会串门（.bootbar-tool 自带
  // max-width:100%、.bootbar-caret 自带 margin-left:auto）——规则级「不再
  // 声明 X」按源文本执法（arc116b 的 .msg-user .bub 先例，先剥注释）。
  it("宽度随流：.bootbar 不再自带限宽/居中（弧 G ① 拆除）", () => {
    const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(STYLES).not.toMatch(/\.bootbar\s*\{[^}]*max-width/s);
    expect(STYLES).not.toMatch(/\.bootbar\s*\{[^}]*margin/s);
    expect(STYLES).not.toMatch(/\.simple \.bootbar/);
  });

  // 弧 G ①：流内安静系统行——卡底/圆角/阴影全退役，text-3 caption 档。
  it("流内行形态：无卡底无圆角，text-3 色阶 caption 档", () => {
    // 弧 H 钉强度升级：旧钉 decl(".bootbar","background") 是 first-match
    // 子串缝——.bootbar 自身不声明 background，读到的是 .bootbar-head 的
    // 值，防不住家族其他成员带回卡底。升级为全族负向 census（同文件
    // 「宽度随流」的源文本手法，先剥注释）：逐块扫 .bootbar 家族选择器，
    // background 族声明（含 -color/-image 长手）只许 none/transparent；
    // 白名单=两处有意底——.bootbar-tool（工具名 chip 的 surface-2 徽章
    // 底，146 问题 2 的等宽小字 chip 形）与 .bootbar-act:hover（交互
    // hover 档，非卡底）。新成员带底即红；两白名随各自形态退役须显式
    // 重钉。
    const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");
    const bgOffenders: string[] = [];
    for (const m of STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = (m[1] ?? "").trim();
      if (!sel.includes(".bootbar")) continue;
      for (const d of (m[2] ?? "").matchAll(/(?:^|;)\s*(background(?:-color|-image)?)\s*:\s*([^;]+)/g)) {
        const value = (d[2] ?? "").trim();
        if (value !== "none" && value !== "transparent") {
          bgOffenders.push(`${sel} ${d[1] ?? ""}: ${value}`);
        }
      }
    }
    expect(bgOffenders.sort()).toEqual([
      ".bootbar-act:hover background: var(--surface-2)",
      ".bootbar-tool background: var(--surface-2)",
    ]);
    expect(decl(".bootbar-head", "background")).toBe("none");
    expect(decl(".bootbar-head", "color")).toBe("var(--text-3)");
    // decl() 对缺席声明抛错（css-test-utils 无 no-rule 辅助）——border-radius
    // 缺席即「无圆角」钉，try/catch 手法。
    let radiusGone = false;
    try {
      decl(".bootbar-head", "border-radius");
    } catch {
      radiusGone = true;
    }
    expect(radiusGone).toBe(true);
    expect(decl(".bootbar-detail", "background")).toBe("none");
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

  // 弧 G ①（Task 2）：摘要条挂载位迁入会话流——欢迎态在 hero 之下作为流
  // 首条，不再贴输入卡（割裂感报障的根治：它属于会话流的系统输出）。
  it("空会话：摘要条在会话流内（hero 之下、史区之前），不在 composer 区", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "notice", text: "注入预览", card: true, detail: "全文" } as HistoryEntry]}
      />,
    );
    expect(c.querySelector(".chat .bootbar")).not.toBeNull(); // 流内
    expect(c.querySelector(".simple-composer .bootbar")).toBeNull(); // 不再贴输入卡
    const chat = c.querySelector(".chat") as HTMLElement;
    const hero = c.querySelector(".chat > .hero") as HTMLElement | null; // EmptyHero 根类名 .hero（现场为准）
    if (hero !== null) {
      expect([...chat.children].indexOf(hero)).toBeLessThan([...chat.children].indexOf(c.querySelector(".bootbar") as HTMLElement));
    }
    expect(c.querySelector(".chat .msg-inject")).not.toBeNull(); // 既有钉保形
    // 悬浮孤卡退役 + hero 仍在（随挂载位迁移保形）。
    expect(c.querySelector(".chat .notice-bub")).toBeNull();
    expect(c.querySelector(".chat .hero")).not.toBeNull();
  });

  it("非空会话：摘要条零渲染，通知照旧走会话流胶囊（非空面零改）", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "user", text: "hi" } as HistoryEntry]}
      />,
    );
    expect(c.querySelector(".bootbar")).toBeNull();
    expect(c.querySelectorAll(".chat .notice-bub").length).toBe(3);
    expect(c.querySelector(".hero")).toBeNull();
  });

  it("card:true 注入卡是内容不是系统状态——照旧在史区，不进摘要条", () => {
    const c = mount(
      <SimpleMode
        {...MODE_PROPS}
        history={[...bootHistory, { kind: "notice", text: "注入预览", card: true, detail: "全文" } as HistoryEntry]}
      />,
    );
    expect(c.querySelector(".bootbar-line")?.textContent).toBe("已加载 MiniMax 联网搜索等 3 个工具 · 1 条注意");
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
