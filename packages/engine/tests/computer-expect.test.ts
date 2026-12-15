// 调研 143 #4（Reasonix-computer-use SKILL「验证（expect）」同形）—— 动作后
// 可选 expect 断言（期望目标状态变化：text_present/text_absent/contains）+
// 防循环熔断（连续 N 次 expect 失败或观察无变化 → 「疑似无进展循环已熔断」
// 带最后观察摘要）。settle 判「停」、expect 判「成」——互补不重叠。★红线：
// child_process 全 mock。
import { describe, expect, it } from "vitest";
import { createComputerTools } from "../src/computer/tools.js";
import type { ComputerControls } from "../src/computer/controls.js";
import { parseExpectArg, verifyExpectation, EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES, type ComputerExpectInput } from "../src/computer/expect.js";
import type { ExecSeam, ExecResult, ObserveTable } from "../src/computer/exec.js";

const HELPER = "/fake/wudao-click";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const obs = (o: { sha?: string; lines?: readonly string[]; window?: string } = {}): string => [
  "WUDAO_OBSERVE app=Notes",
  `WUDAO_WINDOW ${o.window ?? "备忘录"}`,
  ...(o.lines ?? ['[e1] AXWindow "备忘录"', '  [e2] AXTextField "内容" @30,40']),
  `WUDAO_END nodes=2 truncated=0 sha256=${o.sha ?? SHA_A}`,
].join("\n");

/** 假 seam：observe 按序回放（超界钳末条）；其余成功空输出。 */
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
  const tools = createComputerTools({
    exec: s,
    platform: "darwin",
    env: { WUDAO_CLICK_HELPER: HELPER },
    helperExists: () => true,
    ...(controls !== undefined ? { controls } : {}),
  });
  return {
    observe: tools.find((t) => t.name === "screen_observe")!,
    type: tools.find((t) => t.name === "computer_type")!,
    click: tools.find((t) => t.name === "computer_click")!,
  };
}

const table = (sha: string, lines: readonly string[]): ObserveTable => ({
  app: "Notes",
  window: "备忘录",
  elementLines: [...lines],
  nodes: lines.length,
  truncated: false,
  sha256: sha,
});

describe("调研 143 #4 — parseExpectArg（typed 校验）", () => {
  it("合法形：字符串/数组/contains；非法形拒", () => {
    expect(parseExpectArg({ text_present: "已完成" }).ok).toBe(true);
    expect(parseExpectArg({ text_present: ["a", "b"], text_absent: "加载中", contains: true }).ok).toBe(true);
    expect(parseExpectArg({}).ok).toBe(false); // 至少一个断言
    expect(parseExpectArg({ text_present: 3 }).ok).toBe(false);
    expect(parseExpectArg({ contains: true }).ok).toBe(false); // 光 contains 无断言
    expect(parseExpectArg({ nope: "x" }).ok).toBe(false); // 未知键
    expect(parseExpectArg("yes").ok).toBe(false);
  });
});

describe("调研 143 #4 — verifyExpectation（纯层）", () => {
  const t = table(SHA_A, [
    '[e1] AXWindow "备忘录"',
    '  [e2] AXTextField "内容" @30,40 value="你好世界"',
    '  [e3] AXButton "已完成" @10,20',
  ]);
  it("text_present：缺省=元素标题/值等值匹配；contains=true=子串宽容", () => {
    expect(verifyExpectation({ text_present: "你好世界" }, t).ok).toBe(true); // 值等值
    expect(verifyExpectation({ text_present: "已完成" }, t).ok).toBe(true); // 标题等值
    expect(verifyExpectation({ text_present: "你好" }, t).ok).toBe(false); // 缺省不做子串
    expect(verifyExpectation({ text_present: "你好", contains: true }, t).ok).toBe(true); // 子串
    expect(verifyExpectation({ text_present: ["你好世界", "已完成"] }, t).ok).toBe(true); // 全到场
    expect(verifyExpectation({ text_present: ["你好世界", "不存在"] }, t).ok).toBe(false);
  });
  it("text_absent：全部不在场才通过；窗口标题也在语料面", () => {
    expect(verifyExpectation({ text_absent: "加载中" }, t).ok).toBe(true);
    expect(verifyExpectation({ text_absent: "备忘录" }, t).ok).toBe(false); // 窗口标题在场
    expect(verifyExpectation({ text_present: "你好世界", text_absent: "加载中" }, t).ok).toBe(true);
    expect(verifyExpectation({ text_present: "你好世界", text_absent: "已完成" }, t).ok).toBe(false);
  });
  it("失败回执带缺口明细（缺什么/多了什么）", () => {
    const r = verifyExpectation({ text_present: "已完成", text_absent: "加载中" }, table(SHA_A, ['[e1] AXWindow "加载中"']));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toContain("已完成");
      expect(r.reason).toContain("加载中");
    }
  });
});

