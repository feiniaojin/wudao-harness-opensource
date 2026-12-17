// 146 真机走查弧 D — 记档小件清偿的确定性钉（docs/research/
// 146-visual-walkthrough-1.md 终审记档两件 + 验证说明的后续一件）：
//   ① 底缘硬裁半行（终审记档一）：.sb-list 滚动视口底缘渐隐遮罩——视口
//      高度非行高整倍数时最后一行被硬裁成半行（走查观感=渲染事故），
//      遮罩把硬裁线换成 8px 渐隐（深度=既有底 padding，滚到底只淡 padding
//      不淡末行文字）。
//   ② 时间语义去重（终审记档二）：分区头（今天/昨天/7 天内/更早）已承担
//      天语义，行内「昨天/2 天前」是复读——分组行走 groupedRowTime
//      （今天组 HH:mm / 非今天组不显）；未分组语境（归档箱/搜索平铺）的
//      relativeTime 保持（那边它是唯一时间信号）。
//   ③ 旧史条渲染期人话（终审验证说明的后续）：0.5.84 时代持久化的英文
//      boot 史条（trust 族/工具汇总/推理配置）在历史胶囊渲染时过
//      boot-digest 词典——盘上 JSONL 原文一字不动（append-only），原句经
//      title 悬停可达；未知族原样透传。复用记档：digestNoticeText 直接
//      复用为翻译引擎，NoticeDigest 出形不套（那是折叠摘要条形）——窄适配
//      humanizeHistoryNotice 只取 text/detailText/title。
// 纪律：小件快收——每件确定性钉；保持清单红线同弧 A/B/C。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryEntry, SessionRow } from "../src/protocol.js";
import { groupedRowTime, relativeTime, sessionGroup } from "../src/components/session-vocab.js";
import { humanizeHistoryNotice } from "../src/boot-digest.js";
import { SessionSidebar } from "../src/components/SessionSidebar.js";
import { ResumePicker } from "../src/components/ResumePicker.js";
import { HistoryList } from "../src/components/HistoryList.js";
import { decl } from "./css-test-utils.js";
import { stylesCss } from "./styles-source.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

/** A sessions-op client double — the structural slice the sidebar consumes. */
const sessionsClient = (rows: readonly SessionRow[]): { sessions: ReturnType<typeof vi.fn> } => ({
  sessions: vi.fn(() => Promise.resolve(rows)),
});

const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
  mtime: new Date(Date.now() - 5 * 60_000).toISOString(),
  messages: 2,
  firstUser: "",
  model: "deepseek-v4-flash",
  ...over,
});

function mountSidebar(over: Partial<Parameters<typeof SessionSidebar>[0]> = {}): HTMLElement {
  const props: Parameters<typeof SessionSidebar>[0] = {
    client: sessionsClient([]),
    activeSessionId: null,
    onResume: () => {},
    onNewChat: () => {},
    onOpenSearch: () => {},
    ...over,
  };
  return mount(<SessionSidebar {...props} />);
}

/** The four real English trust variants the engine emits（弧 C 同款语料）。
 * 0.5.84 时代会话的持久化 boot 史条以原文进历史胶囊——本弧的翻译对象。 */
const TRUST_BASE = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
const TRUST_SKILLS = "⚠️ 2 project skill root(s) skipped — workspace not trusted (/trust to review)";
const TOOLS_NOTICE = "↳ 工具已加载：mcp__MiniMax__web_search, mcp__MiniMax__understand_image, read_file（一次性工具集变更）";
const REASONING_NOTICE = "推理配置：主对话 high";

