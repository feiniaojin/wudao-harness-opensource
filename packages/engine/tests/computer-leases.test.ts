// 调研 143 #2（dsh-computer-use leases.ts 同源）—— Agent/Session/turn/app
// 四维读控租约：read=会话域（一次授权全会话有效）、control=车道+轮域
// （turn 结束/车道退出即失效）、denied=会话域终局（fail-closed 不重试）、
// configured=静态配置免问。纯单元零 IO。
import { describe, expect, it } from "vitest";
import { ComputerLeaseManager } from "../src/computer/leases.js";

const ID_A1 = { laneId: "lane-a", sessionId: "s1", turn: 1 } as const;
const ID_B1 = { laneId: "lane-b", sessionId: "s1", turn: 1 } as const;
const ID_A2 = { laneId: "lane-a", sessionId: "s1", turn: 2 } as const;

describe("调研 143 #2 — 四维读控租约", () => {
  it("无任何租约 → ask（需要交互授权）", () => {
    const m = new ComputerLeaseManager();
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "ask" });
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "ask" });
  });

  it("configured 静态授权：按 app+scope 命中 → granted/configured；不越界", () => {
    const m = new ComputerLeaseManager({ grants: [{ app: "Safari", read: true, control: true }] });
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "granted", source: "configured" });
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "granted", source: "configured" });
    expect(m.decide(ID_A1, "Notes", "read")).toEqual({ kind: "ask" }); // app 维：不越界
  });

  it("allowAllApps → 任意 app 双 scope configured", () => {
    const m = new ComputerLeaseManager({ allowAllApps: true });
    expect(m.decide(ID_A1, "随便什么", "control")).toEqual({ kind: "granted", source: "configured" });
  });

  it("read 授权=会话域：一次 grantRead，同会话异车道异轮均 granted/approved", () => {
    const m = new ComputerLeaseManager();
    m.grantRead("s1", "Safari");
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "granted", source: "approved" });
    expect(m.decide(ID_B1, "Safari", "read")).toEqual({ kind: "granted", source: "approved" });
    expect(m.decide(ID_A2, "Safari", "read")).toEqual({ kind: "granted", source: "approved" });
    expect(m.decide({ laneId: "x", sessionId: "s2", turn: 9 }, "Safari", "read")).toEqual({ kind: "ask" }); // 会话维度
  });

  it("control 授权=车道+轮域：换车道/换轮即失效", () => {
    const m = new ComputerLeaseManager();
    m.grantControl(ID_A1, "Safari");
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "granted", source: "approved" });
    expect(m.decide(ID_B1, "Safari", "control")).toEqual({ kind: "ask" }); // 车道维度：lane-b 未授权
    expect(m.decide(ID_A2, "Safari", "control")).toEqual({ kind: "ask" }); // 轮维度：turn 2 未授权
  });

  it("endTurn：轮结束回收该会话全部 control 租约（read 不动）", () => {
    const m = new ComputerLeaseManager();
    m.grantRead("s1", "Safari");
    m.grantControl(ID_A1, "Safari");
    m.endTurn("s1");
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "ask" });
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "granted", source: "approved" });
  });

  it("releaseLane：车道退出回收其 control；read 会话域存活", () => {
    const m = new ComputerLeaseManager();
    m.grantRead("s1", "Safari");
    m.grantControl(ID_A1, "Safari");
    m.releaseLane("lane-a");
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "ask" });
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "granted", source: "approved" });
  });

  it("denied 会话域终局：decide → denied 带不重试理由（fail-closed）", () => {
    const m = new ComputerLeaseManager({ grants: [{ app: "Safari", read: true }] });
    m.deny("s1", "Safari", "control");
    const r = m.decide(ID_A1, "Safari", "control");
    expect(r.kind).toBe("denied");
    if (r.kind === "denied") expect(r.reason).toContain("不再");
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "granted", source: "configured" }); // scope 维：read 不受 control 拒绝牵连
  });

  it("control TTL：越过 controlTtlMs → ask（租约到期即失效）", () => {
    let t = 1_000;
    const m = new ComputerLeaseManager({ controlTtlMs: 30_000, now: () => t });
    m.grantControl(ID_A1, "Safari");
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "granted", source: "approved" });
    t = 31_001;
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "ask" });
  });

  it("通配 app \"\"（前台/全屏捕获的等价物）：对 \"\" 的请求可被 \"\" 规则/授权覆盖", () => {
    const m = new ComputerLeaseManager({ grants: [{ app: "", read: true }] });
    expect(m.decide(ID_A1, "", "read")).toEqual({ kind: "granted", source: "configured" });
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "ask" }); // 不冒名覆盖具体 app
  });

  it("releaseSession：整会话清空（read+denied+control）", () => {
    const m = new ComputerLeaseManager();
    m.grantRead("s1", "Safari");
    m.grantControl(ID_A1, "Safari");
    m.deny("s1", "Notes", "read");
    m.releaseSession("s1");
    expect(m.decide(ID_A1, "Safari", "read")).toEqual({ kind: "ask" });
    expect(m.decide(ID_A1, "Safari", "control")).toEqual({ kind: "ask" });
    expect(m.decide(ID_A1, "Notes", "read")).toEqual({ kind: "ask" }); // 拒绝也随会话消亡
  });
});
