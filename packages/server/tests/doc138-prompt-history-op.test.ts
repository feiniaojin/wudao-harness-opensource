// doc-138 根因 1 — 提交框跨会话历史的服务端接线（promptHistory op + submit
// 落账）三门形状（arc-alpha-ops / steer-semantics-op 的同族惯例）：
//   落账      submit 的每次执行恰调一次 port.append（text 原样）；重放走
//             vault 缓存/join，不二次落账（submit 恒 vaulted）
//   读面      promptHistory op 回 port.load 的数组原样；一次一 result
//   能力门    未挂 port 的 server：op 干净拒答（连接存活），submit 不落账
//             且行为字节不变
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

/** The scripted lane: records submits verbatim (the minimal driver face). */
function scriptedLane(): UiDriverPort & { __submits: string[] } {
  const submits: string[] = [];
  const port: UiDriverPort & { __submits: string[] } = {
    __submits: submits,
    subscribe: () => () => {},
    getStatus: () => ({ live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "default" }),
    getHistory: () => [],
    onHistory: () => () => {},
    onLoopEvent: () => () => {},
    submit: (text: string) => {
      submits.push(text);
      return "queued";
    },
    interrupt: () => {},
    setMode: () => {},
    answerPermission: () => false,
    resume: async () => ({ ok: true }),
    listSlashCommands: () => [],
    sessions: async () => [],
  };
  return port;
}

interface PromptHistoryRecorder {
  appended: string[];
  loaded: readonly string[];
}

/** The scripted prompt-history port: append records; load answers a fixed list. */
function scriptedPort(loaded: readonly string[]): PromptHistoryRecorder {
  const appended: string[] = [];
  return { appended, loaded, append: (t) => appended.push(t), load: async () => loaded };
}

interface Client {
  ws: WebSocket;
  frames: unknown[];
  open: Promise<void>;
}
const connect = (port: number): Client => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const frames: unknown[] = [];
  const open = new Promise<void>((resolve) => ws.once("open", resolve));
  ws.on("message", (m) => frames.push(JSON.parse(String(m))));
  return { ws, frames, open };
};
const result = (c: Client, id: number): { ok?: unknown; err?: string } | undefined =>
  (c.frames.find((f) => (f as { t?: string; id?: number }).t === "result" && (f as { id?: number }).id === id) ?? undefined) as
    | { ok?: unknown; err?: string }
    | undefined;
let nextId = 1;
const send = (c: Client, op: Record<string, unknown>, cid?: string): number => {
  const id = nextId++;
  c.ws.send(JSON.stringify({ t: "op", id, ...(cid !== undefined ? { cid } : {}), op }));
  return id;
};
/** A replay: the SAME envelope id + cid + payload (the vault's join/cache key). */
const resend = (c: Client, id: number, op: Record<string, unknown>, cid: string): void => {
  c.ws.send(JSON.stringify({ t: "op", id, cid, op }));
};

const boot = async (
  driver: UiDriverPort,
  promptHistory?: ReturnType<typeof scriptedPort>,
): Promise<{ server: UiServer; client: Client }> => {
  const server = await createUiServer({ driver, token: "t", ...(promptHistory !== undefined ? { promptHistory } : {}) });
  servers.push(server);
  const client = connect(server.port);
  await client.open;
  client.ws.send(JSON.stringify({ t: "auth", token: "t" }));
  await until(() => client.frames.some((f) => (f as { t?: string }).t === "history"), "initial replay");
  return { server, client };
};

describe("doc-138 — prompt history 的 server 面", () => {
  it("submit 落账：每次执行恰一次 append（text 原样）；vaulted 重放不二次落账", async () => {
    const lane = scriptedLane();
    const port = scriptedPort([]);
    const { client } = await boot(lane, port);

    const id1 = send(client, { op: "submit", text: "网页端第一条" }, "c1");
    await until(() => result(client, id1) !== undefined, "submit replies");
    expect(port.appended).toEqual(["网页端第一条"]);

    // Mid-flap replay with the SAME cid+id and the same payload: the vault
    // serves the cached outcome — the append must NOT fire again.
    resend(client, id1, { op: "submit", text: "网页端第一条" }, "c1");
    await until(() => result(client, id1) !== undefined && port.appended.length <= 1, "replayed submit replies");
    await wait(50); // any erroneous second execution would land by now
    expect(port.appended).toEqual(["网页端第一条"]); // exactly once
    expect(lane.__submits).toEqual(["网页端第一条"]); // the driver executed once too

    // A second, different submit appends again (blank text is the port's own
    // no-op concern — the server passes it through verbatim).
    const id3 = send(client, { op: "submit", text: "网页端第二条" }, "c1");
    await until(() => result(client, id3) !== undefined, "second submit replies");
    expect(port.appended).toEqual(["网页端第一条", "网页端第二条"]);
  });

  it("promptHistory 读面：load 数组原样回；一次一 result", async () => {
    const lane = scriptedLane();
    const port = scriptedPort(["旧指令一", "旧指令二"]);
    const { client } = await boot(lane, port);

    const id = send(client, { op: "promptHistory" });
    await until(() => result(client, id) !== undefined, "promptHistory replies");
    expect(result(client, id)?.ok).toEqual(["旧指令一", "旧指令二"]);
    expect(port.appended).toEqual([]); // a read never appends
  });

  it("能力门：未挂 port 的 server —— op 干净拒答（连接存活），submit 行为字节不变", async () => {
    const lane = scriptedLane();
    const { client } = await boot(lane); // no promptHistory port

    const id = send(client, { op: "promptHistory" });
    await until(() => result(client, id) !== undefined, "promptHistory refuses");
    expect(result(client, id)?.err).toBe("prompt history not supported by this server");

    // The submit path is untouched by the absent port.
    const id2 = send(client, { op: "submit", text: "无端口照常提交" }, "c2");
    await until(() => result(client, id2) !== undefined, "submit still works");
    expect(result(client, id2)?.ok).toBe("queued");
    expect(lane.__submits).toEqual(["无端口照常提交"]);
    expect(client.ws.readyState).toBe(WebSocket.OPEN);
  });
});
