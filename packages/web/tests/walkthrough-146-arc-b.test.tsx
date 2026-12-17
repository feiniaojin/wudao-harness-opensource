// 146 真机走查弧 B — 侧栏两件 + 错误终态面三件的确定性钉（docs/research/
// 146-visual-walkthrough-1.md 侧栏问题 1/4 + 错误终态面三问题）：
//   ① 命名半（问题 1）：双空会话不再裸哈希——标题梯第三档换「新对话 · 」
//      + id 前 4 位弱标识（真机 `01a27bb7` 主键直出退役）；
//   ② 重复半（问题 1）：空会话去重显示——取证结论=两条真实空会话
//      （01a2729f-1125… 与 01a2729f-ccc3…，UUIDv7 前 8 位 hex 是 ~65 秒
//      一跳的时间戳桶，同分钟建的空会话渲染同词），显示层同弱标识只显
//      最新一条（active 命中的那条优先保留，选中态永不悬空）；非空行
//      永不去重（同名真实会话各占一位）；
//   ③ 右缘秩序（问题 4）：行内动作（✎/追问/归档）收进 .sb-ops 右缘
//      浮层（绝对定位、行 hover/集内 focus 显影、静息整簇退场）——时间
//      戳不再被隐身钮顶离右缘；选中项的 ✎/追问 收进 hover 显隐（.sb-i.on
//      常显退役）；「追问」文本钮换图标钮（corner-down-left，aria-label
//      保可达名）；
//   ④ 错误终态面：auth-failed 原因/办法两段拆（孤字换行根治）+ 主钮
//      「重新连接」（既有重连缝）+ 次级「复制诊断」（clipboard 收诊断串
//      + 瞬态「已复制」）+ 页脚调试串收进 <details>（默认只显「连接失败」
//      级别一词）+ 错误卡吉祥物降饱和缩小（红绿撞色缓解主手段）。
// 保持清单红线（同走查档）：选中态（浅绿+左竖条）、时间分组 IA、
// closed/connecting 卡的既有文案与按钮——本套件同时钉「没动坏」。
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SessionRow } from "../src/protocol.js";
import {
  dedupeEmptySessions,
  isEmptySessionRow,
  sessionTitle,
  sessionTitleTip,
} from "../src/components/session-vocab.js";
import { SessionSidebar } from "../src/components/SessionSidebar.js";
import { ConnectScreen } from "../src/components/ConnectScreen.js";
import { decl } from "./css-test-utils.js";
import { stylesCss } from "./styles-source.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// omega99-243 同款：源文本钉（CSS 选择器串在 jsdom CSSOM 里查不到伪类组合
// 的完整原貌——.on 常显退役这类「规则消失」断言只能读源）；srcOf 走
// import.meta.dirname（arc144-p3 同款——jsdom 环境下 import.meta.url 非
// file 协议）。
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

