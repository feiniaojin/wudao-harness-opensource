// 调研 143 #2（dsh-computer-use 同源四层的装配面）—— withComputerControls
// 包装器：渐进暴露门 + 读控租约 + 敏感目标一次性确认 + 观察 diff 投影，全部
// 经 ComputerToolOptions.controls 缝 opt-in；controls 缺席 → 十面字节级不变
// （既有 computer 家族回归的根保证）。★红线：child_process 全 mock（注入
// ExecSeam 假件），绝无真实键鼠/截屏/AX 读取。
import { describe, expect, it, vi } from "vitest";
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

/** 假 seam：observe 子命令按序回放脚本；其余（settext/press/hit/osascript）
 *  一律成功空输出（状态行/hit/验证行诚实缺席）。记录全部调用。 */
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

describe("调研 143 #2 — controls 缺席 = 字节级不变", () => {
  it("无 controls：观察/动作照旧（包装器零行为），租约/确认/diff 缝全不触发", async () => {
    const s = seam();
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({});
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("可操作元素如下"); // 全量回执原样
    const c = await find("computer_type").execute({ text: "hi" });
    expect(c.isError).toBeFalsy();
  });
});

describe("调研 143 #2 — 渐进暴露门（装配面）", () => {
  it("observe 相位：动作面首调触发授权问询，批准 → 本次即放行且一次成局", async () => {
    const s = seam();
    const requestActAccess = vi.fn(async () => true);
    const controls: ComputerControls = { exposure: { progressive: true, requestActAccess } };
    const { find } = makeTools(s, controls);
    const ok1 = await find("computer_type").execute({ text: "hi" });
    expect(ok1.isError).toBeFalsy(); // 首次动作触发 ask → 批准 → 放行
    expect(requestActAccess).toHaveBeenCalledTimes(1);
    const ok2 = await find("computer_click").execute({ x: 1, y: 1 });
    expect(ok2.isError).toBeFalsy(); // 相位已 act：不再问
    expect(requestActAccess).toHaveBeenCalledTimes(1);
  });

  it("requestActAccess 拒绝 → 动作面拒（授权指引），零派生", async () => {
    const s = seam();
    const controls: ComputerControls = { exposure: { progressive: true, requestActAccess: async () => false } };
    const { find } = makeTools(s, controls);
    const r = await find("computer_type").execute({ text: "hi" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("授权");
    expect(s.calls).toHaveLength(0);
  });

  it("渐进暴露但无授权缝 → 动作面 fail-closed 拒；读面不受影响", async () => {
    const s = seam();
    const controls: ComputerControls = { exposure: { progressive: true } };
    const { find } = makeTools(s, controls);
    const observe = await find("screen_observe").execute({});
    expect(observe.isError).toBeFalsy(); // observe 相位读面照常
    const r = await find("computer_type").execute({ text: "hi" });
    expect(r.isError).toBe(true);
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "settext")).toHaveLength(0);
  });
});

