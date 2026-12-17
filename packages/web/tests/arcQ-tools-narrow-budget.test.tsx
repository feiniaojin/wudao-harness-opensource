// @vitest-environment jsdom
// 弧 Q —— 工具行窄列预算释放（弧 P 审查推荐第一路，结构性终章）。
// 弧 P 审查活体复算坐实：1387px 高级面默认窗宽（chat 列 360 定宽）右列
// 行仅 303px，固定链（attach 31.7 + slash 26 + sideqa 59·弧N + send 30 +
// 行距 24 + 右距 4 + pop-model 108·弧L）= 282.7px → shield/effort 仅余
// 20.3px，0.625rem 护杠收形 = 裸箭头 ▾。S5 实测：双退役 sideqa+slash
// （释放 85px）后 SW==CW==303 且语义档可容（pops 52/108/61.3）；单砍
// sideqa 仍溢出 17px 不够。
// 修法三件：① InputBox 内 ResizeObserver 侦测 .composer-tools 实宽，窄于
// 25rem=400px 挂 data-narrow（jsdom 无 RO——typeof 守卫降级恒宽态；本套件
// vi.stubGlobal 注入 mock 验生命周期与阈值边界）；② CSS 退役两 chip
// （display:none 整段释放，非塌缩）；③ pop-shield/pop-effort 底线从弧 P
// 护杠 0.625rem 上调语义档 3.25rem/3.75rem（S5 上限内取整档）。退役可达
// 性：slash = 键盘 /（同一 suggest 菜单）、sideqa = /btw 命令（armed 态经
// sideAskArmed 受控对继续生效）；idle placeholder「/help 查看命令」既有，
// 零文案改。真机前后对照 /tmp/arcq/before/*.png 与 /tmp/arcq/after/*.png。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { mount, decl, unmount } from "./css-test-utils.js";
import { readStyles } from "./styles-source.js";
import { InputBox } from "../src/components/InputBox.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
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

/** 高级面全套工具行（slash + sideqa + shield + model + effort）——两颗
 *  退役目标 chip 与两颗底线目标 pop 都在挂载面里。 */
const mountRow = (): HTMLElement =>
  mount(
    <InputBox
      {...BASE}
      slashChip={true}
      onSideAsk={vi.fn()}
      modelLabel="m"
      modelProvider="deepseek"
      modelChoices={[{ provider: "deepseek", model: "m", source: "registry" }]}
      onPickModel={vi.fn()}
      efforts={["high"]}
      effort="high"
      onPickEffort={vi.fn()}
    />,
  );

// --- ResizeObserver mock（pet-root 的 WebSocket stub 同款 vi.stubGlobal 惯例） ---
type ROCb = (entries: { contentRect: { width: number } }[]) => void;
const instances: { cb: ROCb; observed: Element[]; disconnected: boolean }[] = [];
class ResizeObserverMock {
  constructor(cb: ROCb) {
    instances.push({ cb, observed: [], disconnected: false });
  }
  observe(el: Element): void {
    instances.at(-1)!.observed.push(el);
  }
  disconnect(): void {
    instances.at(-1)!.disconnected = true;
  }
}
/** 以给定行宽触发最后一个 observer 实例的回调（act 内落 state）。 */
const fire = (width: number): void => {
  const inst = instances.at(-1);
  if (inst === undefined) throw new Error("no ResizeObserver instance to fire");
  act(() => {
    inst.cb([{ contentRect: { width } }]);
  });
};

describe("弧 Q —— 工具行窄列预算释放", () => {
  it("CSSOM：shield/effort 底线上调语义档——3.25rem（52px 实拍「a…▾」形）/ 3.75rem（60px，S5 上限 61.3px 内整档「强…▾」形）", () => {
    expect(decl(".composer-tools .pop-shield", "min-width")).toBe("3.25rem");
    expect(decl(".composer-tools .pop-effort", "min-width")).toBe("3.75rem");
  });

  it("源文本：data-narrow 退役钉——两 chip 的 display:none 分组选择器（jsdom CSSOM 对属性选择器 selectorText 有归一化风险，按源文本钉——wizard media-query pin 同款 workaround）", () => {
    expect(readStyles()).toMatch(
      /\.composer-tools\[data-narrow="true"\]\s*\.chip\.sideqa,\s*\.composer-tools\[data-narrow="true"\]\s*\.chip\.slash\s*\{\s*display:\s*none;\s*\}/,
    );
  });

  it("CSSOM：既有收缩链共存原值不动——弧 L pop-model 6.75rem / 弧 O ws 26px+shrink 100 / 弧 N sideqa flex:none / .pop 基座 shrink 语义", () => {
    expect(decl(".composer-tools .pop-model", "min-width")).toBe("6.75rem");
    expect(decl(".composer-tools .ws-chip-wrap", "min-width")).toBe("26px");
    expect(decl(".composer-tools .ws-chip-wrap", "flex")).toBe("0 100 auto");
    expect(decl(".composer-tools .chip.sideqa", "flex")).toBe("none");
    expect(decl(".composer-tools .pop", "flex")).toBe("0 1 auto");
  });

  it("DOM：observer 生命周期——挂载即 observe .composer-tools 本体；卸载 disconnect（effect cleanup）", () => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    const c = mountRow();
    const row = c.querySelector(".composer-tools")!;
    expect(row).not.toBeNull();
    // 挂载面只起一个 observer、observe 的就是工具行本体（侦测对象 = 行实宽）。
    expect(instances.length).toBe(1);
    expect(instances[0]!.observed[0]).toBe(row);
    unmount();
    expect(instances[0]!.disconnected).toBe(true);
  });

  it("DOM：阈值边界——303（高级面默认行）挂 data-narrow=\"true\"；399.9 仍窄；400（25rem 整档）回宽态属性缺席", () => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    const c = mountRow();
    const row = c.querySelector(".composer-tools")!;
    expect(row.getAttribute("data-narrow")).toBeNull(); // 初值宽态（回调未达前不预设）
    fire(303);
    expect(row.getAttribute("data-narrow")).toBe("true");
    fire(399.9);
    expect(row.getAttribute("data-narrow")).toBe("true");
    fire(400);
    expect(row.getAttribute("data-narrow")).toBeNull();
  });

  it("DOM：宽态零影响钉——行 444（760px buddy 实测）/ 500 时属性缺席且两 chip 仍在树（退役只在窄态由 CSS 生效，DOM 不摘节点）", () => {
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    const c = mountRow();
    const row = c.querySelector(".composer-tools")!;
    fire(444);
    expect(row.getAttribute("data-narrow")).toBeNull();
    expect(row.querySelector(".chip.slash")).not.toBeNull();
    expect(row.querySelector(".chip.sideqa")).not.toBeNull();
    fire(500);
    expect(row.getAttribute("data-narrow")).toBeNull();
    expect(row.querySelector(".chip.slash")).not.toBeNull();
    expect(row.querySelector(".chip.sideqa")).not.toBeNull();
  });

  it("DOM：jsdom 降级钉——无 ResizeObserver（typeof 守卫）时挂载零炸、恒宽态（简洁面无两颗 pop，同此路径不受影响）", () => {
    // 不 stub：jsdom 原生无 ResizeObserver。
    expect("ResizeObserver" in globalThis).toBe(false);
    const c = mountRow();
    const row = c.querySelector(".composer-tools")!;
    expect(row.getAttribute("data-narrow")).toBeNull();
    expect(row.querySelector(".chip.slash")).not.toBeNull();
  });
});
