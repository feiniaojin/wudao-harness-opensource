// 调研 143 #3（pi-computer-use output.ts 的 ref+offset 可续读面，收敛后剩余
// 范围之二）—— screen_observe 的 offset/limit 分页续读：形状对齐 read_file
//（1 起行号 offset / 行数 limit / 越界 typed 拒 / 截断尾注「续读 offset=N」）；
// 续读=纯读最近一次观察（零 helper 调用）——分页与全量等价的根：页来自同一
// 帧。超页预算自动分页提示。★红线：child_process 全 mock。
import { describe, expect, it } from "vitest";
import { parseObserveOutput, OBSERVE_PAGE_MAX_LINES, type ObserveTable } from "../src/computer/exec.js";
import { observeElementWindow } from "../src/computer/observe-tools.js";
import { createComputerTools } from "../src/computer/tools.js";
import type { ExecSeam, ExecResult } from "../src/computer/exec.js";

const HELPER = "/fake/wudao-click";
const SHA_A = "a".repeat(64);

const obsText = (lines: readonly string[], o: { sha?: string; truncated?: boolean; nodes?: number } = {}): string => [
  "WUDAO_OBSERVE app=Safari",
  "WUDAO_WINDOW 备忘录",
  ...lines,
  `WUDAO_END nodes=${o.nodes ?? Math.max(1, lines.length)} truncated=${o.truncated ? 1 : 0} sha256=${o.sha ?? SHA_A}`,
].join("\n");

const table = (lines: readonly string[]): ObserveTable => {
  const read = parseObserveOutput(obsText(lines));
  if (read === undefined || !read.ok) throw new Error("bad fixture");
  return read.table;
};

/** n 个互异按钮行（第 i 行 60+ 字节——字节帽测试可控）。 */
const rows = (n: number, width = 0): readonly string[] =>
  Array.from({ length: n }, (_, i) => `  [e${i + 2}] AXButton "按钮${String(i).padStart(4, "0")}${"长".repeat(width)}" @${i},${i}`);

describe("调研 143 #3 — 元素表分页窗口（纯层）", () => {
  it("小表（预算内）→ 整表一窗、hasMore=false（既有回执字节级不变的根）", () => {
    const w = observeElementWindow(table(rows(5)));
    expect(w.ok).toBe(true);
    if (w.ok) {
      expect(w.lines).toHaveLength(5);
      expect(w.start).toBe(1);
      expect(w.hasMore).toBe(false);
      expect(w.nextOffset).toBeUndefined();
    }
  });

  it("显式 limit 切窗 + nextOffset 指向下一页", () => {
    const w = observeElementWindow(table(rows(10)), 3, 4);
    expect(w.ok).toBe(true);
    if (w.ok) {
      expect(w.lines).toHaveLength(4);
      expect(w.lines[0]).toContain("[e4]"); // 1 起行号：offset 3 = 第 3 行
      expect(w.hasMore).toBe(true);
      expect(w.nextOffset).toBe(7);
    }
  });

  it("offset 越界 → typed 拒（read_file 的 beyond-the-end 同形）", () => {
    const w = observeElementWindow(table(rows(5)), 6);
    expect(w.ok).toBe(false);
    if (!w.ok) {
      expect(w.error).toContain("6");
      expect(w.error).toContain("5");
    }
  });

  it("字节硬顶恒生效：超长行切窗提前止（至少一行）", () => {
    const w = observeElementWindow(table(rows(30, 2_000)), undefined, undefined, 10, 4_000);
    expect(w.ok).toBe(true);
    if (w.ok) {
      expect(w.lines.length).toBeGreaterThanOrEqual(1);
      expect(w.lines.length).toBeLessThan(10); // 字节帽先于行数预算生效
      expect(w.hasMore).toBe(true);
    }
  });

  it("缺省页预算常量在场（150 行）——超限大表才自动分页", () => {
    expect(OBSERVE_PAGE_MAX_LINES).toBe(150);
  });
});

