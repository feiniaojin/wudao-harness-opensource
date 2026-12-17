// @vitest-environment jsdom
// 工具卡弧 Task 1 — ToolCallCard settled 态（tool 条目）的 DOM 契约：
// 三行结构（头行=状态符+工具名+耗时 / 入参行常驻 / 出参行随头行折叠）、
// 8 行帽 → 展开 50 → 收起、shell 的 `$ 命令` 回显行与尾行 `[exit N]`
// 拆出（退出码挂块标签）、err 纪律（✕ + .err 壳 + 『出错』标签 + 耗时
// 省略；空 preview → [error]；ok 空 → 出参行整体省略）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryEntry, LiveBusyTool } from "../src/protocol.js";
import { LiveArea } from "../src/components/LiveArea.js";
import { HistoryList } from "../src/components/HistoryList.js";
import { ToolCallCard, CARD_LINE_CAP, EXPAND_LINE_CAP } from "../src/components/ToolCallCard.js";
// 修复轮 I2：err 红规则的「在册」断言走全量表文本（styles-source 的级联序
// 拼接——tokens/orphan 门的同一读取面）。
import { stylesCss } from "./styles-source.js";

vi.mock("../src/tauri-invoke.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/tauri-invoke.js")>();
  return { ...actual, tauriInvokeCommand: vi.fn(async (): Promise<unknown | null> => null) };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null; document.body.innerHTML = ""; vi.clearAllMocks();
});

describe("工具卡弧 — settled 三行结构", () => {
  it("头行=状态符+工具名+耗时；入参行；出参行（8 行帽）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "read_file", summary: "src/foo.ts", resultPreview: "l1\nl2", durationMs: 1200 }} />);
    const card = c.querySelector(".toolcard") as HTMLElement;
    expect(card.getAttribute("data-status")).toBe("ok");
    expect(card.querySelector(".head .name")?.textContent).toBe("read_file");
    expect(card.querySelector(".head .dur")?.textContent).toBe("· 1.2s");
    expect(card.querySelector(".tc-in .tc-label")?.textContent).toBe("入参");
    expect(card.querySelector(".tc-in .tc-val")?.textContent).toBe("src/foo.ts");
    expect(card.querySelector(".tc-out .tc-label")?.textContent).toBe("出参");
    expect(card.querySelector(".tc-out .tc-text")?.textContent).toContain("l1");
  });
  it("durationMs 缺席 → .dur 不渲染；<0.1s 如实", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: "x" }} />);
    expect(c.querySelector(".head .dur")).toBeNull();
    const c2 = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: "x", durationMs: 50 }} />);
    expect(c2.querySelector(".head .dur")?.textContent).toBe("· <0.1s");
  });
  it("入参空 → （无参数摘要）；出参 ok 空 → 出参行整体省略", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "list_tools", summary: "", resultPreview: "" }} />);
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("（无参数摘要）");
    expect(c.querySelector(".tc-out")).toBeNull();
  });
  it("err：✕ + .err 壳 + 出参标签『出错』+ 首行文案；无耗时", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "boom\ntrace", isError: true, durationMs: 900 }} />);
    expect(c.querySelector(".toolcard")!.classList.contains("err")).toBe(true);
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("err");
    expect(c.querySelector(".tc-out .tc-label")?.textContent).toBe("出错");
    expect(c.querySelector(".head .dur")).toBeNull();
  });
  it("err 且空 preview → 出参 [error]", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "", isError: true }} />);
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("[error]");
  });
  it("8 行帽 + 展开到 50 + 收起", () => {
    const long = Array.from({ length: 37 }, (_, i) => `line-${i}`).join("\n");
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "foo", resultPreview: long }} />);
    expect(c.querySelector(".tc-out")!.getAttribute("data-truncated")).toBe("true");
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(CARD_LINE_CAP);
    expect(c.querySelector(".activity-toggle")?.textContent).toBe("展开（37 行）");
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(37);
    expect(c.querySelector(".activity-toggle")?.textContent).toBe("收起");
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out .tc-text")!.textContent!.split("\n").length).toBe(CARD_LINE_CAP);
  });
  it("shell：首行 $ 命令回显与尾行 [exit N] 拆出，退出码挂块标签", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "make test", resultPreview: "$ make test\nok 1\n[exit 0]" }} />);
    expect(c.querySelector(".tc-out .tc-label")?.textContent).toBe("出参 · exit 0");
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("ok 1");
  });
  it("头行点击折叠/展开出参行（入参行常驻）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "read_file", summary: "a.ts", resultPreview: "x" }} />);
    act(() => { (c.querySelector(".head") as HTMLElement).click(); });
    expect(c.querySelector(".tc-out")).toBeNull();
    expect(c.querySelector(".tc-in")).not.toBeNull();
    expect(c.querySelector(".toolcard")!.getAttribute("data-open")).toBe("false");
  });
});

