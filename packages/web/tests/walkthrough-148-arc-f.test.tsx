// 148 真机走查弧 F — Buddy 面翻译层 + 设置页规范的确定性钉（docs/research/
// 148-visual-walkthrough-3-buddy-settings.md 九件）：
//   ① 侧栏根因（最伤）：走查实见「三块空白矩形」——本弧真机复走取证
//      （浏览器 + 走查工作区真数据 108 文件 → 24 行正常渲染，弧 B/C 词面
//      全接）：空白矩形形=首载骨架被截在途，行渲染路径无回归。修=骨架
//      载限（15s → 「加载失败 · 点击重试」行，走查症状类自此有出路）。
//   ② Buddy 工具栏 chip 归一：弧 E 的 `.composer .chip` 语言本就覆盖共享
//      会话列（buddy 右栏=同一 InputBox）——本弧钉同族（四触发钮同基类、
//      发送键与主 CTA 同 accent token）。
//   ③ BootSummaryBar 接 buddy（弧 E 疑虑③预判的未接线）+ 档名双显。
//   ④ 工作目录切换通知去括号冗余（「name (name)」根治）——并入摘要条明细。
//   ⑤ warn 独立成色行（信任警示随摘要条 warn 变体）。
//   ⑥ close code 人话映射（0/4401/1006 …）+「立即重试」动作钮。
//   ⑦ 选中语法收敛 selection token（--sel-* 四件；toggle 豁免）。
//   ⑧ 语言分节重做（chip 恒显当前值/去 ⊕/行式右对齐）。
//   ⑨ 设置文案收口（档名双显/半全角标点/「chip 切」补全）。
// 纪律：receipts 重录路线（本弧刻意的语言变更见弧 F 报告 §receipts）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryEntry, SessionRow } from "../src/protocol.js";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import { createInputHistory } from "../src/input-state.js";
import { ChatColumn } from "../src/components/ChatColumn.js";
import { SessionSidebar } from "../src/components/SessionSidebar.js";
import { AppBanners, closeCodeText } from "../src/components/AppBanners.js";
import { LanguageSelector } from "../src/components/LanguageSelector.js";
import { EffortSelector } from "../src/components/EffortSelector.js";
import { PreferencesTab } from "../src/components/PreferencesTab.js";
import { effortTierLabel } from "../src/components/app-consts.js";
import {
  sessionTitle,
  groupedRowTime,
  sessionGroup,
  dedupeEmptySessions,
} from "../src/components/session-vocab.js";
import { digestNoticeText, humanizeHistoryNotice } from "../src/boot-digest.js";
import { decl } from "./css-test-utils.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  vi.useRealTimers();
});

