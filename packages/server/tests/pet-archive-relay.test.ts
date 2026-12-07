// 2026-12-03 §2.2 —— 归档 pet 会话的史中继过滤（Task 2，先红后绿）：主窗
// 打开归档/活 pet 会话（sid "pet" 或 pet-YYYYMMDD-HHMMSS）时，两个主史发送面
// （auth 全量重放 + onHistory delta 中继）过共享投影——沉默拍、[脉搏] 标记、
// 光杆标记不出现在主界面；判据窄到时间戳形状，用户自建会话名（pet-foo）与
// 其他一切会话**字节不变**（entries 原样过线，标记与沉默行逐字保留）。
// 会话 id 取自状态帧面：UiDriverPort 无 getSessionId——getStatus().sessionId
// 是唯一真值源（与 index.ts 的 state 帧同源）。delta 批按**全史邻接**投影
// （批是 getHistory() 的尾段）——批内邻接会把「user 行在前一推送、答案在本
// 批」误判成沉默拍静默丢弃（主窗追问答案消失——本弧要修的静默丢数据类）。
import { describe, it, expect, afterEach } from "vitest";
import WebSocket from "ws";
import { createUiServer, type UiDriverPort, type UiServer } from "../src/index.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const servers: UiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

interface Frame {
  t?: string;
  entries?: unknown[];
  reset?: boolean;
}

/** 主车道假 driver：getHistory/onHistory 同一份数组（appendHistory 的先记后
 *  发语义——批内元素与全史尾段同对象引用，身份对齐判定成立）。
 *  resume 走 faithful 换会话序（loadHistoryFn 的镜像）；状态面同真 driver
 *  的 cache-then-serve（getStatus() 服务缓存快照，id 轮换置空走惰性重建
 *  ——帧时刻读取必须与帧内容一致，fix-round-1 的 High 正是这里的失配）。 */
function relayDriver(sessionId: string | undefined): UiDriverPort & {
  setHistory: (entries: unknown[]) => void;
  push: (...entries: unknown[]) => void;
} {
  let sid = sessionId ?? "";
  let history: unknown[] = [];
  let snapshot: { live: { reasoning: string; answer: string; busyTools: unknown[] }; busy: boolean; mode: string; sessionId?: string } | null = null;
  const statusCbs = new Set<() => void>();
  const historyCbs = new Set<(entries: readonly unknown[], reset: boolean) => void>();
  const buildStatus = () => ({
    live: { reasoning: "", answer: "", busyTools: [] },
    busy: false,
    mode: "workspace",
    ...(sid !== "" ? { sessionId: sid } : {}),
  });
  // 真 driver 的 setSessionId（fix-round-1 后）：轮换 id 并失效缓存快照。
  const setSessionId = (id: string): void => {
    sid = id;
    snapshot = null;
  };
  const resetHistory = (): void => {
    const full = [...history];
    for (const cb of [...historyCbs]) cb(full, true);
  };
  const emitStatus = (): void => {
    snapshot = buildStatus();
    for (const cb of [...statusCbs]) cb();
  };
  return {
    setHistory: (entries) => { history = entries; },
    push: (...entries) => {
      if (entries.length === 0) return;
      history = [...history, ...entries];
      for (const cb of [...historyCbs]) cb([...entries], false);
    },
    subscribe: (cb) => (statusCbs.add(cb), () => statusCbs.delete(cb)),
    getStatus: () => (snapshot ??= buildStatus()),
    getHistory: () => history,
    onHistory: (cb) => (historyCbs.add(cb), () => historyCbs.delete(cb)),
    onLoopEvent: () => () => {},
    submit: () => "started",
    interrupt: () => {},
    resume: async (id: string) => {
      history = [...(SWAP_LIBRARY.get(id) ?? [])];
      // fix-round-1（Task 2 High）后的固定序：id 轮换先于 reset 发射。旧序
      // （reset 先发、轮换在后）下帧时刻 getStatus() 仍服务旧 id 的缓存快照
      // ——非 pet→pet 归档重放不过投影、pet→非 pet 反向误投影，两条 headline
      // 钉在旧序上必红（换回旧序即红，是本套的回退钉）。
      setSessionId(id);
      resetHistory();
      emitStatus();
      return { ok: true };
    },
    setMode: () => {},
    answerPermission: () => false,
    listSlashCommands: () => [],
    sessions: async () => [],
    rewind: async () => "rewound",
  };
}

