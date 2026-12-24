// 147 真机走查弧 E — 高级（IDE）面翻译层的确定性钉（docs/research/
// 147-visual-walkthrough-2-advanced.md 五问题）：
//   ① 系统通知行组复用（问题 1）：BootSummaryBar（146 弧 A 简洁面的可折叠
//      摘要条）接到高级面欢迎态——史区不再平铺英文告警/绝对路径/MCP 全名
//      （hidePlainNotices 门随迁；非空面/buddy 面零改）。
//   ② 中央空态设计（问题 2）：图标位 + 最近打开列表（recent-files-store
//      per-viewer 持久层，(根, 相对路径) 对过滤读）+ Ctrl+P 提示行——单行
//      灰字退役；「从左侧选择文件查看内容」引导句保留（旧钉不动）。
//   ③ CTA 对齐（问题 3）：主/次按钮高度、内边距、基线统一——hero-actions
//      行轴居中 + .hero-act 单一几何声明块（:first-child 只改色零几何）。
//   ④ chip 三形归一（问题 4）：顺便问/auto/模型名统一 chip 语言——静息
//      透明底 + 全局 hair-1 描边（旧「胶囊帽」边透明退役）；hover 卡内
//      surface-2 档 + hair-2 边；on/sel 中性选中态不变（116 弧 A 语言）。
//   ⑤ 侧栏排版（问题 5）：过滤框占位符说全话（不截断契约钉）；长文件名
//      右缘渐隐（弧 D mask 语言）；顶栏图标按功能分组加细分隔。
// 纪律：receipts 重录路线（ui-sweep hover 边、file-tree 占位符两针随弧
// 更新）；保持清单红线同弧 A-D（克制配色/IDE 骨架/等宽技术字段）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryEntry } from "../src/protocol.js";
import type { FileOpsClient } from "../src/file-ops.js";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import { createInputHistory } from "../src/input-state.js";
import { ChatColumn } from "../src/components/ChatColumn.js";
import { FileViewer } from "../src/components/FileViewer.js";
import { FileTree } from "../src/components/FileTree.js";
import { TopBar } from "../src/components/TopBar.js";
import { EmptyHero } from "../src/components/EmptyHero.js";
import { InputBox } from "../src/components/InputBox.js";
import {
  readRecentFiles,
  recentFilesOfRoot,
  touchRecentFile,
  writeRecentFiles,
  MAX_RECENT_FILES_SHOWN,
} from "../src/recent-files-store.js";
import { decl } from "./css-test-utils.js";
import { stylesCss } from "./styles-source.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 弧 D 同款：源文本钉（「规则不再声明 X」类断言只能读源）。
const srcOf = (rel: string): string => readFileSync(join(import.meta.dirname, "..", "src", rel), "utf8");
const STYLES = stylesCss.replace(/\/\*[\s\S]*?\*\//g, "");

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
  window.localStorage.clear();
});

