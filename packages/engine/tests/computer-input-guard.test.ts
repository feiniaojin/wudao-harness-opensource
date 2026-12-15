// 调研 143 #4（Reasonix-computer-use `input_guard.py::reserve_text_input` 同形）
// —— 跨进程防重放打字熔断：文件锁 + 签名登记（app/窗口/状态哈希/目标/文本
// 哈希），TTL 窗口内同签名=重放 → 熔断报冲突；guard 基建故障 → fail-open 不
// 阻合法输入。装配面用「两个工具集实例=两个进程/车道」模拟跨进程（同一
// registryPath）。★红线：child_process 全 mock。
import { describe, expect, it, afterEach } from "vitest";
import { mkdtempSync, rmSync, utimesSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ComputerInputGuard, INPUT_GUARD_TTL_MS, typingSignature } from "../src/computer/input-guard.js";
import { createComputerTools } from "../src/computer/tools.js";
import type { ComputerControls } from "../src/computer/controls.js";
import type { ExecSeam, ExecResult } from "../src/computer/exec.js";

const HELPER = "/fake/wudao-click";
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const obs = (o: { sha?: string; lines?: readonly string[] } = {}): string => [
  "WUDAO_OBSERVE app=Notes",
  "WUDAO_WINDOW 备忘录",
  ...(o.lines ?? ['[e1] AXWindow "备忘录"', '  [e2] AXTextField "内容" @30,40']),
  `WUDAO_END nodes=2 truncated=0 sha256=${o.sha ?? SHA_A}`,
].join("\n");

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});
const tmpDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), "input-guard-"));
  dirs.push(d);
  return d;
};

/** 假 seam：observe 按序回放；settext/press/其余成功空输出。 */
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

function makeTypeTool(s: ExecSeam, controls?: ComputerControls) {
  const tools = createComputerTools({
    exec: s,
    platform: "darwin",
    env: { WUDAO_CLICK_HELPER: HELPER },
    helperExists: () => true,
    ...(controls !== undefined ? { controls } : {}),
  });
  return tools.find((t) => t.name === "computer_type")!;
}

/** 装配位惯例：ref 路径先造一次用户观察（observeState 落 e2）。 */
async function armedTypeTool(s: ExecSeam, controls?: ComputerControls) {
  const tools = createComputerTools({
    exec: s,
    platform: "darwin",
    env: { WUDAO_CLICK_HELPER: HELPER },
    helperExists: () => true,
    ...(controls !== undefined ? { controls } : {}),
  });
  const observe = tools.find((t) => t.name === "screen_observe")!;
  const type = tools.find((t) => t.name === "computer_type")!;
  const observed = await observe.execute({});
  expect(observed.isError).toBeFalsy();
  return type;
}

describe("调研 143 #4 — typingSignature（纯层）", () => {
  it("签名随目标/文本/状态/窗口任一变化而不同；大小写不敏感（app/窗口）；文本只进哈希不进明文", () => {
    const base = { app: "Notes", window: "备忘录", stateHash: SHA_A, target: "e2", text: "你好世界" };
    const same = typingSignature(base);
    expect(typingSignature({ ...base, app: "notes", window: "備忘錄" })).not.toBe(same); // 窗口不同字=不同
    expect(typingSignature({ ...base, app: "NOTES" })).toBe(same); // app 大小写不敏感
    expect(typingSignature({ ...base, text: "另一段" })).not.toBe(same);
    expect(typingSignature({ ...base, stateHash: SHA_B })).not.toBe(same);
    expect(typingSignature({ ...base, target: "e3" })).not.toBe(same);
    expect(typingSignature({ ...base, window: " 备忘录 " })).toBe(same); // 窗口 trim 后比
  });
});