describe("工具卡弧 — edit 条目与交付物行", () => {
  it("edit：入参=path；出参=diff 体（-old/+new）；running 骑卡", () => {
    const c = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }} running={false} />);
    expect(c.querySelector(".head .name")?.textContent).toBe("edit");
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("src/a.ts");
    // 终审 M（F5）：旧断言恒真（`A !== null || .tc-out !== null`）。改钉
    // 出参体的实际形——EditOutBody 的 .tc-diff.diffwrap 壳 + DiffView 的
    // del/add 行。
    expect(c.querySelector(".tc-out .tc-diff.diffwrap")).not.toBeNull();
    expect(c.querySelector(".tc-out .tc-diff .del")?.textContent).toContain("x");
    expect(c.querySelector(".tc-out .tc-diff .add")?.textContent).toContain("y");
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("ok");
    const c2 = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }} running={true} />);
    expect(c2.querySelector(".toolcard")!.getAttribute("data-status")).toBe("run");
  });
  it("write_file 条目入参= fv-chip（onOpenFile 在场，点击冒泡截断）", () => {
    const opens: string[] = [];
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "write_file", summary: "src/new.ts", resultPreview: "done" }} onOpenFile={(p) => { opens.push(p); }} />);
    act(() => { (c.querySelector(".tc-in .fv-chip") as HTMLElement).click(); });
    expect(opens).toEqual(["src/new.ts"]);
    expect(c.querySelector(".toolcard")!.getAttribute("data-open")).toBe("true"); // stopPropagation：不触发折叠
  });
  it("shell 入参= TokenSpans 高亮；file 条目渲染交付物行（打开/在访达中显示）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "make_xlsx", summary: "", resultPreview: "ok", file: { path: "/tmp/报表.xlsx", name: "报表.xlsx", bytes: 1536 } }} />);
    expect(c.querySelector(".act-file-card")?.textContent).toContain("报表.xlsx");
    expect(c.querySelector(".act-file-card")?.textContent).toContain("1.5 KB");
    // 终审 M（F5）：旧断言是恒真形（`A !== null || .tc-val !== null`——
    // TokenSpans 分支本身包在 .tc-val 里，右侧恒真）。改钉 TokenSpans 的
    // 实际渲染输出：.tc-val 下的分类 span（tok-key/tok-str/tok-com——
    // highlight.ts 的 shell 族对 `echo "hi" # tail` 的逐 token 切分），
    // 纯文本段仍是裸文本节点。
    const c2 = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: 'echo "hi" # tail', resultPreview: "ok" }} />);
    const val = c2.querySelector(".tc-in .tc-val") as HTMLElement;
    expect(val.querySelector(".tok-key")?.textContent).toBe("echo");
    expect(val.querySelector(".tok-str")?.textContent).toBe('"hi"');
    expect(val.querySelector(".tok-com")?.textContent).toBe("# tail");
    expect(val.textContent).toBe('echo "hi" # tail');
  });
});