const click = (el: Element | null | undefined): void => {
  act(() => {
    el?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

/** 精确选择器版 decl（弧 E declExact 同律——子串会撞 .settings-tabs 前序）。 */
function declExactRule(selector: string, prop: string): string {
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

// ---------------------------------------------------------------------------
// ① 侧栏根因——行渲染路径健康钉（真机取证的三件套：词面/class 族/去重）
// ---------------------------------------------------------------------------
/** 真机走查工作区的数据形状（2026-12-16 取证：108 文件=23 有首句/14 有名/
 *  大量同分钟空会话）。 */
const now = Date.parse("2026-12-16T11:00:00Z");
const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
  mtime: new Date(now - 5 * 60_000).toISOString(),
  messages: 2,
  firstUser: "",
  model: "deepseek-v4.1-flash",
  ...over,
});
const WALKTHROUGH_ROWS: readonly SessionRow[] = [
  row({ id: "pet", lane: "pet" }),
  row({ id: "01a20e9e-aaaa", name: "工作区切换与新开始", firstUser: "你好" }),
  row({ id: "01a20e86-bbbb", firstUser: "帮我看看 model-list 这个文件" }),
  row({ id: "01a20e7f-cccc" }), // 空会话（双空 → 第三档「新对话」）
  row({ id: "01a20e7f-dddd" }), // 同分钟桶空会话（去重并一条）
  row({ id: "01a1f165-eeee", firstUser: "print-ping 是干嘛的", mtime: new Date(now - 9 * 86_400_000).toISOString() }),
];

describe("148 弧 F ①：buddy 侧栏——行渲染路径健康（走查「三块空白矩形」根因取证）", () => {
  const sessionsClient = (rows: readonly SessionRow[]): { sessions: () => Promise<readonly SessionRow[]> } => ({
    sessions: () => Promise.resolve(rows),
  });
  const mountSidebar = (over: Partial<Parameters<typeof SessionSidebar>[0]> = {}): HTMLElement =>
    mount(
      <SessionSidebar
        client={sessionsClient(WALKTHROUGH_ROWS)}
        activeSessionId={null}
        onResume={vi.fn()}
        onNewChat={vi.fn()}
        onOpenSearch={vi.fn()}
        {...over}
      />,
    );

  it("行条目与词源同 class 族：.sb-i > .sb-main > .sb-t/.sb-when + .sb-g 组头（session-vocab 单一词源——与 /resume·📋 弹框同族）", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    const c = mountSidebar();
    await act(async () => {
      vi.runAllTimersAsync();
    });
    const items = [...c.querySelectorAll(".sb-list .sb-i")] as HTMLElement[];
    expect(items.length).toBeGreaterThanOrEqual(4);
    for (const it of items) {
      // 结构族钉：标题/时间住 .sb-main（键盘激活面），行本体 .sb-i。
      expect(it.querySelector(".sb-main .sb-t")).not.toBeNull();
      expect(it.querySelector(".sb-main .sb-when")).not.toBeNull();
    }
    // 词面钉：标题梯/分组时间走共享词源函数的同一输出（不是第二实现）。
    const named = WALKTHROUGH_ROWS.find((r) => r.name === "工作区切换与新开始")!;
    const titled = items.map((i) => i.querySelector(".sb-t")?.textContent ?? "");
    expect(titled).toContain(sessionTitle(named, now));
    expect(titled).toContain("新对话"); // 双空第三档（弧 C 词形）
    expect(titled.filter((t) => t === "新对话")).toHaveLength(1); // 弧 B 同桶去重
    const today = items.find((i) => i.querySelector(".sb-t")?.textContent === "工作区切换与新开始");
    expect(today?.querySelector(".sb-when")?.textContent).toBe(groupedRowTime(named.mtime, now)); // 今天组显 HH:mm
    // 组头钉：走查工作区真形状（今天 + 更早），组头是共享 SessionGroupHead。
    const heads = [...c.querySelectorAll(".sb-list .sb-g")].map((g) => g.textContent);
    expect(heads).toEqual([sessionGroup(named.mtime, now), sessionGroup(new Date(now - 9 * 86_400_000).toISOString(), now)]);
  });

  it("同桶空会话去重钉（真机 01a1 前缀全量同桶的病案防线）：dedupeEmptySessions 同分钟桶并一条", () => {
    const out = dedupeEmptySessions(WALKTHROUGH_ROWS, null);
    expect(out.filter((r) => r.lane !== "pet" && r.firstUser === "" && (r.name ?? "") === "")).toHaveLength(1); // pet 行直通，不参与计数
  });

  it("骨架载限（15s）→「加载失败 · 点击重试」：空白矩形不再无限坐（走查症状类的出路）", async () => {
    vi.useFakeTimers();
    const never = { sessions: (): Promise<never> => new Promise(() => {}) };
    const c = mount(
      <SessionSidebar client={never} activeSessionId={null} onResume={vi.fn()} onNewChat={vi.fn()} onOpenSearch={vi.fn()} />,
    );
    // 在途：3 行骨架（ω99-243 旧钉语义零改——载限内骨架照旧）。
    expect(c.querySelectorAll(".sb-skeleton")).toHaveLength(3);
    expect(c.querySelector(".tree-err")).toBeNull();
    // 超时：骨架让位重试行（点击/Enter 通路=既有 epoch 重取）。
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    expect(c.querySelector(".sb-skeleton")).toBeNull();
    const err = c.querySelector(".sb-list .tree-err") as HTMLElement | null;
    expect(err?.textContent).toBe("加载失败 · 点击重试");
  });

  it("迟到落盘退役载限行（15s 后终于落盘 → 正常行渲染，不吃陈旧重试）", async () => {
    vi.useFakeTimers();
    let resolve!: (rows: readonly SessionRow[]) => void;
    const client = { sessions: () => new Promise<readonly SessionRow[]>((r) => { resolve = r; }) };
    const c = mount(
      <SessionSidebar client={client} activeSessionId={null} onResume={vi.fn()} onNewChat={vi.fn()} onOpenSearch={vi.fn()} />,
    );
    await act(async () => {
      vi.advanceTimersByTime(15_000);
    });
    expect(c.querySelector(".tree-err")).not.toBeNull(); // 载限行在场
    await act(async () => {
      resolve(WALKTHROUGH_ROWS);
      await Promise.resolve();
    });
    expect(c.querySelector(".tree-err")).toBeNull(); // 落盘即退役
    expect(c.querySelectorAll(".sb-list .sb-i").length).toBeGreaterThanOrEqual(4);
  });
});

// ---------------------------------------------------------------------------
// ②③④⑤ Buddy 面装配（ChatColumn uiMode=buddy：摘要条/chip 族/warn 色）
// ---------------------------------------------------------------------------
function chatColumn(over: Partial<Parameters<typeof ChatColumn>[0]> = {}): Parameters<typeof ChatColumn>[0] {
  const noop = (): void => {};
  return {
    client: {
      branchLeaves: () => Promise.resolve([]),
      memoryList: () => Promise.resolve([]),
    } as unknown as Parameters<typeof ChatColumn>[0]["client"],
    notify: vi.fn(),
    status: null,
    view: {
      capable: false, viewingMain: true, sid: null, key: "", sessionId: null,
      busy: false, history: [], historyEpoch: 0,
      model: undefined, mode: undefined, pendingPermission: null, live: undefined, agentRoot: undefined,
    },
    gateStatus: { efforts: ["low", "medium", "high", "max"], current: { effort: "medium" } } as unknown as Parameters<typeof ChatColumn>[0]["gateStatus"],
    viewModel: null,
    composerVM: {
      mode: { value: "workspace", label: "工作区", next: "auto" },
      model: { label: "deepseek-v4.1-flash", provider: "deepseek", choices: [] },
    } as unknown as ComposerView,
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
      panelRoot: "/w/mengshuling-pro", agentRoot: "", bootRoot: "/w/boot", rootCard: null,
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
    uiMode: "buddy",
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

const TRUST_NOTICE = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
const TOOLS_NOTICE = "↳ 工具已加载：mcp__MiniMax__web_search, read_file（一次性工具集变更）";
const WS_SWITCH_NOTICE = "agent 工作目录已切换 → mengshuling-pro (~/xdev/github/mengshuling-pro)";
const BOOT_HISTORY: readonly HistoryEntry[] = [
  { kind: "notice", text: TRUST_NOTICE },
  { kind: "notice", text: TOOLS_NOTICE },
  { kind: "notice", text: WS_SWITCH_NOTICE },
];

describe("148 弧 F ③④⑤：buddy 欢迎态系统通知行组 + 工作目录行去冗余 + warn 独立成色", () => {
  it("buddy + 空会话 + boot 通知：系统通知行组在 hero 收尾（warn 行独立成色）、史区零通知胶囊、工程原文不直出", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: BOOT_HISTORY })} />);
    const card = c.querySelector(".chat .sysnotes") as HTMLElement;
    expect(card).not.toBeNull();
    expect(c.querySelector('.sys-note[data-variant="warn"]')).not.toBeNull(); // ⑤ 信任警示 → warn 独立成色行
    // 弧 G ①（Task 2）：入流同律（高级面/简洁面同位）——composer 片段
    // （.inputarea 一侧）不再有系统信息卡。
    const input = c.querySelector(".inputarea") as HTMLElement;
    expect(input).not.toBeNull();
    expect(input.parentElement?.querySelector(":scope > .sysnotes")).toBeNull();
    expect(c.querySelector(".chat .notice-bub")).toBeNull();
    expect(c.textContent).not.toContain("workspace not trusted");
  });

  it("④ 工作目录行并入系统通知行组（12-18 行组直出）：括号冗余「mengshuling-pro (mengshuling-pro)」根治", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: BOOT_HISTORY })} />);
    const card = c.querySelector(".sysnotes") as HTMLElement;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("工作目录已切换 → mengshuling-pro");
    expect(card.textContent).not.toContain("mengshuling-pro (mengshuling-pro)"); // 走查原文不再现
    expect(card.textContent).not.toContain("~"); // 全路径不直出（title 悬停可达）
    const item = [...card.querySelectorAll(".sys-note")].find((i) =>
      (i.textContent ?? "").includes("工作目录已切换"),
    ) as HTMLElement;
    expect(item?.querySelector(".sys-note-line")?.getAttribute("title")).toBe(WS_SWITCH_NOTICE); // 原句悬停可达
  });

  it("④ 纯函数钉：digestNoticeText 的切换族 + 历史条渲染期人话同形", () => {
    const d = digestNoticeText(WS_SWITCH_NOTICE);
    expect(d.summary).toBe("工作目录已切换 → mengshuling-pro");
    expect(d.titleText).toBe(WS_SWITCH_NOTICE);
    // 无括号形（老 server/手写）：整段当目录名，不崩。
    expect(digestNoticeText("agent 工作目录已切换 → only-name").summary).toBe("工作目录已切换 → only-name");
    // 历史条（弧 D 渲染期翻译）同形——状态卡那行在非欢迎态也不复读。
    const h = humanizeHistoryNotice(WS_SWITCH_NOTICE);
    expect(h.text).toBe("工作目录已切换 → mengshuling-pro");
    expect(h.title).toBe(WS_SWITCH_NOTICE);
  });

  it("工作区显示两处收敛钉：状态栏/输入 chip 之外，会话列零常驻目录行", () => {
    const c = mount(<ChatColumn {...chatColumn({ history: BOOT_HISTORY })} />);
    // 欢迎态：目录信息只在摘要条明细（收起时零渲染）。
    expect(c.querySelectorAll(".chat .notice-bub").length).toBe(0);
    // composer 的 WorkspaceChip 是 buddy 的工作区入口（状态栏之外唯一家）。
    expect(c.querySelector(".composer .chip.work")).not.toBeNull();
  });
});

