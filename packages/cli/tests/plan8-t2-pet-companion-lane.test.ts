// Plan8 Task 2 —— pet 车道挂 companion runtime（注入进精灵会话）。
// 面：
//   · runtime 车道化（lane:"pet" 缺省 signal 档、setMode/getMode 走 pet 道）
//   · 装配注入：lanes.pet（缺省 true）→ startUiSession 建 pet runtime，beats 经
//     driver 既有 companion seam（Plan3 T6 预留：agent-driver.ts o.companion
//     takeInjection → 空闲 startRun / 轮尾 steering drain）进 pet 会话
//   · pet 收口：companion 轮产出落 pulse_thought 行 + [脉搏] spoken 事件行
//     （companion-spoken 纯函数识别，repl 收口等价最小面）
//   · lanes.pet=false → 零 runtime 零注入零文件；modes.pet=off → tick 零痕迹
//     （off 早退继承）；普通用户轮不落念头行
//   · ui.ts 装配源码钉（lane:"pet" 构造 / takeInjection 注入 / onRunComplete
//     收口 / close 停跳）
// ★红线（09-09 用户令）：夹具只写 mkdtemp(os.tmpdir())，全程不删任何文件。
import { describe, it, expect, afterEach } from "vitest";
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelClient, ModelInput } from "@wudao-org/core";
import type { ProviderConfig } from "@wudao-org/providers";
import type { SignalInputs } from "@wudao-org/companion";
import { startUiSession, type UiSession } from "../src/ui.js";
import { createCompanionRuntime } from "@wudao-org/companion-wiring/runtime";
import { COMPANION_DIRECTIVE_PREFIX } from "../src/tools.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const config: ProviderConfig = { apiKey: "test-key", baseURL: "http://127.0.0.1:1/v1", model: "fake-model-x" };

const sessions: UiSession[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
});

function scriptedModel(replies: readonly string[]): ModelClient {
  let i = 0;
  return {
    async generate(input: ModelInput) {
      const r = replies[i];
      i += 1;
      if (r === undefined) throw new Error("scripted replies exhausted");
      return { role: "assistant", content: r };
    },
  };
}

const base = {
  config,
  contextWindowTokens: 64000,
  gates: { verify: false },
  announce: false,
  openBrowser: false,
  staticDir: undefined,
} as const;

const companionDir = (root: string): string => join(root, ".wudao", "companion");

/** 写 companion settings.json（车道档/接入位/安静窗——安静 00:00-00:00 恒非安静，
 *  tick 判定与测试运行时段无关）。 */
const writeSettings = (root: string, body: Record<string, unknown>): void => {
  mkdirSync(companionDir(root), { recursive: true });
  writeFileSync(join(companionDir(root), "settings.json"), JSON.stringify(body), "utf8");
};

const petJsonl = (root: string): string => join(root, ".wudao", "sessions", "pet.jsonl");
const thoughtsPath = (root: string): string => join(companionDir(root), "pulse-thoughts.jsonl");
const eventsPath = (root: string): string => join(companionDir(root), "events.jsonl");