// —— 修复轮 1（评审 C1+I1+I2）——
describe("工具卡弧 T1 修复轮 — err 权限引导卡（评审 C1）", () => {
  it("err 命中机器标记 + onAction 在场 → .tc-out 内渲染引导卡，重试走 onAction 缝", () => {
    const onAction = vi.fn();
    const c = mount(
      <ToolCallCard
        entry={{ kind: "tool", name: "computer.type", summary: "type", resultPreview: "computer.type: [wudao-perm:accessibility] 不允许辅助访问 (-1743)", isError: true }}
        onAction={onAction}
      />,
    );
    const guide = c.querySelector(".tc-out .perm-guide") as HTMLElement;
    expect(guide).not.toBeNull();
    expect(guide.getAttribute("data-perm-kind")).toBe("accessibility");
    act(() => { (guide.querySelector(".perm-retry") as HTMLElement).click(); });
    expect(onAction).toHaveBeenCalledWith("我已经开启了辅助功能权限，请再试一次刚才的电脑操作");
  });
  it("onAction 缺席 → 引导卡在场、无重试钮（旧 ToolResult 降级路径）；无机器标记的 err / ok 条目 → 无引导卡", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "computer.type", summary: "t", resultPreview: "[wudao-perm:screen-recording] 截屏为空", isError: true }} />);
    const guide = c.querySelector(".tc-out .perm-guide") as HTMLElement;
    expect(guide).not.toBeNull();
    expect(guide.getAttribute("data-perm-kind")).toBe("screen-recording");
    expect(guide.querySelector(".perm-retry")).toBeNull();
    expect(guide.textContent).toContain("屏幕录制");
    const c2 = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "boom", isError: true }} onAction={vi.fn()} />);
    expect(c2.querySelector(".perm-guide")).toBeNull();
    const c3 = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "ok" }} onAction={vi.fn()} />);
    expect(c3.querySelector(".perm-guide")).toBeNull();
  });
});

describe("工具卡弧 T1 修复轮 — 头行 sr-only 状态词（评审 I1）", () => {
  it("三态文案：tool 完成/出错；edit 进行中（run）/完成", () => {
    const ok = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "x", resultPreview: "y" }} />);
    expect(ok.querySelector(".head .sr-only")?.textContent).toBe("完成");
    const err = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "boom", isError: true }} />);
    expect(err.querySelector(".head .sr-only")?.textContent).toBe("出错");
    const run = mount(<ToolCallCard entry={{ kind: "edit", path: "a.ts", oldString: "x", newString: "y" }} running={true} />);
    expect(run.querySelector(".head .sr-only")?.textContent).toBe("进行中");
    const settled = mount(<ToolCallCard entry={{ kind: "edit", path: "a.ts", oldString: "x", newString: "y" }} />);
    expect(settled.querySelector(".head .sr-only")?.textContent).toBe("完成");
  });
});