describe("调研 143 #3 — screen_observe 分页（工具面）", () => {
  function seam(script: readonly string[]): ExecSeam & { calls: { file: string; args: string[] }[] } {
    const calls: { file: string; args: string[] }[] = [];
    let i = 0;
    const s: ExecSeam = async (file, args) => {
      calls.push({ file, args: [...args] });
      if (file === HELPER && args[0] === "observe") {
        const out = script[Math.min(i, script.length - 1)] ?? obsText(rows(3));
        i += 1;
        return { stdout: out, stderr: "", code: 0 } satisfies ExecResult;
      }
      return { stdout: "", stderr: "", code: 0 } satisfies ExecResult;
    };
    return Object.assign(s, { calls });
  }

  function makeTools(s: ExecSeam) {
    let t = 0;
    const tools = createComputerTools({
      exec: s,
      platform: "darwin",
      env: { WUDAO_CLICK_HELPER: HELPER },
      helperExists: () => true,
      now: () => (t += 500),
      sleep: () => Promise.resolve(),
    });
    const find = (name: string) => tools.find((x) => x.name === name)!;
    return { find };
  }

  it("小表（无 offset/limit）→ 回执无分页尾注（既有字节级形状）", async () => {
    const s = seam([obsText(rows(4))]);
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({});
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("可操作元素如下");
    expect(r.content).not.toContain("续读");
    expect(r.content).not.toContain("本次显示第");
  });

  it("超页预算大表 → 自动分页：首页 + 「续读 offset=N」提示", async () => {
    const s = seam([obsText(rows(160))]);
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({});
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("本次显示第 1–150 行");
    expect(r.content).toContain("共 160 行");
    expect(r.content).toContain('offset: 151');
    expect(r.content).toContain("[e2]"); // 首行在场
    expect(r.content).not.toContain("[e152]"); // 次页行不在首页
  });

  it("offset 续读=纯读上次观察：零 helper 调用，页内容来自同一帧", async () => {
    const s = seam([obsText(rows(160))]);
    const { find } = makeTools(s);
    await find("screen_observe").execute({}); // 观察一次（helper 1 次）
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "observe")).toHaveLength(1);
    const r2 = await find("screen_observe").execute({ offset: 151 });
    expect(r2.isError).toBeFalsy();
    expect(r2.content).toContain("[e152]"); // 次页首行（e152 = 第 151 元素行）
    expect(r2.content).not.toContain("[e2]");
    expect(s.calls.filter((c) => c.file === HELPER && c.args[0] === "observe")).toHaveLength(1); // 仍 1 次
  });

  it("等价性：全部分页拼接后的元素集 == 全量观察的元素集", async () => {
    const all = rows(160);
    const s = seam([obsText(all)]);
    const { find } = makeTools(s);
    const r1 = await find("screen_observe").execute({});
    expect(r1.isError).toBeFalsy();
    const r2 = await find("screen_observe").execute({ offset: 151 });
    expect(r2.isError).toBeFalsy();
    const pagedRefs = new Set<string>();
    for (const line of `${r1.content}\n${r2.content}`.split("\n")) {
      const m = /\[(e[1-9][0-9]{0,4})\]/.exec(line);
      if (m !== null) pagedRefs.add(m[1]!);
    }
    const fullRefs = new Set<string>();
    for (const line of all) {
      const m = /\[(e[1-9][0-9]{0,4})\]/.exec(line);
      if (m !== null) fullRefs.add(m[1]!);
    }
    expect(pagedRefs).toEqual(fullRefs); // 拼接后元素集与全量相等
  });

  it("显式 limit（无 offset）→ 前 N 行 + 续读提示", async () => {
    const s = seam([obsText(rows(20))]);
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({ limit: 8 });
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("[e2]");
    expect(r.content).toContain("[e9]");
    expect(r.content).not.toContain("[e10]");
    expect(r.content).toContain("offset: 9");
  });

  it("offset 越界 → typed 拒（beyond-the-end 中文同形）", async () => {
    const s = seam([obsText(rows(5))]);
    const { find } = makeTools(s);
    await find("screen_observe").execute({});
    const r = await find("screen_observe").execute({ offset: 99 });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("99");
    expect(r.content).toContain("5");
  });

  it("offset+app 同给 → typed 拒（续读换目标=口径混杂），零派生", async () => {
    const s = seam([obsText(rows(5))]);
    const { find } = makeTools(s);
    await find("screen_observe").execute({});
    const before = s.calls.length;
    const r = await find("screen_observe").execute({ offset: 2, app: "Safari" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("app");
    expect(s.calls.length).toBe(before); // 未再跑 helper
  });

  it("无 prior 观察 → offset 续读 typed 拒", async () => {
    const s = seam([obsText(rows(5))]);
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({ offset: 1 });
    expect(r.isError).toBe(true);
    expect(s.calls).toHaveLength(0);
  });

  it("offset 非法形（0/负/非整数）→ typed 拒，零派生（参数校验先于副作用）", async () => {
    const s = seam([obsText(rows(5))]);
    const { find } = makeTools(s);
    for (const bad of [0, -1, 1.5]) {
      const r = await find("screen_observe").execute({ offset: bad });
      expect(r.isError).toBe(true);
      expect(r.content).toContain("offset");
    }
    const badLimit = await find("screen_observe").execute({ limit: 0 });
    expect(badLimit.isError).toBe(true);
    expect(s.calls).toHaveLength(0);
  });

  it("helper 侧截断尾注照常在场（分页不吞诚实降级）", async () => {
    const s = seam([obsText(rows(4), { truncated: true })]);
    const { find } = makeTools(s);
    const r = await find("screen_observe").execute({});
    expect(r.isError).toBeFalsy();
    expect(r.content).toContain("观察预算上限");
  });
});