// ---------------------------------------------------------------------------
// ① 底缘硬裁半行 → 渐隐遮罩（CSS 钉）
// ---------------------------------------------------------------------------
describe("146 弧 D ①：侧栏列表底缘渐隐（硬裁半行退役）", () => {
  it("遮罩钉：.buddy .sb-list 声明 mask-image 渐隐——深度 8px（=底 padding，滚到底不淡末行文字）", () => {
    // CSSOM 面：标准 + -webkit 双写都声明了渐隐（WKWebView 走 -webkit 前缀）；
    // 锚色借 var(--bg)——mask 只读 alpha，hex 门下不写裸 #000。
    expect(decl(".buddy .sb-list", "mask-image")).toBe("linear-gradient(to bottom, var(--bg) calc(100% - 8px), transparent)");
    expect(decl(".buddy .sb-list", "-webkit-mask-image")).toBe("linear-gradient(to bottom, var(--bg) calc(100% - 8px), transparent)");
  });

  it("遮罩落点账：sb-list 底缘渐隐（147 弧 E 起 + .ft-row 右缘渐隐；各 -webkit+标准双写）", () => {
    expect(STYLES).toMatch(/\.buddy \.sb-list \{\s*\n?\s*-webkit-mask-image: linear-gradient\(to bottom, var\(--bg\) calc\(100% - 8px\), transparent\);/);
    // 落点账（147 弧 E receipts 重录）：sb-list 底缘渐隐（-webkit + 标准各一）
    // + 弧 E 的 .ft-row .name 右缘渐隐（同双写）= 4。mask 语言仍只在这两处。
    expect(STYLES.match(/mask-image:/g)?.length).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// ② 分区头与条目相对时间语义去重
// ---------------------------------------------------------------------------
describe("146 弧 D ②：groupedRowTime 纯函数（分组行的时间单元格）", () => {
  const NOW = 1_800_000_000_000;

  it("今天组 → 本地 HH:mm 钟点（组头管天、行管点）", () => {
    const iso = new Date(NOW - 5 * 60_000).toISOString();
    const d = new Date(iso);
    const expectHHmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    expect(groupedRowTime(iso, NOW)).toBe(expectHHmm);
    expect(groupedRowTime(iso, NOW)).toMatch(/^\d{2}:\d{2}$/);
  });

  it("非今天组（昨天/7 天内/更早）→ 不显——天语义全归分区头", () => {
    expect(groupedRowTime(new Date(NOW - 1.5 * 86_400_000).toISOString(), NOW)).toBe(""); // 昨天
    expect(groupedRowTime(new Date(NOW - 3 * 86_400_000).toISOString(), NOW)).toBe(""); // 7 天内
    expect(groupedRowTime(new Date(NOW - 30 * 86_400_000).toISOString(), NOW)).toBe(""); // 更早
  });

  it("不可解析 mtime → \"\"（relativeTime 同款诚实降级；行保留标题）", () => {
    expect(groupedRowTime("not-a-date", NOW)).toBe("");
  });
});

// ---------------------------------------------------------------------------
// 用户报障 12-17（截屏实见）——桶界从「滚动 24h 窗」改为**本地日历日**。
// 旧界（ago < DAY = 今天）把「昨天 22:55」在白天视口里归进今天组，行内
// HH:mm 钟点成了未来时间（实屏 15:37 见 22:55——文件 mtime 无辜，是桶界
// 错）。日历界：同一本地日=今天、前一本地日=昨天、7 个本地日内=7 天内、
// 其余=更早；未来 mtime（时钟漂移）与今天同桶（同旧界）。mtime 一律用
// 本地历显式构造——断言在任何 runner 时区都成立（now 与 iso 同一构造）。
// ---------------------------------------------------------------------------
describe("用户报障 12-17 — sessionGroup 桶界 = 本地日历日（非滚动 24h 窗）", () => {
  const NOW = new Date(2026, 11, 17, 15, 37).getTime(); // 实屏时刻（本地历）
  it("昨天 22:55 → 昨天组（旧界归今天——实屏病灶）", () => {
    expect(sessionGroup(new Date(2026, 11, 16, 22, 55).toISOString(), NOW)).toBe("昨天");
  });
  it("昨天 23:59:59.999 与 今天 00:01 —— 本地零点界两钉", () => {
    expect(sessionGroup(new Date(2026, 11, 16, 23, 59, 59, 999).toISOString(), NOW)).toBe("昨天");
    expect(sessionGroup(new Date(2026, 11, 17, 0, 1).toISOString(), NOW)).toBe("今天");
  });
  it("今天组行内显钟点、昨天组不显（groupedRowTime 跟随新界）", () => {
    expect(groupedRowTime(new Date(2026, 11, 17, 0, 1).toISOString(), NOW)).toBe("00:01");
    expect(groupedRowTime(new Date(2026, 11, 16, 22, 55).toISOString(), NOW)).toBe("");
  });
  it("前天 23:59 与第 7 个日历日 → 7 天内；第 8 个日历日 → 更早", () => {
    expect(sessionGroup(new Date(2026, 11, 15, 23, 59).toISOString(), NOW)).toBe("7 天内");
    expect(sessionGroup(new Date(2026, 11, 10, 15, 37).toISOString(), NOW)).toBe("7 天内");
    expect(sessionGroup(new Date(2026, 11, 9, 15, 36).toISOString(), NOW)).toBe("更早");
  });
  it("UTC/本地界：显式 +08:00 时刻按本地日历归桶（钟面晚于 now 仍今天——未来 mtime 同旧界）", () => {
    // 2026-12-18T07:30+08:00：本地钟面是 18 日 07:30（晚于 now 的 17 日
    // 15:37）——未来 mtime 落今天（旧界同款）；UTC 历下该时刻是 17 日
    // 23:30，UTC 日历界会把「未来/今天」语义算错，故以本地钟面为锚。
    expect(sessionGroup("2026-12-18T07:30:00+08:00", NOW)).toBe("今天");
  });
  it("不可解析 mtime → 更早（行保留标题，时间单元格空）", () => {
    expect(sessionGroup("not-a-date", NOW)).toBe("更早");
  });
});

describe("146 弧 D ②：侧栏行渲染分支（DOM）", () => {
  // fake 正午系统时间（buddy-mode 弧 D 收据重录同款）：绕开真机午夜窗
  // （00:0x 跑测时 5 分钟前行落昨天组 / 凌晨跑测时 30 小时前行落 7 天内组
  // 的天然抖动）——钉死「今天 + 昨天」两分组。
  const noon = (): void => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0));
  };

  it("今天行显 HH:mm、昨天行不显——分区头与条目不再双写天语义", async () => {
    noon();
    const c = mountSidebar({
      client: sessionsClient([
        row({ id: "a1", firstUser: "今天修的 bug", mtime: new Date(Date.now() - 5 * 60_000).toISOString() }),
        row({ id: "b2", firstUser: "昨天的会话", mtime: new Date(Date.now() - 30 * 3_600_000).toISOString() }),
      ]),
    });
    await act(async () => {});
    const heads = [...c.querySelectorAll(".sb-g")].map((g) => g.textContent);
    expect(heads).toEqual(["今天", "昨天"]);
    const rows = [...c.querySelectorAll(".sb-i")];
    expect(rows.length).toBe(2);
    expect(rows[0]?.querySelector(".sb-t")?.textContent).toBe("今天修的 bug");
    expect(rows[0]?.querySelector(".sb-when")?.textContent).toBe("11:55");
    expect(rows[1]?.querySelector(".sb-t")?.textContent).toBe("昨天的会话");
    expect(rows[1]?.querySelector(".sb-when")?.textContent).toBe(""); // 昨天组：行内零天语义复读
    vi.useRealTimers();
  });

  it("归档箱行保持 relativeTime 梯——无分区头可依，相对时间是行内唯一时间信号", async () => {
    noon();
    window.localStorage.setItem("wudao.archive.v1", JSON.stringify({ archived: ["b2"] }));
    const c = mountSidebar({
      client: sessionsClient([
        row({ id: "a1", firstUser: "今天修的 bug", mtime: new Date(Date.now() - 5 * 60_000).toISOString() }),
        row({ id: "b2", firstUser: "昨天的会话", mtime: new Date(Date.now() - 30 * 3_600_000).toISOString() }),
      ]),
    });
    await act(async () => {});
    click(c.querySelector(".sb-arch-h")); // 展开归档箱（默认收起——214 形）
    const archRow = c.querySelector(".sb-arch-i");
    expect(archRow?.querySelector(".sb-t")?.textContent).toBe("昨天的会话");
    expect(archRow?.querySelector(".sb-when")?.textContent).toBe("昨天"); // relativeTime 梯（30h → 昨天）
    vi.useRealTimers();
  });
});

describe("146 弧 D ②：ResumePicker 双形同律（144 P3 单一词源）", () => {
  it("分组行同走 groupedRowTime（今天组 HH:mm / 昨天组不显）", () => {
    // fake 正午（侧栏 DOM 测同款）——分组钉死今天/昨天两组。
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 16, 12, 0, 0));
    const c = mount(
      <ResumePicker
        rows={[
          row({ id: "a1", firstUser: "今天修的 bug", mtime: new Date(Date.now() - 5 * 60_000).toISOString() }),
          row({ id: "b2", firstUser: "昨天的会话", mtime: new Date(Date.now() - 30 * 3_600_000).toISOString() }),
        ]}
        onPick={() => {}}
        onCancel={() => {}}
      />,
    );
    const rows = [...c.querySelectorAll(".pickrow")];
    expect(rows[0]?.querySelectorAll(".meta")[1]?.textContent).toBe("11:55");
    expect(rows[1]?.querySelectorAll(".meta")[1]?.textContent).toBe("");
    vi.useRealTimers();
  });

  it("搜索平铺（无组头）保持 relativeTime——那边它是唯一时间信号（源钉）", () => {
    const picker = srcOf("components/ResumePicker.tsx");
    // 平铺分支仍调 relativeTime；分组分支已换 groupedRowTime——两分支并存。
    expect(picker).toMatch(/query !== ""[\s\S]{0,2000}relativeTime\(r\.mtime\)/);
    expect(picker).toMatch(/groupedRowTime\(r\.mtime\)/);
    // relativeTime 本体不动（归档箱/搜索平铺/短会话命名仍走它）。
    expect(relativeTime(new Date(Date.now() - 30 * 3_600_000).toISOString())).toBe("昨天");
  });
});