describe("工具卡弧 T1 修复轮 — err 出参红（评审 I2）", () => {
  it("红规则在册：.toolcard .tc-out.err .tc-text → color var(--danger)", () => {
    expect(stylesCss).toMatch(/\.toolcard \.tc-out\.err \.tc-text\s*\{[^{}]*color:\s*var\(--danger\)/);
  });
});

// ---------------------------------------------------------------------------
// 工具卡弧 Task 7 — 一致性终验。
//   时间半：同一卡位 run→settled 原地翻转——run 卡在面板位消失、统一卡以
//   同 DOM 形在史位顶上；两卡 outerHTML 除裁定差异位外逐字节相等。
//   面内半（自 T6 移入）：同一 entry 经 HistoryList 与 SimpleHistoryList
//   渲染，卡片子树 DOM 同形。
// ---------------------------------------------------------------------------
describe("工具卡弧 T7 — run→settled 原地翻转（一致性验收之时间半）", () => {
  it("同一卡位：run 卡在面板位消失、settled 卡顶上，结构同形只翻状态与出参", () => {
    // 按实际装配修正挂载方式（需求书 Step 1 有界裁定注记）：高级面的真实
    // 装配 = HistoryList（史位）+ LiveArea（面板位）同树，完成帧重渲染同
    // 一 root——翻转语义 = run 卡随 busyTools 清空自面板位让位 + 统一卡以
    // 史位条目落地（.entry 内渲染）。
    const render = (history: readonly HistoryEntry[], busyTools: readonly LiveBusyTool[]): void => {
      act(() => {
        root?.render(
          <>
            <HistoryList history={history} />
            <LiveArea live={{ reasoning: "", answer: "", busyTools }} history={history} />
          </>,
        );
      });
    };
    // run 帧：busy 行在面板位渲染 run 卡（tail 末 3 非空行进出参行）。
    const c = mount(
      <>
        <HistoryList history={[]} />
        <LiveArea live={{ reasoning: "", answer: "", busyTools: [{ name: "shell", summary: "make", tail: "compiling" }] }} history={[]} />
      </>,
    );
    const runCard = c.querySelector(".panel .toolcard[data-status='run']") as HTMLElement;
    expect(runCard).not.toBeNull();
    expect(runCard.querySelector(".tc-out .tc-text")?.textContent).toBe("compiling");
    expect(runCard.querySelector(".head .dur")).toBeNull(); // 未完成——无耗时
    const runHtml = runCard.outerHTML;
    const runIn = (runCard.querySelector(".tc-in") as HTMLElement).outerHTML;
    const runName = (runCard.querySelector(".head .name") as HTMLElement).outerHTML;
    const runOutLabel = (runCard.querySelector(".tc-out .tc-label") as HTMLElement).outerHTML;

    // 完成帧：busy 清空 + 条目落史——面板位让位（run 卡消失），同一调用
    // 以 settled 卡在史位出现。
    render(
      [{ kind: "tool", name: "shell", summary: "make", resultPreview: "done", durationMs: 800 }],
      [],
    );
    expect(c.querySelector(".toolcard[data-status='run']")).toBeNull(); // run 卡没了
    expect(c.querySelector(".panel")).toBeNull(); // 面板位让位（busy 空 + 无思考）
    const settled = c.querySelector(".entry .toolcard[data-status='ok']") as HTMLElement;
    expect(settled).not.toBeNull();
    // 翻转只动三处：状态（run→ok）/ 耗时（无→· 0.8s）/ 出参正文（tail→结果）。
    expect(settled.querySelector(".head .dur")?.textContent).toBe("· 0.8s");
    expect(settled.querySelector(".tc-out .tc-text")?.textContent).toBe("done");
    // 同 DOM 形：入参行、头行名位、出参标签逐字节相等（卡的恒定骨架）。
    expect((settled.querySelector(".tc-in") as HTMLElement).outerHTML).toBe(runIn);
    expect((settled.querySelector(".head .name") as HTMLElement).outerHTML).toBe(runName);
    expect((settled.querySelector(".tc-out .tc-label") as HTMLElement).outerHTML).toBe(runOutLabel);
    // 整卡 outerHTML：除裁定差异位外逐字节相等。裁定三处（需求书）=
    // data-status / .dur / .tc-text；另有随态翻转的定义性形差——头行在飞
    // 是 div 非钮（无体可展）、状态符（sparkle→✓）与 sr-only 状态词、
    // 卡级 data-open/data-truncated 状态标记（终审 I-1 修后出参行另有
    // data-expanded 两态标记，同属状态标记位，随 norm 归一）。
    const norm = (html: string): string =>
      html
        .replace(/ data-react-[\w-]+="[^"]*"/g, "")
        .replace(/ data-status="(run|ok)"/g, "")
        .replace(/<span class="dur">[\s\S]*?<\/span>/g, "")
        .replace(/<span class="tc-text">[\s\S]*?<\/span>/g, "")
        .replace(/<(div|button)[^>]*class="head"[^>]*>/g, "<HEAD>")
        // 头行闭合标签随开 tag 归一（本夹具两卡均无其它按钮——shell 非
        // chip 工具、无 detach/展开钮，替换只命中头行）。
        .replace(/<\/button>/g, "</div>")
        .replace(/<span class="st"[\s\S]*?<\/span>\s*<span class="sr-only">[^<]*<\/span>/g, "<ST>")
        .replace(/ data-open="[^"]*"/g, "")
        .replace(/ data-truncated="[^"]*"/g, "")
        .replace(/ data-expanded="[^"]*"/g, "");
    expect(norm(settled.outerHTML)).toBe(norm(runHtml));
  });
});

describe("工具卡弧 T7 — 两面一致性（面内半，自 T6 移入）", () => {
  it("同一 entry 经 HistoryList 与 SimpleHistoryList 渲染的卡片子树 DOM 同形", async () => {
    const { SimpleHistoryList } = await import("../src/components/SimpleMode.js");
    const entry = { kind: "tool", name: "read_file", summary: "src/x.ts", resultPreview: "hello" } as const;
    const c = mount(
      <>
        <SimpleHistoryList history={[entry]} onSubmit={() => {}} onOpenFile={() => {}} />
        <HistoryList history={[entry]} onOpenFile={() => {}} />
      </>,
    );
    const cards = [...c.querySelectorAll(".toolcard")] as HTMLElement[];
    expect(cards.length).toBe(2); // 极简面一张 + 高级面一张
    const norm = (card: HTMLElement): string => card.outerHTML.replace(/ data-react[^\s>]+/g, "");
    expect(norm(cards[0]!)).toBe(norm(cards[1]!));
  });
});

describe("工具卡弧 T7 — edit 出参体的 #455 平衡折叠（自退役活动卡套件移植）", () => {
  it("帽下两侧头行 + 各自诚实计数；展开两侧全量回来", async () => {
    // #455 报障形态：12 删 12 增无公共行——git hunk 惯序把 12 条 `-` 全部
    // 排在首条 `+` 之前，旧窗口整个落在 del 块里读作「只有 - 没有 +」。
    // 统一卡出参行默认展开，折叠态即 useDiffFold 的平衡预览。
    const oldText = Array.from({ length: 12 }, (_, i) => `old ${i + 1}`).join("\n");
    const newText = Array.from({ length: 12 }, (_, i) => `new ${i + 1}`).join("\n");
    const c = mount(<ToolCallCard entry={{ kind: "edit", path: "src/b.ts", oldString: oldText, newString: newText }} />);
    expect(c.textContent).toContain("- old 1");
    expect(c.textContent).toContain("- old 3");
    expect(c.textContent).toContain("+ new 1");
    expect(c.textContent).toContain("+ new 3");
    expect(c.textContent).not.toContain("- old 4");
    expect(c.textContent).not.toContain("+ new 4");
    expect(c.textContent).toContain("⋯ 再 -9 行 ⋯");
    expect(c.textContent).toContain("⋯ 再 +9 行 ⋯");
    const toggle = c.querySelector(".tc-out .activity-toggle") as HTMLButtonElement;
    expect(toggle.textContent).toBe("展开（24 行）");
    await act(async () => {
      toggle.click();
    });
    expect(c.textContent).toContain("- old 4");
    expect(c.textContent).toContain("+ new 4");
    expect((c.querySelector(".tc-out .activity-toggle") as HTMLElement).textContent).toBe("收起");
  });

  it("14 行改 1 行：折叠预览保两侧头行（ctx 让位）；展开 ctx 回来且无滚动脚注", async () => {
    const oldText = Array.from({ length: 14 }, (_, i) => `old ${i + 1}`).join("\n");
    const newText = oldText.replace("old 7", "new 7");
    const c = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: oldText, newString: newText }} />);
    expect(c.querySelector(".toolcard")?.getAttribute("data-status")).toBe("ok");
    expect(c.textContent).toContain("- old 7");
    expect(c.textContent).toContain("+ new 7");
    expect(c.textContent).not.toContain("old 6");
    expect((c.querySelector(".tc-out .tc-diff") as HTMLElement).style.maxHeight).toBe("132px");
    const toggle = c.querySelector(".tc-out .activity-toggle") as HTMLButtonElement;
    expect(toggle.textContent).toBe("展开（15 行）");
    await act(async () => {
      toggle.click();
    });
    expect(c.textContent).toContain("old 6");
    expect((c.querySelector(".tc-out .tc-diff") as HTMLElement).style.maxHeight).toBe("960px");
    expect(c.textContent).not.toContain("卡内滚动查看"); // 15 ≤ 50 → 无脚注
  });
});

