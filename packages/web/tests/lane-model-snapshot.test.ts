// 0.5.11 报障修（Buddy 模式切模型不生效）——车道快照 model 块的两枚钉：
// ① mergeLaneStatuses 值稳定携带（server 每帧重建状态对象，身份比对会让
//    快照逐帧 churn；签名只随真实切换移动）；
// ② applyLaneHistory 重建不丢 model（带 sid 的 history 帧曾把状态帧刚带
//    来的模型面静默抹掉——副车道 chip 因此永远空）。
// 2026-12-20 运行中切换会话弧——同款纪律推广到 agentRoot/mode/
// pendingPermission/live 四字段（车道视图=完整会话面的读取源）。
import { describe, it, expect } from "vitest";
import { applyLaneHistory, mergeLaneStatuses } from "../src/protocol.js";

const model = {
  label: "glm-5.3",
  provider: "glm-code",
  choices: [
    { provider: "glm-code", model: "glm-5.3", source: "registry" },
    { provider: "deepseek", model: "deepseek-v3.2", source: "registry" },
  ],
};

describe("0.5.11 — 车道快照的 model 面", () => {
  it("merge 携带 model；同值新对象（server 每帧重建）身份稳定；label/provider/矩阵任一变化才换身份", () => {
    const a = mergeLaneStatuses(undefined, { L1: { busy: false, sessionId: "s", model } });
    expect(a?.L1?.model?.provider).toBe("glm-code");
    expect(a?.L1?.model?.choices).toHaveLength(2);
    // 等值深拷贝 → 同一快照对象（无 churn）。
    const b = mergeLaneStatuses(a, { L1: { busy: false, sessionId: "s", model: structuredClone(model) } });
    expect(b).toBe(a);
    // provider 换（真实切换）→ 新身份。
    const c = mergeLaneStatuses(b, { L1: { busy: false, sessionId: "s", model: { ...model, label: "deepseek-v3.2", provider: "deepseek" } } });
    expect(c).not.toBe(b);
    expect(c?.L1?.model?.provider).toBe("deepseek");
  });

  it("applyLaneHistory 的 append 与 reset 都保留既有 model 块", () => {
    const a = mergeLaneStatuses(undefined, { L1: { busy: false, sessionId: "s", model } });
    const appended = applyLaneHistory(a, "L1", [{ kind: "user", text: "x" } as never], false);
    expect(appended.L1?.model?.provider).toBe("glm-code");
    expect(appended.L1?.history).toHaveLength(1);
    const reset = applyLaneHistory(appended, "L1", [], true);
    expect(reset.L1?.model?.provider).toBe("glm-code");
    expect(reset.L1?.historyEpoch).toBe(1);
  });
});

// 2026-12-20 运行中切换会话——车道视图全量会话面的四字段（wire 已直通，
// 客户端合并曾丢弃）。同 model 的值签名纪律：同值新对象身份稳定，值变才换。
describe("2026-12-20 — 车道快照的会话面字段", () => {
  const fullRow = {
    busy: false,
    sessionId: "s",
    model,
    agentRoot: "/work/proj-a",
    mode: "workspace" as const,
    pendingPermission: { toolName: "write_file", summary: "写 x.ts", input: {} },
    live: { reasoning: "", answer: "车道答案", busyTools: [] },
  };

  it("merge 携带 agentRoot/mode/pendingPermission/live；同值重推身份稳定；值变换身份", () => {
    const a = mergeLaneStatuses(undefined, { L1: fullRow });
    expect(a?.L1?.agentRoot).toBe("/work/proj-a");
    expect(a?.L1?.mode).toBe("workspace");
    expect(a?.L1?.pendingPermission?.toolName).toBe("write_file");
    expect(a?.L1?.live?.answer).toBe("车道答案");
    // 同值深拷贝（server 每帧重建）→ 同一快照对象（无 churn）。
    const b = mergeLaneStatuses(a, { L1: { ...fullRow, model: structuredClone(model), pendingPermission: structuredClone(fullRow.pendingPermission), live: structuredClone(fullRow.live) } });
    expect(b).toBe(a);
    // agentRoot 换串（会话切根）→ 新身份。
    const c = mergeLaneStatuses(b, { L1: { ...fullRow, agentRoot: "/work/proj-b" } });
    expect(c).not.toBe(b);
    expect(c?.L1?.agentRoot).toBe("/work/proj-b");
    // live 流追加（真流式更新）→ 新身份；权限卡消失 → 新身份且字段退场。
    const d = mergeLaneStatuses(c, { L1: { ...fullRow, agentRoot: "/work/proj-b", live: { ...fullRow.live, answer: "车道答案续" } } });
    expect(d).not.toBe(c);
    const e = mergeLaneStatuses(d, { L1: { ...fullRow, agentRoot: "/work/proj-b", pendingPermission: undefined, live: structuredClone(fullRow.live) } });
    expect(e?.L1?.pendingPermission).toBeUndefined();
  });

  it("applyLaneHistory 的 append 与 reset 都保留四字段（history 帧不抹会话面）", () => {
    const a = mergeLaneStatuses(undefined, { L1: fullRow });
    const appended = applyLaneHistory(a, "L1", [{ kind: "user", text: "x" } as never], false);
    expect(appended.L1?.agentRoot).toBe("/work/proj-a");
    expect(appended.L1?.mode).toBe("workspace");
    expect(appended.L1?.pendingPermission?.toolName).toBe("write_file");
    expect(appended.L1?.live?.answer).toBe("车道答案");
    const reset = applyLaneHistory(appended, "L1", [], true);
    expect(reset.L1?.agentRoot).toBe("/work/proj-a");
    expect(reset.L1?.live?.answer).toBe("车道答案");
  });
});