const click = (el: Element | null | undefined): void => {
  act(() => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

/** decl() 的子串匹配会串门（`.hero .hero-act` 命中 `.hero .hero-actions`）——
 *  精确选择器版：selectorText 全等才命中（弧 E 的几何钉用）。 */
function declExact(selector: string, prop: string): string {
  for (const sheet of [...document.styleSheets] as CSSStyleSheet[]) {
    for (const rule of [...sheet.cssRules]) {
      if (rule instanceof CSSStyleRule && rule.selectorText === selector) {
        const v = rule.style.getPropertyValue(prop);
        if (v !== "") return v;
      }
    }
  }
  throw new Error(`no exact rule ${selector} declares ${prop}`);
}

/** 146 弧 A 同款真机语料（trust.ts / agent-driver landTools 原文）。 */
const TRUST_NOTICE = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
const TOOLS_NOTICE = "↳ 工具已加载：mcp__MiniMax__web_search, mcp__MiniMax__understand_image, read_file（一次性工具集变更）";
const REASONING_NOTICE = "推理配置：主对话 high · 小精灵 同主对话 · 子代理 high";

// ---------------------------------------------------------------------------
// ① 高级面欢迎态摘要条（ChatColumn 装配钉）
// ---------------------------------------------------------------------------
/** ChatColumn 的结构化桩（空欢迎态：status null、无 ask、无车道）——分支/
 *  记忆卡/侧问全部走零渲染位（老 server 容错路径），摘要条是被测增量。 */
function chatColumn(over: Partial<Parameters<typeof ChatColumn>[0]> = {}): Parameters<typeof ChatColumn>[0] {
  const noop = (): void => {};
  return {
    client: {
      branchLeaves: () => Promise.resolve([]), // 单线 → 零渲染（老 server 容错）
      memoryList: () => Promise.resolve([]), // 零待审 → 零渲染
    } as unknown as Parameters<typeof ChatColumn>[0]["client"],
    notify: vi.fn(),
    status: null,
    view: {
      capable: false, viewingMain: true, sid: null, key: "", sessionId: null,
      busy: false, history: [], historyEpoch: 0,
      model: undefined, mode: undefined, pendingPermission: null, live: undefined, agentRoot: undefined,
    },
    gateStatus: null,
    viewModel: null,
    composerVM: { mode: { value: "workspace", label: "工作区", next: "auto" }, model: null } as ComposerView,
    recap: { payload: null, onDismiss: noop },
    history: [],
    awaitingNames: [],
    heroLatest: null,
    runningEditPaths: new Set<string>(),
    branchFace: {
      armedEdit: null, branchRefresh: 0, forkBadgeKeys: new Set<string>(), forkEchoText: null,
      armFromTurn: noop, onForkTurn: noop, cancelArmedEdit: noop, onTurnTook: noop,
    },
    drafts: {
      draftRef: { current: "" }, onBufferChange: noop, onImagesChange: noop, onFilesChange: noop,
      imageSeed: null, fileSeed: null, onImageSeedApplied: noop, onFileSeedApplied: noop,
      seedDraft: null, setSeedDraft: noop,
    },
    jump: { onScroll: noop, jump: noop, show: false },
    roots: {
      panelRoot: "/w", agentRoot: "", bootRoot: "", rootCard: null,
      switchPanelRoot: noop, onOpenOtherWorkspace: noop, onAgentRootSwitch: noop, onAgentRootKeep: noop,
    },
    sideLane: { sideQas: [], askSideQuestion: noop, promoteSideQa: noop },
    modelDefaults: {
      pickModel: noop, persistModelDefault: noop, persistEffortProviderDefault: noop, recentModels: [],
    },
    chatRef: { current: null },
    busy: false,
    onSubmit: vi.fn(),
    onInterrupt: noop,
    onShield: noop,
    onCycleMode: noop,
    onDraftApplied: noop,
    onMentionApplied: noop,
    onHistoryOpenFile: noop,
    onErrorAction: noop,
    onRecallSteer: noop,
    onSteerNow: noop,
    onDetachTool: noop,
    onPickSession: noop,
    onResumeLatest: noop,
    onAskFromHistory: noop,
    recoveryMorning: null,
    recoveryLine: null,
    commands: [],
    connected: true,
    composerTip: "吩咐悟道——/ 选命令，@ 引用文件",
    uiMode: "advanced",
    editDraft: null,
    mentionArm: null,
    resumeRows: null,
    clearPending: false,
    refreshGateStatus: noop,
    inputHistory: createInputHistory(),
    onInputHistory: noop,
    ...over,
  };
}

const bootHistory: readonly HistoryEntry[] = [
  { kind: "notice", text: TRUST_NOTICE },
  { kind: "notice", text: TOOLS_NOTICE },
  { kind: "notice", text: REASONING_NOTICE },
];

describe("147 弧 E ①：高级面欢迎态复用系统通知行组（12-18 去卡片化形态）", () => {
  it("空会话 + boot 通知：系统通知行组在 hero 收尾，史区零通知胶囊（工程原文不直出）", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: bootHistory })} />);
    const card = c.querySelector(".chat .sysnotes") as HTMLElement;
    expect(card).not.toBeNull();
    expect(c.querySelector('.sys-note[data-variant="warn"]')).not.toBeNull(); // trust 行在场 → warn 行
    // 弧 G ①（Task 2）：入流——不贴输入框（composer 片段 .inputarea 一侧
    // 无系统信息卡；它属会话流的系统输出，简洁面 SimpleMode 同位）。
    const input = c.querySelector(".inputarea") as HTMLElement;
    expect(input).not.toBeNull();
    expect(input.parentElement?.querySelector(":scope > .sysnotes")).toBeNull();
    const chat = c.querySelector(".chat") as HTMLElement;
    const hero = c.querySelector(".chat > .hero") as HTMLElement | null; // EmptyHero 根类名 .hero
    if (hero !== null) {
      // 弧 T4 → 12-18：系统通知行组是 hero 构图的收尾成员（不再是 .chat 直接子级）。
      expect(hero.querySelector(".sysnotes")).not.toBeNull();
      expect(hero.lastElementChild?.classList.contains("sysnotes")).toBe(true);
    }
    // 史区不再平铺：英文告警/绝对路径/MCP 全名都不在欢迎面主句直出
    //（mcp__ 桥名只在等宽 chip 清单里——下方 ③ 钉）。
    expect(c.querySelector(".chat .notice-bub")).toBeNull();
    expect(c.textContent).not.toContain("workspace not trusted");
    expect([...c.querySelectorAll(".sys-note-line")].every((l) => !(l.textContent ?? "").includes("mcp__"))).toBe(true);
  });

  it("行组每行直出（与简洁面同组件同源；两报障定则——工具行藏清单恒可展开，纯摘句行静态）", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: bootHistory })} />);
    const card = c.querySelector(".sysnotes") as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("工作区尚未信任");
    expect(c.querySelectorAll(".sys-tool").length).toBe(0); // 收起态明细零渲染
    // 展开工具行（第 2 行——短摘句也可展开，报障 ①）→ mcp__ 名等宽小字逐行列出。
    click(c.querySelectorAll(".sys-note")[1]?.querySelector(".sys-note-line") ?? null);
    expect([...c.querySelectorAll(".sys-tool")].map((t) => t.textContent)).toEqual([
      "mcp__MiniMax__web_search",
      "mcp__MiniMax__understand_image",
      "read_file",
    ]);
    // 思考深度行（第 3 行）：summary 即全文 → 纯摘句行零指示不可点（报障 ②）。
    const plain = c.querySelectorAll(".sys-note")[2] as HTMLElement;
    expect(plain.querySelector(".sys-note-toggle")).toBeNull();
    expect(plain.querySelector(".sys-note-line")?.tagName).toBe("DIV");
  });

  it("非空会话：系统通知行组零渲染，通知照旧走会话流胶囊（非空面零改）", () => {
    const c = mount(
      <ChatColumn {...chatColumn({ history: [...bootHistory, { kind: "user", text: "hi" } as HistoryEntry] })} />,
    );
    expect(c.querySelector(".sysnotes")).toBeNull();
    expect(c.querySelectorAll(".chat .notice-bub").length).toBe(3);
  });

  it("148 弧 F 后的 buddy 面：系统通知行组已接线（148 走查 #3 的九件之 3——本钉随弧 F 演进）", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: bootHistory, uiMode: "buddy" })} />);
    expect(c.querySelector(".sysnotes")).not.toBeNull(); // 148 弧 F：buddy 欢迎态系统通知行组在场
    expect(c.querySelectorAll(".chat .notice-bub").length).toBe(0); // 普通通知去史区（同高级面）
  });
});