/** resume 可换入的会话库（id → 全量史）。 */
const SWAP_LIBRARY: ReadonlyMap<string, readonly unknown[]> = new Map([
  ["pet-20261124-135332", [
    { kind: "user", text: "在吗" },
    { kind: "assistant", text: "在的" },
    { kind: "assistant", text: "（沉默。）" },
    { kind: "assistant", text: "[脉搏] 说了一句。" },
    { kind: "assistant", text: "[脉搏]" },
    { kind: "notice", text: "普通通知" },
  ]],
  ["wudao-mvzdziw0-90bcb7d9", [
    { kind: "user", text: "主窗问题" },
    { kind: "assistant", text: "主窗回答" },
    { kind: "assistant", text: "（沉默。）" },
    { kind: "assistant", text: "[脉搏] 主窗也有拍。" },
  ]],
]);

async function authed(
  sessionId: string | undefined,
  seed?: unknown[],
): Promise<{ c: { ws: WebSocket; frames: Frame[] }; driver: ReturnType<typeof relayDriver> }> {
  const driver = relayDriver(sessionId);
  if (seed !== undefined) driver.setHistory(seed);
  const server = await createUiServer({ driver });
  servers.push(server);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
  const frames: Frame[] = [];
  const open = new Promise<void>((resolve) => ws.once("open", resolve));
  ws.on("message", (data) => frames.push(JSON.parse(String(data)) as Frame));
  await open;
  ws.send(JSON.stringify({ t: "auth", token: server.token }));
  await until(() => frames.some((f) => f.t === "history"), "initial replay");
  return { c: { ws, frames }, driver };
}

const historyFrames = (frames: Frame[]): Frame[] => frames.filter((f) => f.t === "history");

/** 真机归档 pet 史形状：问答对、沉默拍、标记拍、光杆标记、通知。 */
const RAW = [
  { kind: "user", text: "在吗" },
  { kind: "assistant", text: "在的" },
  { kind: "assistant", text: "（沉默。）" },
  { kind: "assistant", text: "[脉搏] 说了一句。" },
  { kind: "assistant", text: "[脉搏]" },
  { kind: "notice", text: "普通通知" },
];
const PROJECTED = [
  { kind: "user", text: "在吗" },
  { kind: "assistant", text: "在的" },
  { kind: "assistant", text: "说了一句。" },
  { kind: "notice", text: "普通通知" },
];