// ---------------------------------------------------------------------------
// 1. runtime 车道化 —— lane:"pet" 的档位真源走 pet 道（缺省 signal）。
// ---------------------------------------------------------------------------
describe("Plan8 T2 — pet 车道 runtime（lane:\"pet\"）", () => {
  it("缺省档 pet=always（Plan8.9：小精灵开箱即主动在场）+ 强信号 tick 出注入（directive 前缀钉）", async () => {
    const root = mkdtempSync(join(tmpdir(), "p8t2-lane-"));
    const stallSignals = (_nowMs: number): SignalInputs => ({
      nowMs: 1_800_000_000_000,
      mission: { active: true, oldestTodoSinceMs: 1_800_000_000_000 - 4 * 86_400_000 },
      goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
    });
    const runtime = createCompanionRuntime({
      rootDir: root,
      lane: "pet",
      ownerId: "p8t2-pet",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    // 缺省（无 settings）→ modes={main:off, pet:always}——单参面走本道（pet）。
    expect(runtime.getMode()).toBe("always");
    expect(runtime.getMode("main")).toBe("off");
    const r = await runtime.tick();
    expect(r.acted).toBe(true);
    const injection = runtime.takeInjection();
    expect(injection).toBeDefined();
    expect(injection!.startsWith(COMPANION_DIRECTIVE_PREFIX)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. 装配注入 + pet 收口 —— beats 经 driver 既有 companion seam 进 pet 会话，
//    轮收口落 pulse_thought + spoken 事件。
// ---------------------------------------------------------------------------
describe("Plan8 T2 — pet 车道装配（startUiSession）", () => {
  it("(a) lanes.pet 缺省 true → pet runtime 在场；always 档 tick → 注入进 pet 会话（pet.jsonl 含 directive）→ 收口落 pulse_thought + pulse-spoken", async () => {
    const root = mkdtempSync(join(tmpdir(), "p8t2-asm-a-"));
    // always 档 + 恒非安静窗 → tick 确定性出 beat（与墙钟时段无关）。
    writeSettings(root, { modes: { pet: "always" }, quietStart: "00:00", quietEnd: "00:00" });
    const session = await startUiSession({
      ...base,
      workspaceRoot: root,
      modelOverride: scriptedModel(["MAIN-OK"]),
      petModelOverride: scriptedModel(["[脉搏] 我在小精灵车道陪着你"]),
      tools: [],
      petLane: true,
    });
    sessions.push(session);
    expect(session.petDriver).toBeDefined();
    expect(session.petCompanion).toBeDefined();
    expect(session.petCompanion!.getMode()).toBe("always");
    // tick 出 beat（owner 独占——本工作区仅此一个 runtime；reason 面沿
    // companion-lane 范式：acted 轮归一为 "beat"）。
    const r = await session.petCompanion!.tick();
    expect(r.acted).toBe(true);
    expect(r.reason).toBe("beat");
    // driver 既有 companion seam（空闲 drain → startRun）把 directive 送进 pet 会话。
    await until(
      () => existsSync(petJsonl(root)) && readFileSync(petJsonl(root), "utf8").includes(COMPANION_DIRECTIVE_PREFIX),
      "pet 会话收到 companion directive",
    );
    // 轮 settle → onRunComplete 收口：pulse_thought 行 + [脉搏] spoken 事件行。
    await until(() => existsSync(thoughtsPath(root)), "pulse_thought 落行");
    const thoughts = readFileSync(thoughtsPath(root), "utf8");
    expect(thoughts).toContain("我在小精灵车道陪着你");
    await until(() => existsSync(eventsPath(root)), "events 落行");
    const events = readFileSync(eventsPath(root), "utf8");
    expect(events).toContain("\"kind\":\"beat\"");
    expect(events).toContain("\"kind\":\"pulse-spoken\"");
  });

  it("(b) lanes.pet=false → 零 runtime（petCompanion 缺席）零注入零产物文件", async () => {
    const root = mkdtempSync(join(tmpdir(), "p8t2-asm-b-"));
    writeSettings(root, { lanes: { pet: false } });
    const session = await startUiSession({
      ...base,
      workspaceRoot: root,
      modelOverride: scriptedModel(["MAIN-OK"]),
      petModelOverride: scriptedModel(["PET-OK"]),
      tools: [],
      petLane: true,
    });
    sessions.push(session);
    expect(session.petDriver).toBeDefined(); // 车道本身在（锁可得）
    expect(session.petCompanion).toBeUndefined(); // 接入位关 → 零 runtime
    // 零产物：owner/circuits/events/budget 全不落（settings.json 是夹具自身）。
    expect(existsSync(join(companionDir(root), "owner.json"))).toBe(false);
    expect(existsSync(eventsPath(root))).toBe(false);
    expect(existsSync(thoughtsPath(root))).toBe(false);
  });

  it("(c) modes.pet=off → runtime 在场但 tick 零 beat 零注入零痕迹（off 早退继承）", async () => {
    const root = mkdtempSync(join(tmpdir(), "p8t2-asm-c-"));
    writeSettings(root, { modes: { pet: "off" }, quietStart: "00:00", quietEnd: "00:00" });
    const session = await startUiSession({
      ...base,
      workspaceRoot: root,
      modelOverride: scriptedModel(["MAIN-OK"]),
      petModelOverride: scriptedModel(["PET-OK"]),
      tools: [],
      petLane: true,
    });
    sessions.push(session);
    expect(session.petCompanion).toBeDefined();
    const r = await session.petCompanion!.tick();
    expect(r.acted).toBe(false);
    expect(r.reason).toBe("off");
    expect(session.petCompanion!.takeInjection()).toBeUndefined();
    expect(existsSync(join(companionDir(root), "owner.json"))).toBe(false);
    expect(existsSync(eventsPath(root))).toBe(false);
    expect(existsSync(thoughtsPath(root))).toBe(false);
  });

  it("(d) 普通用户轮不落念头行（收口只认 companion 注入轮）", async () => {
    const root = mkdtempSync(join(tmpdir(), "p8t2-asm-d-"));
    const session = await startUiSession({
      ...base,
      workspaceRoot: root,
      modelOverride: scriptedModel(["MAIN-OK"]),
      petModelOverride: scriptedModel(["PET-DONE-XYZ"]),
      tools: [],
      petLane: true,
    });
    sessions.push(session);
    expect(session.petCompanion).toBeDefined(); // 缺省 signal——runtime 在
    session.petDriver!.submit("精灵普通一问");
    await until(
      () => session.petDriver!.getStatus().busy === false
        && existsSync(petJsonl(root))
        && readFileSync(petJsonl(root), "utf8").includes("PET-DONE-XYZ"),
      "pet 用户轮 settle",
    );
    await wait(150); // 收口是 fire-and-forget——给落盘窗
    expect(existsSync(thoughtsPath(root))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 3. 装配源码钉 —— ui.ts 的车道接线形态（后续漂移即红）。
// ---------------------------------------------------------------------------
describe("Plan8 T2 — ui.ts 装配源码钉", () => {
  const uiSrc = (): string =>
    readFileSync(fileURLToPath(new URL("../src/ui.ts", import.meta.url)), "utf8");

  it("pet runtime 构造带 lane:\"pet\" + workspaceRoot 同主 + buildTuple 车道归因", () => {
    const src = uiSrc();
    expect(src).toContain("lane: \"pet\"");
    expect(src).toContain("buildTuple: laneTuple(\"pet\")");
    expect(src).toContain("resolveLaneConfig(await readCompanionSettings(companionDirOf(workspaceRoot)))");
  });

  it("pet 会话 driver opts 挂 companion 注入 + onRunComplete 收口 + close 停跳", () => {
    const src = uiSrc();
    expect(src).toContain("companion: {");
    expect(src).toContain("takeInjection: () => {");
    expect(src).toContain("onRunComplete: (messages: readonly AgentMessage[]) => {");
    expect(src).toContain("petCompanionPoll");
    expect(src).toContain("petCompanion?.stop()");
  });

  // 2026-12-03 §3/§4.2（Task 8）—— settle 的说话帧推送 + 黑名单降级接线钉：
  // 降级必须先于通知卡/事件行/推送（三条用户道全静）；推送面经外提 let 接
  // createUiServer 返回的 pushPetSpoke（说话帧直达桌面，弹泡不等重拉史）。
  it("settle 黑名单降级先于三道 + pushPetSpoke 接 server 推送面", () => {
    const src = uiSrc();
    expect(src).toContain("let spoken = decidePulseSpoken(answerText);");
    expect(src).toContain("if (spoken !== null && !spokeNaturally(spoken.text)) spoken = null;");
    expect(src).toContain("pushPetSpoke?.(spoken.text);");
    expect(src).toContain("pushPetSpoke = server.pushPetSpoke;");
    // 降级与通知卡的顺序：demotion 行必须出现在 stderr 通知卡之前。
    const demoteAt = src.indexOf("spokeNaturally(spoken.text)");
    const noticeAt = src.indexOf("renderPulseSpokenNotice(spoken.text)");
    expect(demoteAt).toBeGreaterThan(-1);
    expect(noticeAt).toBeGreaterThan(demoteAt);
  });
});