// ---------------------------------------------------------------------------
// 终审修复波（final-review I-1+M-1，2026-12-13）——
//   I-1：>50 行出参在「展开」后仍被行级 132px+overflow:hidden 剪死（DOM 有
//   50 行、肉眼 ~7 行、无内滚）。修法镜像 EditOutBody：截断帽拆两态并从行级
//   .tc-out 移到 .tc-text——折叠 132px 截断（CapToggle 在场可展开）、展开
//   （data-expanded）抬 960px 帽 + overflow-y:auto 卡内滚动（EXPAND_LINE_CAP
//   「超过 50 行卡内滚动」的 CSS 兑现）；标签/收起钮/权限引导卡不随正文滚
//   出视口。旧缺陷的机理：data-truncated={total > cap} 在展开后 total > 50
//   时仍为 true，行级 132px+hidden 持续生效。
//   M-1：spec §1 明文的入参行「超长摘要 line-clamp 2 + title 全文悬浮」——
//   title 此前只在 fv-chip 分支存在，纯文本/TokenSpans/edit 三分支补挂。
// ---------------------------------------------------------------------------
describe("终审 I-1 — 出参截断帽两态（折叠 132 截断 / 展开 960 内滚）", () => {
  it(">50 行出参：展开后 960 帽 + 卡内滚动在场，不再被 132px 剪死", () => {
    const long = Array.from({ length: 80 }, (_, i) => `line-${i}`).join("\n");
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "x", resultPreview: long }} />);
    const out = c.querySelector(".tc-out") as HTMLElement;
    const text = c.querySelector(".tc-out .tc-text") as HTMLElement;
    // 折叠态：8 行 + data-truncated 真、data-expanded 假 → 132px 截断规则命中。
    expect(out.getAttribute("data-truncated")).toBe("true");
    expect(out.getAttribute("data-expanded")).toBe("false");
    expect(text.textContent!.split("\n").length).toBe(CARD_LINE_CAP);
    // CSS 两态契约在册（用户报障 12-17 修订：帽改行界钳制，见下个 describe）：
    // 折叠 = -webkit-box + line-clamp:8（行界截断，永不拦腰裁半行）；
    // 展开 = display 复位 block + 960px 帽 + 卡内滚动——帽体在 .tc-text
    // （镜像 edit 分支 .tc-diff 的几何）。
    expect(stylesCss).toMatch(/\.toolcard \.tc-out\[data-truncated="true"\] \.tc-text\s*\{[^{}]*display:\s*-webkit-box[^{}]*-webkit-line-clamp:\s*8[^{}]*overflow:\s*hidden/);
    expect(stylesCss).toMatch(/\.toolcard \.tc-out\[data-truncated="true"\]\[data-expanded="true"\] \.tc-text\s*\{[^{}]*display:\s*block[^{}]*max-height:\s*960px[^{}]*overflow-y:\s*auto/);
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    // 展开态：DOM 有 50 行、两标记皆真 → 960px+auto 规则命中（旧缺陷位：
    // 行级 132px+hidden 在此态持续生效，正文全不可读）。
    expect(out.getAttribute("data-truncated")).toBe("true");
    expect(out.getAttribute("data-expanded")).toBe("true");
    expect(text.textContent!.split("\n").length).toBe(EXPAND_LINE_CAP);
    // 可滚判定：jsdom 无布局——以真浏览器几何（50 行 ≈ 960px 帽、80 行全文
    // 更高）代入 scrollHeight/clientHeight 谓词；帽与 overflow-y 由上列 CSS
    // 断言钉在场。
    Object.defineProperty(text, "scrollHeight", { value: 1536, configurable: true });
    Object.defineProperty(text, "clientHeight", { value: 960, configurable: true });
    expect(text.scrollHeight > text.clientHeight).toBe(true);
  });
  it("9–50 行：展开后帽解除（data-truncated 假 → 两态规则都不命中）", () => {
    const mid = Array.from({ length: 20 }, (_, i) => `m-${i}`).join("\n");
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "x", resultPreview: mid }} />);
    act(() => { (c.querySelector(".activity-toggle") as HTMLElement).click(); });
    const out = c.querySelector(".tc-out") as HTMLElement;
    expect(out.getAttribute("data-truncated")).toBe("false");
    expect(out.getAttribute("data-expanded")).toBe("true");
    expect((c.querySelector(".tc-out .tc-text") as HTMLElement).textContent!.split("\n").length).toBe(20);
  });
});