describe("148 弧 F ②：buddy 工具栏 chip 同族（弧 E 语言覆盖钉）", () => {
  it("composer 行的触发 chip 全部同基类 .chip（附件//顺便问/权限档/模型/强度/工作区）", () => {
    const c = mount(<ChatColumn {...chatColumn()} />);
    const tools = c.querySelector(".composer .composer-tools") as HTMLElement;
    expect(tools).not.toBeNull();
    const chips = [...tools.querySelectorAll(":scope > button.chip, :scope > .pop > button.chip, :scope > .ws-chip-wrap > button.chip")] as HTMLButtonElement[];
    expect(chips.length).toBeGreaterThanOrEqual(4); // 附件 // 权限档 模型 强度 + 工作区（buddy 位）
    for (const ch of chips) expect(ch.className).toMatch(/(^| )chip( |$)/);
    // buddy 位独有：WorkspaceChip 在 controlsLead（高级面不传——ω99-307 单一家纪律）。
    expect(c.querySelector(".composer .chip.work")).not.toBeNull();
    const advanced = mount(<ChatColumn {...chatColumn({ uiMode: "advanced" })} />);
    expect(advanced.querySelector(".composer .chip.work")).toBeNull();
  });

  it("发送键与主 CTA 同 accent token（深浅对齐钉）", () => {
    expect(decl(".composer .send", "background")).toBe("var(--accent)");
    expect(decl("button.wudao.primary", "background")).toBe("var(--accent)"); // 同 token 同色
  });

  it("③ 档名双显：buddy composer 的强度 chip/菜单行 = low · 低（英文控件人话）", () => {
    const c = mount(<ChatColumn {...chatColumn()} />);
    const effortChip = c.querySelector(".composer .pop .chip") as HTMLElement; // EffortSelector 是 .pop 包 chip（bolt 图标在场）
    const boltChip = [...c.querySelectorAll(".composer .composer-tools .chip")].find((ch) =>
      ch.querySelector("svg") !== null && (ch.textContent ?? "").includes("·"),
    );
    expect(boltChip ?? effortChip).toBeTruthy();
    expect((boltChip ?? effortChip)?.textContent).toContain("medium · 中");
  });
});

