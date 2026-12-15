// 调研 143 #2（dsh-computer-use confirmations.ts 同源）—— computer 面一次性
// 确认令牌：令牌=sha256(动作参数+observationId+过期戳)，单次消费即焚；
// 同参数重放、过期、跨 observation 引用、换参数消费全部拒绝（防审批后被
// 换参数重放——dsh 的「确认与具体动作哈希绑定」纪律）。纯单元零 IO 零夹具。
import { describe, expect, it } from "vitest";
import {
  ComputerConfirmationManager,
  sensitiveTargetReason,
} from "../src/computer/confirmations.js";

const ACTION = { ref: "e3", text: "hunter2" };
const OBS_A = "a".repeat(64);
const OBS_B = "b".repeat(64);

describe("调研 143 #2 — 一次性确认令牌", () => {
  it("mint → consume 同参同观察成功；token 形=64 位 hex", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const minted = m.mint(ACTION, OBS_A);
    expect(minted.token).toMatch(/^[0-9a-f]{64}$/);
    expect(minted.observationId).toBe(OBS_A);
    expect(minted.expiresAt).toBe(61_000);
    expect(m.consume(minted.token, ACTION, OBS_A)).toEqual({ ok: true });
    expect(m.pending()).toBe(0); // 消费即焚
  });

  it("同参数重放拒绝：第二次 consume 同 token 同参 → unknown/already consumed", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const { token } = m.mint(ACTION, OBS_A);
    expect(m.consume(token, ACTION, OBS_A)).toEqual({ ok: true });
    const again = m.consume(token, ACTION, OBS_A);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toContain("already consumed");
  });

  it("过期拒绝：now 越过 expiresAt → expired（且令牌同焚）", () => {
    let t = 1_000;
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => t });
    const { token } = m.mint(ACTION, OBS_A);
    t = 61_001;
    const r = m.consume(token, ACTION, OBS_A);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("expired");
    expect(m.pending()).toBe(0);
  });

  it("跨 observation 引用拒绝：令牌拴在 OBS_A，OBS_B 消费 → mismatch", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const { token } = m.mint(ACTION, OBS_A);
    const r = m.consume(token, ACTION, OBS_B);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("observation");
  });

  it("换参数消费拒绝：同 observation 不同动作参数 → mismatch（防审批后换参重放）", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const { token } = m.mint(ACTION, OBS_A);
    const r = m.consume(token, { ref: "e3", text: "EVIL" }, OBS_A);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("action");
  });

  it("参数键序无关：stable 序列化排序键，同内容不同键序 → 同哈希可消费", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const { token } = m.mint({ text: "hunter2", ref: "e3" }, OBS_A);
    expect(m.consume(token, { ref: "e3", text: "hunter2" }, OBS_A)).toEqual({ ok: true });
  });

  it("invalidate：目标身份变化后弃牌 → 消费 unknown", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    const { token } = m.mint(ACTION, OBS_A);
    m.invalidate(token);
    expect(m.pending()).toBe(0);
    const r = m.consume(token, ACTION, OBS_A);
    expect(r.ok).toBe(false);
  });

  it("未知令牌拒绝；clear 清空全部", () => {
    const m = new ComputerConfirmationManager({ ttlMs: 60_000, now: () => 1_000 });
    expect(m.consume("0".repeat(64), ACTION, OBS_A).ok).toBe(false);
    m.mint(ACTION, OBS_A);
    m.mint(ACTION, OBS_B);
    expect(m.pending()).toBe(2);
    m.clear();
    expect(m.pending()).toBe(0);
  });
});

describe("调研 143 #2 — 敏感目标判据（密码框/支付面）", () => {
  it("安全输入框角色（AXSecureTextField / password）→ 敏感", () => {
    expect(sensitiveTargetReason("computer_type", { role: "AXSecureTextField", title: "密码" })).toBeDefined();
    expect(sensitiveTargetReason("computer_type", { role: "AXPasswordField", title: "" })).toBeDefined();
    expect(sensitiveTargetReason("computer_type", { role: "AXSecureWebArea", title: "登录" })).toBeDefined();
  });

  it("普通输入框/按钮 → 非敏感", () => {
    expect(sensitiveTargetReason("computer_type", { role: "AXTextField", title: "搜索" })).toBeUndefined();
    expect(sensitiveTargetReason("computer_click", { role: "AXButton", title: "添加" })).toBeUndefined();
  });

  it("支付面标题判据（中英文）→ 敏感", () => {
    expect(sensitiveTargetReason("computer_click", { role: "AXButton", title: "支付" })).toBeDefined();
    expect(sensitiveTargetReason("computer_click", { role: "AXButton", title: "立即购买" })).toBeDefined();
    expect(sensitiveTargetReason("computer_click", { role: "AXButton", title: "Checkout" })).toBeDefined();
    expect(sensitiveTargetReason("computer_click", { role: "AXButton", title: "添加到收藏" })).toBeUndefined();
  });
});
