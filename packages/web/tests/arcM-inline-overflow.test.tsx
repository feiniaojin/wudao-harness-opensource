// @vitest-environment jsdom
// 弧 M —— 弧 L 审查留下的两处收边之 1：弧 L C（内联代码 nowrap 单盒）的
// 边缘回归——超列宽 token 兜底。
//   回归面（走查复现，/tmp/arcm/before/main.png + 探针）：nowrap 单盒遇到
//   超列宽 token（101 字符绝对路径，763px chip vs 359px 列）把 .chat 列撑出
//   横向滚动（列 overflow-x:auto 被动生效，scrollWidth 779 > clientWidth
//   359，chip 沿列右缘整段裁切；修前-nowrap 时代是盒内折行不出滚动）。
//   修（/tmp/arcm/after/main.png + 探针）：chip 收 display:inline-block +
//   max-width:100%（inline 盒不吃 max-width/overflow，原子化才挂得上兜底）
//   + overflow-x:auto chip 内自滚（.pre pre / .md-table 同款语言）——列
//   359==359 零溢出，chip scrollWidth 761 > clientWidth 325 内容经滚动可达。
//   真 WKWebView（macOS 12 地板引擎 605.1.15，wkprobe computed-style）同绿：
//   display=inline-block / max-width=100% / overflow-x=auto 全部生效。
//   所选形态=自滚（任务优先序首选；ellipsis+title 是无头不可验时才退的
//   备胎）——渲染面（markdown.tsx Inline 的 <code>）title 可挂而未挂，
//   全文经 chip 滚动可达，此处以 DOM 形钉下该决策。jsdom 不做布局，几何
//   证据在走查截图与探针，本套钉 decl 形 + DOM 形。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { Markdown, resetMarkdownCache } from "../src/markdown.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  resetMarkdownCache();
});
afterEach(unmount);

const LONG = "~/xdev/github/wudao-harness-project/wudao-harness/packages/web/tests/arc119-radius.test.ts";

describe("弧 M —— 内联代码超长 token 兜底（chip 自滚，列不横滚）", () => {
  it("CSSOM：chip 挂 inline-block + max-width 100% + overflow-x auto——三件缺一则兜底不生效（inline 不吃 max-width/overflow；无 max-width 则 overflow 不触发）", () => {
    expect(decl(".md code.inline", "display")).toBe("inline-block");
    expect(decl(".md code.inline", "max-width")).toBe("100%");
    expect(decl(".md code.inline", "overflow-x")).toBe("auto");
    // 弧 L C 主线不动：nowrap（token 不拆两行）+ 中性色。
    expect(decl(".md code.inline", "white-space")).toBe("nowrap");
    expect(decl(".md code.inline", "color")).toBe("var(--text-1)");
  });
  it("DOM 形：长 token 仍是一个完整 code 元素（DOM 不拆 token）；所选形态=自滚，title 可挂而未挂", () => {
    const c = mount(
      <Markdown source={`那条断言在 \`${LONG}\` 里，把 \`--radius-xl: 20px\` 写死了。`} />,
    );
    const codes = [...c.querySelectorAll(".md code.inline")];
    expect(codes).toHaveLength(2);
    expect(codes[0]?.textContent).toBe(LONG); // 超长 token 与短 chip 各一个完整 code
    expect(codes[0]?.getAttribute("title")).toBeNull(); // 自滚形态：全文经 chip 滚动可达，不走 title 悬停缝
    expect(codes[1]?.textContent).toBe("--radius-xl: 20px"); // 短 chip 同流内联不受累（弧 L C 钉的形）
  });
});