describe("调研 143 #4 — ComputerInputGuard.reserve（跨进程文件锁登记）", () => {
  it("空登记 → true；TTL 内同签名 → false（重放）；换文本/过期 → true", async () => {
    const dir = tmpDir();
    const registry = join(dir, "input-guard.json");
    let t = 1_000_000;
    const guard = new ComputerInputGuard({ registryPath: registry, now: () => t, waitMs: () => Promise.resolve() });
    const sig = { app: "Notes", window: "备忘录", stateHash: SHA_A, target: "e2", text: "你好" };
    expect(await guard.reserve(sig)).toBe(true);
    expect(await guard.reserve(sig)).toBe(false); // 重放
    expect(await guard.reserve({ ...sig, text: "别的" })).toBe(true);
    t += INPUT_GUARD_TTL_MS + 1;
    expect(await guard.reserve(sig)).toBe(true); // 过期窗口外
  });

  it("新实例（=另一进程）读同一 registry：先留后撞——跨进程面成立", async () => {
    const dir = tmpDir();
    const registry = join(dir, "input-guard.json");
    const sig = { app: "Notes", window: "备忘录", stateHash: SHA_A, target: "e2", text: "跨进程" };
    const a = new ComputerInputGuard({ registryPath: registry, now: () => 5_000_000, waitMs: () => Promise.resolve() });
    expect(await a.reserve(sig)).toBe(true);
    const b = new ComputerInputGuard({ registryPath: registry, now: () => 5_000_001, waitMs: () => Promise.resolve() });
    expect(await b.reserve(sig)).toBe(false); // 另一进程同目标序列 → 熔断信号
  });

  it("登记文件损坏 → 视为空（true 不误伤）；目录当 registry → undefined（fail-open）", async () => {
    const dir = tmpDir();
    const corrupt = join(dir, "corrupt.json");
    writeFileSync(corrupt, "{not json", "utf8");
    const g1 = new ComputerInputGuard({ registryPath: corrupt, now: () => 1, waitMs: () => Promise.resolve() });
    expect(await g1.reserve({ app: "a", window: "b", stateHash: "", target: "", text: "x" })).toBe(true);
    const asDir = join(dir, "as-dir");
    mkdirSync(asDir);
    const g2 = new ComputerInputGuard({ registryPath: asDir, now: () => 1, waitMs: () => Promise.resolve() });
    expect(await g2.reserve({ app: "a", window: "b", stateHash: "", target: "", text: "x" })).toBeUndefined();
  });

  it("陈旧锁（>30s）被破；新鲜锁被持有 → 锁超时后 undefined（fail-open）", async () => {
    const dir = tmpDir();
    const registry = join(dir, "input-guard.json");
    const lock = `${registry}.lock`;
    writeFileSync(lock, "123", "utf8");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const g = new ComputerInputGuard({ registryPath: registry, now: () => 1, waitMs: () => Promise.resolve(), lockTimeoutMs: 50 });
    expect(await g.reserve({ app: "a", window: "b", stateHash: "", target: "", text: "x" })).toBe(true); // 破陈旧锁
    writeFileSync(lock, "456", "utf8"); // 新鲜锁=另一进程持锁中
    const g2 = new ComputerInputGuard({ registryPath: registry, now: () => 2, waitMs: () => Promise.resolve(), lockTimeoutMs: 30 });
    expect(await g2.reserve({ app: "a", window: "b", stateHash: "", target: "", text: "y" })).toBeUndefined();
  });
});

describe("调研 143 #4 — 装配面：跨进程同目标打字熔断", () => {
  it("车道 A 打入 e2 后，车道 B（另一工具集实例、同一 registry）同目标同文本 → 熔断报冲突", async () => {
    const dir = tmpDir();
    const registry = join(dir, "input-guard.json");
    const controls = (): ComputerControls => ({ inputGuard: { registryPath: registry } });
    const sa = seam();
    const sb = seam();
    const laneA = await armedTypeTool(sa, controls());
    const laneB = await armedTypeTool(sb, controls());
    const first = await laneA.execute({ text: "你好", ref: "e2" });
    expect(first.isError).toBeFalsy(); // 车道 A 首打放行
    const conflict = await laneB.execute({ text: "你好", ref: "e2" });
    expect(conflict.isError).toBe(true);
    expect(conflict.content).toContain("并发");
    expect(conflict.content).toContain("同一目标");
    expect(conflict.content).toContain("熔断");
    expect(sb.calls.filter((c) => c.file === HELPER && c.args[0] === "settext")).toHaveLength(0); // 检测即停：B 零注入
  });

  it("同车道合法重试不误伤：换文本 → 放行；重观察换状态哈希后同文本 → 非重放", async () => {
    const dir = tmpDir();
    const registry = join(dir, "input-guard.json");
    const s = seam();
    const tools = createComputerTools({
      exec: s,
      platform: "darwin",
      env: { WUDAO_CLICK_HELPER: HELPER },
      helperExists: () => true,
      controls: { inputGuard: { registryPath: registry } },
    });
    const observe = tools.find((t) => t.name === "screen_observe")!;
    const type = tools.find((t) => t.name === "computer_type")!;
    expect((await observe.execute({})).isError).toBeFalsy();
    expect((await type.execute({ text: "第一次", ref: "e2" })).isError).toBeFalsy();
    expect((await type.execute({ text: "第二次", ref: "e2" })).isError).toBeFalsy(); // 换文本
    expect((await type.execute({ text: "第一次", ref: "e2" })).isError).toBe(true); // 同态同文本=近期重放（Reasonix 纪律）
    // 重观察（新状态哈希）后同文本 → 不算重放
    const s2 = seam([obs({ sha: SHA_B })]);
    const tools2 = createComputerTools({
      exec: s2,
      platform: "darwin",
      env: { WUDAO_CLICK_HELPER: HELPER },
      helperExists: () => true,
      controls: { inputGuard: { registryPath: registry } },
    });
    await tools2.find((t) => t.name === "screen_observe")!.execute({}); // 状态换到 SHA_B
    expect((await tools2.find((t) => t.name === "computer_type")!.execute({ text: "第一次", ref: "e2" })).isError).toBeFalsy(); // 状态已变：新输入
  });

  it("guard 基建故障 → fail-open：输入照常完成，回执附护栏缺席注记", async () => {
    const asDir = mkdtempSync(join(tmpdir(), "ig-ro-"));
    dirs.push(asDir);
    const nested = join(asDir, "as-dir");
    mkdirSync(nested); // registryPath 指向目录 → 写不进 → fail-open
    const s = seam();
    const type = await armedTypeTool(s, { inputGuard: { registryPath: nested } });
    const r = await type.execute({ text: "fail-open", ref: "e2" });
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("fail-open");
  });

  it("controls 缺席 → 零护栏零字节变化（既有纪律）", async () => {
    const s = seam();
    const type = await armedTypeTool(s, undefined);
    const r = await type.execute({ text: "照常", ref: "e2" });
    expect(r.isError).toBeFalsy();
    expect(r.content).not.toContain("fail-open");
    expect(r.content).not.toContain("熔断");
  });
});
