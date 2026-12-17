// 用户需求 12-17 全部会话出口 — sessions op 的 scope 参数透传面（server 层）：
//   1. 缺省（老客户端）→ driver.sessions(undefined)：P0 的按当前 agent 根
//      过滤语义一字不动；
//   2. scope:"all" → driver.sessions({ scope: "all" })（跨空间全显——web 侧栏
//      「全部」态的列表源），行（含 ownerRoot 归属根）原样 relay；
//   3. scope:"workspace" 显式等价缺省；
//   4. 非法 scope → typed 门干净拒答（sessionSearch 的「q 直传」三段门范式）。
// 读面不 vault：scope 只影响本帧请求，重放语义零变化（idempotency 既有钉）。
import { describe, it, expect, afterEach } from "vitest";
import WebSocket from "ws";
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
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

interface Frame {
  t: string;
  id?: unknown;
  ok?: unknown;
  err?: string;
  entries?: unknown[];
  reset?: boolean;
}

function connect(port: number): { ws: WebSocket; frames: Frame[]; closed: Promise<{ code: number; reason: string }>; open: Promise<void> } {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const frames: Frame[] = [];
  const open = new Promise<void>((resolve) => ws.once("open", resolve));
  const closed = Promise.resolve({ code: 0, reason: "" });
  ws.on("message", (data) => frames.push(JSON.parse(String(data)) as Frame));
  return { ws, frames, closed, open };
}

function auth(ws: WebSocket, token: string): void {
  ws.send(JSON.stringify({ t: "auth", token }));
}

async function authed(port: number, token: string): Promise<ReturnType<typeof connect>> {
  const c = connect(port);
  await c.open;
  auth(c.ws, token);
  await until(() => c.frames.some((f) => f.t === "history" && f.reset === true), "initial replay");
  return c;
}

const sendOp = (ws: WebSocket, frame: Record<string, unknown>): void => {
  ws.send(JSON.stringify({ t: "op", ...frame }));
};

const results = (frames: Frame[], id: unknown): Frame[] => frames.filter((f) => f.t === "result" && f.id === id);

/** A driver double that records every sessions() call's opts. */
function recordingDriver(): UiDriverPort & { sessionsOpts: (unknown | undefined)[] } {
  let statusCbs = new Set<() => void>();
  let historyCbs = new Set<(entries: readonly unknown[], reset: boolean) => void>();
  let eventCbs = new Set<(event: unknown) => void>();
  const sessionsOpts: (unknown | undefined)[] = [];
  return {
    sessionsOpts,
    subscribe: (cb) => (statusCbs.add(cb), () => statusCbs.delete(cb)),
    getStatus: () => ({ live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "default" }),
    getHistory: () => [],
    onHistory: (cb) => (historyCbs.add(cb), () => historyCbs.delete(cb)),
    onLoopEvent: (cb) => (eventCbs.add(cb), () => eventCbs.delete(cb)),
    submit: () => "started",
    interrupt: () => {},
    setMode: () => {},
    answerPermission: () => false,
    listSlashCommands: () => [],
    sessions: (opts?: { readonly scope?: "workspace" | "all" }) => {
      sessionsOpts.push(opts);
      // 「全部」形行带 ownerRoot（engine 侧 sessionRowFromMeta 派生）——
      // server 必须 verbatim relay，不得剥字段。
      return Promise.resolve([
        { id: "in-current-0001", mtime: "2026-12-17T00:00:00.000Z", messages: 2, firstUser: "当前空间", model: "m" },
        { id: "cross-space-0002", mtime: "2026-12-17T00:00:01.000Z", messages: 3, firstUser: "别的空间", model: "m", ownerRoot: "/ws/buddy" },
      ]);
    },
  };
}

describe("sessions op scope 参数（用户需求 12-17 全部会话出口）", () => {
  it("缺省（老客户端）→ driver.sessions(undefined)，行原样回", async () => {
    const driver = recordingDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c = await authed(server.port, "t");

    sendOp(c.ws, { id: 1, op: { op: "sessions" } });
    await until(() => results(c.frames, 1).length === 1, "sessions result");
    expect(driver.sessionsOpts).toEqual([undefined]);
    expect(results(c.frames, 1)[0]?.err).toBeUndefined();
    c.ws.close();
  });

  it("scope:\"all\" → 透传 { scope: \"all\" }；ownerRoot 行 verbatim relay", async () => {
    const driver = recordingDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c = await authed(server.port, "t");

    sendOp(c.ws, { id: 2, op: { op: "sessions", scope: "all" } });
    await until(() => results(c.frames, 2).length === 1, "all-scope result");
    expect(driver.sessionsOpts).toEqual([{ scope: "all" }]);
    const rows = results(c.frames, 2)[0]?.ok as { id: string; ownerRoot?: string }[];
    expect(rows.map((r) => r.id)).toEqual(["in-current-0001", "cross-space-0002"]);
    expect(rows[1]?.ownerRoot).toBe("/ws/buddy"); // 归属根随行下发（不被剥）
    c.ws.close();
  });

  it("scope:\"workspace\" 显式 → 等价缺省（{ scope: \"workspace\" } 透传）", async () => {
    const driver = recordingDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c = await authed(server.port, "t");

    sendOp(c.ws, { id: 3, op: { op: "sessions", scope: "workspace" } });
    await until(() => results(c.frames, 3).length === 1, "workspace-scope result");
    expect(driver.sessionsOpts).toEqual([{ scope: "workspace" }]);
    expect(results(c.frames, 3)[0]?.err).toBeUndefined();
    c.ws.close();
  });

  it("非法 scope → typed 门干净拒答，driver 零调用", async () => {
    const driver = recordingDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c = await authed(server.port, "t");

    sendOp(c.ws, { id: 4, op: { op: "sessions", scope: "everything" } });
    await until(() => results(c.frames, 4).length === 1, "invalid-scope refusal");
    expect(results(c.frames, 4)[0]?.err ?? "").toMatch(/scope/);
    expect(driver.sessionsOpts).toEqual([]); // 门在透传之前
    c.ws.close();
  });
});
