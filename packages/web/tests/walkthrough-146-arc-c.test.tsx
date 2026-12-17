// 146 真机走查弧 C — 最后一公里文案层的确定性钉（复走查 ~78/100 残留八条）：
//   ① 信任警告全译 + 行动入口：engine 四条英文信任警告（trust.ts base +
//      skills.ts ×2 + plugins.ts 变体）在 boot-digest 全译（弧 A 的
//      startsWith 只盖了 base——skills/plugins 变体漏翻直出是复走查 1 的
//      根因）；系统通知行组内配 [去信任] 钮（onTrustAction 缝——SimpleShell
//      预填 /trust），缝缺席退指路文案（12-18 去卡片化起行内直接可见）。
//   ② 警告成色：明细 warn 行文字琥珀（复走查 2——图标已有琥珀，文字同随），
//      信息行保持灰。
//   ③ 工具汇总点名：折叠行/明细「已加载 MiniMax 联网搜索等 4 个工具」
//      （复走查 3——mcp 桥名译人话点名；明细折叠里原名等宽小字保持）。
//   ④ 绝对路径人话：通知文本里的 /Users/… 段换 basename，title 悬停全路径
//      （复走查 4）。
//   ⑤ 「新对话」哈希后缀退役（复走查 5）：同分钟空会话去重已够区分——
//      显示词零后缀；去重键仍是 id 前 4 位（弧 B dedupe 不动）。
//   ⑥ 短会话命名（复走查 6）：问候级首句（码点 <4 或问候词表）换
//      「短会话 · <相对时间>」——「你好」×2 复读观感的根治；tooltip 回看
//      原句。
//   ⑦ 「auto」档 tooltip（复走查 7）：权限 chip 收起态 title/aria 补当前档
//      人话（「顺便问」tooltip 弧 A 已钉——sideqa title 在 arc-a 套件）。
//   ⑧ 右上折线图标 tooltip（复走查 8）：监控钮写实际内容（模型调用 · 工具
//      耗时 · 回合统计——探针仪表盘的真实数据面），「探针」内部词出清。
// 纪律：纯文案/呈现层——不动架构；八条各有钉。保持清单红线同弧 A/B。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DriverStatus, HistoryEntry, SessionRow } from "../src/protocol.js";
import type { FileOpsClient } from "../src/file-ops.js";
import {
  digestNoticeText,
  humanizeAbsPath,
  humanizeToolName,
} from "../src/boot-digest.js";
import { BootSummaryBar } from "../src/components/BootSummaryBar.js";
import { SimpleMode } from "../src/components/SimpleMode.js";
import { ShieldSelector } from "../src/components/ShieldSelector.js";
import { sessionTitle, sessionTitleTip } from "../src/components/session-vocab.js";
import { decl } from "./css-test-utils.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const srcOf = (rel: string): string => readFileSync(join(import.meta.dirname, "..", "src", rel), "utf8");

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

const noop = (): void => {};
const stubClient = {} as FileOpsClient;

/** The four real English trust variants the engine emits（trust.ts:509 base +
 *  skills.ts:454/457 + plugins.ts:170——弧 A 只翻 base，本弧全译）。 */
const TRUST_BASE = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
const TRUST_SKILLS = "⚠️ 2 project skill root(s) skipped — workspace not trusted (/trust to review)";
const TRUST_BUNDLE = "⚠️ 1 mission-bundle skill root(s) skipped — workspace not trusted (/trust to review)";
const TRUST_PLUGINS = "⚠️ project plugins (.wudao/plugins) skipped — workspace not trusted (/trust to review)";
const TOOLS_NOTICE = "↳ 工具已加载：mcp__MiniMax__web_search, mcp__MiniMax__understand_image, read_file（一次性工具集变更）";