describe("调研 143 #2 — 读控租约（装配面）", () => {
  it("未授权：observe 指定 app 无租约且无 request 缝 → 拒，helper 零调用（读都不读）", async () => {
    const s = seam();
    const controls: ComputerControls = { leases: {} };
    const { find } = makeTools(s, controls);
    const r = await find("screen_observe").execute({ app: "Safari" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("租约");
    expect(s.calls).toHaveLength(0);
  });

  it("request 缝批准 → observe 放行；同会话同 app 二次观察零再问（read=会话域）", async () => {
    const s = seam();
    const request = vi.fn(async (_req: { readonly scope: "read" | "control"; readonly app: string; readonly laneId: string; readonly reason: string }) => "approved" as const);
    const identity = { laneId: "main", sessionId: "s1", turn: 1 };
    const controls: ComputerControls = { identity: () => identity, leases: { request } };
    const { find } = makeTools(s, controls);
    const r1 = await find("screen_observe").execute({ app: "Safari" });
    expect(r1.isError).toBeFalsy();
    expect(request).toHaveBeenCalledTimes(1);
    const r2 = await find("screen_observe").execute({ app: "Safari" });
    expect(r2.isError).toBeFalsy();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("未授权车道：identity 换车道后 control 面失效（observe 的 read 会话域不受牵连）", async () => {
    const s = seam();
    const request = vi.fn(async (_req: { readonly scope: "read" | "control"; readonly app: string; readonly laneId: string; readonly reason: string }) => "approved" as const);
    let identity = { laneId: "lane-a", sessionId: "s1", turn: 1 };
    const controls: ComputerControls = { identity: () => identity, leases: { request } };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({ app: "Safari" }); // read 批准（会话域）
    const type = await find("computer_type").execute({ text: "hi" }); // control：批一次（"" 前台通配）
    expect(type.isError).toBeFalsy();
    const n = request.mock.calls.length;
    identity = { laneId: "lane-b", sessionId: "s1", turn: 1 }; // 换车道
    const observe = await find("screen_observe").execute({ app: "Safari" });
    expect(observe.isError).toBeFalsy(); // read 仍会话域有效
    const typeB = await find("computer_type").execute({ text: "hi" });
    expect(typeB.isError).toBeFalsy(); // 但要重新问（车道维失效 → ask → 批准）
    expect(request.mock.calls.length).toBe(n + 1);
  });

  it("request 缝拒绝 → 会话域终局：同 app 同 scope 再试直接拒（不重复打扰）", async () => {
    const s = seam();
    const request = vi.fn(async () => "rejected" as const);
    const controls: ComputerControls = { identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }), leases: { request } };
    const { find } = makeTools(s, controls);
    const r1 = await find("screen_observe").execute({ app: "Safari" });
    expect(r1.isError).toBe(true);
    const r2 = await find("screen_observe").execute({ app: "Safari" });
    expect(r2.isError).toBe(true);
    expect(r2.content).toContain("不再");
    expect(request).toHaveBeenCalledTimes(1); // 拒绝后零重复问
  });

  it("前台 observe（无 app 参数）：读后按 table.app 核租约，未授权 → 内容零发射", async () => {
    const s = seam();
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { grants: [{ app: "Notes", read: true }] }, // Safari 未授权且无 request 缝
    };
    const { find } = makeTools(s, controls);
    const r = await find("screen_observe").execute({});
    expect(r.isError).toBe(true);
    expect(r.content).toContain("租约");
    expect(r.content).not.toContain("AXButton"); // 元素表零入上下文
  });

  it("空串 app（前台旁路拼写）被工具自身校验 typed 拒——零派生，租约层无须兜底", async () => {
    const s = seam();
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { grants: [{ app: "Notes", read: true }] },
    };
    const { find } = makeTools(s, controls);
    const r = await find("screen_observe").execute({ app: "" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("non-empty"); // sanitizeAppName 的 typed 拒
    expect(s.calls).toHaveLength(0); // 零派生——观察从未发生
  });
});

describe("调研 143 #2 — 敏感目标一次性确认（装配面）", () => {
  const SECURE_OBS = obs({ lines: ['[e1] AXWindow "登录"', '  [e2] AXButton "登录" @1,1', '  [e3] AXSecureTextField "密码" @2,2'], sha: SHA_A });

  it("敏感 ref 目标：确认缝批准 → 执行；同参数重放 → 再确认（令牌单次有效）", async () => {
    const s = seam([SECURE_OBS, SECURE_OBS]);
    const request = vi.fn(async (_req: { readonly tool: string; readonly target: string; readonly reason: string }) => "approved" as const);
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { allowAllApps: true },
      confirmations: { request },
    };
    const { find } = makeTools(s, controls);
    const seed = await find("screen_observe").execute({});
    expect(seed.isError).toBeFalsy();
    const r1 = await find("computer_type").execute({ ref: "e3", text: "hunter2" });
    expect(r1.isError).toBeFalsy();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0]![0].target).toContain("密码");
    const r2 = await find("computer_type").execute({ ref: "e3", text: "hunter2" });
    expect(r2.isError).toBeFalsy(); // 重放必须再问（单次令牌不续命）
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("确认缝拒绝 → 拒绝执行，settext 零派生", async () => {
    const s = seam([SECURE_OBS]);
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { allowAllApps: true },
      confirmations: { request: async () => "rejected" as const },
    };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_type").execute({ ref: "e3", text: "hunter2" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("确认");
    expect(s.calls.filter((c) => c.args[0] === "settext")).toHaveLength(0);
  });

  it("确认缝缺席（approval never 等价物）→ fail-closed 拒并可操作指引", async () => {
    const s = seam([SECURE_OBS]);
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { allowAllApps: true },
    };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_type").execute({ ref: "e3", text: "hunter2" });
    expect(r.isError).toBe(true);
    expect(s.calls.filter((c) => c.args[0] === "settext")).toHaveLength(0);
  });

  it("非敏感目标零确认打扰（普通输入框直执行）", async () => {
    const s = seam();
    const request = vi.fn(async (_req: { readonly tool: string; readonly target: string; readonly reason: string }) => "approved" as const);
    const controls: ComputerControls = {
      identity: () => ({ laneId: "main", sessionId: "s1", turn: 1 }),
      leases: { allowAllApps: true },
      confirmations: { request },
    };
    const { find } = makeTools(s, controls);
    await find("screen_observe").execute({});
    const r = await find("computer_type").execute({ ref: "e3", text: "hello" });
    expect(r.isError).toBeFalsy();
    expect(request).not.toHaveBeenCalled();
  });
});

describe("调研 143 #2 — 观察 diff 投影（装配面）", () => {
  it("连续 observe：第二次同窗变化 → 回执=diff 投影（不再含全量表头）；新表 ref 仍可用", async () => {
    const first = obs({ sha: SHA_A });
    const second = obs({
      lines: ['[e1] AXWindow "备忘录"', '  [e2] AXButton "添加" @10,20 value="1"', '  [e3] AXTextField "搜索" @30,40', '  [e4] AXButton "发送" @50,60'],
      sha: SHA_B,
    });
    const s = seam([first, second, second]);
    const controls: ComputerControls = { diff: { enabled: true } };
    const { find } = makeTools(s, controls);
    const r1 = await find("screen_observe").execute({});
    expect(r1.isError).toBeFalsy();
    expect(r1.content).toContain("可操作元素如下"); // 首次全量
    const r2 = await find("screen_observe").execute({});
    expect(r2.isError).toBeFalsy();
    expect(r2.content).toContain("变化"); // diff 投影头
    expect(r2.content).toContain("+ [e4]");
    expect(r2.content).toContain("~ [e2]");
    expect(r2.content).not.toContain("可操作元素如下"); // 非全量
    // 新表 ref 在 diff 投影后仍有效（lastObservation 已整对覆写为新全量表）：
    const click = await find("computer_click").execute({ ref: "e4" });
    expect(click.isError).toBeFalsy();
    expect(s.calls.some((c) => c.file === HELPER && c.args[0] === "press")).toBe(true);
  });

  it("diff 缺席（默认）→ 二次观察仍全量回执（字节级不变根保证）", async () => {
    const s = seam();
    const { find } = makeTools(s);
    await find("screen_observe").execute({});
    const r2 = await find("screen_observe").execute({});
    expect(r2.content).toContain("可操作元素如下");
  });
});