// jsdom ships no clipboard API — markdown-copy 同款 stub（beforeEach 挂、
// afterEach 摘，不外溢）。
const writeText = vi.fn(async (_text: string) => {});
beforeEach(() => {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => {
  delete (navigator as { clipboard?: unknown }).clipboard;
  writeText.mockClear();
});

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

const mountConnect = (state: "auth-failed" | "closed" | "connecting", onReconnect = vi.fn()): HTMLElement =>
  mount(<ConnectScreen state={state} lastClose={state === "connecting" ? null : { code: 4401 }} onReconnect={onReconnect} />);

// ---------------------------------------------------------------------------
// ① 命名半 — 「新对话 · XXXX」弱标识档
// ---------------------------------------------------------------------------
describe("146 弧 B ①：未命名会话的弱标识档（裸哈希退役）", () => {
  it("sessionTitle 第三档（146 弧 C：弱标识后缀退役——同分钟去重已够区分）：双空 → 「新对话」", () => {
    expect(sessionTitle(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70", firstUser: "", name: undefined }))).toBe("新对话");
    expect(sessionTitle(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70", firstUser: "  \n  ", name: "  " }))).toBe("新对话"); // 空白双空同判
    expect(sessionTitleTip(row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70", firstUser: "" }))).toBe("新对话"); // tooltip 同词
  });

  it("前两档不动：name 优先、firstUser 首行 16 字截断照旧（走查保持清单）", () => {
    expect(sessionTitle(row({ id: "01a27bb7", name: "修 bug" }))).toBe("修 bug");
    expect(sessionTitle(row({ id: "01a27bb7", firstUser: "解释一下这段代码" }))).toBe("解释一下这段代码");
    expect(sessionTitle(row({ id: "01a27bb7", firstUser: `${"字".repeat(17)}` }))).toBe(`${"字".repeat(16)}…`);
  });

  it("侧栏行渲染（.sb-t 直出「新对话」——真机走查问题 1 的显示钉；146 弧 C 后缀退役）", async () => {
    const c = mountSidebar({ client: sessionsClient([row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70", firstUser: "" })]) });
    await act(async () => {});
    expect(c.querySelector(".sb-i .sb-t")?.textContent).toBe("新对话");
    expect(c.querySelector(".sb-i")?.getAttribute("title")).toBe("新对话");
  });

  it("isEmptySessionRow：name 与 firstUser 双空才判空（有名字或有首句都不是空会话）", () => {
    expect(isEmptySessionRow(row({ id: "x", firstUser: "", name: undefined }))).toBe(true);
    expect(isEmptySessionRow(row({ id: "x", firstUser: "", name: "名" }))).toBe(false);
    expect(isEmptySessionRow(row({ id: "x", firstUser: "首句" }))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ② 重复半 — 空会话去重显示（取证：数据面两条真实空会话，非渲染 bug）
// ---------------------------------------------------------------------------
describe("146 弧 B ②：空会话去重显示", () => {
  // 真机取证复刻：两条真实空会话，id 前 8 位相同（UUIDv7 同分钟桶）。
  const dupA = row({ id: "01a2729f-1125-7000-b992-a39b20d23d1f", firstUser: "", mtime: "2026-12-14T03:36:45.106Z" });
  const dupB = row({ id: "01a2729f-ccc3-7000-9d92-c7b0ef4bf82d", firstUser: "", mtime: "2026-12-14T03:35:57.119Z" });

  it("dedupeEmptySessions：同弱标识的空会话只留最新（mtime 序在前者）；不同前缀各留各的", () => {
    const out = dedupeEmptySessions([dupA, dupB]); // A 更新（mtime 晚）
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe(dupA.id);
    const other = row({ id: "ff00d00d-0000-0000-0000-000000000000", firstUser: "", mtime: "2026-12-15T21:59:24.517Z" });
    expect(dedupeEmptySessions([dupA, dupB, other])).toHaveLength(2); // 01a2 桶并一 + ff00 桶各留
  });

  it("同前缀桶的第三条也被并入（真机 01a2726e/01a2729f×2/01a27bb7 四条空会话 → 一行「新对话」）", () => {
    const third = row({ id: "01a2726e-81ff-7000-879a-a459bffd4536", firstUser: "", mtime: "2026-12-14T02:42:55.519Z" });
    const fourth = row({ id: "01a27bb7-ab71-7000-9f5b-63f0590d5b70", firstUser: "", mtime: "2026-12-15T21:59:24.517Z" });
    const out = dedupeEmptySessions([fourth, dupA, dupB, third]); // 乱序入（调用方已排 desc——本测兼防序敏感）
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe(fourth.id); // 最新一条胜出
  });

  it("active 命中的那条优先保留（正在看的会话行永不隐去——选中态不悬空）", () => {
    const out = dedupeEmptySessions([dupA, dupB], dupB.id);
    expect(out).toHaveLength(1);
    expect(out[0]?.id).toBe(dupB.id);
  });

  it("非空行永不去重（两条都叫「修 bug」的真实会话各占一位）；pet 行直通", () => {
    const n1 = row({ id: "aaaa0001-x", name: "修 bug", mtime: "2026-12-15T00:00:00.000Z" });
    const n2 = row({ id: "aaaa0002-x", name: "修 bug", mtime: "2026-12-14T00:00:00.000Z" });
    expect(dedupeEmptySessions([n1, n2])).toHaveLength(2);
    const pet = row({ id: "pet", lane: "pet", firstUser: "", mtime: "2026-12-15T00:00:00.000Z" });
    const out = dedupeEmptySessions([dupA, dupB, pet]);
    expect(out).toHaveLength(2); // 去重后的空 + pet（小精灵固定词形直通）
    expect(out[1]?.lane).toBe("pet");
  });

  it("侧栏集成：两条同词空会话只渲染一行（真机走查问题 1 重复半的显示钉）", async () => {
    const c = mountSidebar({ client: sessionsClient([dupA, dupB]) });
    await act(async () => {});
    const rows = [...c.querySelectorAll(".sb-list .sb-i")];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector(".sb-t")?.textContent).toBe("新对话"); // 146 弧 C：去重键仍是 id 前 4 位，显示词去后缀
  });

  it("侧栏集成：active 是被并掉的那条时它顶上（.on 高亮跟人走，不悬空）", async () => {
    const c = mountSidebar({ client: sessionsClient([dupA, dupB]), activeSessionId: dupB.id });
    await act(async () => {});
    const rows = [...c.querySelectorAll(".sb-list .sb-i")];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.className).toBe("sb-i on"); // 选中态（保持清单）随 active 会话钉住
  });

  it("去重只作用活跃列表：归档箱行不受去重影响（收起的就是不打扰的，214 家族纪律零改）", async () => {
    window.localStorage.setItem("wudao.archive.v1", JSON.stringify({ archived: [dupB.id] })); // archive-store 载荷形（{archived:[…]}）
    const c = mountSidebar({ client: sessionsClient([dupA, dupB]) });
    await act(async () => {});
    expect([...c.querySelectorAll(".sb-list .sb-i")]).toHaveLength(1); // dupA 活跃位
    const archHead = c.querySelector(".sb-arch-h .sb-arch-t");
    expect(archHead?.textContent).toContain("已归档 1"); // dupB 完整在箱（不参与并词）
  });
});

// ---------------------------------------------------------------------------
// ③ 右缘秩序 — .sb-ops 浮层 + hover 显隐 + 图标钮
// ---------------------------------------------------------------------------
describe("146 弧 B ③：侧栏右缘秩序", () => {
  it("CSS：行本体升定位锚，.sb-ops 右缘浮层绝对定位（时间戳不再被隐身钮顶离右缘）", () => {
    expect(decl(".sb-i", "position")).toBe("relative");
    expect(decl(".sb-ops", "position")).toBe("absolute");
    expect(decl(".sb-ops", "right")).toBe("var(--sp-1)");
    expect(decl(".sb-ops", "pointer-events")).toBe("none"); // 静息整簇退场——不留不可见死区
  });

  it("CSS：浮层显影两路（行 hover / 集内 focus-within）；✎/追问的 .sb-i.on 常显退役", () => {
    expect(STYLES).toMatch(/\.sb-i:hover \.sb-ops, \.sb-i \.sb-ops:focus-within\s*\{\s*opacity:\s*1;\s*pointer-events:\s*auto;\s*\}/);
    // 选中项收 hover：on 常显选择器从源里退役（归档钮本就 hover-only）。
    expect(STYLES).not.toMatch(/\.sb-i\.on \.sb-rename/);
    expect(STYLES).not.toMatch(/\.sb-i\.on \.sb-follow/);
    // 键盘可达保留：focus-visible 自身显影（M1 硬要求零回退）。
    expect(STYLES).toMatch(/\.sb-i \.sb-rename:focus-visible[^\{]*\{[^}]*opacity:\s*1;/s);
    expect(STYLES).toMatch(/\.sb-i \.sb-follow:focus-visible[^\{]*\{[^}]*opacity:\s*1;/s);
  });

  it("DOM：三动作同住 .sb-ops（.sb-main 之后）；「追问」是图标钮（svg，无文本），可达名走 aria-label", async () => {
    const c = mountSidebar({
      client: sessionsClient([row({ id: "sess-0001", name: "上周的活" })]),
      onRenameSession: () => {},
      onFollowUp: () => {},
    });
    await act(async () => {});
    const rowEl = c.querySelector(".sb-i") as HTMLElement;
    const acts = rowEl.querySelector(".sb-ops") as HTMLElement;
    expect(acts).not.toBeNull();
    expect(acts.querySelector(".sb-rename")).not.toBeNull(); // ✎（IconPencil）
    const follow = acts.querySelector<HTMLButtonElement>(".sb-follow");
    expect(follow).not.toBeNull();
    expect(follow?.getAttribute("aria-label")).toBe("追问");
    expect(follow?.querySelector("svg")).not.toBeNull(); // 图标钮（同 ✎ 族）
    expect(follow?.textContent).toBe(""); // 文本钮退役——词只剩可达名
    expect(acts.querySelector(".sb-act")).not.toBeNull(); // 归档（非 active 行）
  });

  it("DOM：.sb-ops 住在 .sb-main 之后——时间戳（.sb-when）在主流内贴右，动作浮层叠加其上", async () => {
    const c = mountSidebar({
      client: sessionsClient([row({ id: "sess-0001", name: "上周的活" })]),
      onRenameSession: () => {},
      onFollowUp: () => {},
    });
    await act(async () => {});
    const rowEl = c.querySelector(".sb-i") as HTMLElement;
    const main = rowEl.querySelector(".sb-main") as HTMLElement;
    const acts = rowEl.querySelector(".sb-ops") as HTMLElement;
    expect(main.querySelector(".sb-when")).not.toBeNull(); // 时间戳仍在主流（普通项贴右的载体）
    expect(rowEl.lastElementChild).toBe(acts); // 动作簇是行尾元素（叠层在主流之上）
  });

  it("没动坏：选中态（.on + inset 左竖条 CSS）与时间分组（.sb-g 词序）照旧", async () => {
    // 日历锚（2026-12-18 00:45 跑批实测）：「昨天」行的 now-30h 相对偏移在
    // 00:00~06:00 窗口跨两个日历日（sessionGroup 按本地零点分桶——T8 墨线
    // §3）；「今天」行的 now-5min 在 00:00~00:05 窗同理。改锚本地日：昨日
    // 正午恒为昨天、今日零点恒为今天，与跑批钟点无关。
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const ydayNoon = new Date(todayStart);
    ydayNoon.setDate(ydayNoon.getDate() - 1);
    ydayNoon.setHours(12, 0, 0, 0);
    const c = mountSidebar({
      client: sessionsClient([
        row({ id: "g1-0001", name: "今天的", mtime: todayStart.toISOString() }),
        row({ id: "g2-0002", name: "昨天的", mtime: ydayNoon.toISOString() }),
      ]),
      activeSessionId: "g1-0001",
    });
    await act(async () => {});
    expect(c.querySelector(".sb-i.on")).not.toBeNull();
    expect(STYLES).toMatch(/\.sb-i\.on\s*\{[^}]*box-shadow:\s*inset 2px 0 0 var\(--accent\);/); // 左竖条（cssstyle 丢 var() shorthand——raw 钉，243 同注）
    expect([...c.querySelectorAll(".sb-g")].map((g) => g.textContent)).toEqual(["今天", "昨天"]);
  });
});

// ---------------------------------------------------------------------------
// ④ 错误终态面 — 两段结构 / 出路 / 折叠详情 / 吉祥物降权
// ---------------------------------------------------------------------------
describe("146 弧 B ④：auth-failed 错误终态面", () => {
  it("两段结构：.connect-copy 纵列里 .err 段（原因）+ 普通段（办法）——孤字换行的根治", () => {
    const c = mountConnect("auth-failed");
    const card = c.querySelector(".connect-card") as HTMLElement;
    expect(card.querySelector(".connect-copy")).not.toBeNull();
    expect(card.querySelector(".connect-copy .connect-msg.err")?.textContent).toBe("Token 无效或已过期。");
    expect(card.querySelector(".connect-copy .connect-msg:not(.err)")?.textContent).toBe("请重新打开启动时打印的连接地址，完成认证。");
    expect(card.getAttribute("role")).toBe("alert"); // role=alert 不动坏
  });

  it("出路：主钮「重新连接」触发既有重连缝（onReconnect 线程化——App 接 client.reconnect()）", () => {
    const onReconnect = vi.fn();
    const c = mountConnect("auth-failed", onReconnect);
    const btn = [...c.querySelectorAll("button")].find((b) => b.textContent === "重新连接");
    expect(btn).toBeDefined();
    act(() => {
      btn?.click();
    });
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("出路：次级「复制诊断」收诊断串进剪贴板（close code + 当前地址），瞬态「已复制」回落", async () => {
    vi.useFakeTimers();
    try {
      const c = mountConnect("auth-failed");
      const btn = [...c.querySelectorAll("button")].find((b) => b.textContent === "复制诊断");
      expect(btn).toBeDefined();
      await act(async () => {
        btn?.click();
        await Promise.resolve(); // 冲 copyToClipboard 的 async→.then 两跳微任务链
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      expect(writeText.mock.calls[0]?.[0]).toMatch(/^wudao ui · auth-failed · close 4401\nhttps?:/); // 诊断串 + 当前地址
      expect([...c.querySelectorAll("button")].some((b) => b.textContent === "已复制")).toBe(true);
      act(() => {
        vi.advanceTimersByTime(2100);
      });
      expect([...c.querySelectorAll("button")].some((b) => b.textContent === "复制诊断")).toBe(true); // 回落
    } finally {
      vi.useRealTimers();
    }
  });

  it("折叠详情：页脚 <details.connect-meta>——默认只显「连接失败」级别一词，mono 串收进展开位", () => {
    const c = mountConnect("auth-failed");
    const meta = c.querySelector("details.connect-meta") as HTMLDetailsElement;
    expect(meta).not.toBeNull();
    expect(meta.open).toBe(false); // 默认折叠（内部状态不直出）
    expect(meta.querySelector("summary")?.textContent).toBe("连接失败");
    expect(meta.querySelector(".connect-meta-diag")?.textContent).toBe("wudao ui · auth-failed · close 4401");
  });

  it("吉祥物降权：错误卡挂 .err-face，精灵帧纯 CSS 降饱和 + 缩小（不动资产文件）", () => {
    expect(mountConnect("auth-failed").querySelector(".connect-card.err-face")).not.toBeNull();
    expect(mountConnect("closed").querySelector(".connect-card.err-face")).not.toBeNull(); // closed 同为错误终态
    expect(mountConnect("connecting").querySelector(".connect-card.err-face")).toBeNull(); // 等待面不降权（那里精灵是主角）
    expect(decl(".connect-card.err-face .logo", "filter")).toBe("saturate(.3)");
    expect(decl(".connect-card.err-face .logo", "transform")).toBe("scale(.8)");
  });

  it("排版：connect-msg 收 text-wrap:balance（孤字换行的另一半）；两段纵列有可读宽", () => {
    expect(decl(".connect-card .connect-msg", "text-wrap")).toBe("balance");
    expect(decl(".connect-card .connect-copy", "flex-direction")).toBe("column");
  });

  it("没动坏：closed 卡出路句与「刷新页面重连」钮逐字保留（ω99-232 同钉）", () => {
    const c = mountConnect("closed");
    const card = c.querySelector(".connect-card") as HTMLElement;
    expect(card.textContent).toContain("连接已断开");
    expect(card.querySelector(".connect-msg")?.textContent).toBe("若刷新后仍连不上，请从 wudao 桌面应用重新打开会话（旧地址可能已失效）。");
    expect([...card.querySelectorAll("button")].some((b) => b.textContent === "刷新页面重连")).toBe(true);
    expect([...card.querySelectorAll("button")].some((b) => b.textContent === "重新连接")).toBe(false); // closed 不加新钮（既有出路已足）
  });

  it("没动坏：connecting 卡呼吸星与文案照旧；meta 折叠词为「连接中」", () => {
    const c = mountConnect("connecting");
    const card = c.querySelector(".connect-card") as HTMLElement;
    expect(card.querySelector("svg.breathe")).not.toBeNull();
    expect(card.textContent).toContain("正在连接 wudao 服务…");
    expect(card.querySelector("details.connect-meta summary")?.textContent).toBe("连接中");
    expect(card.querySelector(".connect-meta-diag")?.textContent).toBe("wudao ui · connecting");
  });
});

// ---------------------------------------------------------------------------
// 溯源钉 — App 把 onReconnect 接到既有重连缝（client.reconnect()）
// ---------------------------------------------------------------------------
describe("146 弧 B ④：重连缝接线（源钉）", () => {
  it("App 的 ConnectScreen 挂点线程化 client.reconnect()（gave-up 横幅同一条路）", () => {
    const app = srcOf("components/App.tsx");
    expect(app).toMatch(/ConnectScreen state=\{snap\.connection\}[\s\S]*?onReconnect=\{\(\) => client\.reconnect\(\)\}/);
  });
});
