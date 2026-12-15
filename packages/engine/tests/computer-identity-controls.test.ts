// 调研 143 #3（pi-computer-use 同形，收敛后剩余范围）—— controls 装配面的
// 身份置信度双阈值门：diff 投影的对齐置信度（中间带/下阈 → 自动回退全量
// 观察 + identity-low-confidence 标注）；动作面 ax: 稳定 ID 多候选歧义
// （唯一=直达；中间带=拒执行+回退全量表自判；下阈以下=拒执行防打错目标）。
// ★红线：child_process 全 mock（注入 ExecSeam 假件），绝无真实键鼠/截屏。
import { describe, expect, it } from "vitest";
import { createComputerTools } from "../src/computer/tools.js";
import type { ComputerControls } from "../src/computer/controls.js";
import type { ExecSeam, ExecResult } from "../src/computer/exec.js";

const HELPER = "/fake/wudao-click";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const obs = (o: {
  app?: string;
  window?: string;
  lines?: readonly string[];
  nodes?: number;
  sha?: string;
} = {}): string => [
  `WUDAO_OBSERVE app=${o.app ?? "Safari"}`,
  `WUDAO_WINDOW ${o.window ?? "备忘录"}`,
  ...(o.lines ?? ['[e1] AXWindow "备忘录"', '  [e2] AXButton "添加" @10,20', '  [e3] AXTextField "搜索" @30,40']),
  `WUDAO_END nodes=${o.nodes ?? 3} truncated=0 sha256=${o.sha ?? SHA_A}`,
].join("\n");

function seam(script: readonly string[] = []): ExecSeam & { calls: { file: string; args: string[] }[] } {
  const calls: { file: string; args: string[] }[] = [];
  let i = 0;
  const s: ExecSeam = async (file, args) => {
    calls.push({ file, args: [...args] });
    if (file === HELPER && args[0] === "observe") {
      const out = script[Math.min(i, script.length - 1)] ?? obs();
      i += 1;
      return { stdout: out, stderr: "", code: 0 } satisfies ExecResult;
    }
    return { stdout: "", stderr: "", code: 0 } satisfies ExecResult;
  };
  return Object.assign(s, { calls });
}

function makeTools(s: ExecSeam, controls?: ComputerControls) {
  let t = 0;
  const tools = createComputerTools({
    exec: s,
    platform: "darwin",
    env: { WUDAO_CLICK_HELPER: HELPER },
    helperExists: () => true,
    now: () => (t += 500),
    sleep: () => Promise.resolve(),
    ...(controls !== undefined ? { controls } : {}),
  });
  const find = (name: string) => tools.find((x) => x.name === name)!;
  return { find };
}

/** >8 个身份互异元素（触发置信门的最小规模）。 */
const buttons = (n: number, salt: string): readonly string[] =>
  Array.from({ length: n }, (_, i) => `  [e${i + 2}] AXButton "按钮${i}${salt}" @${i},${i}`);