// ---------------------------------------------------------------------------
// ⑥ close code 人话映射 + 立即重试
// ---------------------------------------------------------------------------
describe("148 弧 F ⑥：close code 人话映射", () => {
  it("纯函数钉：0=正常关闭 / 4401=认证失效 / 1006=连接异常断开；未知码机器形透传；null=空串", () => {
    expect(closeCodeText({ code: 0 })).toBe("（正常关闭）");
    expect(closeCodeText({ code: 4401 })).toBe("（认证失效）");
    expect(closeCodeText({ code: 1006 })).toBe("（连接异常断开）");
    expect(closeCodeText({ code: 4999 })).toBe("(close 4999)"); // 未知码诚实透传
    expect(closeCodeText(null)).toBe("");
  });

  it("横幅钉：人话语因上墙 +「立即重试」动作钮走 client.reconnect()（gave-up 带同缝）", () => {
    vi.useFakeTimers();
    const reconnect = vi.fn();
    const client = { reconnect } as unknown as Parameters<typeof AppBanners>[0]["client"];
    const c = mount(
      <AppBanners
        wizardGate="done"
        gateStatus={null}
        setWizardGate={vi.fn()}
        connection="reconnecting"
        lastClose={{ code: 4401 }}
        reconnectAttempt={1}
        client={client}
      />,
    );
    // 迟滞门（1.5s 显示门——7a3f7698）：先等门开。
    act(() => {
      vi.advanceTimersByTime(1_600);
    });
    expect(c.textContent).toContain("连接断开（认证失效） — 正在重连");
    expect(c.textContent).not.toContain("close 4401");
    const retry = [...c.querySelectorAll("button")].find((b) => b.textContent === "立即重试") as HTMLButtonElement;
    expect(retry).toBeTruthy();
    click(retry);
    expect(reconnect).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});

// ---------------------------------------------------------------------------
// ⑦ 选中语法收敛 selection token
// ---------------------------------------------------------------------------
describe("148 弧 F ⑦：selection token 消费钉（四套选中语法 → 一 token + toggle 豁免）", () => {
  it("token 定义钉：--sel-* 四件在 :root 解析（别名语义令牌，双主题各自解析）", () => {
    const cs = getComputedStyle(document.documentElement);
    expect(cs.getPropertyValue("--sel-bg").trim()).toBe("var(--surface)");
    expect(cs.getPropertyValue("--sel-ink").trim()).toBe("var(--text-1)");
    expect(cs.getPropertyValue("--sel-elev").trim()).toBe("var(--elev-2)");
    // 字重不入本 token（P2 字重门只认 --fw-* 三档——消费者直接 fw-strong）。
    expect(cs.getPropertyValue("--sel-weight").trim()).toBe("");
  });

  it("两处控件选中消费同 token：分段 .segctl-opt.on 与设置左导航 .settings-tabs .sb-i.on", () => {
    expect(decl(".segctl-opt.on", "background")).toBe("var(--sel-bg)");
    expect(decl(".settings-tabs .sb-i.on", "background")).toBe("var(--sel-bg)");
    expect(decl(".settings-tabs .sb-i.on", "box-shadow")).toBe("var(--sel-elev)");
    expect(decl(".settings-tabs .sb-i.on", "font-weight")).toBe("var(--fw-strong)"); // P2 三档（不入 sel token——conformance 门）
  });

  it("第四套（语言 chip 描边 .sel）退役钉：设置页挂载的 chip 不再带 .sel", () => {
    const c = mount(<LanguageSelector value={{ reply: "on", reasoning: "zh" }} onPick={vi.fn()} onPersistDefault={vi.fn()} />);
    const chip = c.querySelector("button.chip.lang") as HTMLElement;
    expect(chip.classList.contains("sel")).toBe(false);
    // 会话侧栏的「当前位置」高亮不在本族（accent-weak+竖条是列表语义，保持项）。
    // decl 子串会先撞 .settings-tabs .sb-i.on（40-settings 先序）——精确选择器读。
    expect(declExactRule(".sb-i.on", "box-shadow")).toContain("inset 2px 0 0 var(--accent)");
  });

  it("toggle 豁免钉：wudao-switch:checked 仍是 accent（平台惯例状态色，不进 token）", () => {
    expect(decl("input.wudao-switch:checked", "background")).toBe("var(--accent)");
  });
});

// ---------------------------------------------------------------------------
// ⑧⑨ 语言分节行式重做 + 档名双显 + 文案收口
// ---------------------------------------------------------------------------
describe("148 弧 F ⑧⑨：语言分节与档名/文案收口", () => {
  it("EffortSelector：chip 标签与菜单行双显（low · 低）；未知档位透传", () => {
    const c = mount(
      <EffortSelector efforts={["low", "medium", "turbo"]} current="low" onPick={vi.fn()} />,
    );
    const chip = c.querySelector("button.chip") as HTMLElement;
    expect(chip.textContent).toContain("low · 低");
    click(chip);
    const rows = [...c.querySelectorAll(".menu .mi .mlabel")].map((m) => m.textContent);
    expect(rows).toEqual(["low · 低", "medium · 中", "turbo"]); // turbo 未知 → 原样
    expect(effortTierLabel("max")).toBe("max · 最高");
    expect(effortTierLabel("auto")).toBe("auto · 自动");
    expect(effortTierLabel("custom-x")).toBe("custom-x");
  });

  it("语言行式重做：setrow（标题+说明左/控件右）+ chip 恒显当前值 + 无 globe 图标", () => {
    const c = mount(
      <PreferencesTab
        client={{} as never}
        settings={null}
        notify={vi.fn()}
        refresh={vi.fn()}
        onModeApplied={vi.fn()}
        language={{ reply: "auto", reasoning: "en" }}
      />,
    );
    const sec = [...c.querySelectorAll(".set-sec")].find((s) => s.querySelector(".set-title")?.textContent === "语言") as HTMLElement;
    expect(sec).toBeTruthy();
    const setrow = sec.querySelector(".setrow") as HTMLElement;
    expect(setrow).not.toBeNull(); // 行式范式（旧 .prefrow 孤 chip 退役）
    expect(setrow.querySelector(".setrow-title")?.textContent).toBe("回答与思考语言");
    const chip = setrow.querySelector("button.chip.lang") as HTMLElement;
    expect(chip.textContent).toContain("自动 · 英文"); // 恒显当前值（回答 · 思考）
    // 用户裁定 12-18 全局禁文本三角字形：▾ 字符退役——caret 槽唯一记号
    // 换 chevron 图标（globe ⊕ 读形仍退役，svg 恰一枚且在 caret 槽）。
    expect(chip.querySelectorAll("svg").length).toBe(1);
    expect(chip.querySelector(".caret svg")).not.toBeNull();
    expect(chip.querySelector(".caret")?.textContent).toBe("");
  });

  it("「chip 切」句式补全 + 半全角标点归一钉（设置页归约面）", () => {
    const src = (globalThis as { __ARC_F_SRC__?: string }).__ARC_F_SRC__;
    void src;
    const c = mount(
      <PreferencesTab client={{} as never} settings={null} notify={vi.fn()} refresh={vi.fn()} onModeApplied={vi.fn()} language={null} />,
    );
    const text = c.textContent ?? "";
    expect(text).toContain("新会话生效；当前会话用输入框下方的强度 chip 即时切换"); // 全角分号 + 句式补全
    expect(text).toContain("写入全局设置（~/.wudao/settings.json）"); // 全角括号
    expect(text).not.toContain("chip 切</"); // 残句退役（宽松防复读）
  });
});