describe("调研 143 #4 — 装配面：expect 验证 + 防循环熔断", () => {
  it("schema 门控：expect.enabled 才给动作面挂 expect 参数（缺省字节零变化）", () => {
    const off = makeTools(seam());
    expect((off.type.parameters.properties ?? {})["expect"]).toBeUndefined();
    const on = makeTools(seam(), { expect: { enabled: true } });
    expect((on.type.parameters.properties ?? {})["expect"]).toBeDefined();
    expect((on.observe.parameters.properties ?? {})["expect"]).toBeUndefined(); // 读面不挂
  });

  it("expect 成功：动作后采样验证通过 → 回执附验证注记", async () => {
    // 序列：用户 observe（前态）→ 动作后 settle/expect 采样（后态带 value）
    const s = seam([
      obs({ lines: ['[e1] AXWindow "备忘录"', '  [e2] AXTextField "内容" @30,40'] }),
      obs({ sha: SHA_B, lines: ['[e1] AXWindow "备忘录"', '  [e2] AXTextField "内容" @30,40 value="你好世界"'] }),
    ]);
    const { observe, type } = makeTools(s, { expect: { enabled: true } });
    await observe.execute({});
    const r = await type.execute({ text: "你好世界", ref: "e2", expect: { text_present: "你好世界" } });
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("expect");
    expect(r.content).toContain("已验证");
  });

  it("expect 失败：动作成功但断言未满足 → isError 带缺口与出路；不带 expect 的动作零打扰", async () => {
    const s = seam([
      obs(),
      obs({ sha: SHA_B, lines: ['[e1] AXWindow "备忘录"', '  [e2] AXTextField "内容" @30,40'] }),
    ]);
    const { observe, type } = makeTools(s, { expect: { enabled: true } });
    await observe.execute({});
    const fail = await type.execute({ text: "你好世界", ref: "e2", expect: { text_present: "你好世界" } });
    expect(fail.isError).toBe(true);
    expect(fail.content).toContain("expect 验证失败");
    expect(fail.content).toContain("重新观察");
    const plain = await type.execute({ text: "再打一段", ref: "e2" }); // 无 expect
    expect(plain.isError).toBeFalsy();
    expect(plain.content).not.toContain("expect");
  });

  it(`连续 ${EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES} 次 expect 失败 → 熔断：报「疑似无进展循环已熔断」带最后观察摘要`, async () => {
    // 三次动作的后态都无期望文本且无变化（同 sha=观察无变化也计入）
    const s = seam([obs(), obs()]);
    const { observe, click } = makeTools(s, { expect: { enabled: true } });
    await observe.execute({});
    let last: Awaited<ReturnType<typeof click.execute>> | undefined;
    for (let i = 0; i < EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES; i += 1) {
      last = await click.execute({ ref: "e2", expect: { text_present: "已完成" } });
      expect(last.isError).toBe(true);
    }
    expect(last!.content).toContain("疑似无进展循环已熔断");
    expect(last!.content).toContain("最后观察"); // 摘要在场
    expect(last!.content).toContain("Notes"); // 摘要内容：app/窗口
    // 熔断后：换一条会成功的 expect → 解除（streak 重置）
    const after = obs({ sha: SHA_B, lines: ['[e1] AXWindow "备忘录"', '  [e3] AXButton "已完成" @10,20'] });
    const s2 = seam([after, after]);
    const t2 = makeTools(s2, { expect: { enabled: true } });
    await t2.observe.execute({});
    const recovered = await t2.click.execute({ ref: "e3", expect: { text_present: "已完成" } });
    expect(recovered.isError).toBeFalsy();
  });

  it("expect 参数 typed 校验失败 → 拒且零副作用", async () => {
    const s = seam([obs(), obs()]);
    const { observe, type } = makeTools(s, { expect: { enabled: true } });
    await observe.execute({});
    const r = await type.execute({ text: "hi", ref: "e2", expect: { text_present: 3 } });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("expect");
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "settext")).toHaveLength(0);
  });

  it("expect.enabled 缺席 → 动作面带 expect 参数也不验证（opt-in 纪律）", async () => {
    const s = seam([obs(), obs()]);
    const { observe, type } = makeTools(s);
    await observe.execute({});
    const r = await type.execute({ text: "hi", ref: "e2", expect: { text_present: "whatever" } });
    expect(r.isError).toBeFalsy(); // 未知参数被底层忽略，动作照常
  });
});