describe("2026-12-03 §2.2 —— 归档 pet 会话史中继过共享投影", () => {
  it("auth 重放：归档形 pet-YYYYMMDD-HHMMSS 过投影（沉默拍/光杆标记不进、标记剥除）", async () => {
    const { c } = await authed("pet-20261124-135332", RAW);
    const f = historyFrames(c.frames)[0];
    expect(f?.entries).toEqual(PROJECTED);
    expect(f?.reset).toBe(true);
  });

  it("auth 重放：活 pet 会话（sid \"pet\"）同过投影", async () => {
    const { c } = await authed("pet", RAW);
    expect(historyFrames(c.frames)[0]?.entries).toEqual(PROJECTED);
  });

  it("auth 重放：非 pet 会话字节不变——沉默行与标记逐字原样过线", async () => {
    const { c } = await authed("wudao-mvzdziw0-90bcb7d9", RAW);
    expect(historyFrames(c.frames)[0]?.entries).toEqual(RAW);
  });

  it("auth 重放：老 driver 形状（状态无 sessionId 字段）字节不变", async () => {
    const { c } = await authed(undefined, RAW);
    expect(historyFrames(c.frames)[0]?.entries).toEqual(RAW);
  });

  it("auth 重放：用户自建会话名 pet-foo 不误伤（字节不变）", async () => {
    const { c } = await authed("pet-foo", RAW);
    expect(historyFrames(c.frames)[0]?.entries).toEqual(RAW);
  });

  it("onHistory delta：user 行在前一推送、答案在本批——答案保留（全史邻接）", async () => {
    const { c, driver } = await authed("pet-20261124-135332", [{ kind: "user", text: "追问" }]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "答" });
    await until(() => historyFrames(c.frames).length > 0, "delta frame");
    const f = historyFrames(c.frames)[0];
    expect(f?.entries).toEqual([{ kind: "assistant", text: "答" }]);
    expect(f?.reset).toBeUndefined();
  });

  it("onHistory delta：沉默拍整批剔除（空帧落地）；标记拍剥标记", async () => {
    const { c, driver } = await authed("pet", [
      { kind: "user", text: "在吗" },
      { kind: "assistant", text: "在的" },
    ]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "（沉默。）" });
    await until(() => historyFrames(c.frames).length > 0, "silent-beat frame");
    expect(historyFrames(c.frames)[0]?.entries).toEqual([]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "[脉搏] 说了。" });
    await until(() => historyFrames(c.frames).length > 0, "beat frame");
    expect(historyFrames(c.frames)[0]?.entries).toEqual([{ kind: "assistant", text: "说了。" }]);
  });

  it("onHistory delta：生产者形状的说话拍（未标记无引导者行）保留（终审 C1 运行时脸）", async () => {
    // 2026-12-03 终审 C1：UI 史脸契约=未标记自述行即拍。live 生产者（Plan8.6
    // agent-driver settle）落史前已剥 [脉搏] 标记——中继面上的说话拍就是这种
    // 未标记行；旧标记判把它当沉默整批丢（归档 pet 会话里所有说话消失）。
    const { c, driver } = await authed("pet", [
      { kind: "user", text: "在吗" },
      { kind: "assistant", text: "在的" },
    ]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "今天有条新闻挺有意思，说给你听。" });
    await until(() => historyFrames(c.frames).length > 0, "live beat frame");
    expect(historyFrames(c.frames)[0]?.entries).toEqual([
      { kind: "assistant", text: "今天有条新闻挺有意思，说给你听。" },
    ]);
  });

  it("onHistory delta：非 pet 会话字节不变——沉默行与标记逐字原样过线", async () => {
    const { c, driver } = await authed("wudao-main-1", [{ kind: "user", text: "在吗" }]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "（沉默。）" }, { kind: "assistant", text: "[脉搏] 拍。" });
    await until(() => historyFrames(c.frames).length > 0, "delta frame");
    expect(historyFrames(c.frames)[0]?.entries).toEqual([
      { kind: "assistant", text: "（沉默。）" },
      { kind: "assistant", text: "[脉搏] 拍。" },
    ]);
  });

  it("onHistory delta：用户自建会话名 pet-foo 不误伤（字节不变——两缝同钉）", async () => {
    const { c, driver } = await authed("pet-foo", [{ kind: "user", text: "在吗" }]);
    c.frames.length = 0;
    driver.push({ kind: "assistant", text: "（沉默。）" }, { kind: "assistant", text: "[脉搏] 拍。" });
    await until(() => historyFrames(c.frames).length > 0, "delta frame");
    expect(historyFrames(c.frames)[0]?.entries).toEqual([
      { kind: "assistant", text: "（沉默。）" },
      { kind: "assistant", text: "[脉搏] 拍。" },
    ]);
  });
});

describe("fix-round-1 —— 换会话 reset 帧的投影门控（headline 钉）", () => {
  it("resume 换入 pet 归档：reset 帧过投影——帧时刻读到的 id 是新会话的（沉默拍不落主窗）", async () => {
    // 主入口路径：会话列表 → resume 一个 pet 归档。旧序（reset 发射先于 id
    // 轮换+快照刷新）下帧时刻 getStatus() 服务旧 id → 重放不过投影。
    const { c } = await authed("wudao-main-1", [{ kind: "user", text: "主窗在跑" }]);
    c.frames.length = 0;
    c.ws.send(JSON.stringify({ t: "op", id: 91, op: { op: "resume", id: "pet-20261124-135332" } }));
    await until(() => historyFrames(c.frames).some((f) => f.reset === true), "swap reset frame");
    const f = historyFrames(c.frames).find((x) => x.reset === true);
    expect(f?.entries).toEqual(PROJECTED);
  });

  it("resume 从 pet 归档换入非 pet：reset 帧字节不变——旧 pet id 不得门控新会话的帧", async () => {
    // 反向：旧序下帧时刻仍读到 pet id → 非 pet 转录被误投影（沉默行被丢、
    // 标记被剥）——字节不变性破，静默丢转录。
    const { c } = await authed("pet-20261124-135332", [{ kind: "user", text: "宠物旧史" }]);
    c.frames.length = 0;
    c.ws.send(JSON.stringify({ t: "op", id: 92, op: { op: "resume", id: "wudao-mvzdziw0-90bcb7d9" } }));
    await until(() => historyFrames(c.frames).some((f) => f.reset === true), "swap reset frame");
    const f = historyFrames(c.frames).find((x) => x.reset === true);
    expect(f?.entries).toEqual([
      { kind: "user", text: "主窗问题" },
      { kind: "assistant", text: "主窗回答" },
      { kind: "assistant", text: "（沉默。）" },
      { kind: "assistant", text: "[脉搏] 主窗也有拍。" },
    ]);
  });
});