// ---------------------------------------------------------------------------
// 用户报障 12-17（截屏实见）——折叠 px 帽与行框错位，末行拦腰裁半：
// .tc-text 无自带行高 → 继承 --lh-body(1.72) → 12px × 1.72 = 20.64px/行、
// 8 行 = 165.12px；旧 132px 帽（mockup 的 8×16.5px 几何，写规则时行高梯
// 已换挡）在 6.4 行处落刀——第 7 行只见上半截（真机几何 ≈40% 可见），
// 卡壳/内衬/圆角完整在场。修法：折叠帽改**行界钳制**（-webkit-box +
// line-clamp:8——与 .tc-val 同款的既有行界工具；8 与 CARD_LINE_CAP=8 同
// 源，见 ToolCallCard.tsx 跨指针注），pre-wrap 重排（窄窗长路径）也切在
// 行界、永不裁半行；px 帽退役（任何再入册的行界错位 px 值都会复发）。
// 展开态 display 复位 block（-webkit-line-clamp 不辖 block），960px 内滚
// 照旧（终审 I-1 语义不变）。
// ---------------------------------------------------------------------------
describe("用户报障 12-17 — 折叠帽改行界钳制（line-clamp:8），px 帽退役", () => {
  const COLLAPSED = /toolcard \.tc-out\[data-truncated="true"\] \.tc-text\s*\{([^{}]*)\}/;
  it("折叠帽 = 8 行界钳制，规则体不得再携带任何 px max-height（拦腰裁半的复发位）", () => {
    const body = stylesCss.match(COLLAPSED)?.[1];
    expect(body).toBeDefined();
    expect(body).toMatch(/display:\s*-webkit-box/);
    expect(body).toMatch(/-webkit-box-orient:\s*vertical/);
    expect(body).toMatch(/-webkit-line-clamp:\s*8/);
    expect(body).toMatch(/overflow:\s*hidden/);
    expect(body).not.toMatch(/max-height/); // 132px 帽退役——px 值与行框错位即裁半行
  });
  it("展开态复位行界钳制（display:block），960px 帽 + 内滚照旧", () => {
    expect(stylesCss).toMatch(/\.toolcard \.tc-out\[data-truncated="true"\]\[data-expanded="true"\] \.tc-text\s*\{[^{}]*display:\s*block[^{}]*max-height:\s*960px[^{}]*overflow-y:\s*auto/);
  });
});

describe("终审 M-1 — 入参行 title 全文悬浮（spec §1）", () => {
  it("纯文本/TokenSpans/edit 三分支 .tc-val 带 title；fv-chip 分支自带 title 不重复挂", () => {
    const plain = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "a very long summary that clamps to two lines", resultPreview: "x" }} />);
    expect((plain.querySelector(".tc-in .tc-val") as HTMLElement).getAttribute("title")).toBe("a very long summary that clamps to two lines");
    const sh = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "make test", resultPreview: "ok" }} />);
    expect((sh.querySelector(".tc-in .tc-val") as HTMLElement).getAttribute("title")).toBe("make test");
    const ed = mount(<ToolCallCard entry={{ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }} />);
    expect((ed.querySelector(".tc-in .tc-val") as HTMLElement).getAttribute("title")).toBe("src/a.ts");
    const chip = mount(<ToolCallCard entry={{ kind: "tool", name: "write_file", summary: "src/new.ts", resultPreview: "ok" }} onOpenFile={() => {}} />);
    expect((chip.querySelector(".tc-in .fv-chip") as HTMLElement).getAttribute("title")).toBe("src/new.ts");
    expect(chip.querySelector(".tc-in .tc-val")).toBeNull(); // chip 分支无 .tc-val——title 不重复挂
    expect(chip.querySelector(".tc-in")!.getAttribute("title")).toBeNull(); // 行级也不重复挂
  });
});

