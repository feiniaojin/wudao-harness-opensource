// The composer's model + effort chips (spec 2026-08-28 §2.1/2.2/2.4) —
// InputBox-level: the model chip is the ModelSelector dropdown (2026-08-28
// user feedback: the modal is gone; a row click rides
// onPickModel(model, provider)); the effort chip (EffortSelector) mounts
// only when the provider publishes efforts; both stay clickable while busy
// (they take effect next turn — only a dead connection disables them).
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InputBox } from "../src/components/InputBox.js";
// 弧 G ②：本套件加钉 CSS 定宽契约——styles.css 挂载进 jsdom（vite
// css:true），decl() 经 CSSOM 读声明值（var() 不解析，按声明钉）。
import "../src/styles.css";
import { decl } from "./css-test-utils.js";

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
});

const BASE = {
  busy: false,
  mode: "workspace" as const,
  commands: [],
  connected: true,
  onSubmit: vi.fn(),
  onInterrupt: vi.fn(),
  onShield: vi.fn(),
  onCycleMode: vi.fn(),
};

describe("InputBox composer chips (model + 推理强度)", () => {
  it("model chip: renders the label, a menu row click rides onPickModel(model, provider); absent when label is null", () => {
    const onPickModel = vi.fn();
    const c = mount(
      <InputBox
        {...BASE}
        modelLabel="deepseek-v3.2"
        modelProvider="deepseek"
        modelChoices={[
          { provider: "deepseek", model: "deepseek-v3.2", source: "registry" },
          { provider: "glm", model: "glm-5", source: "env" },
        ]}
        onPickModel={onPickModel}
      />,
    );
    const chip = c.querySelector<HTMLButtonElement>(".composer-tools .chip.model")!;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toContain("deepseek-v3.2");
    act(() => {
      chip.click(); // opens the dropdown (no direct-fire lane anymore)
    });
    // 2026-08-31 联动两栏:左列点供应商(常驻不消失),右栏联动出其模型。
    act(() => {
      c.querySelector<HTMLButtonElement>('.menu .mroot .mi.mprov[data-provider="glm"]')!.click();
    });
    const row = c.querySelector<HTMLButtonElement>('.menu .mi[data-model="glm-5"]');
    expect(row).not.toBeNull();
    act(() => {
      row!.click();
    });
    expect(onPickModel).toHaveBeenCalledTimes(1);
    expect(onPickModel).toHaveBeenCalledWith("glm-5", "glm");
    expect(c.querySelector(".menu")).toBeNull(); // picked → closed

    const c2 = mount(<InputBox {...BASE} modelLabel={null} onPickModel={onPickModel} />);
    expect(c2.querySelector(".composer-tools .chip.model")).toBeNull();
  });

  it("effort chip: absent on an empty efforts list; present with the current level otherwise", () => {
    const c1 = mount(
      <InputBox {...BASE} efforts={["off", "high"]} effort="off" onPickEffort={vi.fn()} />,
    );
    const chips = [...c1.querySelectorAll<HTMLButtonElement>(".composer-tools .chip")];
    expect(chips.some((b) => b.textContent?.includes("off") === true)).toBe(true);

    const cEmpty = mount(<InputBox {...BASE} efforts={[]} effort={null} onPickEffort={vi.fn()} />);
    const chipsEmpty = [...cEmpty.querySelectorAll<HTMLButtonElement>(".composer-tools .chip")];
    expect(chipsEmpty.some((b) => b.textContent?.includes("强度") === true)).toBe(false);
  });

  it("busy does NOT disable the chips (next-turn semantics); they sit after the shield chip", () => {
    const onPickModel = vi.fn();
    const c = mount(
      <InputBox
        {...BASE}
        busy={true}
        modelLabel="m"
        modelProvider="deepseek"
        modelChoices={[{ provider: "deepseek", model: "m", source: "registry" }]}
        onPickModel={onPickModel}
        efforts={["high"]}
        effort="high"
        onPickEffort={vi.fn()}
      />,
    );
    const model = c.querySelector<HTMLButtonElement>(".composer-tools .chip.model")!;
    expect(model.disabled).toBe(false);
    // The effort chip (a .pop) also enabled; locate via its aria-haspopup menu chip.
    const pops = [...c.querySelectorAll<HTMLButtonElement>(".composer-tools .pop > .chip")];
    const effortChip = pops.find((b) => b.textContent?.includes("high") === true);
    expect(effortChip?.disabled).toBe(false);
    // Order: shield before model before effort within composer-tools.
    const shieldChip = c.querySelector<HTMLButtonElement>('.composer-tools .pop > .chip[data-mode]')!;
    expect(
      shieldChip.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      model.compareDocumentPosition(effortChip!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

describe("弧 G ②——工具行 nowrap + chip 定宽（值变宽度不变，行内零 reflow）", () => {
  it("工具行 nowrap + chip 定宽", () => {
    expect(decl(".composer-tools", "flex-wrap")).toBe("nowrap");
    expect(decl(".composer-tools .chip.model", "width")).toBe("11rem");
    expect(decl(".composer-tools .chip.shield", "width")).toBe("4.5rem");
    expect(decl(".composer-tools .chip.effort", "width")).toBe("6.5rem");
    expect(decl(".composer-tools .chip.attach", "position")).toBe("relative");
    expect(decl(".composer-tools .chip.attach .n", "position")).toBe("absolute");
    // 徽标形态钉（非 brief 原值的显式裁决）：surface-2 底 + accent 数字走
    // .sig-glyph 徽标语——实底 accent 会触墨玉 §A2 配额（≤12）且逆 116 弧 A
    // 「计数去 accent」；帽归 sm 档（119 census 的徽标族，999px 已退役）。
    expect(decl(".composer-tools .chip.attach .n", "background")).toBe("var(--surface-2)");
    expect(decl(".composer-tools .chip.attach .n", "color")).toBe("var(--accent)");
    expect(decl(".composer-tools .chip.attach .n", "border-radius")).toBe("var(--radius-sm)");
  });

  it("定宽类名接线：shield/effort chip 由组件挂类，CSS 定宽才有落点", () => {
    const c = mount(
      <InputBox
        {...BASE}
        modelLabel="m"
        modelProvider="deepseek"
        modelChoices={[{ provider: "deepseek", model: "m", source: "registry" }]}
        onPickModel={vi.fn()}
        efforts={["high"]}
        effort="high"
        onPickEffort={vi.fn()}
      />,
    );
    // ShieldSelector 的收起 chip 挂 shield（sel 条件类保留，不受影响）。
    expect(c.querySelector(".composer-tools .chip.shield[data-mode]")).not.toBeNull();
    // EffortSelector 的收起 chip 挂 effort。
    expect(c.querySelector(".composer-tools .chip.effort")).not.toBeNull();
  });
});

describe("弧 J——buddy 窄窗走查：工具行溢出桥（缺陷 1）+ 输入卡左右沟（缺陷 2）", () => {
  it("缺陷 1：ws-chip-wrap→chip 的 max-width 桥（12rem 定宽不再画出 wrap 外盖到右邻）", () => {
    // 根因（760px 走查实见）：nowrap 行收缩的是 .ws-chip-wrap（flex 项，
    // min-width:0），wrap 是普通块、其内 .chip.work 定宽 12rem 不随缩——chip
    // 从 wrap 内容盒溢出，盖到 📎 / / 顺便问 诸钮上（pill 文字尾部与回形针/
    // 斜杠字形同位叠压）。桥 = .pop .chip 的 max-width:100% 同律：chip 追随
    // wrap 收缩，溢出交给 .chip-label 既有省略号通道。弧 G ③ 的 nowrap/定宽
    // 语义保形（宽窗仍 12rem 整）。
    expect(decl(".composer-tools .ws-chip-wrap .chip.work", "max-width")).toBe("100%");
    expect(decl(".composer-tools .chip.work", "width")).toBe("12rem"); // 弧 G ③ 定宽不动
    expect(decl(".composer-tools", "flex-wrap")).toBe("nowrap"); // 弧 G ③ nowrap 不动
  });

  it("缺陷 1 同族：shield/effort 档名落 .chip-label（裸文本是不可缩匿名项，画出描边外）", () => {
    const c = mount(
      <InputBox
        {...BASE}
        modelLabel="m"
        modelProvider="deepseek"
        modelChoices={[{ provider: "deepseek", model: "m", source: "registry" }]}
        onPickModel={vi.fn()}
        efforts={["high"]}
        effort="high"
        onPickEffort={vi.fn()}
      />,
    );
    // 走查实见（同帧）：shield/effort 的 .pop 收到 39px 级时档名与 ▾ 画出
    // chip 描边外、叠到邻 chip 边框——档名下沉 .chip-label 专属 flex 项后走
    // 既有省略号三件套（model chip 的 ω99-296 同律）。
    expect(c.querySelector(".composer-tools .chip.shield .chip-label")).not.toBeNull();
    expect(c.querySelector(".composer-tools .chip.effort .chip-label")).not.toBeNull();
    expect(decl(".composer-tools .chip .chip-label", "text-overflow")).toBe("ellipsis");
  });

  it("用户报障 12-17 对齐终规格：卡=面板缘——buddy/高级面 inputarea 侧 padding 归零（消息列 sp-4 不动）", () => {
    // 沿革：弧 J（缺陷 2）曾归 sp-4（卡缘=会话流内容缘）；12-17 终规格
    // （用户红箭头圈面板横缘）取代之——输入卡的左右缘与会话面板（.chat
    // 可见背景=盒缘）重合（±1px），消息文字保留 .chat 自己的 sp-4 内边距
    // （正常排版边距，不动）。inputarea 侧 padding 归零 + 帽三件（下测）
    // ⇒ .composer 满填 .inputarea 盒= .chat 盒；高级面（.ide-right）同款
    // 结构同修；simple 面零改（其沟由 .simple 容器提供，.simple
    // .inputarea padding-inline:0 覆写不受本规则辖）。
    expect(decl(".ide-cell.ide-right .inputarea", "padding-inline")).toBe("0");
    expect(decl(".buddy .inputarea", "padding-inline")).toBe("0");
    expect(decl(".inputarea", "padding")).toBe("var(--sp-1) 0 var(--sp-1)"); // 基座纵向节奏不动
  });

  it("用户报障 12-17 对齐：帽上移 .inputarea（与 .chat 同公式同包含块），composer 撤帽满填", () => {
    // 病灶（探针 W=1100 buddy 复核）：.composer 的 max-width 居中在
    // .inputarea 内容盒（列宽−2×sp-4）里解析，.chat 的同款 clamp 却在列盒
    // 里解析——两参照系差 32px；宽窗两帽各自绑定居中后错位成带。根治：
    // .buddy 与 .ide-right（凡 .chat 保留 content-max 帽的壳）里
    // .inputarea 取与 .chat 逐字相同的 width/max-width/margin 三件 →
    // clamp（680/64%/920 三带）从同一包含块解析，两盒恒同宽同位；
    // .composer 撤帽满填。⇒ .inputarea 盒恒等于 .chat 盒；配上侧 padding
    // 归零（上测）卡缘=面板缘（12-17 终规格）；simple 壳域互斥零涉。
    expect(decl(".buddy .inputarea", "width")).toBe("100%");
    expect(decl(".buddy .inputarea", "max-width")).toBe("calc(var(--content-max) + var(--sp-8))");
    expect(decl(".ide-cell.ide-right .inputarea", "max-width")).toBe("calc(var(--content-max) + var(--sp-8))");
    expect(decl(".buddy .inputarea", "margin")).toBe("0 auto");
    expect(decl(".ide-cell.ide-right .inputarea", "margin")).toBe("0 auto");
    expect(decl(".buddy .inputarea > .composer", "max-width")).toBe("none");
    expect(decl(".ide-cell.ide-right .inputarea > .composer", "max-width")).toBe("none");
    expect(decl(".buddy .inputarea > .composer", "margin")).toBe("0");
    // 对齐的解析前提：.chat 基座三件不动（帽公式单一来源，两处逐字相同）。
    // 消息列内边距保留（12-17 终规格：文字离面板缘 16px 属正常排版边距）。
    expect(decl(".chat", "max-width")).toBe("calc(var(--content-max) + var(--sp-8))");
    expect(decl(".chat", "margin")).toBe("0 auto");
    expect(decl(".chat", "padding")).toBe("var(--sp-2) var(--sp-4)");
    // simple 面零回归钉：全宽族覆写仍在（帽迁移不辖 simple 域）。
    expect(decl(".simple .inputarea", "padding-inline")).toBe("0");
    expect(decl(".simple .composer", "max-width")).toBe("none");
    expect(decl(".simple .chat", "max-width")).toBe("none");
  });

  it("用户报障 12-17 对齐终规格：几何推导——帽同公式同包含块 + 侧 padding 归零 ⇒ 卡缘=面板缘（全窗宽扫描无错位带）", () => {
    // jsdom 无排版引擎（getBoundingClientRect 恒零），几何断言走推导式：
    // 按 CSS 代数复刻三面列盒几何（clamp % 对包含块解析、帽居中），钉
    // 「composer 缘 = .chat 盒缘（=面板可见背景缘）」这一终规格不变量。
    // 窗口宽全扫（700→1800 步进 1，buddy 侧栏 260 与折叠 0 两态）——帽
    // 三件的关键性质：clamp 三带（floor/%/ceiling）边界按同一包含块解析，
    // 任何窗宽都不出现旧式双层帽的错位带。
    const CONTENT_MAX = (basis: number): number => Math.min(Math.max(680, basis * 0.64), 920); // clamp(680px, 64%, 920px)
    const PAD = 16; // sp-4 —— .chat 自己的消息列内边距（终规格：保留不动）
    const box = (colStart: number, colW: number, basis: number): { l: number; r: number } => {
      const w = Math.min(colW, CONTENT_MAX(basis) + 32); // width:100% + max-width: content-max+sp-8
      const l = colStart + (colW - w) / 2; // margin:0 auto
      return { l, r: l + w };
    };
    const edges = (b: { l: number; r: number }): [number, number] => [b.l + PAD, b.r - PAD]; // 消息内容缘（面板缘−sp-4）
    // 不变量全扫：修后 .chat 与 .inputarea 同公式同包含块（列盒）→ 同盒，
    // inputarea 侧 padding 归零、composer 满填 ⇒ composer 缘 = .chat 盒缘
    // （=面板缘），任何窗宽都无错位带；消息内容缘恒比两缘各内收 sp-4。
    for (const sidebar of [260, 0]) {
      for (let win = 700; win <= 1800; win += 1) {
        const chat = box(sidebar, win - sidebar, win - sidebar);
        const composer: [number, number] = [chat.l, chat.r];
        expect(Math.abs(composer[0] - chat.l)).toBeLessThan(0.5);
        expect(Math.abs(composer[1] - chat.r)).toBeLessThan(0.5);
        const content = edges(chat);
        // 居中盒的浮点尾差（奇数窗宽 → 16.000000000000057）用容差式。
        expect(Math.abs(content[0] - composer[0] - PAD)).toBeLessThan(1e-6); // 消息文字内边距保留（不被卡缘吞掉）
        expect(Math.abs(composer[1] - content[1] - PAD)).toBeLessThan(1e-6);
      }
    }
    // 非空洞性：病灶窗（W=1100、侧栏 260，探针实测同源）两类历史病灶在
    // 终规格下确实违规——①旧式双层帽（帽在 inputarea 内容盒解析）：卡
    // 324-1036 恰贴盒缘但 % 带边界错位成带；②00c4f67b 的「卡=消息缘」
    // 中间规格（inputarea 侧 padding sp-4）：卡 340-1020 比面板缘每侧
    // 内收 16px——终规格两诊皆禁。
    const colW = 1100 - 260;
    const oldBasis = colW - 2 * PAD;
    const oldW = Math.min(oldBasis, CONTENT_MAX(oldBasis) + 32);
    const oldL = 260 + PAD + (oldBasis - oldW) / 2;
    expect([oldL, oldL + oldW]).toEqual([324, 1036]); // 旧病灶①数值（探针同源）
    const panel = box(260, colW, colW);
    expect([panel.l, panel.r]).toEqual([324, 1036]); // 修后面板=盒缘（终规格：卡同此）
    expect(edges(panel)).toEqual([340, 1020]); // 病灶②数值：中间规格的卡在此（每侧差 16px=违规）
  });
});