describe("调研 143 #3 — diff 投影身份门（装配面）", () => {
  it("高置信：帧对齐全命中 → diff 投影照旧，无 identity 标注", async () => {
    const first = obs({ lines: ["[e1] AXWindow \"w\"", ...buttons(12, "a")], nodes: 13, sha: SHA_A });
    const second = obs({
      lines: ["[e1] AXWindow \"w\"", ...buttons(11, "a"), '  [e13] AXButton "新增" @99,99'],
      nodes: 13,
      sha: SHA_B,
    });
    const s = seam([first, second, second]);
    const controls: ComputerControls = { diff: { enabled: true }, identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r2 = await find("screen_observe").execute({});
    expect(r2.isError).toBeFalsy();
    expect(r2.content).toContain("变化"); // diff 投影
    expect(r2.content).not.toContain("identity-low-confidence");
  });

  it("中间带：7/12≈0.58 → 自动回退全量观察 + identity-low-confidence 标注（模型拿完整表自判）", async () => {
    const first = obs({ lines: ["[e1] AXWindow \"w\"", ...buttons(12, "a")], nodes: 13, sha: SHA_A });
    const second = obs({
      lines: ["[e1] AXWindow \"w\"", ...buttons(7, "a"), ...buttons(5, "b")],
      nodes: 13,
      sha: SHA_B,
    });
    const s = seam([first, second, second]);
    const controls: ComputerControls = { diff: { enabled: true }, identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r2 = await find("screen_observe").execute({});
    expect(r2.isError).toBeFalsy();
    expect(r2.content).toContain("可操作元素如下"); // 全量回执（非 diff）
    expect(r2.content).toContain("identity-low-confidence"); // reason 码标注
    expect(r2.content).toContain("按钮4b"); // 完整新表在场（模型自判的原料——b 盐段 0..4）
    // 回退后新表 ref 仍可用（lastObservation 整对覆写语义不动）：
    const click = await find("computer_click").execute({ ref: "e8" });
    expect(click.isError).toBeFalsy();
  });

  it("identity 缺席 → 143-2 语义：同样低命中仍出 diff（identity 门不激活）", async () => {
    const first = obs({ lines: ["[e1] AXWindow \"w\"", ...buttons(12, "a")], nodes: 13, sha: SHA_A });
    const second = obs({
      lines: ["[e1] AXWindow \"w\"", ...buttons(7, "a"), ...buttons(5, "b")],
      nodes: 13,
      sha: SHA_B,
    });
    const s = seam([first, second]);
    const controls: ComputerControls = { diff: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r2 = await find("screen_observe").execute({});
    expect(r2.content).toContain("变化"); // 无 identity 门 → diff 照出
    expect(r2.content).not.toContain("identity-low-confidence");
  });
});

describe("调研 143 #3 — 动作面稳定 ID 多候选门（装配面）", () => {
  /** 两个同 role 同 title 的按钮 → ax:AXButton:登录 撞名（2 候选=中间带）。 */
  const TWO_CANDIDATES = obs({
    lines: ['[e1] AXWindow "登录"', '  [e2] AXButton "登录" @10,20', '  [e3] AXButton "登录" @30,40'],
    sha: SHA_A,
  });
  const THREE_CANDIDATES = obs({
    lines: ['[e1] AXWindow "登录"', '  [e2] AXButton "登录" @10,20', '  [e3] AXButton "登录" @30,40', '  [e4] AXButton "登录" @50,60'],
    sha: SHA_A,
  });

  it("唯一候选（高置信）→ 直达执行（既有语义）", async () => {
    const s = seam([obs()]);
    const controls: ComputerControls = { identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "ax:AXButton:添加" });
    expect(r.isError).toBeFalsy();
    expect(s.calls.some((c) => c.file === HELPER && c.args[0] === "press")).toBe(true);
  });

  it("eN 编号（当次快照精确索引）→ 恒高置信，门零打扰", async () => {
    const s = seam([TWO_CANDIDATES]);
    const controls: ComputerControls = { identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "e2" });
    expect(r.isError).toBeFalsy();
    expect(s.calls.some((c) => c.file === HELPER && c.args[0] === "press")).toBe(true);
  });

  it("两候选（中间带 0.5）→ 拒执行 + 自动回退全量表（identity-low-confidence + 完整表自判指引），零派生", async () => {
    const s = seam([TWO_CANDIDATES]);
    const controls: ComputerControls = { identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "ax:AXButton:登录" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("identity-low-confidence");
    expect(r.content).toContain("[e2]"); // 完整表在场——模型自判选精确编号
    expect(r.content).toContain("[e3]");
    expect(r.content).toContain("0.5"); // 置信度值
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "press")).toHaveLength(0); // 未执行
  });

  it("三候选（下阈以下 1/3）→ 拒执行（防打错目标）——不给撞名表，指引重新观察换精确编号", async () => {
    const s = seam([THREE_CANDIDATES]);
    const controls: ComputerControls = { identityConfidence: { enabled: true } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "ax:AXButton:登录" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("identity-low-confidence");
    expect(r.content).toContain("screen_observe"); // 重观察出路
    expect(r.content).not.toContain("[e2]"); // 不发撞名表——下阈以下不给自判原料
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "press")).toHaveLength(0);
  });

  it("identity 缺席 → 撞名取首的既有语义（143-2 字节级不变根保证）", async () => {
    const s = seam([TWO_CANDIDATES]);
    const controls: ComputerControls = {};
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "ax:AXButton:登录" });
    expect(r.isError).toBeFalsy(); // 首个命中照点（既有行为）
    expect(s.calls.some((c) => c.file === HELPER && c.args[0] === "press")).toBe(true);
  });

  it("注入阈值 → 档位随阈值移动（阈值单点改动的可测性）：三候选 1/3 在高阈 0.3 下直达、缺省 0.9 下拒", async () => {
    const s = seam([THREE_CANDIDATES]);
    const controls: ComputerControls = { identityConfidence: { enabled: true, high: 0.3, low: 0.2 } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_click").execute({ ref: "ax:AXButton:登录" });
    expect(r.isError).toBeFalsy(); // 1/3≈0.33 ≥ 0.3 → 高置信直达
    expect(s.calls.some((c) => c.file === HELPER && c.args[0] === "press")).toBe(true);
    // 缺省阈下同一三候选是下阈以下（前测已钉拒）——同一输入、阈值动、档位动。
  });
});
