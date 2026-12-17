// @vitest-environment jsdom
// 弧 O —— 工作区 chip 皮腔底线（弧 N 审查裁定 P2）。修前证据 /tmp/arco/
// before/main.png（760px buddy 真机走查 + 探针）：.ws-chip-wrap 是收缩泄压
// 阀（flex: 0 100 auto + min-width: 0），760px 分屏宽的 buddy 面把 wrap 压到
// 0px、chip 压成 20px 空壳、图标 svg 被缩破固有宽到 0px——而该 chip 是
// buddy 面工作区切换唯一入口（ChatColumn ω99-307 #457：高级面有树顶切换
// 器、极简面有 SimpleComposer 同款，buddy 丢 IDE 面板后三面皆无入口），
// 0px 即入口整消失：无悬停面、title 兜底失效。修法 = 泄压阀挂 26px 皮腔
// 底线（.icobtn 同款图标钮足迹）：收缩到只剩 IconFolder 字形 + title 全
// 路径悬停；伴生两件——svg flex:none 钉死字形几何（min-width:auto 挡不住
// Chromium 把 svg 压破固有宽）、chip.work overflow:hidden 净裁切皮腔态画出
// 的 chevron（宽窗零视觉变化；.ws-menu 是 wrap 兄弟、锚 .composer-tools，
// 不受裁切）。压力不转嫁：.pop-model 6.75rem 底线不动（444px 行预算复核
// ——pop-model 既有收缩通路 + shield/effort .chip-label 省略号余量吸收）。
// 真机前后并列见 /tmp/arco/before/main.png 与 /tmp/arco/after/main.png。
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { WorkspaceChip } from "../src/components/WorkspaceChip.js";
import type { FileOpsClient } from "../src/file-ops.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(unmount);

/** 菜单不开 → recentWorkspaces 永不出线（useRecentWorkspaces 只在 OPEN 时
 *  取数），client 只需满足接口形状。 */
const stubClient = {} as FileOpsClient;

const mountChip = (): HTMLElement =>
  mount(
    <WorkspaceChip
      client={stubClient}
      root="/Users/u/work/proj-x"
      connected={true}
      onPick={vi.fn()}
      onOpenOther={vi.fn()}
      labelName="proj-x"
      labelPath="/Users/u/work/proj-x"
    />,
  );

describe("弧 O —— 工作区 chip 皮腔底线（26px：图标 + title 悬停，替代 0px 空腔）", () => {
  it("CSSOM：泄压阀挂皮腔底线——min-width 26px，shrink 100 语义不动（26px 之上照旧先吸收）", () => {
    expect(decl(".composer-tools .ws-chip-wrap", "min-width")).toBe("26px");
    expect(decl(".composer-tools .ws-chip-wrap", "flex")).toBe("0 100 auto");
  });

  it("CSSOM：图标独立 flex:none 节点 + 皮腔净裁切——字形几何钉死，chevron 不画出盖邻", () => {
    expect(decl(".ws-chip-wrap .chip.work svg", "flex")).toBe("none");
    expect(decl(".ws-chip-wrap .chip.work", "overflow")).toBe("hidden");
    // 弧 J 的 wrap→chip 收缩桥不动（chip 追随 wrap 收缩是皮腔的通路）。
    expect(decl(".ws-chip-wrap .chip.work", "max-width")).toBe("100%");
  });

  it("CSSOM：压力不转嫁 pop-model 底线链——6.75rem 可读底线原值不动", () => {
    expect(decl(".composer-tools .pop-model", "min-width")).toBe("6.75rem");
  });

  it("DOM：图标保留——IconFolder 是 button 直接子节点（.chip-label 之外，省略号吞不掉），皮腔态可悬停面在", () => {
    const c = mountChip();
    const chip = c.querySelector<HTMLButtonElement>(".ws-chip-wrap .chip.work")!;
    // 图标独立成节点：chip-label 的兄弟、先于标签（皮腔态它就是全部可见面）。
    const label = chip.querySelector(".chip-label")!;
    const icon = chip.querySelector("svg")!;
    expect(label.contains(icon)).toBe(false);
    expect(chip.firstElementChild).toBe(icon);
    expect(label.tagName).toBe("SPAN");
    // title 全路径悬停兜底（0px 空腔时失效的那条，皮腔态恢复可达）。
    expect(chip.title).toBe("/Users/u/work/proj-x");
    expect(chip.disabled).toBe(false);
  });
});
