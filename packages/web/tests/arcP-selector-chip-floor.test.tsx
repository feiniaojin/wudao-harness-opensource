// @vitest-environment jsdom
// 弧 P —— shield/effort 选择器皮腔底线（裸箭头收形）。终验走查实见
// /tmp/final/v3.png：1387px 高级面默认窗宽（右列 ~360px），工具行收缩链
// 末端 shield/effort 两颗 .pop 包裹（flex: 0 1 auto 无底线）被压到
// ~20px 裸箭头（▾ 无档名）——模型 chip 两侧各一个，用户无法分辨是哪颗
// 选择器。修前探针（ui-shot 1387px 高级面）：行 303px（SW==CW），
// shield pop=8.3 / effort pop=12（chip 20px 画出 pop 外）。
// 修法沿弧 O 皮腔同律：组件挂 .pop-shield / .pop-effort 类（down 条件类
// 保留），CSS 挂 min-width 底线。
// ★ 值的饱和裁决（0.625rem）：1387px 高级面行实测 303px，固定链
// （attach 31.7 + slash 26 + sideqa 59·弧N flex:none + send 30 + 行距 24
// + 右距 4 + pop-model 108·弧L）= 282.7px → 两颗合计仅 20.3px 余量；
// 语义档 3.25rem×2 = 101px 实测 SW=383>CW=303（发送钮被推出卡缘 ~80px，
// 主操作被裁比裸箭头更糟，「零溢出须保持」硬杠不破）→ 底线取护杠内最大
// 0.625rem（实测 SW==CW==303，pops 10/10.3），语义档待后续预算弧释放
// 高级面行宽后上调本值（CSS 注同款裁决）。760px buddy 行 444px 富余
// （shield 49 / model 119.7 / effort 70.7，底线不绑定零视觉变化）。
// 真机前后对照 /tmp/arcp/before/main.png 与 /tmp/arcp/after/*.png。
// ★ 弧 Q 收尾（随迁注记）：语义档已由弧 Q 落地——slash/sideqa 双退役
// （data-narrow）释放 85px 后底线上调 3.25rem（shield）/3.75rem（effort），
// 下方首个 it 的值钉随之随迁；0.625rem 的饱和裁决史保留在本注（弧 M
// 「陈旧注释随迁」同款纪律）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { InputBox } from "../src/components/InputBox.js";
import { ShieldSelector } from "../src/components/ShieldSelector.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(unmount);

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

/** 工具行全套（shield + model + effort）挂载——类名接线在真宿主（InputBox）
 *  里验，与 composer-chips 的弧 G ② 定宽钉同拍。 */
const mountRow = (): HTMLElement =>
  mount(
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

describe("弧 P —— shield/effort 皮腔底线（类名接线 + 底线值；弧 Q 已上调语义档）", () => {
  it("CSSOM：.pop-shield / .pop-effort 挂 min-width 底线（弧 P 饱和值 0.625rem 已由弧 Q 上调语义档 3.25/3.75rem——slash/sideqa 退役释放 85px 后可容，裁决见 20-composer.css 弧 Q 注与 arcQ 套件）", () => {
    expect(decl(".composer-tools .pop-shield", "min-width")).toBe("3.25rem");
    expect(decl(".composer-tools .pop-effort", "min-width")).toBe("3.75rem");
  });

  it("CSSOM：既有收缩链共存原值不动——弧 L pop-model 6.75rem / 弧 O ws 26px+shrink 100 / 弧 N sideqa flex:none", () => {
    expect(decl(".composer-tools .pop-model", "min-width")).toBe("6.75rem");
    expect(decl(".composer-tools .ws-chip-wrap", "min-width")).toBe("26px");
    expect(decl(".composer-tools .ws-chip-wrap", "flex")).toBe("0 100 auto");
    expect(decl(".composer-tools .chip.sideqa", "flex")).toBe("none");
    // .pop 基座收缩语义不动（底线只抬高下限，shrink 通路保留）。
    expect(decl(".composer-tools .pop", "flex")).toBe("0 1 auto");
  });

  it("DOM：InputBox 工具行接线——ShieldSelector 的 .pop 挂 pop-shield、EffortSelector 挂 pop-effort（弧 G ② 的 chip.shield/chip.effort 与 sel 条件类不受影响）", () => {
    const c = mountRow();
    const shieldPop = c.querySelector(".composer-tools .pop.pop-shield")!;
    expect(shieldPop).not.toBeNull();
    // pop 内的收起 chip 保持弧 G ② 定宽落点类 + data-mode 语义钉。
    expect(shieldPop.querySelector(".chip.shield[data-mode]")).not.toBeNull();
    const effortPop = c.querySelector(".composer-tools .pop.pop-effort")!;
    expect(effortPop).not.toBeNull();
    expect(effortPop.querySelector(".chip.effort")).not.toBeNull();
    // model 的 pop-model 标记与两颗新标记在行内并存（三落点互不吞类）。
    expect(c.querySelectorAll(".composer-tools > .pop").length).toBe(3);
    expect(c.querySelector(".composer-tools .pop.pop-model")).not.toBeNull();
  });

  it("DOM：down 条件类保留——设置页/向导的向下弹 ShieldSelector 挂 pop pop-shield down（三类并存，弹向不受底线影响）", () => {
    const up = mount(<ShieldSelector value="workspace" onChange={vi.fn()} />);
    expect(up.firstElementChild?.className).toBe("pop pop-shield");
    unmount();
    const down = mount(<ShieldSelector value="workspace" onChange={vi.fn()} direction="down" />);
    expect(down.firstElementChild?.className).toBe("pop pop-shield down");
  });
});