// ---------------------------------------------------------------------------
// ① 信任警告全译 + 行动入口
// ---------------------------------------------------------------------------
describe("146 弧 C ①：trust 族四变体全译（复走查 1）", () => {
  it("engine 四条英文变体都落「工作区尚未信任」warn + 已暂停明细 + trust 行动位——英文原文零直出", () => {
    for (const t of [TRUST_BASE, TRUST_SKILLS, TRUST_BUNDLE, TRUST_PLUGINS]) {
      const d = digestNoticeText(t);
      expect(d.variant).toBe("warn");
      expect(d.summary).toBe("工作区尚未信任");
      expect(d.detailText).toContain("已暂停");
      expect(d.action).toBe("trust");
      expect(d.summary).not.toMatch(/[a-z]{4,}/); // skipped/suppressed 族英文不进摘要
    }
  });

  it("pinStale 变体（base + 中文追加行）：明细带「重新确认」——与首次信任分语义", () => {
    const d = digestNoticeText(`${TRUST_BASE}\n⚠️ 被信任的资源已变更（摘要钉扎失配）——信任失效，重新 /trust accept 以新摘要钉扎`);
    expect(d.summary).toBe("工作区尚未信任");
    expect(d.detailText).toContain("重新确认");
  });

  it("多条 trust 变体 = 多条 warn 行（12-17 二轮：每条通知自己说话，不折叠计数）", () => {
    const c = mount(<BootSummaryBar notices={[TRUST_BASE, TRUST_SKILLS]} />);
    const warns = [...c.querySelectorAll('.sys-note[data-variant="warn"]')];
    expect(warns).toHaveLength(2);
    // 主句钉 .sys-note-main（12-18 展开指示后行尾多了「展开」二字，不混进主句）。
    expect(warns.every((w) => (w.querySelector(".sys-note-main")?.textContent ?? "") === "工作区尚未信任")).toBe(true);
  });
});

describe("146 弧 C ①：[去信任] 行动入口（BootSummaryBar——12-18 方案 B 展开态）", () => {
  it("onTrustAction 在场（追报裁定：短行行内直出）：[去信任] 免展开可见，点击走缝（一次）", () => {
    const onTrustAction = vi.fn();
    const c = mount(<BootSummaryBar notices={[TRUST_BASE]} onTrustAction={onTrustAction} />);
    const btn = c.querySelector(".sys-note-line .sys-act") as HTMLButtonElement; // 行内（非展开态）
    expect(btn?.textContent).toBe("去信任");
    click(btn);
    expect(onTrustAction).toHaveBeenCalledTimes(1);
  });

  it("onTrustAction 缺席（老挂载/双不破）：行内指路小字——/trust 出路仍在（免展开）", () => {
    const c = mount(<BootSummaryBar notices={[TRUST_BASE]} />);
    expect(c.querySelector(".sys-act")).toBeNull();
    expect(c.querySelector(".sys-note-line .sys-note-hint")?.textContent).toContain("/trust");
  });

  it("SimpleMode 装配：onTrustAction 穿层到摘要条（欢迎面点 [去信任] 走 App 缝）", () => {
    const onTrustAction = vi.fn();
    const c = mount(
      <SimpleMode
        status={null}
        history={[{ kind: "notice", text: TRUST_BASE } as HistoryEntry]}
        connected={true}
        commands={[]}
        onSubmit={noop}
        onInterrupt={noop}
        onCycleMode={noop}
        onAnswerPermission={() => Promise.resolve(true)}
        onShield={noop}
        notify={noop}
        onDraftApplied={noop}
        workspaceRoot="/wudao"
        onSwitchWorkspace={noop}
        onOpenOtherWorkspace={noop}
        rootCard={null}
        onAgentRootSwitch={noop}
        onAgentRootKeep={noop}
        fileOpsClient={stubClient}
        onTrustAction={onTrustAction}
      />,
    );
    click(c.querySelector(".sys-act")); // 追报裁定：短行行内直出，免展开
    expect(onTrustAction).toHaveBeenCalledTimes(1);
  });

  it("SimpleShell 装配源钉：行动入口预填 /trust（既有 seedDraft 缝——/edit 同路），泊车草稿非空不覆盖", () => {
    const shell = srcOf("components/SimpleShell.tsx");
    expect(shell).toMatch(/onTrustAction = useCallback/);
    expect(shell).toMatch(/text: "\/trust", nonce/);
    expect(shell).toMatch(/draftRef\.current\.trim\(\) !== ""/); // 草稿守卫：未发送内容不覆盖
  });
});

// ---------------------------------------------------------------------------
// ② 警告成色（CSS 钉）
// ---------------------------------------------------------------------------
describe("146 弧 C ②：警告行成色（复走查 2）", () => {
  it("warn 卡内行文字琥珀（信息行保持 text-2 灰）——警告与信息不同权重", () => {
    expect(decl('.sysnotes .sys-note[data-variant="warn"] .sys-note-line', "color")).toBe("var(--warn)");
    expect(decl(".sysnotes .sys-note-line", "color")).toBe("var(--text-2)");
  });

  it("[去信任] 钮样式：warn 描边透明底（克制形，不与主 CTA 抢）", () => {
    // css-test-utils 注：shorthand `border` 在 CSSOM 不拆 border-color——钉整值。
    expect(decl(".sysnotes .sys-act", "border")).toMatch(/var\(--warn\)/);
    expect(decl(".sysnotes .sys-act", "background")).toBe("transparent");
  });

  it("DOM：warn item 挂 data-variant=warn（成色选择器有落点）", () => {
    const c = mount(<BootSummaryBar notices={[TRUST_BASE]} />);
    expect(c.querySelector(".sys-note")?.getAttribute("data-variant")).toBe("warn");
  });
});

