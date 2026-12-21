// @vitest-environment node
// A1 多订阅者（2026-12-20 spec docs/superpowers/specs/2026-12-20-multi-subscriber-design.md）：
// 同服务器多 SSE 客户端平权共存——互不顶掉、断一连只清一连、状态帧全员
// 同达、订阅者计数、权限卡先答先得（第二答 op 回 false 零副作用）。
import { describe, it, expect, afterEach } from "vitest";
import { createUiServer, type UiDriverPort, type UiServer } from "../src/index.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const servers: UiServer[] = [];
const closers: (() => void)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) c();
  for (const s of servers.splice(0)) await s.close();
});

/** 手动驱动：状态可带 pendingPermission；answerPermission 首答清卡+推帧，
 *  再答返回 false（driver 层先答先得的现行语义——A1 只钉端到端序）。 */
function manualDriver(): UiDriverPort & {
  emitStatus(over: Record<string, unknown>): void;
  answered(): number;
} {
  let status: Record<string, unknown> = { live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "workspace" };
  const statusCbs = new Set<() => void>();
  let answers = 0;
  const emit = (): void => { for (const cb of [...statusCbs]) cb(); };
  const base: UiDriverPort = {
    subscribe: (cb) => (statusCbs.add(cb), () => statusCbs.delete(cb)),
    getStatus: () => status,
    getHistory: () => [],
    onHistory: () => () => {},
    onLoopEvent: () => () => {},
    submit: () => "started",
    interrupt: () => {},
    setMode: () => {},
    answerPermission: (allow: boolean) => {
      answers += 1;
      if (status.pendingPermission === null || status.pendingPermission === undefined) return false; // 先答先得：第二答空转
      status = { ...status, pendingPermission: null };
      emit();
      return true;
    },
    listSlashCommands: () => [],
    sessions: async () => [],
    resume: async () => ({ ok: true }),
    rewind: async () => "rewound",
  };
  return { ...base, emitStatus: (over) => { status = { ...status, ...over }; emit(); }, answered: () => answers };
}

/** 极简 SSE 订阅者（fetch 流；blocks/comments/ended 三面够本文件断言）。 */
class Sub {
  readonly frames: Record<string, unknown>[] = [];
  ended = false;
  status = 0;
  private readonly ctrl = new AbortController();
  constructor(port: number, token: string) {
    void (async () => {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/events?t=${encodeURIComponent(token)}`, { signal: this.ctrl.signal });
        this.status = res.status;
        if (res.body === null) return;
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const block of dec.decode(value).split("\n\n")) {
            const data = block.split("\n").find((l) => l.startsWith("data: "));
            if (data !== undefined) this.frames.push(JSON.parse(data.slice(6)));
          }
        }
      } catch { /* aborted */ }
      this.ended = true;
    })();
  }
  states(): Record<string, unknown>[] { return this.frames.filter((f) => f.t === "state"); }
  close(): void { this.ctrl.abort(); }
}

async function boot(): Promise<{ server: UiServer; driver: ReturnType<typeof manualDriver> }> {
  const driver = manualDriver();
  const server = await createUiServer({ driver, token: "t" });
  servers.push(server);
  return { server, driver };
}

describe("A1 多订阅者——平权共存", () => {
  it("(a) 双订阅：互不顶掉、状态帧全员同达；断一连只清一连", async () => {
    const { server, driver } = await boot();
    const a = new Sub(server.port, "t");
    await until(() => a.frames.some((f) => f.t === "history"), "a bootstrap");
    const b = new Sub(server.port, "t");
    await until(() => b.frames.some((f) => f.t === "history"), "b bootstrap");
    await wait(150);
    expect(a.ended).toBe(false); // 不再顶掉——A0 单槽语义就此退役
    expect(server.sseDiagnostics().subscriberCount).toBe(2);
    driver.emitStatus({ n: 1 });
    await until(() => a.states().some((s) => (s.state as Record<string, unknown>).n === 1) && b.states().some((s) => (s.state as Record<string, unknown>).n === 1), "both got frame");
    a.close();
    await until(() => server.sseDiagnostics().subscriberCount === 1, "a removed");
    driver.emitStatus({ n: 2 });
    await until(() => b.states().some((s) => (s.state as Record<string, unknown>).n === 2), "b still live");
    b.close();
  });

  it("(b) 权限卡先答先得：全员收卡；A 答后全员卡消失；B 迟答 op 回 false 零副作用", async () => {
    const { server, driver } = await boot();
    const a = new Sub(server.port, "t");
    await until(() => a.frames.some((f) => f.t === "history"), "a bootstrap");
    const b = new Sub(server.port, "t");
    await until(() => b.frames.some((f) => f.t === "history"), "b bootstrap");
    driver.emitStatus({ pendingPermission: { toolName: "write_file", summary: "写 x", input: {} } });
    await until(() => a.states().some((s) => ((s.state as Record<string, unknown>).pendingPermission ?? null) !== null) && b.states().some((s) => ((s.state as Record<string, unknown>).pendingPermission ?? null) !== null), "both show card");
    const r1 = await fetch(`http://127.0.0.1:${server.port}/op?t=t`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 1, cid: "c1", op: { op: "answerPermission", allow: true } }),
    });
    expect(await r1.json()).toMatchObject({ ok: true });
    await until(() => {
      const aLast = (a.states().at(-1)?.state as Record<string, unknown> | undefined)?.pendingPermission ?? null;
      const bLast = (b.states().at(-1)?.state as Record<string, unknown> | undefined)?.pendingPermission ?? null;
      return aLast === null && bLast === null;
    }, "both cleared");
    const r2 = await fetch(`http://127.0.0.1:${server.port}/op?t=t`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 2, cid: "c2", op: { op: "answerPermission", allow: false } }),
    });
    expect(await r2.json()).toMatchObject({ ok: false }); // 迟答空转（driver 先答先得）
    expect(driver.answered()).toBe(2);
    a.close(); b.close();
  });
});
