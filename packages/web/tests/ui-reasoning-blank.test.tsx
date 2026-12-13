// @vitest-environment jsdom
// 会话流四修 Task 2 — web 渲染门（spec §1）：空白 reasoning（含存量 " " 脏
// 数据）不渲染、不进 thinking 相位、不撑起空工具流面板。三处 trim 门：
// ReasoningBlock 组件体首行 early return null / turnPhaseOf 的 thinking 行 /
// LiveArea 的 hasContent 面板判定。本门与 Task 1（provider 写侧归一）独立，
// 兼治已落库的空白条目。DOM harness 范式抄 provider-draft-probe.test.tsx。
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LiveArea, ReasoningBlock } from "../src/components/LiveArea.js";
import { turnPhaseOf } from "../src/components/SimpleTurnStatus.js";
import { HistoryItem } from "../src/components/HistoryList.js";
import type { LiveBusyTool, LiveState } from "../src/protocol.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(el));
  return container;
};
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

const live = (reasoning: string, answer = ""): LiveState => ({ reasoning, answer, busyTools: [] });

describe("web 渲染门 — 空白 reasoning 不渲染（spec §1）", () => {
  it("ReasoningBlock：空白 text（空串/纯空格/纯换行空白）渲染 null", () => {
    for (const text of ["", " ", "\n\t  \n"]) {
      const c = mount(<ReasoningBlock text={text} />);
      expect(c.querySelector("details.reasoning"), `text=${JSON.stringify(text)}`).toBeNull();
    }
  });

  it("ReasoningBlock：非空白 text 照常渲染（门不过度裁剪）", () => {
    const c = mount(<ReasoningBlock text=" 先有真内容 " />);
    expect(c.querySelector("details.reasoning")).not.toBeNull();
    expect(c.textContent).toContain("先有真内容");
  });

  it("turnPhaseOf：空白 reasoning 归 working，不进 thinking", () => {
    expect(turnPhaseOf(live(" "))).toBe("working");
    expect(turnPhaseOf(live("\n"))).toBe("working");
    expect(turnPhaseOf(live(" 真思考 "))).toBe("thinking");
    // answer 优先级不受门影响：空白 reasoning + 有答案 → answering。
    expect(turnPhaseOf(live(" ", "答案"))).toBe("answering");
  });

  it("历史治愈：存量 \" \" reasoning 的 assistant 条目渲染无 .reasoning 块", () => {
    const c = mount(<HistoryItem entry={{ kind: "assistant", text: "答案正文", reasoning: " " }} />);
    expect(c.querySelector(".reasoning")).toBeNull();
    expect(c.textContent).toContain("答案正文");
    // 对照：真思考内容仍渲染。
    const c2 = mount(<HistoryItem entry={{ kind: "assistant", text: "答案正文", reasoning: "真思考" }} />);
    expect(c2.querySelector(".reasoning")).not.toBeNull();
  });

  it("空白→内容过渡：同一挂载先 \" \" 再真内容重渲染不炸且渲染出块（Rules-of-Hooks 钉）", () => {
    // 评审 C1 的回归钉：流式 reasoning 只增不减，首 delta 为空白（本弧要治的
    // provider 行为）时挂载点 trim 门保证 blank 永不挂载——本钉从组件面锁同一
    // 不变量：即便某个未来调用点绕过挂载门直接以 " " 挂载，随后真内容重渲染
    // 也不得抛 "Rendered more hooks than during the previous render"。
    const container = document.createElement("div");
    document.body.appendChild(container);
    const r = createRoot(container);
    act(() => r.render(<ReasoningBlock text=" " streaming={true} />));
    act(() => r.render(<ReasoningBlock text=" 真思考来了 " streaming={true} />));
    expect(container.querySelector("details.reasoning")).not.toBeNull();
    expect(container.textContent).toContain("真思考来了");
    act(() => r.unmount());
    document.body.removeChild(container);
  });

  it("LiveArea：纯空白 reasoning 不撑起空「工具流」面板", () => {
    const c = mount(<LiveArea live={live(" ")} history={[]} />);
    expect(c.querySelector(".panel")).toBeNull();
    // 有工具在飞时面板照常在场，且其内不出现空 reasoning 块。
    const busyTool: LiveBusyTool = { name: "read_file", summary: "a.ts" };
    const c2 = mount(
      <LiveArea live={{ reasoning: " ", answer: "", busyTools: [busyTool] }} history={[]} />,
    );
    expect(c2.querySelector(".panel")).not.toBeNull();
    expect(c2.querySelector(".reasoning")).toBeNull();
  });
});