// ---------------------------------------------------------------------------
// ② 中央空态（FileViewer 结构钉 + recent-files-store 纯函数钉）
// ---------------------------------------------------------------------------
describe("147 弧 E ②：中央空态三段构图", () => {
  const stubClient = {} as FileOpsClient;

  it("结构钉：图标位 + 引导句 + 最近打开列表 + Ctrl+P 提示行（单行灰字退役）", () => {
    const onOpenRecent = vi.fn();
    const c = mount(
      <FileViewer
        client={stubClient}
        path={null}
        isDir={false}
        recentFiles={["src/App.tsx", "docs/guide.md"]}
        onOpenRecent={onOpenRecent}
      />,
    );
    const empty = c.querySelector(".viewer-empty") as HTMLElement;
    expect(empty).not.toBeNull();
    expect(empty.querySelector(".viewer-empty-ic svg")).not.toBeNull(); // 图标位
    expect(empty.textContent).toContain("从左侧选择文件查看内容"); // 引导句（旧钉保留）
    expect(empty.querySelector(".viewer-recent-head")?.textContent).toBe("最近打开");
    const rows = [...empty.querySelectorAll(".viewer-recent-open")] as HTMLButtonElement[];
    expect(rows.map((r) => r.textContent)).toEqual(["src/App.tsx", "docs/guide.md"]); // 最近在前
    expect(rows[0]?.title).toBe("src/App.tsx"); // title 带全文
    const hint = empty.querySelector(".viewer-empty-hint") as HTMLElement;
    expect(hint.querySelector("kbd")?.textContent).toBe("Ctrl+P"); // 实际键位（调色板和弦 ctrl-only）
    expect(hint.textContent).toContain("快速打开文件");
    click(rows[0]);
    expect(onOpenRecent).toHaveBeenCalledWith("src/App.tsx"); // 直达开页缝
  });

  it("零最近：列表零行（图标 + 引导句 + 提示行仍在——零数据不破构图）", () => {
    const c = mount(<FileViewer client={stubClient} path={null} isDir={false} />);
    expect(c.querySelector(".viewer-recent")).toBeNull();
    expect(c.querySelector(".viewer-empty-ic")).not.toBeNull();
    expect(c.querySelector(".viewer-empty-hint")).not.toBeNull();
  });
});