// ---------------------------------------------------------------------------
// ③ 工具汇总点名（复走查 3）
// ---------------------------------------------------------------------------
describe("146 弧 C ③：工具名人话点名", () => {
  it("humanizeToolName：词典命中（mcp__MiniMax__web_search → MiniMax 联网搜索）；非 mcp 桥名原样", () => {
    expect(humanizeToolName("mcp__MiniMax__web_search")).toBe("MiniMax 联网搜索");
    expect(humanizeToolName("mcp__Rag__query_knowledge")).toBe("Rag query knowledge"); // 词典缺席兜底（下划线换空格）
    expect(humanizeToolName("read_file")).toBe("read_file");
  });

  it("点名形（12-18=通知行主句）：多人「已加载 MiniMax 联网搜索等 3 个工具」，单人无「等」", () => {
    expect(digestNoticeText(TOOLS_NOTICE).summary).toBe("已加载 MiniMax 联网搜索等 3 个工具");
    expect(digestNoticeText("↳ 工具已加载：mcp__MiniMax__web_search（一次性工具集变更）").summary).toBe("已加载 MiniMax 联网搜索");
  });

  it("行组直出：摘句点名形收起直出；点击展开后原名等宽小字逐行列出（mcp__ 桥名保留——机器语不丢）", () => {
    // 工具型（两报障定则：藏清单 = 隐藏载荷）：短摘句「已加载 …等 3 个工
    // 具」也可展开——展开看的就是清单（报障 ①）。
    const c = mount(<BootSummaryBar notices={[TOOLS_NOTICE]} />);
    const card = c.querySelector(".sysnotes") as HTMLElement;
    expect(card.textContent).toContain("已加载 MiniMax 联网搜索等 3 个工具");
    expect(card.querySelectorAll(".sys-tool")).toHaveLength(0); // 收起态明细零渲染
    expect(c.querySelector(".sys-note-line")?.tagName).toBe("BUTTON"); // 恒可展开（摘句再短也）
    click(c.querySelector(".sys-note-line"));
    expect([...card.querySelectorAll(".sys-tool")].map((t) => t.textContent)).toEqual([
      "mcp__MiniMax__web_search",
      "mcp__MiniMax__understand_image",
      "read_file",
    ]);
  });
});

