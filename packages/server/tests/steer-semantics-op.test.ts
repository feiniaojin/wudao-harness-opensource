// 会话流四修 Task 4 — steer 语义的 server op 面（arc-alpha-ops 的三门形状）：
//   typed 门      submit 的 steer 字段（absent/queue/now 合法，他值早拒、
//                 driver 不被调）；steerNow（index 非负整数 / text string）
//   能力门        无 steerNow 方法的 driver 干净拒答 + 连接存活
//   reply 直传    steerNow 的 boolean 原样中继
//   协议缺省      老客户端不带 steer 字段 → lane.submit 收到的 opts 不含
//                 steer 键（≡ queue，缺省排队——引擎语义由
//                 engine/tests/steer-semantics.test.ts 钉）
// 加 vaulted 镜像钉（isVaultedMutation 含 steerNow——重放对 MOVED 队列的
// 错杀面，α2 recallSteer 同族法）。
import { describe, it, expect, afterEach } from "vitest";
import WebSocket from "ws";
import { createUiServer, isVaultedMutation, type UiDriverPort, type UiServer } from "../src/index.js";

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

interface SubmitCall { text: string; opts: Record<string, unknown> | undefined }
interface LaneRecorder {
  submits: SubmitCall[];
  steerNowCalls: unknown[];
}

/** The scripted lane: records submit opts verbatim; steerNow answers by the
 * α2 CAS script (index===0 && text==="hit" → true). withSteerNow=false gives
 * the capability gate's negative. */
function scriptedLane(withSteerNow: boolean): UiDriverPort & { __rec: LaneRecorder } {
  const rec: LaneRecorder = { submits: [], steerNowCalls: [] };
  const port: UiDriverPort & { __rec: LaneRecorder } = {
    __rec: rec,
    subscribe: () => () => {},
    getStatus: () => ({ live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "default" }),
    getHistory: () => [],
    onHistory: () => () => {},
    onLoopEvent: () => () => {},
    submit: (text: string, opts?: Record<string, unknown>) => {
      rec.submits.push({ text, opts });
      return "steered";
    },
    interrupt: () => {},
    setMode: () => {},
    answerPermission: () => false,
    resume: async () => ({ ok: true }),
    listSlashCommands: () => [],
    sessions: async () => [],
    recallSteer: () => false,
    ...(withSteerNow
      ? {
          steerNow: (i: number, t: string): boolean => {
            rec.steerNowCalls.push([i, t]);
            return i === 0 && t === "hit";
          },
        }
      : {}),
  };
  return port;
}

interface Client { ws: WebSocket; frames: unknown[]; open: Promise<void> }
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
const send = (c: Client, op: Record<string, unknown>): number => {
  const id = nextId++;
  c.ws.send(JSON.stringify({ t: "op", id, op }));
  return id;
};

const boot = async (driver: UiDriverPort): Promise<{ server: UiServer; client: Client }> => {
  const server = await createUiServer({ driver, token: "t" });
  servers.push(server);
  const client = connect(server.port);
  await client.open;
  client.ws.send(JSON.stringify({ t: "auth", token: "t" }));
  await until(() => client.frames.some((f) => (f as { t?: string }).t === "history"), "initial replay");
  return { server, client };
};

describe("Task 4 — steer 语义的 server op 面（spec §3）", () => {
  it("submit 的 steer 档：absent ≡ queue（opts 不含 steer 键——老客户端协议缺省）；\"now\" 透传；他值 typed 早拒", async () => {
    const lane = scriptedLane(true);
    const { client } = await boot(lane);

    // 老客户端：不带 steer 字段 → opts 不含 steer 键（≡ 缺省 queue）。
    const id1 = send(client, { op: "submit", text: "排队" });
    await until(() => result(client, id1) !== undefined, "bare submit replies");
    expect(result(client, id1)?.ok).toBe("steered");
    expect(lane.__rec.submits).toHaveLength(1);
    // server 恒传一个 opts 对象——缺省档的钉面是「steer 键不在场」（零
    // fabrication，老 driver 的 submit 忽略未知键也不受影响）。
    expect("steer" in (lane.__rec.submits[0]!.opts ?? {})).toBe(false);

    // 显式 queue：合法值，opts 仍不带 steer（缺省即 queue，不下发冗余档）。
    const id2 = send(client, { op: "submit", text: "排队2", steer: "queue" });
    await until(() => result(client, id2) !== undefined, "queue submit replies");
    expect(result(client, id2)?.ok).toBe("steered");
    expect(lane.__rec.submits[1]!.opts && "steer" in lane.__rec.submits[1]!.opts!).toBe(false);

    // 显式 now：透传给 driver。
    const id3 = send(client, { op: "submit", text: "插队", steer: "now" });
    await until(() => result(client, id3) !== undefined, "now submit replies");
    expect(lane.__rec.submits[2]!.opts).toEqual({ steer: "now" });

    // 非法值：typed 早拒，driver 未被调。
    const before = lane.__rec.submits.length;
    const id4 = send(client, { op: "submit", text: "坏档", steer: "later" });
    await until(() => result(client, id4) !== undefined, "bad steer replies");
    expect(result(client, id4)?.err).toContain("submit steer must be");
    expect(lane.__rec.submits).toHaveLength(before);
  });

  it("steerNow：typed 门（坏 index/text 早拒、driver 不被调）+ reply 直传 + 能力门干净拒答", async () => {
    const lane = scriptedLane(true);
    const { client } = await boot(lane);

    // typed 早拒：非整数 / 负数 / 非 string。
    for (const bad of [
      { op: "steerNow", index: 1.5, text: "t" },
      { op: "steerNow", index: -1, text: "t" },
      { op: "steerNow", index: "0", text: "t" },
      { op: "steerNow", index: 0 },
    ]) {
      const id = send(client, bad);
      await until(() => result(client, id) !== undefined, `bad steerNow ${JSON.stringify(bad)} replies`);
      expect(result(client, id)?.err).toMatch(/steerNow needs (index|text)/);
    }
    expect(lane.__rec.steerNowCalls).toHaveLength(0);

    // reply 直传：CAS 命中 true / miss false。
    const hit = send(client, { op: "steerNow", index: 0, text: "hit" });
    await until(() => result(client, hit) !== undefined, "steerNow hit replies");
    expect(result(client, hit)?.ok).toBe(true);
    const miss = send(client, { op: "steerNow", index: 0, text: "miss" });
    await until(() => result(client, miss) !== undefined, "steerNow miss replies");
    expect(result(client, miss)?.ok).toBe(false);
    expect(lane.__rec.steerNowCalls).toEqual([[0, "hit"], [0, "miss"]]);

    // 能力门：无该方法的 driver 干净拒答 + 连接存活（后续 submit 仍通）。
    const bare = scriptedLane(false);
    const { client: c2 } = await boot(bare);
    const id5 = send(c2, { op: "steerNow", index: 0, text: "hit" });
    await until(() => result(c2, id5) !== undefined, "capability gate replies");
    expect(result(c2, id5)?.err).toBe("steerNow not supported by this driver");
    const alive = send(c2, { op: "submit", text: "仍活" });
    await until(() => result(c2, alive) !== undefined, "connection still alive");
    expect(result(c2, alive)?.ok).toBe("steered");
  });

  it("vaulted 镜像：steerNow 入 isVaultedMutation（α2 CAS 同族法——mid-flap 重放不对 MOVED 队列重发抢占）", () => {
    expect(isVaultedMutation({ op: "steerNow", index: 0, text: "t" })).toBe(true);
  });
});