// ---------------------------------------------------------------------------
// 终审 M 批（F4，2026-12-13）—— err 且命中引导卡（机器标记）的卡禁用折叠：
// 引导卡的修复路径（打开哪、勾选谁、回来点重试）不能被一次头行点击整卡
// 藏掉。head 点击直返、aria-expanded 恒 true；无机器标记的 err / ok 卡
// 折叠纪律不变（只让位给引导卡）。
// ---------------------------------------------------------------------------
describe("终审 M（F4）— err 引导卡禁折叠", () => {
  it("err+机器标记卡：head 点击不折——aria-expanded 恒 true、.tc-out 与 .perm-guide 仍在场", () => {
    const c = mount(
      <ToolCallCard entry={{ kind: "tool", name: "computer.type", summary: "type", resultPreview: "computer.type: [wudao-perm:accessibility] 不允许辅助访问 (-1743)", isError: true }} />,
    );
    const head = c.querySelector(".toolcard .head") as HTMLElement;
    act(() => { head.click(); });
    expect(head.getAttribute("aria-expanded")).toBe("true");
    expect(c.querySelector(".toolcard")!.getAttribute("data-open")).toBe("true");
    expect(c.querySelector(".tc-out")).not.toBeNull();
    expect(c.querySelector(".tc-out .perm-guide")).not.toBeNull();
  });
  it("对照：无机器标记的 err 卡与 ok 卡折叠纪律不变", () => {
    const err = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "ls", resultPreview: "boom", isError: true }} />);
    act(() => { (err.querySelector(".toolcard .head") as HTMLElement).click(); });
    expect((err.querySelector(".toolcard .head") as HTMLElement).getAttribute("aria-expanded")).toBe("false");
    expect(err.querySelector(".tc-out")).toBeNull();
    const ok = mount(<ToolCallCard entry={{ kind: "tool", name: "grep", summary: "x", resultPreview: "y" }} />);
    act(() => { (ok.querySelector(".toolcard .head") as HTMLElement).click(); });
    expect((ok.querySelector(".toolcard .head") as HTMLElement).getAttribute("aria-expanded")).toBe("false");
    expect(ok.querySelector(".tc-out")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 用户报障 12-17（入参展示错误，web 侧半钉）—— 入参区展示完整入参：数据层
// （engine resume）修后 summary 携带真实参数（shell 命令全文）；渲染面的
// 配套契约：长入参默认截断（.tc-val line-clamp 2）+「展开」钮控制收/放
// （读既有展开钮语言——.activity-toggle 族），短入参零钮零标记。settled 与
// run 两态同规则（T7 的入参行恒定骨架契约不破：同一 summary 同一 DOM）。
// ---------------------------------------------------------------------------
describe("用户报障 12-17 — 长入参的展开/收起", () => {
  const LONG_CMD = "pnpm -C packages/web vitest run tests/tokens.test.ts tests/arc119-visual-unification.test.ts tests/design-language.test.ts --reporter=verbose --coverage=false --sequence.shuffle=false && echo all-green";
  it("settled 卡：长入参默认截断 + 展开钮；点击放开（data-open），再点收起", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: LONG_CMD, resultPreview: "ok" }} />);
    const inRow = c.querySelector(".tc-in") as HTMLElement;
    expect(inRow.getAttribute("data-long")).toBe("true"); // 截断态标记（CSS 帽的挂钩）
    const val = c.querySelector(".tc-in .tc-val") as HTMLElement;
    expect(val.getAttribute("data-open")).toBeFalsy(); // 折叠态
    const toggle = c.querySelector(".tc-in .activity-toggle") as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    act(() => { toggle.click(); });
    expect(val.getAttribute("data-open")).toBe("true"); // 帽解除
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    act(() => { toggle.click(); });
    expect(val.getAttribute("data-open")).toBeFalsy();
  });
  it("短入参：零展开钮、零 data-long（不制造无操作的截断标记）", () => {
    const c = mount(<ToolCallCard entry={{ kind: "tool", name: "shell", summary: "make", resultPreview: "ok" }} />);
    expect(c.querySelector(".tc-in")?.getAttribute("data-long")).toBeFalsy();
    expect(c.querySelector(".tc-in .activity-toggle")).toBeNull();
  });
  it("run 卡同规则：长入参展开钮在场（run→settled 入参行恒定骨架不破）", async () => {
    const { RunToolCallCard } = await import("../src/components/ToolCallCard.js");
    const c = mount(<RunToolCallCard tool={{ name: "shell", summary: LONG_CMD }} />);
    expect(c.querySelector(".tc-in")?.getAttribute("data-long")).toBe("true");
    const toggle = c.querySelector(".tc-in .activity-toggle") as HTMLButtonElement;
    expect(toggle).not.toBeNull();
    act(() => { toggle.click(); });
    expect((c.querySelector(".tc-in .tc-val") as HTMLElement).getAttribute("data-open")).toBe("true");
  });
});