describe("147 弧 E ②：recent-files-store（纯函数 + 持久层）", () => {
  it("touch：滤同对 + 头插 + 挪头去旧位；read/write 镜像 as-persisted", () => {
    const l0 = touchRecentFile([], "/w", "src/App.tsx");
    const l1 = touchRecentFile(l0, "/w", "docs/guide.md");
    expect(l1.map((e) => e.path)).toEqual(["docs/guide.md", "src/App.tsx"]); // 头 = 最新
    const l2 = touchRecentFile(l1, "/w", "src/App.tsx");
    expect(l2.map((e) => e.path)).toEqual(["src/App.tsx", "docs/guide.md"]); // 重触挪头不重复
    window.localStorage.clear();
    expect(readRecentFiles()).toEqual([]);
    const kept = writeRecentFiles(l2);
    expect(kept).toEqual(l2);
    expect(readRecentFiles()).toEqual(l2); // 盘↔内存同镜像
  });

  it("按根过滤读（跨根垃圾永不入场）+ 单根展示 5 条封顶 + 全局 cap", () => {
    let l = touchRecentFile([], "/a", "one.md");
    for (const p of ["two.md", "three.md", "four.md", "five.md", "six.md", "seven.md"]) {
      l = touchRecentFile(l, "/a", p);
    }
    l = touchRecentFile(l, "/b", "other.md");
    expect(recentFilesOfRoot(l, "/b")).toEqual(["other.md"]); // 只读本根
    expect(recentFilesOfRoot(l, "/a")).toEqual(["seven.md", "six.md", "five.md", "four.md", "three.md"]); // 展示 5 条
    expect(MAX_RECENT_FILES_SHOWN).toBe(5);
    expect(l.length).toBe(8); // 全局 cap 24 之下
    // 畸形载荷读作空（UI_LAYOUT_KEY 律）。
    window.localStorage.setItem("wudao.recent-files.v1", "{not json");
    expect(readRecentFiles()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// ③ CTA 对齐（CSS 钉）
// ---------------------------------------------------------------------------
describe("147 弧 E ③：主/次 CTA 尺寸一致性", () => {
  it("CSS 钉：行轴居中 + 单一几何声明块（显式行高），:first-child 零几何覆写", () => {
    // 几何走精确选择器（decl 子串会命中 .hero .hero-actions 的先声明）。
    expect(declExact(".hero .hero-actions", "align-items")).toBe("center");
    expect(declExact(".hero .hero-act", "display")).toBe("inline-flex");
    expect(declExact(".hero .hero-act", "align-items")).toBe("center");
    expect(declExact(".hero .hero-act", "justify-content")).toBe("center");
    expect(declExact(".hero .hero-act", "line-height")).toBe("var(--lh-ui)");
    expect(declExact(".hero .hero-act", "padding")).toBe("var(--sp-1) var(--sp-3)");
    // 主钮只改色不改几何：:first-child 精确块零尺寸属性（无命中即证）——
    // 主/次同高同内边距由「唯一几何声明块」结构性保证。
    for (const prop of ["padding", "line-height", "height", "min-height", "display"]) {
      expect(() => declExact(".hero .hero-act:first-child", prop)).toThrow();
    }
  });

  it("挂载钉：主/次双钮同 class 同排在场（色差是两钮唯一差异——弧 A 保持项复检）", () => {
    const c = mount(
      <EmptyHero onResumeLatest={() => {}} onAskFromHistory={() => {}} />,
    );
    const btns = [...c.querySelectorAll(".hero-actions .hero-act")] as HTMLButtonElement[];
    expect(btns.length).toBe(2);
    expect(btns[0]!.className).toBe(btns[1]!.className); // 同 class = 同几何声明块
    expect(btns[0]!.closest(".hero-actions")?.childElementCount).toBe(2); // 同排
  });
});

// ---------------------------------------------------------------------------
// ④ chip 三形归一（class 族 + CSS 面）
// ---------------------------------------------------------------------------
describe("147 弧 E ④：输入区控件 chip 三形归一", () => {
  const CHIPS_PROPS = {
    busy: false,
    mode: "workspace" as const,
    commands: [],
    connected: true,
    onSubmit: vi.fn(),
    onInterrupt: () => {},
    onShield: () => {},
    onCycleMode: () => {},
    onSideAsk: () => {},
    modelLabel: "deepseek-chat",
    modelProvider: "deepseek",
    modelChoices: [
      { provider: "deepseek", model: "deepseek-chat", source: "config" },
      { provider: "deepseek", model: "deepseek-reasoner", source: "config" },
    ],
    onPickModel: () => {},
    effort: "auto",
    efforts: ["low", "auto", "high"],
    onPickEffort: () => {},
    slashChip: true,
  };

  it("class 族钉：顺便问/权限档/模型名/强度四触发钮同带基类 .chip（一族一语言）", () => {
    const c = mount(<InputBox {...CHIPS_PROPS} />);
    const sideqa = c.querySelector(".composer-tools .chip.sideqa");
    const model = c.querySelector(".composer-tools .chip.model");
    const shield = c.querySelector('.composer-tools .pop .chip[data-mode="workspace"]');
    const effort = [...c.querySelectorAll(".composer-tools .pop .chip")].find(
      (b) => b.getAttribute("title") === "推理强度（会话内，下一轮生效）",
    );
    for (const el of [sideqa, model, shield, effort]) {
      expect(el, "chip family member missing").not.toBeNull();
      expect(el!.classList.contains("chip")).toBe(true); // 同 class 族
    }
    // 强度档选中（current 非 null → sel）与 shield 的 sel 同一选中态语言。
    expect(effort!.classList.contains("sel")).toBe(true);
  });

  it("CSS 钉：静息 = 透明底 + 全局 hair-1 描边（胶囊帽边透明退役）；hover 边 hair-2；sel 中性态不变", () => {
    // 作用域基座只剩「底透进卡面」——不再声明 border-color（归一：边交给全局 .chip）。
    expect(STYLES).toMatch(/\.composer \.chip \{ background: transparent; \}/);
    expect(STYLES).not.toMatch(/\.composer \.chip \{[^}]*border-color/);
    // 全局 .chip 的描边就是四触发钮的静息描边。
    expect(decl(".chip", "border")).toBe("1px solid var(--hair-1)");
    expect(decl(".composer .chip", "background")).toBe("transparent");
    // hover：卡内 surface-2 档 + hair-2 边（ui-sweep N2 排除语义不动）。
    expect(decl(".composer .chip:hover:not(:disabled):not(.on):not(.sel)", "background")).toBe("var(--surface-2)");
    expect(decl(".composer .chip:hover:not(:disabled):not(.on):not(.sel)", "border-color")).toBe("var(--hair-2)");
    // 选中态：116 弧 A 中性语言原样（surface-2 + hair-2 + text-1）。
    expect(decl(".composer .chip.sel", "background")).toBe("var(--surface-2)");
    expect(decl(".composer .chip.sel", "border-color")).toBe("var(--hair-2)");
  });

  it("挂载钉：四触发钮级联解析出同一高度（.chip 的 height 是 var-free 长手，"
    + "jsdom 确定性可解；内边距/描边一致性由单一 .chip 声明块结构性保证）", () => {
    const c = mount(<InputBox {...CHIPS_PROPS} />);
    const chips = [
      c.querySelector(".composer-tools .chip.sideqa"),
      c.querySelector(".composer-tools .chip.model"),
      c.querySelector('.composer-tools .pop .chip[data-mode="workspace"]'),
      [...c.querySelectorAll(".composer-tools .pop .chip")].find(
        (b) => b.getAttribute("title") === "推理强度（会话内，下一轮生效）",
      ),
    ] as HTMLElement[];
    for (const el of chips) {
      expect(getComputedStyle(el).height).toBe("24px"); // 四形同高（24px 档）
    }
  });
});

// ---------------------------------------------------------------------------
// ⑤ 侧栏排版（占位符全文 / 长名渐隐 / 顶栏分组）
// ---------------------------------------------------------------------------
describe("147 弧 E ⑤：侧栏排版三件", () => {
  it("占位符全文钉：按名称过滤文件…（不再是被读成截断句的「过滤…」）+ 不截断契约", async () => {
    const client = { fileTree: () => Promise.resolve({ entries: [] }) } as unknown as FileOpsClient;
    const c = mount(
      <FileTree client={client} workspaceRoot="/w" selectedPath={null} onSelect={() => {}} onAtMention={() => {}} refreshKey={0} />,
    );
    await act(async () => { await Promise.resolve(); }); // 根列表落定（act 内）
    const input = c.querySelector<HTMLInputElement>(".tree-filter input");
    expect(input?.placeholder).toBe("按名称过滤文件…");
    // 不截断契约：宽度吃满 + 边框盒（占位符全文在窄栏也不被裁）。
    expect(decl(".filetree .tree-filter input", "width")).toBe("100%");
    expect(decl(".filetree .tree-filter input", "box-sizing")).toBe("border-box");
  });

  it("长文件名右缘渐隐（弧 D mask 语言；硬省略号退役）", () => {
    expect(decl(".ft-row .name", "mask-image")).toBe("linear-gradient(to right, var(--bg) calc(100% - 16px), transparent)");
    expect(decl(".ft-row .name", "-webkit-mask-image")).toBe("linear-gradient(to right, var(--bg) calc(100% - 16px), transparent)");
    expect(() => decl(".ft-row .name", "text-overflow")).toThrow(); // 省略号退役（渐隐即截断指示）
  });

  it("顶栏图标按功能分组：高级面 2 分隔（会话|视图|应用）、简洁面 1（会话|应用）、buddy 0", () => {
    const props = (uiMode: "simple" | "buddy" | "advanced"): Parameters<typeof TopBar>[0] => ({
      sessionTitle: "t",
      tbRun: null,
      uiMode,
      busy: false,
      notify: () => {},
      view: { capable: false, viewingMain: true, sid: null, key: "", sessionId: null, busy: false, history: [], historyEpoch: 0, model: undefined, mode: undefined, pendingPermission: null, live: undefined, agentRoot: undefined },
      setNewChatPending: () => {},
      changesAgg: { fileCount: 0 } as Parameters<typeof TopBar>[0]["changesAgg"],
      setChangesOpen: () => {},
      computerAgg: { totalSteps: 0 } as Parameters<typeof TopBar>[0]["computerAgg"],
      setComputerOpen: () => {},
      schedRows: null,
      setSchedulesOpen: () => {},
      setSessionPickerOpen: () => {},
      reviewFocus: false,
      toggleReviewFocus: () => {},
      onToggleTheme: () => {},
      setDashboardOpen: () => {},
      setSettingsOpen: () => {},
    });
    const count = (uiMode: "simple" | "buddy" | "advanced"): number =>
      mount(<TopBar {...props(uiMode)} />).querySelectorAll(".topbar .tb-sep").length;
    expect(count("advanced")).toBe(2); // ＋📋 | 审查专注 | 主题·用量·设置
    expect(count("simple")).toBe(1); // ＋📋 | 主题·用量·设置
    expect(count("buddy")).toBe(0); // 应用组独场，零分隔
    expect(decl(".topbar .tb-sep", "background")).toBe("var(--hair-1)"); // 细分隔 = 发丝线
    expect(decl(".topbar .tb-sep", "width")).toBe("1px");
  });
});

// ---------------------------------------------------------------------------
// receipts：源文本级「没动坏」（InputBox 行纪律 + 高级面史区键稳定）
// ---------------------------------------------------------------------------
describe("147 弧 E：纪律回执", () => {
  it("InputBox.tsx 行数纪律（棘轮，基线随弧显式重钉）：弧 E 净变 0；弧 G ③ 重钉 982→987；弧 L 重钉 987→989；弧 Q 重钉 989→1040；实心星弧 1040→1043", () => {
    const src = srcOf("components/InputBox.tsx");
    const lines = src.split("\n").length - (src.endsWith("\n") ? 1 : 0); // wc -l 语义
    // 982 = 弧 E 基线；987 = 弧 G ③ 基线（interrupt chip 块退役 -7、send 钮
    // 两态 IIFE +12、IconSquare 换名 import ±0——注释随迁吃掉删除红利，净 +5）。
    // 989 = 弧 L 基线（「顺便问」label 落 .chip-label 可缩项 + 弧注 2 行，
    // 净 +2——窄列低频 chip 先缩的挂点，见 arcL-session-face 套件）。
    // 1040 = 弧 Q 基线（工具行窄列预算释放：TOOLS_NARROW_PX 常量 + 注、
    // ResizeObserver 侦测块 + 阈值推导/可达性/挂载面差异注、data-narrow
    // 挂点，净 +51——裁决史全在注里，见 arcQ 套件）。
    expect(lines).toBeLessThanOrEqual(1043); // 1043=2026-12-24 实心星弧：BreathingStar 注释+filled 旗（+3）
    expect(src).not.toMatch(/147 走查弧 E/); // 本弧不在该文件留痕
  });

  it("HistoryList 的 hidePlainNotices 是投影级过滤（缺省 false 字节同形）", () => {
    const src = srcOf("components/HistoryList.tsx");
    expect(src).toContain("hidePlainNotices = false");
    expect(src).toContain("e.kind !== \"notice\" || e.card === true"); // 注入卡保留
  });
});