// ---------------------------------------------------------------------------
// ③ 旧史条渲染期人话（humanizeHistoryNotice 窄适配 + 胶囊接线）
// ---------------------------------------------------------------------------
describe("146 弧 D ③：humanizeHistoryNotice 纯函数（词典复用 + 窄适配出形）", () => {
  it("trust 族：text 人话主句 + detailText 补充句 + title 原句（悬停可达）", () => {
    const f = humanizeHistoryNotice(TRUST_BASE);
    expect(f.text).toBe("工作区尚未信任");
    expect(f.detailText).toContain("已暂停");
    expect(f.title).toBe("workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review");
    // skills 变体同族（includes 族匹配——弧 C 词典直接复用的证据）。
    const s = humanizeHistoryNotice(TRUST_SKILLS);
    expect(s.text).toBe("工作区尚未信任");
    expect(s.title).toContain("workspace not trusted");
  });

  it("工具汇总族：text 点名形 + title 原句；窄适配不带 detailTools（原句里清单全量可达）", () => {
    const f = humanizeHistoryNotice(TOOLS_NOTICE);
    expect(f.text).toBe("已加载 MiniMax 联网搜索等 3 个工具");
    expect(f.title).toBe(TOOLS_NOTICE);
    expect((f as { detailTools?: unknown }).detailTools).toBeUndefined();
  });

  it("推理配置族：思考深度人话 + title 原句", () => {
    const f = humanizeHistoryNotice(REASONING_NOTICE);
    expect(f.text).toBe("思考深度：主对话 high");
    expect(f.title).toBe(REASONING_NOTICE);
  });

  it("未知族：原样透传且不带 title（不认识的系统消息不假装翻译过、不造悬停噪音）", () => {
    const f = humanizeHistoryNotice("已复制");
    expect(f.text).toBe("已复制");
    expect(f.title).toBeUndefined();
    expect(f.detailText).toBeUndefined();
  });

  it("未知族带绝对路径：压缩句 + title 原句（弧 C 兜底族在历史路径同生效）", () => {
    const raw = "已加载 /Users/tester/.wudao/rules/pin.md";
    const f = humanizeHistoryNotice(raw);
    expect(f.text).toBe("已加载 pin.md");
    expect(f.title).toBe(raw);
  });
});