// ---------------------------------------------------------------------------
// ④ 绝对路径人话（复走查 4）
// ---------------------------------------------------------------------------
describe("146 弧 C ④：绝对路径不直出", () => {
  it("humanizeAbsPath：/Users/… 段换 basename，全路径摘出（title 悬停用）", () => {
    const out = humanizeAbsPath("已加载 /Users/tester/xdev/github/wudao-harness/packages/web 的规则");
    expect(out.text).toBe("已加载 web 的规则");
    expect(out.paths).toEqual(["/Users/tester/xdev/github/wudao-harness/packages/web"]);
    const home = humanizeAbsPath("规则来自 /home/dev/project/.wudao/rules/x.md 生效");
    expect(home.text).toContain("x.md");
    expect(home.text).not.toContain("/home/dev");
  });

  it("未知通知带绝对路径（兜底族）：summary 压缩 + titleText 存原句；渲染面 title 悬停全路径", () => {
    const raw = "已加载 /Users/tester/.wudao/rules/pin.md";
    const d = digestNoticeText(raw);
    expect(d.summary).toBe("已加载 pin.md");
    expect(d.titleText).toBe(raw);
    const c = mount(<BootSummaryBar notices={[raw]} />);
    const line = c.querySelector(".sys-note-line") as HTMLElement;
    expect(line.textContent).toBe("已加载 pin.md");
    expect(line.getAttribute("title")).toBe(raw); // 全路径悬停可达
  });

  it("无路径通知不带 title 属性（不制造悬停噪音）", () => {
    const c = mount(<BootSummaryBar notices={["推理配置：主对话 high"]} />);
    expect(c.querySelector(".sys-note-line")?.getAttribute("title")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ⑤ 「新对话」哈希后缀退役（复走查 5）
// ---------------------------------------------------------------------------
describe("146 弧 C ⑤：新对话零后缀", () => {
  const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
    mtime: new Date(Date.now() - 5 * 60_000).toISOString(),
    messages: 0,
    firstUser: "",
    model: "m",
    ...over,
  });

  it("双空回退词就是「新对话」（无 id 前缀/哈希后缀）——tooltip 同词", () => {
    expect(sessionTitle(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70" }))).toBe("新对话");
    expect(sessionTitleTip(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70" }))).toBe("新对话");
    expect(sessionTitle(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70" }))).not.toMatch(/[0-9a-f]{4}/);
  });
});

// ---------------------------------------------------------------------------
// ⑥ 短会话命名（复走查 6：「你好」×2 复读观感）
// ---------------------------------------------------------------------------
describe("146 弧 C ⑥：问候级首句 → 「短会话 · 相对时间」", () => {
  const NOW = 1_800_000_000_000;
  const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
    mtime: new Date(NOW - 5 * 60_000).toISOString(),
    messages: 2,
    firstUser: "",
    model: "m",
    ...over,
  });

  it("「你好」两条不同时间 → 不同时间语义词（×2 复读观感的根治）", () => {
    expect(sessionTitle(row({ id: "a1", firstUser: "你好" }), NOW)).toBe("短会话 · 5分钟前");
    expect(sessionTitle(row({ id: "b2", firstUser: "你好", mtime: new Date(NOW - 3 * 86_400_000).toISOString() }), NOW)).toBe("短会话 · 3天前");
  });

  it("判据：码点 <4（hi/在吗）或问候词表（hello 不看长度）", () => {
    expect(sessionTitle(row({ id: "a", firstUser: "hi" }), NOW)).toBe("短会话 · 5分钟前");
    expect(sessionTitle(row({ id: "b", firstUser: "hello" }), NOW)).toBe("短会话 · 5分钟前");
    expect(sessionTitle(row({ id: "c", firstUser: "HELLO" }), NOW)).toBe("短会话 · 5分钟前"); // 大小写不敏感
  });

  it("非问候首句不动（走查保持清单：firstUser 16 字档照旧）；name 档最优先", () => {
    expect(sessionTitle(row({ id: "a", firstUser: "解释一下这段代码" }), NOW)).toBe("解释一下这段代码");
    expect(sessionTitle(row({ id: "b", firstUser: "你好", name: "命名会话" }), NOW)).toBe("命名会话");
  });

  it("tooltip 回看原句（主文本是时间语义名，「你好」二字悬停可达）；mtime 不可解析退「短会话」", () => {
    expect(sessionTitleTip(row({ id: "a", firstUser: "你好" }))).toBe("你好");
    expect(sessionTitle(row({ id: "b", firstUser: "你好", mtime: "not-a-date" }), NOW)).toBe("短会话");
  });
});

// ---------------------------------------------------------------------------
// ⑦ 「auto」档 tooltip（复走查 7；顺便问 tooltip 弧 A 已钉——arc-a 套件）
// ---------------------------------------------------------------------------
describe("146 弧 C ⑦：权限 chip 收起态的人话 tooltip", () => {
  it("auto 档：title 带当前档人话（全自动：全部放行，不再询问）；aria-label 报当前档", () => {
    const c = mount(<ShieldSelector value="auto" onChange={noop} />);
    const chip = c.querySelector("button.chip") as HTMLButtonElement;
    expect(chip.textContent).toContain("auto"); // 档名词汇保持（0.3.13 既定）
    expect(chip.title).toBe("权限档：全自动：全部放行，不再询问");
    expect(chip.getAttribute("aria-label")).toBe("权限档（当前 auto）");
  });

  it("其他档同律：accept 默认档的 hint 随档换（不写死）", () => {
    const c = mount(<ShieldSelector value="workspace" onChange={noop} />);
    const chip = c.querySelector("button.chip") as HTMLButtonElement;
    expect(chip.title).toContain("权限档：默认·接受编辑");
    expect(chip.getAttribute("aria-label")).toBe("权限档（当前 accept）");
  });
});

// ---------------------------------------------------------------------------
// ⑧ 右上折线图标 tooltip（复走查 8：写实际内容，内部词出清）
// ---------------------------------------------------------------------------
describe("146 弧 C ⑧：监控钮（折线图标）tooltip 准确化", () => {
  it("源钉：aria-label「用量监控」+ title 写仪表盘实际数据面（模型调用/工具耗时/回合统计）——「探针」内部词退役", () => {
    const topbar = srcOf("components/TopBar.tsx");
    expect(topbar).toMatch(/aria-label="用量监控"/);
    expect(topbar).toMatch(/title="用量监控：模型调用 · 工具耗时 · 回合统计"/);
    expect(topbar).not.toMatch(/title="监控（探针仪表盘）"/);
  });
});