describe("146 弧 D ③：历史胶囊接线（DOM——英文史条渲染期人话）", () => {
  const notice = (text: string, over: Partial<Extract<HistoryEntry, { kind: "notice" }>> = {}): HistoryEntry =>
    ({ kind: "notice", text, ...over } as HistoryEntry);

  it("旧英文 trust 史条 → 胶囊显人话「工作区尚未信任」；原句经 title 悬停可达（盘上不动）", () => {
    const c = mount(<HistoryList history={[notice(TRUST_BASE)]} />);
    const bub = c.querySelector(".notice-bub") as HTMLElement;
    expect(bub.textContent).toContain("工作区尚未信任");
    expect(bub.textContent).not.toMatch(/workspace not trusted/); // 英文原文不直出
    expect(bub.getAttribute("title")).toBe("workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review");
  });

  it("trust 族的 detailText 进展开块（entry 无自带明细时）；⚠️ 变体色照 noticeOf 契约（warn）", () => {
    const c = mount(<HistoryList history={[notice(TRUST_BASE)]} />);
    const bub = c.querySelector(".notice-bub") as HTMLElement;
    expect(bub.getAttribute("data-variant")).toBe("warn");
    click(c.querySelector(".notice-exp"));
    expect(c.querySelector(".notice-detail")?.textContent).toContain("已暂停");
  });

  it("entry 自带明细优先于人话补充句（持久化的完整事实不被替换）", () => {
    const c = mount(<HistoryList history={[notice(TRUST_BASE, { detail: "持久化明细行" })]} />);
    click(c.querySelector(".notice-exp"));
    expect(c.querySelector(".notice-detail")?.textContent).toBe("持久化明细行");
  });

  it("同文重复折叠组：组头同过人话（组键仍按盘上原文归组——groupToolRuns 零改）", () => {
    const c = mount(<HistoryList history={[notice(TRUST_BASE), notice(TRUST_BASE)]} />);
    const head = c.querySelector(".noticegroup .text") as HTMLElement;
    expect(head.textContent).toBe("工作区尚未信任");
    expect(c.querySelector(".noticegroup .count")?.textContent).toBe(" ×2");
    expect(head.getAttribute("title")).toContain("workspace not trusted");
  });

  it("未知族史条字节不变：文本直传、无 title、无展开钮（零翻译零噪音）", () => {
    const c = mount(<HistoryList history={[notice("已拒绝：运行中无法 切换会话")]} />);
    const bub = c.querySelector(".notice-bub") as HTMLElement;
    expect(bub.textContent).toContain("已拒绝：运行中无法 切换会话");
    expect(bub.getAttribute("title")).toBeNull();
    expect(c.querySelector(".notice-exp")).toBeNull();
  });

  it("注入卡（card:true）是人话层的红线：它是对话内容不是 boot 状态——原文照旧", () => {
    const c = mount(<HistoryList history={[notice(TRUST_BASE, { card: true, source: "SessionStart 钩子" })]} />);
    expect(c.querySelector(".notice-bub")).toBeNull(); // 不走胶囊
    expect(c.querySelector(".inject-line")?.textContent).toContain("workspace not trusted"); // 原文直出
  });
});

describe("146 弧 D ③：盘上纪律（append-only 渲染期翻译）", () => {
  it("源钉：人话层只活在渲染路径（HistoryList 消费 humanizeHistoryNotice），盘上史条写路径零改", () => {
    const hl = srcOf("components/HistoryList.tsx");
    expect(hl).toMatch(/humanizeHistoryNotice/);
    // 窄适配出形记档在 boot-digest.ts（复用判定：词典直接复用、出形窄化）。
    const bd = srcOf("boot-digest.ts");
    expect(bd).toMatch(/窄适配/);
    expect(bd).toMatch(/export function humanizeHistoryNotice/);
  });
});
