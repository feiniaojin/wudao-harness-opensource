// @wudao-org/server — the localhost protocol server for an AgentDriver (M43-A
// §2). node:http serves the static frontend (placeholder when absent) and
// carries three protocol faces on ONE server instance: the WS endpoint
// (v1-A contract, 改形期逃生阀), POST /op (A0 传输改形 H1 — op 一问一答),
// and GET /events (SSE 下行：state/history/event 扇出 + 分类补发); `ws` is
// the ONLY new runtime dependency. The server
// is transport-only: it relays the driver's two channels (append-only history,
// small full-snapshot status) and ops, and owns none of the agent logic — the
// driver is injected as the structural UiDriverPort below (the CLI's
// AgentDriver satisfies it; this package never imports the CLI, keeping the
// workspace graph acyclic).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
// 2026-12-03 §3 — pushPetSpoke 的截断帽（代理对安全；pet-turns.ts 的
// spokeNaturally 同源依赖，core 早已是本包运行时依赖）。
import { truncateSafe } from "@wudao-org/core";
// ω99-242 — the crash-recovery coordinator's server-facing slice + the
// status row type (the recoveryStatus op's reply shape). The coordinator
// itself lives in recovery.ts; this file only mounts it like petDriver.
import type { RecoveryStatusRow } from "./recovery.js";

export type {
  RecoveryJournalEntry,
  RecoveryJournalFold,
  FoldSessionState,
  RecoveryObservation,
  RecoveryClassification,
  RecoverySettle,
  RecoveryPort,
  RecoveryStatusRow,
  RecoveryCoordinatorOptions,
  RecoveryCoordinator,
} from "./recovery.js";
export {
  createRecoveryJournal,
  foldRecoveryLines,
  classifyRecovery,
  createRecoveryCoordinator,
  RECOVERY_INTERVAL_MS,
  RECOVERY_CONCURRENCY,
  RECOVERY_ROTATION_BOUND,
} from "./recovery.js";

/** Loopback hostnames the Host header may carry (DNS-rebinding guard). */
const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Close codes (documented in PROTOCOL.md). */
const CLOSE_WRONG_HOST = 4403;
const CLOSE_AUTH_FAILED = 4401;
const CLOSE_SINGLE_CLIENT = 4000;

/** ω99-225: the resume verdict relayed verbatim — a structural mirror of the
 *  CLI's ResumeOutcome (this package never imports the CLI; the shapes are
 *  kept identical by the twin tests in each package). `occupied` carries the
 *  live lease holder's pid so the web can tell a busy session from a missing
 *  one instead of guessing off the old bare boolean. */
import {
  PET_LANE_SESSION_ID,
  PetHistoryTurnWire,
  ResumeOutcome,
  UiDriverPort,
  UiPetDriverPort,
  UiRecoveryPort,
  type LaneDriverPort,
} from "./ports.js";
export type { ResumeOutcome, UiDriverPort, UiPetDriverPort, UiRecoveryPort, PetHistoryTurnWire, LaneDriverPort } from "./ports.js";
// 多 driver 并发弧 B —— 车道表（lane table）：driver 具名槽泛化为
// main + 副车道（key=sessionId）的可寻址集合；装配/订阅簿记在 lanes.ts。
import { assertMountableLaneSid, createLaneTable, MAIN_LANE_SID, type LaneTable } from "./lanes.js";
import { petTurnsFromHistory, petConversationEntries, petConversationBatch, isPetConversationId } from "./pet-turns.js";
import { createPetWorkspaceCache } from "./pet-workspace-cache.js";
export { PET_LANE_SESSION_ID } from "./ports.js";
// 拆分运动（借鉴弧 δ 顺带件，file-size 棘轮）：petTurnsFromHistory 纯函数
// 外提至 pet-turns.ts（逐字节搬家；本行 re-export 维持既有公共面）。
export { petTurnsFromHistory } from "./pet-turns.js";

/** M85-pet §2（Task 2 转来的遗留收口）—— petNewSession 的服务端稳定化：
 *  busy===false 可先于最后一条史落盘，仅靠 UI idle 门控不充分——轮换前若
 *  pet 车道运行中，先 interrupt 再等其状态离开 busy。事件驱动（状态帧的同一
 *  订阅——driver 每次状态变化都 emit），带硬上限：卡死车道不得吃掉用户的
 *  新会话点击（明确意图，超时仍执行）。idle 进门零动作（不 interrupt——
 *  「点新会话」本身不是停跑令）。 */
export async function interruptAndWaitPetIdle(pet: UiPetDriverPort, capMs: number): Promise<void> {
  const busy = (): boolean => {
    const st = pet.getStatus() as { busy?: unknown } | null | undefined;
    return typeof st === "object" && st !== null && st.busy === true;
  };
  if (!busy()) return;
  pet.interrupt();
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(cap);
      unsub();
      resolve();
    };
    const unsub = pet.subscribe(() => { if (!busy()) finish(); });
    const cap = setTimeout(finish, capMs);
  });
}

/** doc-138 — the host-mounted prompt-history face (the ui host closes over
 *  the launch workspaceRoot and the engine's history.jsonl helpers; the
 *  server stays transport-only). append is fire-and-forget BY CONTRACT: the
 *  implementation swallows its own failures — a history write must never
 *  break a submit, and a broken history must never break a read. */
export interface UiPromptHistoryPort {
  /** Record one submitted prompt (server-side, at the submit op's dispatch —
   *  the web's equivalent of the TUI's client-side append). */
  append(text: string): void;
  /** This project's prompts, oldest→newest (the up-arrow walk direction). */
  load(): Promise<readonly string[]>;
}

export interface UiServerOptions {
  readonly driver: UiDriverPort;
  /** ω99-235: the pet lane's driver (the desktop sprite's own isolated
   *  session — the narrow surface the pet ops and the state frame's `pet`
   *  field need). OPTIONAL like the settings ops: absent → petSubmit/
   *  petInterrupt/petAnswerPermission answer a clean "pet ops not supported
   *  by this driver", state frames carry no `pet` field (old-server shape),
   *  and the web relay degrades to the main lane — today's single-lane
   *  behavior, byte-identical. */
  readonly petDriver?: UiPetDriverPort;
  /** ω99-242 — the crash-recovery coordinator (boot 时观察-分类-认领-限流恢复
   *  的服务面挂载). OPTIONAL like petDriver: absent → the recoveryStatus op
   *  answers "recovery not supported by this server", the submit op's
   *  invalidation call is skipped, and the orphan self-exit exits exactly as
   *  before (byte-identical legacy behavior). */
  readonly recovery?: UiRecoveryPort;
  /** doc-138 — the composer's cross-session prompt history (the SAME
   *  `<WUDAO_GLOBAL_HOME>/history.jsonl the TUI/REPL keep; ui.ts closes over
   *  the launch workspaceRoot). OPTIONAL like petDriver/recovery: absent →
   *  the promptHistory op answers "prompt history not supported by this
   *  server" and submits append nothing (byte-identical legacy behavior —
   *  history must never break a submit, in either direction). */
  readonly promptHistory?: UiPromptHistoryPort;
  /** 多 driver 并发弧 B —— 副车道表（key=sessionId）：同一宿主进程并发的
   *  第二…第 N 个 driver 会话（每车道独立会话/租约/run）。OPTIONAL like
   *  petDriver：缺省（undefined/空表）= 今日单车道行为字节不变——状态帧
   *  无 lanes 字段、历史帧无 sid、写 op 无 sid 路由。挂载后：状态帧携带
   *  lanes（副车道状态映射）、副车道历史帧带 sid、七个交互写 op（submit/
   *  interrupt/setMode/answerPermission/recallSteer/answerAskUser/
   *  detachToolCall）接受可选 sid 寻址（见 PROTOCOL.md Lanes 节）。key 不得
   *  为保留字 "main"/"pet"（构造期 fail-closed 拒——pet 车道走 petDriver
   *  具名槽与 petXxx op 面，不参与 sid 寻址）。 */
  readonly laneDrivers?: ReadonlyMap<string, LaneDriverPort>;
  /** 0.4.0 集成缝：车道工厂——resume 带 sid 且车道未挂时调用（返回该车道
   *  的 driver port）。缺省=未挂的 sid 干净拒（弧 B 原行为）。ui.ts 传入
   *  LaneManager 的 open 工厂即可打通「web 发 resume {id,sid} → 副车道
   *  自动创建」的并发链路。 */
  readonly laneFactory?: (sessionId: string, sid: string) => Promise<LaneDriverPort>;
  /** PB-2 — 探针遥测 bus（OPTIONAL like petDriver：缺省=三 op 干净拒答、零
   *  probe 帧、零订阅，字节形状不变）。 */
  readonly probeBus?: UiProbeBusPort;
  /** TCP port; 0 (default) picks a free ephemeral port. */
  readonly port?: number;
  /** Bind address — loopback only; anything else is refused (fail-closed). */
  readonly host?: string;
  /** The built web frontend's directory; absent → the protocol placeholder. */
  readonly staticDir?: string;
  /** Shared-secret; generated (32B, base64url) when absent. Never in a URL
   *  query or the process list — only the printed fragment carries it. */
  readonly token?: string;
  /** First-frame auth window (default 5000ms). */
  readonly authTimeoutMs?: number;
  /** Heartbeat interval for ws ping/pong (default 30000ms). */
  readonly pingIntervalMs?: number;
  /** A0 传输改形 H1（spec 2026-12-06-transport-http-sse.md §2.1）—— SSE
   *  下行车道（GET /events）参数。pingMs: `: ping` 注释行注活间隔（默认
   *  15000ms——写失败/缓冲积压即断开清扫，是 WS pong 清扫职责的 SSE 对应
   *  物）；ringCapacity: 分类补发环形容量（默认 2048 帧，≥ 重连退避上限 ×
   *  帧率峰值的量级；溢出按类降级——history 降级 reset 全量重放、event 注
   *  gap）。 */
  readonly sse?: {
    readonly pingMs?: number;
    readonly ringCapacity?: number;
  };
  /** Accepted setMode values (default: the harness's three modes). */
  readonly modes?: readonly string[];
  /** ω-3a: the mutation idempotency vault's knobs (TTL / entry cap / clock
   *  seam — tests inject a mutable clock). Defaults: 5 min, 256 entries,
   *  Date.now. */
  readonly idempotency?: {
    readonly ttlMs?: number;
    readonly maxEntries?: number;
    readonly now?: () => number;
  };
  // ω99-225 — the orphan sidecar's self-exit seams (tests inject all
  // three; production runs the byte-stable defaults). A sidecar whose parent
  // app crashed/force-quit never ran its exit cleanup — it holds live session
  // leases forever and every later resume of those sessions is refused. The
  // sweep lives in the EXISTING pinger interval (no new timer): parent gone
  // (ppid reparented to 1 — POSIX semantics, the desktop's current form) AND
  // no authenticated client for `orphanGraceMs` → one stderr receipt + exit(0).
  /** Parent-pid probe (default `() => process.ppid`). 1 = orphaned. */
  readonly getPpid?: () => number;
  /** Exit seam (default `process.exit`) — the sweep calls exit(0). */
  readonly exit?: (code: number) => void;
  /** Zero-client grace before the orphan exits (default 20000ms). */
  readonly orphanGraceMs?: number;
}

export interface UiServer {
  readonly port: number;
  readonly token: string;
  readonly url: string;
  /** 多 driver 弧 B —— 开：运行时挂载一条副车道（订阅状态/史中继 + 推一帧
   *  状态——lanes 字段增行）。同 sid 同 driver 幂等；换 driver 原子替换；
   *  保留字（"main"/"pet"）与坏形状 throw（fail-closed）。 */
  mountLane(sid: string, driver: LaneDriverPort): void;
  /** 多 driver 弧 B —— 关：卸载一条副车道（退订 + 删表 + 推一帧状态）。
   *  返回是否确有关闭：未挂的 sid 与 "main" 恒 false（幂等）。 */
  closeLane(sid: string): boolean;
  /** A0 传输改形 H1 —— SSE 下行车道的只读诊断面（放大缺陷的可观测锚：
   *  补发环的条目数/字节数/reset 条目数 + 当前订阅者的存活与积压）。
   *  resetEntries 恒为 0 是硬不变量——全量 reset 进环即放大源（真机
   *  0.5.69：MB 级全量躺环 → 重连重放 + 再判降级 = 逐轮放大）。 */
  sseDiagnostics(): SseDiagnostics;
  /** 2026-12-03 §3 —— 说话帧推送面：宠物车道收口判定「说出口」时由
   *  cli 侧调用（文本随帧走，弹泡不等重拉史）。截 500 代理对安全
   *  （core truncateSafe）；空串不发（fail-closed：无话可说不弹泡）；
   *  无已认证客户端时静默空操作（同 send 的既有语义）。 */
  pushPetSpoke(text: string): void;
  close(): Promise<void>;
}

/** A0 传输改形 H1 —— SSE 车道的只读诊断（测试与运维观测面）。 */
export interface SseDiagnostics {
  /** The replay ring's current entry count (bounded by the ring capacity). */
  readonly ringEntries: number;
  /** Ring entries that hold a full-transcript reset — MUST be 0（reset 是
   *  一次性局部投递，不进环）。 */
  readonly resetEntries: number;
  /** Bytes retained by the ring — the memory proxy（不随订阅次数线性涨）。 */
  readonly ringBytes: number;
  /** A1 多订阅者——当前订阅者总数（平权共存的可观测锚）。 */
  readonly subscriberCount: number;
  /** The FIRST live subscriber's state (null when nobody is subscribed)——
   *  单订阅时代的既有字段，向后兼容保留。 */
  readonly subscriber: {
    readonly alive: boolean;
    readonly bufferedBytes: number;
  } | null;
}

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

// Host header → hostname (strip the :port; keep the bracketed v6 form).
function hostName(host: string | undefined): string {
  if (host === undefined) return "";
  if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
  const idx = host.indexOf(":");
  return idx === -1 ? host : host.slice(0, idx);
}

// ω-3a — the mutation idempotency vault (adapted from nanobot's WS vault,
// channels/websocket/runtime.py: _WebUIRequestOperation + the request map).
// Client MUTATIONS carrying a client-instance qualifier are keyed by
// `cid` + the op envelope's id: a retry with the same payload digest JOINS
// the in-flight execution (never re-executes), a retry after completion
// replays the cached result, and the same id with a different payload gets
// an explicit conflict error. Reads are NEVER vaulted — a TTL-cached read
// would serve stale data (the vault is for exactly-once side effects, not
// freshness); ops without a cid (old clients) keep today's behavior.
// 多 driver 并发弧 B 的顺带件（file-size 棘轮：index.ts 白名单帽只收不
// 涨）：isVaultedMutation / canonicalJson / VaultEntry 三段纯函数/类型外提
// 至 vault.ts（逐字节搬家），re-export 门面维持既有公共面。
import { canonicalJson, isVaultedMutation, type VaultEntry } from "./vault.js";
export { isVaultedMutation } from "./vault.js";
// PB-2（探针基础设施弧）— ProbeBus 的 WS 中继（三读面 op + {t:"probe"} 帧）。
import { createProbeRelay, type UiProbeBusPort } from "./probe.js";
export type { ProbeEventWire, UiProbeBusPort, ProbeCat } from "./probe.js";

export async function createUiServer(opts: UiServerOptions): Promise<UiServer> {
  const host = opts.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") {
    throw new Error(`wudao ui refuses to bind ${host}: loopback only (v1-A)`);
  }
  // 多 driver 弧 B —— 副车道 key 的构造期校验（host 校验同位、同族：任何
  // 保留字/坏形状都在开端口之前拒，绝不带病上车）。
  for (const sid of opts.laneDrivers?.keys() ?? []) assertMountableLaneSid(sid);
  const token = opts.token ?? randomBytes(32).toString("base64url");
  const authTimeoutMs = opts.authTimeoutMs ?? 5_000;
  const pingIntervalMs = opts.pingIntervalMs ?? 30_000;
  const modes = opts.modes ?? ["workspace", "ask", "auto", "plan"];
  const idemTtlMs = opts.idempotency?.ttlMs ?? 300_000;
  const idemMaxEntries = opts.idempotency?.maxEntries ?? 256;
  const idemNow = opts.idempotency?.now ?? ((): number => Date.now());
  // ω99-225: byte-stable defaults — with no injection the ONLY new behavior
  // is the orphan condition firing (a live app never trips it: its sidecar's
  // ppid is the app, hidden-tray webviews keep their WS, and a booting app
  // holds ppid != 1 through the connect window).
  const getPpid = opts.getPpid ?? ((): number => process.ppid);
  const exitFn = opts.exit ?? ((code: number): void => process.exit(code));
  const orphanGraceMs = opts.orphanGraceMs ?? 20_000;

  // ω-3a — the vault itself. Keyed by `<cid>:<op id>`: the envelope's id is
  // per-client-process monotonic (a page reload restarts it at 1), so the
  // client-instance qualifier keeps a reloaded page from joining or
  // conflicting with the previous page's ops. In-memory by design (a server
  // restart loses it — same trade as nanobot; the client replays and the op
  // simply re-executes). Pruned lazily on access: no timers to unref.
  const vault = new Map<string, VaultEntry>();
  const pruneVault = (): void => {
    const now = idemNow();
    for (const [key, entry] of vault) {
      if (entry.done && entry.completedAt !== null && now - entry.completedAt >= idemTtlMs) {
        vault.delete(key);
      }
    }
    const completed = [...vault.entries()]
      .filter(([, entry]) => entry.done && entry.completedAt !== null)
      .sort(([, a], [, b]) => (a.completedAt as number) - (b.completedAt as number));
    for (const [key] of completed.slice(0, Math.max(0, completed.length - idemMaxEntries))) {
      vault.delete(key);
    }
  };

  // ── A0 传输改形 H1：SSE 下行车道（GET /events）的广播底座 ─────────────
  // 全局单调帧序（SSE `id:` 行）+ 分类补发环形 + 单订阅者槽。帧构造逻辑零
  // 改动：relay 侧仍只调 send()，本块只是多一条搬运臂。环形只记可补发类：
  // history（按车道 key：主车道 "history"、副车道 "history:<sid>"）与 event；
  // state 是幂等全量快照——订阅时现推一帧新鲜的（比回放缓存更不陈旧），
  // 不入环；probe 及未知类只走在场直播，永不补发。
  const sseRingCapacity = opts.sse?.ringCapacity ?? 2048;
  /** One ring slot: a replayable frame with its global sequence + replay key
   *  ("history" | "history:<sid>" | "event"). */
  interface SseRingEntry {
    readonly seq: number;
    readonly key: string;
    readonly frame: unknown;
    /** Serialized size of the frame (bytes) — the ring's retention proxy. */
    readonly bytes: number;
  }
  const ring: SseRingEntry[] = [];
  /** Per replay key: the highest seq evicted from the ring. A Last-Event-ID
   *  below this for a key means part of that key's gap is unrecoverable —
   *  history degrades to reset replay, events note a gap. */
  const evictedThrough = new Map<string, number>();
  /** Per lane key: the seq of the last LIVE reset broadcast (全量倾倒）。环
   *  不收 reset 帧（进环即放大源——真机 0.5.69：宠物车道 6782 条消息的全量
   *  reset 躺在环里，重连重放 + 再判降级 = 逐轮放大，CPU 99.8%/RSS 341MB），
   *  但「断线窗口里发生过 reset」必须可裁决——客户端视图已陈旧，重连时给
   *  该车道一帧全量（私有写，不入环）。 */
  const resetSeq = new Map<string, number>();
  /** Per lane key: the seq of the last private full-transcript delivery（引
   *  导首订全量 或 降级全量）。bootstrap 是订阅者私有的（不进环）——但客户
   *  端若在收到它之前断线（Last-Event-ID 落在它之前），它的转录视图是空的
   *  或陈旧的：重连时该车道须再投一帧全量（私有写，仍不进环）。 */
  const transcriptSeq = new Map<string, number>();
  let sseSeq = 0;
  /** A1 多订阅者（2026-12-20 用户裁定：同服务器多客户端平权共存）——订阅
   *  者集取代 A0 单槽顶掉：桌面多窗/浏览器多标签/E2E 同开不互踢。广播对
   *  全员写；停滞清扫按订阅者各自判死（不连坐）。 */
  const sseSubs = new Set<ServerResponse>();
  /** 每订阅者停滞拍数（连续 N 拍注活仍排不空 = 该订阅者挂起——只杀它）。 */
  const sseStall = new Map<ServerResponse, number>();
  /** EventSource 重连退避（ms）——SSE 流首行的 `retry:` 字段，防热重连循环。 */
  const SSE_RETRY_MS = 2000;
  /** 绝对积压上限（64MiB）——挂起端的兜底闸；软判据（注活 tick 的停滞拍数）
   *  才是主清扫手段。 */
  const SSE_MAX_BUFFERED_BYTES = 64 * 1024 * 1024;
  /** 停滞拍数：连续 N 拍注活时上一拍仍排不空 = 挂起端（浏览器不读 → 服务
   *  端缓冲只涨）→ 断开清扫（WS pong 清扫的 SSE 对应物）。 */
  const SSE_STALL_TICKS = 2;
  const sseWrite = (res: ServerResponse, seq: number, frame: unknown): void => {
    if (res.writableEnded || res.destroyed) return;
    res.write(`id: ${seq}\ndata: ${JSON.stringify(frame)}\n\n`);
    // 背压不即杀：一次大写（MB 级全量史）瞬时 backpressure 是正常的——杀
    // 掉会造热重连循环（destroy → EventSource 立刻重连 → 再写再杀，真机
    // 症状之一）。死订阅者由注活 tick 的停滞判据清扫。
    if (res.writableLength > SSE_MAX_BUFFERED_BYTES) res.destroy();
  };
  const ringPush = (entry: Omit<SseRingEntry, "bytes">): void => {
    const json = JSON.stringify(entry.frame) ?? "";
    ring.push({ ...entry, bytes: Buffer.byteLength(json, "utf8") });
    while (ring.length > sseRingCapacity) {
      const evicted = ring.shift();
      if (evicted === undefined) break;
      evictedThrough.set(evicted.key, Math.max(evictedThrough.get(evicted.key) ?? 0, evicted.seq));
    }
  };
  /** Is this frame a full-transcript reset (history + reset:true)? Such frames
   *  are one-shot local deliveries — they MUST NOT sit in the replay ring. */
  const isResetFrame = (frame: unknown): boolean => {
    if (typeof frame !== "object" || frame === null) return false;
    const f = frame as { t?: unknown; reset?: unknown };
    return f.t === "history" && f.reset === true;
  };
  const sseBroadcast = (frame: unknown): void => {
    const seq = ++sseSeq;
    const f = frame as { t?: unknown } | null;
    if (f !== null && typeof f === "object") {
      if (f.t === "history") {
        const sid = (f as { sid?: unknown }).sid;
        const key = typeof sid === "string" ? `history:${sid}` : "history";
        if ((f as { reset?: unknown }).reset === true) {
          // 全量倾倒 = 一次性局部投递——不进环（环只装增量；进环即放大源）。
          resetSeq.set(key, seq);
        } else {
          ringPush({ seq, key, frame });
        }
      } else if (f.t === "event") {
        ringPush({ seq, key: "event", frame });
      }
      // state/probe/其他类不入环（补发语义见 sseBootstrap / 只走直播）。
    }
    for (const sub of sseSubs) sseWrite(sub, seq, frame);
  };

  // The one authenticated client slot (v1-A: single connection; a second
  // client is rejected with a reason). Reconnects re-run the auth handshake
  // and get a full history replay.
  let client: WebSocket | null = null;
  // 改形期 WS 专用臂：字节路径与旧 send 完全一致。result 帧（连接绑定投递
  // 语义 + spec「result 不上 SSE」）与 WS auth 期的连接内重放走这里。
  const sendWs = (frame: unknown): void => {
    if (client !== null && client.readyState === WebSocket.OPEN) client.send(JSON.stringify(frame));
  };
  // 改形期双写扇出：WS 在场发 WS（逃生阀 `WUDAO_TRANSPORT=ws` 语义零变化）；
  // SSE 订阅者在场走 SSE 广播（seq + 补发簿记 + 写订阅者）。
  const send = (frame: unknown): void => {
    sendWs(frame);
    sseBroadcast(frame);
  };
  // 2026-12-03 §2.2 —— 主车道当前会话 id：端口无 getSessionId 面，状态帧的
  // sessionId 字段是唯一真值源（state 帧同源读取；DriverStatus 恒携带）。缺
  // 字段/非串 → ""（判据窄：只有活 "pet" 与归档 pet-YYYYMMDD-HHMMSS 过投影，
  // 其余会话一律原样字节过线）。getStatus 是缓存快照读——每史推送一调无碍。
  const mainSessionId = (): string => {
    const st = opts.driver.getStatus() as { sessionId?: unknown } | null | undefined;
    return typeof st?.sessionId === "string" ? st.sessionId : "";
  };
  // 2026-12-03 §2.2 × A0 帧构造零分叉：主车道全量重放帧的**公共构造点**——
  // WS auth 重放与 SSE sseBootstrap（首订 + 降级兜底）三缝同走这里，pet 会话
  // 的主窗投影只此一个拼写（改判据/拍行契约改一处自动双达）。
  const mainReplayEntries = (): readonly { kind: string; text?: string }[] =>
    isPetConversationId(mainSessionId())
      ? petConversationEntries(opts.driver.getHistory() as readonly { kind: string; text?: string }[])
      : (opts.driver.getHistory() as readonly { kind: string; text?: string }[]);
  const probeRelay = createProbeRelay({ bus: opts.probeBus, send });

  // ω99-225 — orphan bookkeeping. authedConnections counts AUTHED
  // sockets (v1-A: 0 or 1 — a rejected second client or an auth-timeout close
  // never counts); orphanArmedAt stamps the moment that count hit zero. It is
  // armed from BOOT too, so a sidecar whose app died between spawn and the
  // first connect still self-exits; every auth disarms (a tray-hidden
  // webview's WS keeps it disarmed — main.rs hides the window, never kills
  // the page).
  let authedConnections = 0;
  let orphanArmedAt: number | null = Date.now();

  const http: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (!ALLOWED_HOSTS.has(hostName(req.headers.host))) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("forbidden: unrecognized Host");
      return;
    }
    // A0 传输改形 H1 —— 同一 http 实例上并装三条面：HTTP op 面（POST /op）、
    // SSE 下行（GET /events）、静态托管；WS 升级仍走本实例的 upgrade 事件
    // （下方），单实例不变。
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/op") {
      if (req.method !== "POST") {
        res.writeHead(405).end();
        return;
      }
      handleOpPost(req, res, url);
      return;
    }
    if (url.pathname === "/events") {
      if (req.method !== "GET") {
        res.writeHead(405).end();
        return;
      }
      handleEventsGet(req, res, url);
      return;
    }
    void handleStatic(req, res, opts.staticDir);
  });

  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    if (!ALLOWED_HOSTS.has(hostName(req.headers.host))) {
      socket.write(`HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  });

  wss.on("connection", (ws: WebSocket) => {
    let authed = false;
    if (client !== null && client.readyState === WebSocket.OPEN) {
      ws.close(CLOSE_SINGLE_CLIENT, "another client is already connected");
      return;
    }
    const authTimer = setTimeout(() => {
      if (!authed) ws.close(CLOSE_AUTH_FAILED, "auth timeout");
    }, authTimeoutMs);
    authTimer.unref?.();

    ws.on("message", (data) => {
      let frame: unknown;
      try {
        frame = JSON.parse(String(data));
      } catch {
        if (!authed) ws.close(CLOSE_AUTH_FAILED, "first frame must be JSON auth");
        return;
      }
      if (!authed) {
        // First frame MUST be the shared-secret auth. Browsers cannot set
        // custom WS headers, so the token rides the URL fragment and the page
        // JS sends it here — it never appears in any request line.
        if (typeof frame === "object" && frame !== null && (frame as { t?: unknown }).t === "auth" &&
            (frame as { token?: unknown }).token === token) {
          authed = true;
          clearTimeout(authTimer);
          client = ws;
          // ω99-225: a live client disarms the orphan sweep (reconnect
          // within the grace window is the normal app restart flap).
          authedConnections += 1;
          orphanArmedAt = null;
          // ω99-235: #5 — the post-auth initial state frame rides the same
          // dual-lane push (#4): a reconnecting client gets BOTH statuses.
          // A0 改形：连接内重放恒走 WS 专用臂（sendWs）——本序列是 WS 连接
          // 的私产，不扇出到 SSE 订阅者（SSE 有自己的 sseBootstrap）。
          pushState(sendWs);
          // 0.5.10 — pushState 已是纯同步发送（workspace 对走 TTL 缓存，见
          // 其定义处），auth 行序 state→history 由顺序语句天然保持，链退役。
          // 2026-12-03 §2.2 —— 归档/活 pet 会话在主窗打开：auth 全量重放过共
          // 享投影（沉默拍、光杆标记不进主界面，[脉搏] 标记剥除——与宠物窗
          // 拉取面 petHistory 同一拼写，两脸一致）；非 pet 会话 entries 原对象
          // 原样过线（字节不变）。A0 改形：连接内重放恒走 WS 专用臂——本序列
          // 是 WS 连接的私产，不扇出到 SSE（SSE 的 sseBootstrap 走同一
          // mainReplayEntries 缝，两脸同判）。
          sendWs({ t: "history", entries: mainReplayEntries(), reset: true });
          // 多 driver 弧 B —— 副车道的初始重放：带 sid + reset，紧跟主车道
          // 重放之后（lane-aware 客户端据此恢复每车道转录；主车道帧不带 sid
          // ——重连语义与今日字节不变）。无副车道时零帧（缺省零变化）。
          for (const r of laneTable.replay()) {
            sendWs({ t: "history", entries: r.entries, reset: true, sid: r.sid });
          }
          return;
        }
        clearTimeout(authTimer);
        ws.close(CLOSE_AUTH_FAILED, "unauthenticated");
        return;
      }
      handleFrame(frame, ws);
    });

    ws.on("pong", () => {
      (ws as WebSocket & { alive?: boolean }).alive = true;
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      if (client === ws) client = null;
      // ω99-225: only an AUTHED connection was counted — its close re-arms
      // the orphan clock (a fresh timestamp, so a flap never inherits the
      // previous drop's elapsed grace).
      if (authed) {
        authedConnections -= 1;
        if (authedConnections === 0) orphanArmedAt = Date.now();
      }
    });
    ws.on("error", () => { /* close handling above owns the slot */ });
  });

  /** A0 传输改形 H1 —— 双入口（WS handleFrame / HTTP handleOpPost）共享的
   *  op 派发上下文：reply 是入口绑定的原样回执槽（WS result 帧 / HTTP 响
   *  应体）；isLive 是 vault 连接绑定投递的活性门（WS：请求 socket 仍是
   *  已认证 client；HTTP：响应仍待写）——首次执行的回执只在请求连接仍活
   *  时投递，重试由 vault 缓存兜底（ω-3a 连接绑定语义的双入口泛化）。 */
  interface DispatchCtx {
    readonly id: unknown;
    readonly cid: unknown;
    readonly reply: (ok: unknown, err?: string) => void;
    readonly isLive: () => boolean;
  }

  // Op dispatch (post-auth for WS; post-token for HTTP): each op envelope
  // gets exactly one result. ω-3a: for vaulted mutations the reply is
  // intercepted — the FIRST reply settles the vault entry (result cached,
  // joiners flushed); the dispatch below is otherwise untouched, so
  // per-connection execution order stays the synchronous arrival order it
  // always was (no lock introduced). `reply` is transport-bound: WS sends a
  // result frame on the requesting socket, HTTP answers the response — when
  // the requester's own delivery is dropped (connection gone), the vault
  // cache serves the retry instead of landing a duplicate on a new client.
  // A0 传输改形 H1：本体（vault + sid 路由 + op switch）抽成 dispatchOp，
  // WS 与 HTTP 两入口共用（改形期；弧末 WS 入口退役）——两入口的幂等/
  // 寻址语义恒同源，传输层只差搬运。
  const dispatchOp = (o: Record<string, unknown>, ctx: DispatchCtx): void => {
    const { id, cid } = ctx;
    let reply = ctx.reply;
    if (typeof o !== "object" || o === null) {
      reply(undefined, "malformed op");
      return;
    }
    if (typeof id === "number" && typeof cid === "string" && cid.length >= 1 && cid.length <= 128 && isVaultedMutation(o)) {
      const key = `${cid}:${id}`;
      // The digest covers the whole op object — action AND fields in one
      // hash (digest equality implies action equality, the stronger form of
      // nanobot's action-or-digest conflict check).
      const digest = createHash("sha256").update(canonicalJson(o), "utf8").digest("hex");
      pruneVault();
      const existing = vault.get(key);
      if (existing !== undefined) {
        if (existing.digest !== digest) {
          reply(undefined, `conflict: op id ${String(id)} was already used for a different mutation`);
          return;
        }
        if (existing.done) {
          // Completed within the TTL (prune dropped the expired ones): serve
          // the cached outcome — the retry must not re-execute.
          reply(existing.ok, existing.err);
          return;
        }
        // In-flight: JOIN the original execution — await its reply, never
        // re-execute. The joiner's own reply closure carries the same id and
        // send() targets whatever socket is authenticated by then.
        existing.joiners.push(reply);
        return;
      }
      const entry: VaultEntry = {
        action: String(o.op),
        digest,
        done: false,
        ok: undefined,
        err: undefined,
        completedAt: null,
        joiners: [],
      };
      vault.set(key, entry);
      const inner = reply;
      reply = (ok: unknown, err?: string): void => {
        entry.done = true;
        entry.ok = ok;
        entry.err = err;
        entry.completedAt = idemNow();
        // Connection-bound delivery: the original envelope's result goes to
        // its own connection — and to nobody else when that connection is
        // gone (a retry joined, or the outcome waits in the cache for one).
        if (ctx.isLive()) inner(ok, err);
        for (const joiner of entry.joiners.splice(0)) joiner(ok, err);
        pruneVault();
      };
    }
    // 多 driver 并发弧 B —— 写 op 的 sid 寻址：op 对象携带可选 `sid` 字段时
    // 路由到对应车道；缺省 = 主车道（今日行为字节不变——老客户端从不发
    // sid）。typed 门（字符串）→ 车道表查找（未知 sid 干净拒）——resume/
    // sessionContinue 的「id 直传 → optional port → relay」三段门范式。vault
    // 的 digest 覆盖整个 op 对象（含 sid）：同一 cid+id 打不同车道 =
    // conflict，每 (cid, id, sid) 恰好执行一次。
    let lane: LaneDriverPort = opts.driver;
    if (o.sid !== undefined) {
      if (typeof o.sid !== "string") {
        reply(undefined, "sid must be a string when present");
        return;
      }
      const entry = laneTable.lanes.get(o.sid);
      if (entry === undefined) {
        // 0.4.0 集成缝：车道工厂——首次 resume 到未挂 sid 时开车道而非拒。
        if (opts.laneFactory === undefined || typeof o.id !== "string" || o.id === "") {
          reply(undefined, `unknown lane sid: ${o.sid}`);
          return;
        }
        // 2026-12-21 review 收口④（同会话双 driver 防御——「继续之前的任务」
        // 双发的结构根因）：目标会话已是主车道当前会话时**不再开车道**——
        // 同一 id 两 driver 各持一份运行时（模型/护盾/活根分歧）+ 双 recovery
        // 续跑正是 wudao-video 事故形状。改走主车道 resume（幂等——主车道已
        // 持有它；web 的 view-main 语义），sid 仅作投递地址不再产生第二持有者。
        if (typeof o.id === "string" && o.id === mainSessionId()) {
          void opts.driver.resume(o.id).then(
            (outcome) => reply(outcome),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        void opts.laneFactory(o.id, o.sid).then(
          (laneDriver) => {
            laneTable.mountLane(o.sid as string, laneDriver);
            // 重入：车道现挂好，走同一 switch——直接调 laneDriver 的 resume
            void laneDriver.resume(o.id as string).then(
              (outcome) => reply(outcome),
              (err) => reply(undefined, errText(err)),
            );
          },
          (err) => reply(undefined, `lane open failed: ${errText(err)}`),
        );
        return;
      }
      lane = entry.driver;
    }
    try {
      switch (o.op) {
        case "submit": {
          if (typeof o.text !== "string") {
            reply(undefined, "submit needs a text string");
            return;
          }
          // 会话流四修 spec §3：busy 档位——缺省/absent = "queue"（老客户端
          // 协议缺省，字节等价排队）；"now" = 停车 + 立即抢占。typed 门：
          // 非法值早拒，driver 不被调。
          if (o.steer !== undefined && o.steer !== "queue" && o.steer !== "now") {
            reply(undefined, "submit steer must be \"queue\" | \"now\" when present");
            return;
          }
          // M79 §4: the optional `images` field (protocol v1 increment — old
          // clients omit it, no behavior change). Shape-validated here; the
          // refs were minted by attachmentSave and the driver carries them
          // onto the user turn.
          let images: readonly unknown[] | undefined;
          if (o.images !== undefined) {
            if (!Array.isArray(o.images)) {
              reply(undefined, "submit images must be an array when present");
              return;
            }
            for (const img of o.images) {
              if (!isImageBlockShape(img)) {
                reply(undefined, "submit images entries must be {kind:'image', ref:{attachmentId, mediaType, byteLength}}");
                return;
              }
            }
            images = o.images;
          }
          // ω99-55: the optional `files` field (same increment discipline).
          // Blocks were minted by fileSave; the driver carries them onto the
          // user turn, and request build projects them to handle text.
          let files: readonly unknown[] | undefined;
          if (o.files !== undefined) {
            if (!Array.isArray(o.files)) {
              reply(undefined, "submit files must be an array when present");
              return;
            }
            for (const f of o.files) {
              if (!isFileBlockShape(f)) {
                reply(undefined, "submit files entries must be {kind:'file', name, bytes, attachmentId:'sha256:<64 hex>'}");
                return;
              }
            }
            files = o.files;
          }
          // ω99-242 invariant 7 — a MANUAL client submit invalidates the
          // pending recovery of the session the user took over (BEFORE the
          // engine sees it, openwork's forward-seam order). Permission and
          // form replies ride answerPermission — a different op that
          // deliberately never lands here: a reply may UNLOCK a tracked
          // blocked turn, so it must not cancel anything.
          // 多 driver 弧 B —— recovery 失效缝只在主车道触发：noteUserInput 取
          // 消的是「用户接管的主会话」的待恢复；副车道的 submit 落在另一个
          // 会话上，不碰主会话的恢复意图。
          if (lane === opts.driver && opts.recovery !== undefined) opts.recovery.noteUserInput();
          // doc-138 root cause 1 — the web submit's server-side ledger: every
          // well-formed submit lands in the project's cross-session prompt
          // history (the file the TUI/REPL already keep). Inside the vaulted
          // execution path, so a mid-flap replay joins the ORIGINAL execution
          // and never double-appends; the port is fire-and-forget by contract.
          opts.promptHistory?.append(o.text);
          reply(lane.submit(o.text, {
            ...(o.plan === true ? { plan: true } : {}),
            ...(o.expand === false ? { expand: false } : {}),
            ...(images !== undefined ? { images } : {}),
            ...(files !== undefined ? { files } : {}),
            ...(o.steer === "now" ? { steer: "now" as const } : {}),
          }));
          return;
        }
        case "interrupt":
          lane.interrupt();
          reply(true);
          return;
        case "setMode": {
          if (typeof o.mode !== "string" || !modes.includes(o.mode)) {
            reply(undefined, `setMode: mode must be one of ${modes.join(", ")}`);
            return;
          }
          lane.setMode(o.mode);
          reply(true);
          return;
        }
        case "answerPermission":
          if (typeof o.allow !== "boolean") {
            reply(undefined, "answerPermission needs allow: boolean");
            return;
          }
          if (typeof o.reason !== "string" && o.reason !== undefined) {
            reply(undefined, "answerPermission reason must be a string");
            return;
          }
          // 0.3.14 #1: the ask answer's scope — "session"/"always" widen the
          // allow into a recorded rule (anything else = allow once).
          if (o.scope !== undefined && o.scope !== "session" && o.scope !== "always") {
            reply(undefined, "answerPermission scope must be \"session\" | \"always\"");
            return;
          }
          reply(lane.answerPermission(
            o.allow,
            typeof o.reason === "string" ? o.reason : undefined,
            o.scope,
          ));
          return;
        // 借鉴弧 α2（CC 2.1.269 思想）— steering 未读撤回：CAS 面（index+text
        // 同帧相符才删）。OPTIONAL like searchSessions：未挂车道的老 driver 干净
        // 拒答（真实车道由 ui host 的 ask-lane 包装挂上）。
        case "recallSteer":
          if (typeof o.index !== "number" || !Number.isInteger(o.index) || o.index < 0) {
            reply(undefined, "recallSteer needs index: non-negative integer");
            return;
          }
          if (typeof o.text !== "string") {
            reply(undefined, "recallSteer needs text: string");
            return;
          }
          if (lane.recallSteer === undefined) {
            reply(undefined, "recallSteer not supported by this driver");
            return;
          }
          reply(lane.recallSteer(o.index, o.text));
          return;
        // 会话流四修 Task 4（spec §3）—— 已停车消息的按条抢占：α2 recallSteer
        // 的同款 CAS 面（index+text 同帧相符才动手）。OPTIONAL like
        // recallSteer：未挂方法的 driver 干净拒答。
        case "steerNow":
          if (typeof o.index !== "number" || !Number.isInteger(o.index) || o.index < 0) {
            reply(undefined, "steerNow needs index: non-negative integer");
            return;
          }
          if (typeof o.text !== "string") {
            reply(undefined, "steerNow needs text: string");
            return;
          }
          if (lane.steerNow === undefined) {
            reply(undefined, "steerNow not supported by this driver");
            return;
          }
          reply(lane.steerNow(o.index, o.text));
          return;
        // 借鉴弧 α1（Codex 0.154 思想）— 回答停泊中的 ask_user 澄清卡：带文
        // =用户的回答（或点选的 chip 标签）；空/缺 = 解散（工具收到 error 结
        // 果→「自行决定并继续」）。OPTIONAL 同上。
        case "answerAskUser":
          if (o.answer !== undefined && typeof o.answer !== "string") {
            reply(undefined, "answerAskUser answer must be a string");
            return;
          }
          if (lane.answerAskUser === undefined) {
            reply(undefined, "answerAskUser not supported by this driver");
            return;
          }
          reply(lane.answerAskUser(typeof o.answer === "string" ? o.answer : undefined));
          return;
        // 借鉴弧 δ（penguin 367ab084 思想）— 运行中工具调用转后台：callId 取
        // 状态帧 busyTools 行；缺省=第一个可转的在飞行。typed 裁决联合原样
        // 回（ok / not_detachable / not_in_flight）。收敛写（重放对已转/已
        // 落定的调用答 not_in_flight）→ vaulted 同 recallSteer。
        case "detachToolCall":
          if (o.callId !== undefined && typeof o.callId !== "string") {
            reply(undefined, "detachToolCall callId must be a string");
            return;
          }
          if (lane.detachToolCall === undefined) {
            reply(undefined, "detachToolCall not supported by this driver");
            return;
          }
          reply(lane.detachToolCall(typeof o.callId === "string" ? o.callId : undefined));
          return;
        // ω99-235: #3 — the pet lane's ops: OPTIONAL on the server (the settings
        // ops' contract — absent petDriver ⇒ a clean "unsupported" error, the
        // web relay then degrades to the main lane). Shape validation mirrors
        // the main-lane twins exactly; routing NEVER touches the main driver.
        case "petSubmit":
          if (opts.petDriver === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          if (typeof o.text !== "string") {
            reply(undefined, "petSubmit needs a text string");
            return;
          }
          // ω99-237: #1 — slash rejection: the lane invariant guards at the
          // PROTOCOL boundary, not just the UI. A slash through petSubmit
          // would ride the driver's submit slash routing (session rotation /
          // clear boundaries) and strand the fixed lane id "pet" on a dead
          // chain — ω99-235's "pet lane never changes id" dies exactly here.
          // The server is the contract executor: every client (current or
          // old web) gets the same refusal. Trim-then-test — leading
          // whitespace must not smuggle a command past the gate. The MAIN
          // lane's submit keeps slash routing untouched (commands are the
          // main lane's feature — the contrast pin).
          if (o.text.trim().startsWith("/")) {
            reply(undefined, "petSubmit rejects slash commands — the pet lane has a fixed session; use the main window for commands");
            return;
          }
          // pet-file-command v1.2：镜像 submit 的图片面，但以 imagePaths 进
          // （拖入时已复制进 inbox 的工作区相对路径——零 base64 过客户端）。
          // 服务器在此守两道：形状 + inbox 前缀（pet 拖入是此 op 路径的唯一
          // 合法来源——任意工作区路径不得借道读凭据等敏感文件）。字节由
          // driver 的 attachmentSavePaths 从盘读并过同一 AttachmentStore 准入
          // （count/media/size fail-closed），铸得的 ref 走 pet driver 的
          // images 面。files/plan 车道仍不开。
          if (o.images !== undefined) {
            reply(undefined, "petSubmit images was retired in v1.2 — send imagePaths (workspace-relative inbox paths)");
            return;
          }
          let imagePaths: readonly string[] | undefined;
          if (o.imagePaths !== undefined) {
            if (!Array.isArray(o.imagePaths)) {
              reply(undefined, "petSubmit imagePaths must be an array when present");
              return;
            }
            for (const p of o.imagePaths) {
              if (typeof p !== "string" || p === "") {
                reply(undefined, "petSubmit imagePaths entries must be non-empty strings");
                return;
              }
              const norm = p.replaceAll("\\", "/");
              if (norm.startsWith("/") || norm.includes("..") || !norm.startsWith(".wudao/attachments/inbox/")) {
                reply(undefined, "petSubmit imagePaths entries must be inbox-relative (.wudao/attachments/inbox/…)");
                return;
              }
            }
            imagePaths = o.imagePaths as readonly string[];
          }
          if (imagePaths === undefined) {
            reply(opts.petDriver.submit(o.text));
            return;
          }
          if (opts.driver.attachmentSavePaths === undefined) {
            reply(undefined, "attachment ops not supported by this driver");
            return;
          }
          const petText = o.text; // 闭包里保 string 收窄（o.text 的属性收窄不跨回调）
          void opts.driver.attachmentSavePaths(imagePaths).then(
            (blocks) => reply(opts.petDriver!.submit(petText, { images: blocks as readonly unknown[] })),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "petInterrupt":
          if (opts.petDriver === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          opts.petDriver.interrupt();
          reply(true);
          return;
        case "petAnswerPermission":
          if (opts.petDriver === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          if (typeof o.allow !== "boolean") {
            reply(undefined, "petAnswerPermission needs allow: boolean");
            return;
          }
          if (typeof o.reason !== "string" && o.reason !== undefined) {
            reply(undefined, "petAnswerPermission reason must be a string");
            return;
          }
          if (o.scope !== undefined && o.scope !== "session" && o.scope !== "always") {
            reply(undefined, "petAnswerPermission scope must be \"session\" | \"always\"");
            return;
          }
          reply(opts.petDriver.answerPermission(
            o.allow,
            typeof o.reason === "string" ? o.reason : undefined,
            o.scope,
          ));
          return;
        // ω99-271 — the lane's history read (标记见 #2，端口注释): a READ, never
        // vaulted (the 260 memoryList precedent — vaulted-mirror's reads list
        // carries it). Pairs the driver's pet.jsonl history into chat turns
        // (ω99-272 起全保真无帽，标记见 #3) so the pet window can rehydrate what
        // its local transcript cannot survive (window reload / restart) — the
        // tail window no longer truncates, but it still cannot outlive the page.
        // Routing NEVER touches the main driver (the lane-isolation pin in the
        // 271 test watches main getHistory's call count stay flat).
        case "companionSnapshot": {
          const snap = opts.petDriver?.companionSnapshot;
          if (snap === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          void Promise.resolve(snap()).then(
            (s) => reply(s),
            (e) => reply(undefined, `companionSnapshot failed: ${(e as Error).message}`),
          );
          return;
        }
        case "petHistory": {
          if (opts.petDriver === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          try {
            reply(petTurnsFromHistory(opts.petDriver.getHistory()));
          } catch (e) {
            reply(undefined, `petHistory failed: ${(e as Error).message}`);
          }
          return;
        }
        // M85-pet §2（spec 2026-11-08-pet-session-and-buddy-ui-design.md §2）——
        // 精灵工具栏四 op。全部消费 UiPetDriverPort 的可选面（缺面 → 与
        // petSubmit 同句的干净拒答，宠物窗控件降级）；路由永不碰主 driver
        // （车道隔离钉）；四个 op 是 pet 车道自己的状态变更，入 vault 全集
        // （vault.ts 镜像同动——mid-flap 重放恰好一次，归档绝不双跑）。
        case "petNewSession": {
          const pet = opts.petDriver;
          const rotate = pet?.newPetSession;
          if (pet === undefined || rotate === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          void (async () => {
            // 稳定化（Task 2 遗留的 server 侧收口）：busy===false 可先于尾条
            // 落盘——先 interrupt 等离 busy（10s 上限，超时仍执行：用户点新
            // 会话是明确意图，卡死车道不得吃掉这次点击）。
            await interruptAndWaitPetIdle(pet, 10_000);
            try {
              reply(await rotate());
            } catch (e) {
              reply(undefined, `petNewSession failed: ${errText(e)}`);
            }
          })();
          return;
        }
        // 模型 chip：provider 必给（选择器的主键），model/effort 可选叠加。
        // configureModel 是 void 面——坏档/坏 provider 落会话内 notice 不抛
        // 错，回执恒 true（诚实面在史里）。
        case "petSetModel": {
          if (opts.petDriver === undefined || opts.petDriver.configureModel === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider === "") {
            reply(undefined, "petSetModel provider must be a non-empty string");
            return;
          }
          if (o.model !== undefined && typeof o.model !== "string") {
            reply(undefined, "petSetModel model must be a string");
            return;
          }
          if (o.effort !== undefined && typeof o.effort !== "string") {
            reply(undefined, "petSetModel effort must be a string");
            return;
          }
          opts.petDriver.configureModel({
            provider: o.provider,
            ...(o.model !== undefined ? { model: o.model } : {}),
            ...(o.effort !== undefined ? { effort: o.effort } : {}),
          });
          reply(true);
          return;
        }
        // 思考 chip：configureModel 的 effort 单档窄缝（/effort 同源落点）。
        case "petSetEffort": {
          if (opts.petDriver === undefined || opts.petDriver.configureModel === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          if (typeof o.effort !== "string" || o.effort === "") {
            reply(undefined, "petSetEffort needs an effort string");
            return;
          }
          opts.petDriver.configureModel({ effort: o.effort });
          reply(true);
          return;
        }
        // 工作区 chip：主车道 agentRootSwitch 的镜像（AgentRootSwitchResult
        // 同形回执；存在性/目录校验与 busy 停泊语义都在 driver 侧——server
        // 只做形状门，v1 不发明新语义）。
        case "petSetWorkspace": {
          if (opts.petDriver === undefined || opts.petDriver.agentRootSwitch === undefined) {
            reply(undefined, "pet ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path === "") {
            reply(undefined, "petSetWorkspace path must be a non-empty string");
            return;
          }
          void opts.petDriver.agentRootSwitch(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "listSlashCommands":
          reply(opts.driver.listSlashCommands());
          return;
        // ω99-242 — the recovery reconciliation surface: per-session rows
        // counted by the coordinator from the journal's settle records (the
        // web renders 「已验证完成 X / 待续 Y」 off this — structured data,
        // never fabricated). A READ (never vaulted). The FIRST server-answered
        // op: the coordinator is host-mounted server state (like petDriver),
        // so there is no driver round-trip — the shape validation contract of
        // the driver ops does not apply; the reply is the coordinator's own.
        case "recoveryStatus":
          if (opts.recovery === undefined) {
            reply(undefined, "recovery not supported by this server");
            return;
          }
          reply(opts.recovery.status());
          return;
        // PB-2 — 探针遥测读面三 op（server-answered，recoveryStatus 同族；纯读不 vault）。
        case "probeStream":
        case "probeRecent":
        case "probeStats":
        case "probeEnable":
          probeRelay.handleOp(o, reply);
          return;
        case "sessions": {
          // 用户需求 12-17 全部会话出口 — 可选 scope 参数（typed 门 →
          // 透传，sessionSearch 的「id 直传」三段门范式）：scope:"all"
          // 跨空间全显（web 侧栏「全部」态）；缺省/absent 保持 P0 的按
          // 当前 agent 根过滤。读面不 vault，参数只影响本帧请求。
          const scope = o.scope;
          if (scope !== undefined && scope !== "workspace" && scope !== "all") {
            reply(undefined, "sessions scope must be \"workspace\" or \"all\" when present");
            return;
          }
          void opts.driver.sessions(scope === undefined ? undefined : { scope }).then(
            // ω99-235: #6 — the pet lane's row (id === the fixed "pet") carries
            // lane:"pet" — the main window's session list renders the 小精灵
            // badge off it (and its click refuses to resume: the lane is live
            // in the sprite window, the lease refuses adoption). Every other
            // row passes through untouched (no lane field at all).
            // 多 driver 弧 B —— 标记泛化：行 id 命中任何已挂副车道的 sid 同样
            // 标 lane:"<sid>"（pet 先例的推广——占用中的会话不 resume、UI 走
            // 车道切换）；无副车道时标记集只剩 pet（今日字节形状）。
            (rows) => {
              const laneMarks = new Map<string, string>([[PET_LANE_SESSION_ID, "pet"]]);
              for (const sid of laneTable.lanes.keys()) {
                if (sid !== MAIN_LANE_SID) laneMarks.set(sid, sid);
              }
              reply(rows.map((row) => {
                if (typeof row !== "object" || row === null) return row;
                const id = (row as { id?: unknown }).id;
                const mark = typeof id === "string" ? laneMarks.get(id) : undefined;
                return mark !== undefined ? { ...(row as Record<string, unknown>), lane: mark } : row;
              }));
            },
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-277（续，标记见上）— 弹框全文搜索：q 直传、命中原样回（sessions
        // case 的 relay 范式；optional port 的干净拒答形同 branchLeaves）。
        case "sessionSearch": {
          if (typeof o.q !== "string") {
            reply(undefined, "sessionSearch needs a q string");
            return;
          }
          if (opts.driver.searchSessions === undefined) {
            reply(undefined, "sessionSearch not supported by this driver");
            return;
          }
          void opts.driver.searchSessions(o.q).then(
            (hits) => reply(hits),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-279（续，标记见上）— 弹框清理车道：id 直传、删除结果原样回
        // （277 #3 同形：typed 门 → optional port → relay）。收敛删除不进
        // vaulting（isVaultedMutation 零动——census 读表 +1 的裁定面）。
        case "sessionDelete": {
          if (typeof o.id !== "string") {
            reply(undefined, "sessionDelete needs an id string");
            return;
          }
          if (opts.driver.deleteSession === undefined) {
            reply(undefined, "sessionDelete not supported by this driver");
            return;
          }
          void opts.driver.deleteSession(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-283（续，标记见上）— 弹框回收站面：列表零参直通、恢复 id 直传
        // 结果联合原样回（sessionDelete 同款三段门：typed 门 → optional
        // port → relay）。恢复收敛（重落 target-exists/not-found 不动盘）
        // ——读表语义，isVaultedMutation 零动（census 读表 +2 的裁定面）。
        case "sessionTrashList": {
          if (opts.driver.trashSessions === undefined) {
            reply(undefined, "sessionTrashList not supported by this driver");
            return;
          }
          void opts.driver.trashSessions().then(
            (rows) => reply(rows),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "sessionRestore": {
          if (typeof o.id !== "string") {
            reply(undefined, "sessionRestore needs an id string");
            return;
          }
          if (opts.driver.restoreSession === undefined) {
            reply(undefined, "sessionRestore not supported by this driver");
            return;
          }
          void opts.driver.restoreSession(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-286（续，标记见上）— 断点续跑：id 直传、结果联合原样回
        // （sessionDelete/sessionRestore 同款三段门：typed 门 → optional
        // port → relay）。启动语义不进 vaulting（isVaultedMutation 零动——
        // driver 的 busy/尾形门让 mid-flap 重放收敛 started:false，census
        // 读表 +1 的裁定面）。
        case "sessionContinue": {
          if (typeof o.id !== "string") {
            reply(undefined, "sessionContinue needs an id string");
            return;
          }
          if (opts.driver.continueSession === undefined) {
            reply(undefined, "sessionContinue not supported by this driver");
            return;
          }
          void opts.driver.continueSession(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-313 — 定时任务与提醒的读面：零参直通、行数组原样回
        //（sessionSearch 的 relay 范式；optional port 的干净拒答形）。
        // 纯读，never vaulted（census 读表 +1 的裁定面）。
        case "schedulesList":
          if (opts.driver.schedulesList === undefined) {
            reply(undefined, "schedulesList not supported by this driver");
            return;
          }
          void opts.driver.schedulesList().then(
            (rows) => reply(rows),
            (err) => reply(undefined, errText(err)),
          );
          return;
        // ω99-317 — 管理面三写：typed 形状门在 optional-port 检查之后、
        // driver 之前（fileRevert 范式）；结果联合 {ok,message} 原样回（web
        // 侧按 ok 分叉通知语气）。setEnabled 与 runNow 是 VAULTED mutations。
        case "schedulesSetEnabled":
          if (opts.driver.schedulesSetEnabled === undefined) {
            reply(undefined, "schedulesSetEnabled not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "schedulesSetEnabled needs a non-empty id string");
            return;
          }
          if (typeof o.enabled !== "boolean") {
            reply(undefined, "schedulesSetEnabled needs an enabled boolean");
            return;
          }
          void opts.driver.schedulesSetEnabled(o.id, o.enabled).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "schedulesRemove":
          if (opts.driver.schedulesRemove === undefined) {
            reply(undefined, "schedulesRemove not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "schedulesRemove needs a non-empty id string");
            return;
          }
          void opts.driver.schedulesRemove(o.id).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "schedulesRunNow":
          if (opts.driver.schedulesRunNow === undefined) {
            reply(undefined, "schedulesRunNow not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "schedulesRunNow needs a non-empty id string");
            return;
          }
          if (o.resetBreaker !== undefined && typeof o.resetBreaker !== "boolean") {
            reply(undefined, "schedulesRunNow resetBreaker must be a boolean");
            return;
          }
          void opts.driver.schedulesRunNow(
            o.id,
            o.resetBreaker === undefined ? undefined : { resetBreaker: o.resetBreaker },
          ).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "resume": {
          if (typeof o.id !== "string") {
            reply(undefined, "resume needs an id string");
            return;
          }
          // 小精灵会话弧 — resume 的 fork 形（追问）：先把目标换成字节副本 id
          // 再 resume（driver.forkSession 内完成 fork+resume 两段，一次回执；
          // 原会话文件永不以写模式打开）。v1 不与 sid 车道组合——上面的通用
          // sid 路由按原始 id 开车道，对 fork 是错的目标，干净拒答（fail-closed）。
          if (o.fork === true) {
            if (o.sid !== undefined) {
              reply(undefined, "resume fork 不支持 sid 车道（v1）");
              return;
            }
            if (opts.driver.forkSession === undefined) {
              reply(undefined, "fork not supported by this driver");
              return;
            }
            void opts.driver.forkSession(o.id).then(
              (result) => reply(result),
              (err) => reply(undefined, errText(err)),
            );
            return;
          }
          // ω99-225: #2 — the outcome object relays verbatim (occupied carries
          // the holder pid; the web branches its toast on it). No boolean to
          // guess from anymore.
          void opts.driver.resume(o.id).then(
            (outcome) => reply(outcome),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "rewind": {
          const t = o.target;
          if (t !== "list" && t !== "last" && typeof t !== "number") {
            reply(undefined, 'rewind target must be a number | "last" | "list"');
            return;
          }
          void opts.driver.rewind(t).then(
            (summary) => reply(summary),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M53 §1: /edit <n> arming, /tree, /switch — the branching ops.
        case "edit": {
          if (typeof o.n !== "number" || !Number.isInteger(o.n) || o.n < 0) {
            reply(undefined, "edit needs an integer n ≥ 1 (0 = disarm)");
            return;
          }
          // ω99-258: n:0 disarms a pending arm (the web banner's cancel) —
          // the op is vaulted like the arming form; a disarm replay converges.
          if (o.n === 0) {
            if (opts.driver.disarmEdit === undefined) {
              reply(undefined, "edit disarm not supported by this driver");
              return;
            }
            reply(opts.driver.disarmEdit());
            return;
          }
          reply(opts.driver.beginEdit(o.n) ?? null);
          return;
        }
        case "tree":
          void opts.driver.tree().then(
            (text) => reply(text),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "switch": {
          if (o.n !== undefined && (typeof o.n !== "number" || !Number.isInteger(o.n) || o.n < 1)) {
            reply(undefined, "switch n must be an integer ≥ 1 when present");
            return;
          }
          void opts.driver.switchBranch(o.n).then(
            (text) => reply(text),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-258: the structured leaf table (read op — never vaulted, the
        // recentWorkspaces read shape): tree()'s data twin for the web panel.
        case "branchLeaves":
          if (opts.driver.branchLeaves === undefined) {
            reply(undefined, "branchLeaves not supported by this driver");
            return;
          }
          void opts.driver.branchLeaves().then(
            (leaves) => reply(leaves),
            (err) => reply(undefined, errText(err)),
          );
          return;
        // ω99-260: the memory faces. memoryList is a READ (the branchLeaves
        // shape: optional port, clean refusal, never vaulted); memoryDecide
        // is the DECISION op — vaulted (isVaultedMutation), typed shape gates
        // (non-empty id string + the ok|del enum) BEFORE the driver call.
        case "memoryList":
          if (opts.driver.memoryList === undefined) {
            reply(undefined, "memoryList not supported by this driver");
            return;
          }
          void opts.driver.memoryList().then(
            (table) => reply(table),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "memoryDecide": {
          if (opts.driver.memoryDecide === undefined) {
            reply(undefined, "memoryDecide not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "memoryDecide needs a non-empty id string");
            return;
          }
          if (o.action !== "ok" && o.action !== "del") {
            reply(undefined, 'memoryDecide action must be "ok" | "del"');
            return;
          }
          void opts.driver.memoryDecide(o.id, o.action).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-264: the memory EDIT op — the panel's 改写 key. Vaulted like
        // the decision (isVaultedMutation); typed shape gates (non-empty id
        // string + non-empty content string — 改写不得成空记忆: empty and
        // whitespace-only both refuse) BEFORE the driver call. The content
        // travels verbatim (no server-side trim rewrite — the driver's
        // short-circuit is byte equality).
        case "memoryEdit": {
          if (opts.driver.memoryEdit === undefined) {
            reply(undefined, "memoryEdit not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "memoryEdit needs a non-empty id string");
            return;
          }
          if (typeof o.content !== "string" || o.content.trim() === "") {
            reply(undefined, "memoryEdit needs a non-empty content string");
            return;
          }
          void opts.driver.memoryEdit(o.id, o.content).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // 永续 v6 wave2（reef C1）：门控自改进面。list 是读（memoryList 同
        // 形：optional port, clean refusal, never vaulted）；五个决策是写
        // 副作用（vaulted——isVaultedMutation 的 improvementFace 分支）。
        // 形状门在到达驱动之前：action 枚举 + 决策必带非空 id。
        case "improvementFace": {
          if (opts.driver.improvementFace === undefined) {
            reply(undefined, "improvementFace not supported by this driver");
            return;
          }
          const IMPROVE_ACTIONS: ReadonlySet<string> = new Set(["list", "consent", "ignore", "activate", "reject", "undo"]);
          if (typeof o.action !== "string" || !IMPROVE_ACTIONS.has(o.action)) {
            reply(undefined, 'improvementFace action must be "list" | "consent" | "ignore" | "activate" | "reject" | "undo"');
            return;
          }
          if (o.action !== "list" && (typeof o.id !== "string" || o.id.trim() === "")) {
            reply(undefined, `improvementFace ${o.action} needs a non-empty id string`);
            return;
          }
          void opts.driver.improvementFace(o.action as "list" | "consent" | "ignore" | "activate" | "reject" | "undo", typeof o.id === "string" ? o.id : undefined).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M63 §B — the settings/credentials ops. Auth is already done (ops
        // only flow post-auth); the reply path strips any `key` field so a
        // secret NEVER rides back to the client, whatever the handler did.
        case "settingsStatus":
          if (opts.driver.settingsStatus === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          void opts.driver.settingsStatus().then(
            (status) => reply(stripSecrets(status)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "settingsSaveKey": {
          if (opts.driver.settingsSaveKey === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider.trim() === "") {
            reply(undefined, "settingsSaveKey needs a provider string");
            return;
          }
          if (typeof o.key !== "string" || o.key.trim() === "") {
            reply(undefined, "settingsSaveKey needs a non-empty key string");
            return;
          }
          void opts.driver.settingsSaveKey(o.provider, o.key).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsDeleteKey": {
          if (opts.driver.settingsDeleteKey === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider.trim() === "") {
            reply(undefined, "settingsDeleteKey needs a provider string");
            return;
          }
          void opts.driver.settingsDeleteKey(o.provider).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsTestConnection": {
          if (opts.driver.settingsTestConnection === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider.trim() === "") {
            reply(undefined, "settingsTestConnection needs a provider string");
            return;
          }
          if (o.key !== undefined && typeof o.key !== "string") {
            reply(undefined, "settingsTestConnection key must be a string");
            return;
          }
          if (o.model !== undefined && typeof o.model !== "string") {
            reply(undefined, "settingsTestConnection model must be a string");
            return;
          }
          const testOpts = {
            ...(typeof o.key === "string" ? { key: o.key } : {}),
            ...(typeof o.model === "string" ? { model: o.model } : {}),
          };
          void opts.driver.settingsTestConnection(o.provider, testOpts).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsProbeDraft": {
          if (opts.driver.settingsProbeDraft === undefined) {
            reply(undefined, "settingsProbeDraft not supported by this driver");
            return;
          }
          if (typeof o.baseUrl !== "string" || o.baseUrl.trim() === "") {
            reply(undefined, "settingsProbeDraft needs a baseUrl string");
            return;
          }
          let probeBase: URL;
          try {
            probeBase = new URL(o.baseUrl);
          } catch {
            reply(undefined, "settingsProbeDraft baseUrl is not a valid URL");
            return;
          }
          if (probeBase.protocol !== "http:" && probeBase.protocol !== "https:") {
            reply(undefined, "settingsProbeDraft baseUrl must be an http(s) URL");
            return;
          }
          if (o.key !== undefined && typeof o.key !== "string") {
            reply(undefined, "settingsProbeDraft key must be a string");
            return;
          }
          if (o.model !== undefined && typeof o.model !== "string") {
            reply(undefined, "settingsProbeDraft model must be a string");
            return;
          }
          if (o.wire !== undefined && typeof o.wire !== "string") {
            reply(undefined, "settingsProbeDraft wire must be a string");
            return;
          }
          if ((o.provider !== undefined && typeof o.provider !== "string") || (o.keyless !== undefined && typeof o.keyless !== "boolean")) {
            reply(undefined, "settingsProbeDraft provider must be a string, keyless a boolean");
            return;
          }
          const probePayload = {
            baseUrl: o.baseUrl.trim(),
            ...(typeof o.key === "string" ? { key: o.key } : {}),
            ...(typeof o.model === "string" ? { model: o.model } : {}),
            ...(typeof o.wire === "string" ? { wire: o.wire } : {}),
            ...(typeof o.provider === "string" ? { provider: o.provider } : {}),
            ...(typeof o.keyless === "boolean" ? { keyless: o.keyless } : {}),
          };
          void opts.driver.settingsProbeDraft(probePayload).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsSet": {
          if (opts.driver.settingsSet === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.key !== "string" || o.key.trim() === "") {
            reply(undefined, "settingsSet needs a key string");
            return;
          }
          void opts.driver.settingsSet(o.key, o.value).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // Provider management §5 — the registry ops. Same contract as the
        // settings ops: shape validation here, semantics in the cli handler
        // (provider-registry-ops.ts), and the reply path strips secrets so a
        // saved config or a probe key never rides back to the client.
        case "settingsSaveProvider": {
          if (opts.driver.settingsSaveProvider === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "settingsSaveProvider needs an id string");
            return;
          }
          if (typeof o.config !== "object" || o.config === null || Array.isArray(o.config)) {
            reply(undefined, "settingsSaveProvider config must be an object");
            return;
          }
          void opts.driver.settingsSaveProvider(o.id, o.config).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsDeleteProvider": {
          if (opts.driver.settingsDeleteProvider === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "settingsDeleteProvider needs an id string");
            return;
          }
          void opts.driver.settingsDeleteProvider(o.id).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "settingsListModels": {
          if (opts.driver.settingsListModels === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider.trim() === "") {
            reply(undefined, "settingsListModels needs a provider string");
            return;
          }
          if (o.key !== undefined && typeof o.key !== "string") {
            reply(undefined, "settingsListModels key must be a string");
            return;
          }
          const listOpts = typeof o.key === "string" ? { key: o.key } : {};
          void opts.driver.settingsListModels(o.provider, listOpts).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // 2026-12-01 provider-page rebuild — mint one registry row from a
        // local-service preset (the id is de-duplicated driver-side). The
        // preset is shape-gated to the two known words before the handler.
        case "settingsCreatePreset": {
          if (opts.driver.settingsCreatePreset === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (o.preset !== "ollama" && o.preset !== "vllm") {
            reply(undefined, 'settingsCreatePreset preset must be "ollama" | "vllm"');
            return;
          }
          void opts.driver.settingsCreatePreset(o.preset).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M75-ux1 §2 — the workspace switcher's recents (read, or add+persist
        // through the same handler; the reply is the plain list, no secrets).
        case "recentWorkspaces": {
          if (opts.driver.recentWorkspaces === undefined) {
            reply(undefined, "recent workspaces not supported by this driver");
            return;
          }
          if (o.add !== undefined && typeof o.add !== "string") {
            reply(undefined, "recentWorkspaces add must be a string when present");
            return;
          }
          void opts.driver.recentWorkspaces(typeof o.add === "string" ? o.add : undefined).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M77-workspace §1 — same-window directory switch.
        case "switchWorkspace": {
          if (opts.driver.switchWorkspace === undefined) {
            reply(undefined, "workspace switching not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path === "") {
            reply(undefined, "switchWorkspace path must be a non-empty string");
            return;
          }
          void opts.driver.switchWorkspace(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // doc-138 — the composer's cross-session prompt history (read face).
        // Server-answered (the host-mounted promptHistory port, recoveryStatus
        // precedent — no driver round-trip); OPTIONAL like petDriver/recovery:
        // an old host answers a clean error the client swallows (recall stays
        // session-local). A READ — never vaulted (a TTL-cached history would
        // serve stale prompts).
        case "promptHistory":
          if (opts.promptHistory === undefined) {
            reply(undefined, "prompt history not supported by this server");
            return;
          }
          void opts.promptHistory.load().then(
            (texts) => reply(texts),
            (err) => reply(undefined, errText(err)),
          );
          return;
        // M74-ide §1 — the file-panel data ops. Same op contract as the
        // settings ops (auth-gated, exactly one result, optional on the
        // driver port); validation here is shape-only — containment and the
        // sensitive-path list live in the driver handler (agent-driver.ts).
        case "fileTree": {
          if (opts.driver.fileTree === undefined) {
            reply(undefined, "file ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string") {
            reply(undefined, "fileTree needs a path string");
            return;
          }
          void opts.driver.fileTree(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "fileRead": {
          if (opts.driver.fileRead === undefined) {
            reply(undefined, "file ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string") {
            reply(undefined, "fileRead needs a path string");
            return;
          }
          void opts.driver.fileRead(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // 高亮/编辑 spec §3 — the viewer's save. Same op contract as the
        // reads above (auth-gated, exactly one result, optional driver
        // method); shape validation only — containment/sensitive/CAS live
        // in the driver handler (agent-driver.ts fileWriteContent).
        case "fileWrite": {
          if (opts.driver.fileWrite === undefined) {
            reply(undefined, "file ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || typeof o.content !== "string" || typeof o.base !== "string") {
            reply(undefined, "fileWrite needs path, content and base strings");
            return;
          }
          void opts.driver.fileWrite(o.path, o.content, o.base).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-314 — the file-level time machine's restore op: typed shape
        // gates (non-empty path string + 64-hex sha) BEFORE the optional-port
        // relay; the verdict union relays verbatim (the web branches its
        // toast/confirm on stale and the refusal reasons). VAULTED — a mid-flap
        // replay joins the original execution, never a second write.
        case "fileRevert": {
          if (opts.driver.fileRevert === undefined) {
            reply(undefined, "fileRevert not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path.trim() === "") {
            reply(undefined, "fileRevert needs a non-empty path string");
            return;
          }
          if (typeof o.sha !== "string" || !/^[0-9a-f]{64}$/.test(o.sha)) {
            reply(undefined, "fileRevert sha must be a 64-char lowercase hex string");
            return;
          }
          void opts.driver.fileRevert(o.path, o.sha).then(
            (verdict) => reply(verdict),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // workspace-ux B1 — the panel-root ops: same op contract as the file
        // ops (auth-gated, exactly one result, optional on the driver port).
        // Shape validation only: the exists-and-directory check and the
        // recents write live in the driver handler (agent-driver.ts).
        case "panelRootSet": {
          if (opts.driver.panelRootSet === undefined) {
            reply(undefined, "panel root ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path === "") {
            reply(undefined, "panelRootSet path must be a non-empty string");
            return;
          }
          void opts.driver.panelRootSet(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "agentRootStatus": {
          if (opts.driver.agentRootStatus === undefined) {
            reply(undefined, "panel root ops not supported by this driver");
            return;
          }
          void opts.driver.agentRootStatus().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // P0-3 用户裁定 12-18（工作区=会话配置）— chip 的纯上下文切换：同
        // panelRootSet 的 op 契约（auth-gated、恰好一个 result、driver 端口
        // OPTIONAL）。形状门只在 server——存在性/目录校验与「会话打开」判
        // 据都在 driver handler（agent-driver.ts contextRootSet）。
        case "contextRootSet": {
          if (opts.driver.contextRootSet === undefined) {
            reply(undefined, "context root ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path === "") {
            reply(undefined, "contextRootSet path must be a non-empty string");
            return;
          }
          void opts.driver.contextRootSet(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // workspace-ux B2 — the agent-root switch: same op contract as
        // panelRootSet (auth-gated, exactly one result, optional on the
        // driver port). Shape validation only: the exists-and-directory
        // gate, the busy queue, and the notice/note live in the driver
        // handler (agent-driver.ts).
        case "agentRootSwitch": {
          // 2026-12-20 运行中切换会话弧：lane 化——sid 寻址到对应副车道
          //（缺省主车道）。确认卡「切换」答只改该车道会话的绑定根。
          if (lane.agentRootSwitch === undefined) {
            reply(undefined, "agent root ops not supported by this driver");
            return;
          }
          if (typeof o.path !== "string" || o.path === "") {
            reply(undefined, "agentRootSwitch path must be a non-empty string");
            return;
          }
          void lane.agentRootSwitch(o.path).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M76-ux2 §8 — the StatusBar ctx hover's breakdown: a read-only
        // pass-through over driver state (no validation surface — the payload
        // is the four plain numbers the driver computed).
        case "ctxInfo": {
          if (opts.driver.ctxInfo === undefined) {
            reply(undefined, "ctx info not supported by this driver");
            return;
          }
          void opts.driver.ctxInfo().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // 140（监控要看全）：会话解剖——系统提示词 + 消息链全量（监控面板的
        // 数据源）。纯读、可选方法（老 driver 拒答族）；载荷可能大，loopback
        // 单用户无分页（面板侧截断渲染）。
        case "sessionAnatomy": {
          if ((opts.driver as { sessionAnatomy?: () => Promise<unknown> }).sessionAnatomy === undefined) {
            reply(undefined, "session anatomy not supported by this driver");
            return;
          }
          void (opts.driver as { sessionAnatomy: () => Promise<unknown> }).sessionAnatomy().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-213: #2 — the away recap. Same op contract as the file ops
        // (auth-gated, exactly one result, optional driver method); shape
        // validation only — the session-identity / mark / threshold gates and
        // the stats/narrative split live in the driver handler. An ok:undefined
        // reply is LEGITIMATE (zero action), distinct from an err string.
        case "recap": {
          if (opts.driver.recap === undefined) {
            reply(undefined, "recap not supported by this driver");
            return;
          }
          if (
            typeof o.sessionId !== "string" || o.sessionId === ""
            || typeof o.sinceMark !== "number" || !Number.isInteger(o.sinceMark) || o.sinceMark < 0
          ) {
            reply(undefined, "recap needs a sessionId string and a non-negative integer sinceMark");
            return;
          }
          const sinceTs = typeof o.sinceTs === "number" ? o.sinceTs : undefined;
          void opts.driver.recap(o.sessionId, o.sinceMark, sinceTs).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-316: /btw 侧问（PROTOCOL "sideQuestion"）。Same op contract as
        // recap (auth-gated, exactly one result, optional driver method);
        // shape validation only — the session-identity / empty-text gates
        // live in the driver handler. READ lane: the detached side loop
        // never writes the session (M24 — a replay just re-asks), so it is
        // never vaulted.
        case "sideQuestion": {
          if (opts.driver.sideQuestion === undefined) {
            reply(undefined, "sideQuestion not supported by this driver");
            return;
          }
          if (typeof o.sessionId !== "string" || o.sessionId === "") {
            reply(undefined, "sideQuestion needs a sessionId string");
            return;
          }
          if (typeof o.text !== "string" || o.text.trim() === "") {
            reply(undefined, "sideQuestion needs a non-empty text string");
            return;
          }
          void opts.driver.sideQuestion(o.sessionId, o.text).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // M79 §4 — the attachment ops. Shape validation only (the settings/
        // file-ops contract): count/size/media admission lives in the
        // driver's AttachmentStore, BEFORE any write; unknown ids reject in
        // the store's path guard.
        case "attachmentSave": {
          if (opts.driver.attachmentSave === undefined) {
            reply(undefined, "attachment ops not supported by this driver");
            return;
          }
          if (!Array.isArray(o.inputs) || o.inputs.length === 0) {
            reply(undefined, "attachmentSave needs a non-empty inputs array of {data, mediaType}");
            return;
          }
          for (const input of o.inputs) {
            if (typeof input !== "object" || input === null
              || typeof (input as Record<string, unknown>).data !== "string"
              || typeof (input as Record<string, unknown>).mediaType !== "string") {
              reply(undefined, "attachmentSave inputs must be {data: base64 string, mediaType: string}");
              return;
            }
          }
          void opts.driver.attachmentSave(o.inputs as { data: string; mediaType: string }[]).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "attachmentGet": {
          if (opts.driver.attachmentGet === undefined) {
            reply(undefined, "attachment ops not supported by this driver");
            return;
          }
          const ref = o.ref;
          if (typeof ref !== "object" || ref === null
            || typeof (ref as Record<string, unknown>).attachmentId !== "string"
            || typeof (ref as Record<string, unknown>).mediaType !== "string"
            || typeof (ref as Record<string, unknown>).byteLength !== "number") {
            reply(undefined, "attachmentGet needs a ref {attachmentId, mediaType, byteLength}");
            return;
          }
          void opts.driver.attachmentGet(ref as { attachmentId: string; mediaType: string; byteLength: number }).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // ω99-55 — the file lane's save op. Shape validation only (the
        // settings/file-ops contract): count/name/base64 admission lives in
        // the driver's AttachmentStore, BEFORE any write; typed admission
        // errors relay verbatim.
        case "fileSave": {
          if (opts.driver.fileSave === undefined) {
            reply(undefined, "attachment ops not supported by this driver");
            return;
          }
          if (!Array.isArray(o.inputs) || o.inputs.length === 0) {
            reply(undefined, "fileSave needs a non-empty inputs array of {data, name}");
            return;
          }
          for (const input of o.inputs) {
            if (typeof input !== "object" || input === null
              || typeof (input as Record<string, unknown>).data !== "string"
              || typeof (input as Record<string, unknown>).name !== "string") {
              reply(undefined, "fileSave inputs must be {data: base64 string, name: string}");
              return;
            }
          }
          void opts.driver.fileSave(o.inputs as { data: string; name: string }[]).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // cc-plugins C1 — the plugin-management ops. Shape validation only
        // (the settings/file-ops contract): the marketplace engine behind
        // the handler owns the source grammar, the typed failures, and the
        // busy law for the two directory-deleting ops. Engine rejections
        // ride the err string verbatim (passthrough).
        case "pluginList":
          if (opts.driver.pluginList === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          void opts.driver.pluginList().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        // MCP visibility (the settings page's MCP tab): read-only, secrets
        // never ride the reply (the op's contract).
        case "mcpList":
          if (opts.driver.mcpList === undefined) {
            reply(undefined, "mcp ops not supported by this driver");
            return;
          }
          void opts.driver.mcpList().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "pluginMarketList":
          if (opts.driver.pluginMarketList === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          void opts.driver.pluginMarketList().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "pluginMarketAdd": {
          if (opts.driver.pluginMarketAdd === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.source !== "string" || o.source.trim() === "") {
            reply(undefined, "pluginMarketAdd needs a source string");
            return;
          }
          if (o.name !== undefined && (typeof o.name !== "string" || o.name.trim() === "")) {
            reply(undefined, "pluginMarketAdd name must be a non-empty string when present");
            return;
          }
          void opts.driver.pluginMarketAdd(o.source, typeof o.name === "string" ? o.name : undefined).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "pluginMarketUpdate": {
          if (opts.driver.pluginMarketUpdate === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.name !== "string" || o.name.trim() === "") {
            reply(undefined, "pluginMarketUpdate needs a name string");
            return;
          }
          void opts.driver.pluginMarketUpdate(o.name).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "pluginMarketRemove": {
          if (opts.driver.pluginMarketRemove === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.name !== "string" || o.name.trim() === "") {
            reply(undefined, "pluginMarketRemove needs a name string");
            return;
          }
          void opts.driver.pluginMarketRemove(o.name).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "longtermMemoryList": {
          if (opts.driver.longtermMemoryList === undefined) {
            reply(undefined, "memory ops not supported by this driver");
            return;
          }
          void opts.driver.longtermMemoryList().then(
            (result) => reply(result),
            (err) => reply(undefined, err instanceof Error ? err.message : String(err)),
          );
          return;
        }
        case "longtermMemoryForget": {
          if (opts.driver.longtermMemoryForget === undefined) {
            reply(undefined, "memory ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "longtermMemoryForget needs an id string");
            return;
          }
          void opts.driver.longtermMemoryForget(o.id).then(
            () => reply(undefined),
            (err) => reply(undefined, err instanceof Error ? err.message : String(err)),
          );
          return;
        }
        case "pluginInstallSpec": {
          if (opts.driver.pluginInstallSpec === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.spec !== "string" || o.spec.trim() === "") {
            reply(undefined, "pluginInstallSpec needs a spec string");
            return;
          }
          if (o.preview !== undefined && typeof o.preview !== "boolean") {
            reply(undefined, "pluginInstallSpec preview must be a boolean when present");
            return;
          }
          // handleFrame 是同步体 — 异步 op 走 promise 形（pluginMarketAdd 同款）
          void opts.driver.pluginInstallSpec(o.spec, o.preview === true).then(
            (result) => reply(result),
            (err) => reply(undefined, err instanceof Error ? err.message : String(err)),
          );
          return;
        }
        case "pluginInstall": {
          if (opts.driver.pluginInstall === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.name !== "string" || o.name.trim() === "") {
            reply(undefined, "pluginInstall needs a name string");
            return;
          }
          if (typeof o.market !== "string" || o.market.trim() === "") {
            reply(undefined, "pluginInstall needs a market string");
            return;
          }
          // Absent scope = user (the engine grammar's default); anything
          // else must be the two-value union.
          if (o.scope !== undefined && o.scope !== "user" && o.scope !== "project") {
            reply(undefined, 'pluginInstall scope must be "user" | "project"');
            return;
          }
          void opts.driver.pluginInstall(o.name, o.market, o.scope === "project" ? "project" : "user").then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "pluginUninstall":
          if (opts.driver.pluginUninstall === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "pluginUninstall needs an id string");
            return;
          }
          void opts.driver.pluginUninstall(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "pluginEnable":
        case "pluginDisable": {
          const handler = o.op === "pluginEnable" ? opts.driver.pluginEnable : opts.driver.pluginDisable;
          if (handler === undefined) {
            reply(undefined, "plugin ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, `${String(o.op)} needs an id string`);
            return;
          }
          void (handler as (id: string) => Promise<unknown>)(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        // SDD 2026-08-23 persona Task 5 — the persona-management ops. Same
        // contract as the settings ops: shape validation here, semantics in
        // the cli handler (settings-ops.ts personaList/…/personaDelete over
        // the providers package's persona seam). The two writes are VAULTED
        // (isVaultedMutation); the reads never are.
        case "personaList":
          if (opts.driver.personaList === undefined) {
            reply(undefined, "persona ops not supported by this driver");
            return;
          }
          void opts.driver.personaList().then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        case "personaGet": {
          if (opts.driver.personaGet === undefined) {
            reply(undefined, "persona ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "personaGet needs an id string");
            return;
          }
          void opts.driver.personaGet(o.id).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "personaSave": {
          if (opts.driver.personaSave === undefined) {
            reply(undefined, "persona ops not supported by this driver");
            return;
          }
          if (typeof o.definition !== "object" || o.definition === null || Array.isArray(o.definition)) {
            reply(undefined, "personaSave definition must be an object");
            return;
          }
          void opts.driver.personaSave(o.definition).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        case "personaDelete": {
          if (opts.driver.personaDelete === undefined) {
            reply(undefined, "persona ops not supported by this driver");
            return;
          }
          if (typeof o.id !== "string" || o.id.trim() === "") {
            reply(undefined, "personaDelete needs an id string");
            return;
          }
          if (o.unbind !== undefined && typeof o.unbind !== "boolean") {
            reply(undefined, "personaDelete unbind must be a boolean when present");
            return;
          }
          void opts.driver.personaDelete(o.id, o.unbind === true ? true : undefined).then(
            (result) => reply(result),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
        default:
          reply(undefined, `unknown op: ${String(o.op)}`);
      }
    } catch (err) {
      reply(undefined, errText(err));
    }
  };

  // WS 入口（auth 后的 op 帧）：信封校验 + WS 连接绑定回执，本体全在
  // dispatchOp。与抽取前字节等价（sendWs 即旧 send 的字节路径）。
  const handleFrame = (frame: unknown, ws: WebSocket): void => {
    if (typeof frame !== "object" || frame === null || (frame as { t?: unknown }).t !== "op") return;
    const { id, op } = frame as { id?: unknown; op?: unknown };
    dispatchOp(op as Record<string, unknown>, {
      id,
      cid: (frame as { cid?: unknown }).cid,
      reply: (ok: unknown, err?: string): void => {
        sendWs({ t: "result", id, ok, ...(err !== undefined ? { err } : {}) });
      },
      isLive: () => ws === client,
    });
  };

  // ── A0 传输改形 H1：HTTP op 面（POST /op?t=<token>）────────────────────
  // 信封 {id, op, cid}（body JSON）→ 响应即 result 帧 JSON：dispatchOp 的
  // ok → 200；err → 400 带 err 字符串；token 不符 → 403。幂等 vault
  // （cid+id+digest）与 WS 同源同表——HTTP 重试同享防重放（spec §2.1）。
  const handleOpPost = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    if (url.searchParams.get("t") !== token) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end("forbidden: bad token");
      return;
    }
    // 客户端中途掐线：写不进去就丢（vault 缓存/重试兜底），绝不冒泡。
    res.on("error", () => { res.destroy(); });
    req.on("error", () => { res.destroy(); });
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { chunks.push(c); });
    req.on("end", () => {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" })
          .end(JSON.stringify({ t: "result", err: "malformed JSON body" }));
        return;
      }
      // 审查 C1：合法 JSON 但非对象（null/数字/字符串）——null 的属性访问
      // 会同步抛 TypeError 打死宿主进程（uncaughtException），guard 在
      // dispatchOp 之前（WS 侧无此形：帧先过 t==="op" 对象门）。
      if (body === null || typeof body !== "object") {
        res.writeHead(400, { "content-type": "application/json; charset=utf-8" })
          .end(JSON.stringify({ t: "result", err: "malformed op envelope: body must be a JSON object" }));
        return;
      }
      const env = body as { id?: unknown; op?: unknown; cid?: unknown };
      dispatchOp(env.op as Record<string, unknown>, {
        id: env.id,
        cid: env.cid,
        reply: (ok: unknown, err?: string): void => {
          if (res.writableEnded || res.destroyed) return;
          res.writeHead(err === undefined ? 200 : 400, { "content-type": "application/json; charset=utf-8" });
          res.end(JSON.stringify({ t: "result", id: env.id, ok, ...(err !== undefined ? { err } : {}) }));
        },
        isLive: () => !res.writableEnded && !res.destroyed,
      });
    });
  };

  // ── A0 传输改形 H1：SSE 下行（GET /events?t=<token>）───────────────────
  // 订阅引导——**bootstrap 帧一律订阅者私有写**（sseWrite 直写该订阅者，
  // 绝不 sseBroadcast）：既不广播给他人，也不进补发环。真机 0.5.69 的教训：
  // 全量 reset（宠物车道 6782 条消息 = MB 级）若进环，重连从环里重放这坨、
  // 再判降级又广播一次全量 → 逐轮放大（CPU 99.8% / RSS 341MB / 事件循环
  // 饿死），写不动 destroy 后 EventSource 立刻重连 → 热重连循环。
  // 环只装**增量**（history 且 reset !== true）；reset 是全量倾倒，一次性
  // 局部投递（resetSeq 单独记账，供重连裁决「窗口内发生过 reset → 视图
  // 陈旧 → 给该车道一帧全量」）。
  // 阶段序：
  // - 首订（无 Last-Event-ID）：state → history reset 全量（主 + 副车道）
  //   ——WS auth 序列的 SSE 孪生，全部私有写、seq 取新号（末帧 seq 恒最高，
  //   客户端 lastEventId 收在最高位）。
  // - 重连（带 Last-Event-ID）：四阶段严格排序——
  //   (1) 原 seq 补发：缺口帧按全局 seq 升序写（跨车道/事件交织，不分组）；
  //   (2) 降级全量 reset（私有写，新 seq）；(3) event gap 注记（私有写，
  //   新 seq）；(4) 现推一帧新鲜 state 压轴（新 seq 恒最高）。
  //   排序不变量：任何时刻断连，客户端 lastEventId 收在其末收帧上，而一切
  //   未收帧的 seq 必然更大（升序保证）——下次重连的 missed 过滤天然接续，
  //   零滞留（审查 M1：分组写会让低 seq 的副车道帧滞留在高 seq 的主车道
  //   帧之后，引导中段断连即永久丢帧；新 seq 帧先于原 seq 补发同理）。
  //   分类语义（spec §2.1）：
  //   - state：高频幂等快照，缺口内陈旧快照回放会让 UI 倒退——只补最新
  //     （= 现推一帧新鲜的，比回放缓存更不陈旧）；订阅建立时无条件首发。
  //   - history：append 日志，缺口补发；缺口不可完整恢复时（增量溢出环，
  //     或窗口内发生过 reset）降级为该车道 reset:true 全量（客户端按
  //     historyEpoch 语义裁决——reset 即换代重放）。
  //   - event：监督者时序面，缺口补发；溢出丢弃被逐出段并注 gap 帧
  //     {t:"gap",channel:"event",after,next}，窗口内存留段照补。
  const sseBootstrap = (res: ServerResponse, lastEventId: number | null): void => {
    // 私有写：只给这一个订阅者，不广播、不进环（seq 仍取新号保单调）。
    const writePrivate = (frame: unknown): number => {
      const seq = ++sseSeq;
      sseWrite(res, seq, frame);
      return seq;
    };
    if (lastEventId === null) {
      pushState(writePrivate);
      // 2026-12-03 §2.2 × A0：SSE 首订的全量重放走 mainReplayEntries——与
      // WS auth 重放同一 pet 投影缝（两脸同判，改一处自动双达）。
      transcriptSeq.set("history", writePrivate({ t: "history", entries: mainReplayEntries(), reset: true }));
      for (const r of laneTable.replay()) {
        transcriptSeq.set(`history:${r.sid}`, writePrivate({ t: "history", entries: r.entries, reset: true, sid: r.sid }));
      }
      return;
    }
    const missed = ring.filter((e) => e.seq > lastEventId);
    // 降级裁决的车道全集 = 主车道 + 已挂副车道（副车道的增量可能整段落在
    // 环外——但它的 reset/全量可能发生在断线窗口，只看 missed 会漏判）。
    const allLaneKeys = new Set<string>([
      "history",
      ...[...laneTable.lanes.keys()].filter((sid) => sid !== MAIN_LANE_SID).map((sid) => `history:${sid}`),
    ]);
    const degraded = new Set<string>();
    for (const key of allLaneKeys) {
      const overflowed = (evictedThrough.get(key) ?? 0) > lastEventId; // 增量溢出环
      const resetAfter = (resetSeq.get(key) ?? 0) > lastEventId; // 窗口内发生过 reset
      const transcriptStale = (transcriptSeq.get(key) ?? 0) > lastEventId; // 客户端缺全量
      if (overflowed || resetAfter || transcriptStale) degraded.add(key);
    }
    // (1) 原 seq 补发：未降级车道的增量帧（含事件）全局升序交织写。
    for (const e of missed) {
      if (!degraded.has(e.key)) sseWrite(res, e.seq, e.frame);
    }
    // (2) 降级全量：该车道的缺口不可完整恢复——全量重放兜底（私有写，不进环）。
    for (const key of allLaneKeys) {
      if (!degraded.has(key)) continue;
      if (key === "history") {
        // 2026-12-03 §2.2 × A0：降级兜底的全量重放同走 mainReplayEntries。
        transcriptSeq.set(key, writePrivate({ t: "history", entries: mainReplayEntries(), reset: true }));
      } else {
        const lane = laneTable.lanes.get(key.slice("history:".length));
        if (lane !== undefined) {
          transcriptSeq.set(key, writePrivate({ t: "history", entries: lane.history(), reset: true, sid: lane.sid }));
        }
      }
    }
    // (3) event 溢出注 gap：丢弃段的右界 = 窗口内首个存留事件 seq。
    if ((evictedThrough.get("event") ?? 0) > lastEventId) {
      const oldestRetained = missed.find((e) => e.key === "event");
      writePrivate({
        t: "gap",
        channel: "event",
        after: lastEventId,
        ...(oldestRetained !== undefined ? { next: oldestRetained.seq } : {}),
      });
    }
    // (4) 新鲜 state 压轴（新 seq 恒最高）。
    pushState(writePrivate);
  };

  const handleEventsGet = (req: IncomingMessage, res: ServerResponse, url: URL): void => {
    // token 走 query（EventSource 不能设 header——spec §2.1 裁决 4：loopback
    // 单用户，攻击面不变）。
    if (url.searchParams.get("t") !== token) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end("forbidden: bad token");
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.flushHeaders();
    // EventSource 退避（首行 retry 字段）：断线后浏览器按此间隔重连——防
    // 热重连循环（写不动 → destroy → 立刻重连 → 再写再杀，真机症状之一）。
    res.write(`retry: ${SSE_RETRY_MS}\n\n`);
    // A1 多订阅者（2026-12-20）：顶掉语义退役——新订阅者只是加入集合，
    // 旧连接照常收帧（桌面多窗/浏览器多标签/E2E 平权共存）。
    sseSubs.add(res);
    sseStall.delete(res); // 新订阅者：自身停滞计数从零起
    // 订阅者即活连接：orphan 清扫的零客户端臂与 WS 同构计数（ω99-225 语义
    // 面——SSE-only 客户端在场的宿主不得被判孤儿）。
    authedConnections += 1;
    orphanArmedAt = null;
    res.on("error", () => { res.destroy(); });
    res.on("close", () => {
      // 断连清理：清掉该订阅者的状态（槽位 + 停滞计数）——订阅者私有的
      // 引导帧不留痕，补发环只装增量（与订阅者无关）。
      sseSubs.delete(res);
      sseStall.delete(res);
      authedConnections -= 1;
      if (authedConnections === 0) orphanArmedAt = Date.now();
    });
    // Last-Event-ID（EventSource 原生重连自动带）；缺失/非数字按首订处理。
    const raw = req.headers["last-event-id"];
    const lastEventId = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : null;
    sseBootstrap(res, lastEventId);
  };

  const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

  /** M79 §4: the submit envelope's image-block shape check (transport-level;
   *  the driver trusts the refs it minted via attachmentSave). */
  const isImageBlockShape = (v: unknown): boolean => {
    if (typeof v !== "object" || v === null) return false;
    const b = v as Record<string, unknown>;
    if (b.kind !== "image" || typeof b.ref !== "object" || b.ref === null) return false;
    const r = b.ref as Record<string, unknown>;
    return typeof r.attachmentId === "string" && r.attachmentId !== ""
      && typeof r.mediaType === "string"
      && typeof r.byteLength === "number";
  };

  /** ω99-55: the submit envelope's file-block shape check (transport-level;
   *  the strict sha256 id shape doubles as the path-traversal refusal — a
   *  doctored id never matches, exactly like the store's own guard). */
  const isFileBlockShape = (v: unknown): boolean => {
    if (typeof v !== "object" || v === null) return false;
    const b = v as Record<string, unknown>;
    return b.kind === "file"
      && typeof b.name === "string" && b.name !== ""
      && typeof b.bytes === "number" && Number.isFinite(b.bytes) && b.bytes >= 0
      && typeof b.attachmentId === "string" && /^sha256:[a-f0-9]{64}$/.test(b.attachmentId);
  };

  // M63 §B: the protocol-boundary key strip — whatever a settings handler
  // returned, no secret-shaped field (`key`/`apiKey`/`apiKeys`/`keys`)
  // crosses back to the client, at ANY depth (a nested
  // {providers:[{apiKey:…}]} must not ride the wire either — review L4).
  // The handlers are built to return statuses only (counts, never values);
  // this is the backstop.
  const SECRET_FIELDS = ["key", "apiKey", "apiKeys", "keys"];
  const stripSecrets = (result: unknown): unknown => {
    if (Array.isArray(result)) {
      let changed = false;
      const out = result.map((item) => {
        const stripped = stripSecrets(item);
        if (stripped !== item) changed = true;
        return stripped;
      });
      return changed ? out : result;
    }
    if (typeof result !== "object" || result === null) return result;
    let changed = false;
    const clone: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(result as Record<string, unknown>)) {
      if (SECRET_FIELDS.includes(field)) {
        changed = true;
        continue;
      }
      const stripped = stripSecrets(value);
      if (stripped !== value) changed = true;
      clone[field] = stripped;
    }
    return changed ? clone : result;
  };

  // Driver → client relays (wired once; gated on the live authenticated slot).
  // ω99-235: #4 — ONE state frame carries BOTH lanes — the main driver's snapshot
  // under `state`, the pet lane's (when this server hosts one) under `pet`.
  // Each driver's subscription pushes the SAME frame: both statuses are
  // re-read at push time, so a pet emit never ships a stale main state and
  // vice versa. No petDriver → the frame is byte-identical to the old shape.
  // 多 driver 并发弧 B —— 帧面泛化：副车道（laneDrivers/运行时 mountLane 挂载）
  // 的状态并入同一帧的 OPTIONAL `lanes` 字段（推送时逐车道重读——ω99-235 的
  // 双读合并纪律从 2 车道推广到 N 车道）；无副车道时字段整体缺席，帧与旧
  // 形状字节相同。车道表（lanes.ts）持有 main + 副车道的订阅簿记；挂载/卸载
  // 各推一帧（客户端据 lanes 增减感知车道面）。
  // M85-pet §2 — 状态帧 pet 字段的 workspace 对（agentRootStatus 派生：
  // workspaceName=basename、workspacePath=全路径，spec §4「chip 与 StatusBar
  // 同源」的数据面）。
  // 0.5.10 — workspace 对改走 TTL 缓存（pet-workspace-cache.ts），状态帧
  // 发送路径零 await：旧形每帧 await agentRootStatus、1.5s 帽、串行链，把
  // UI 生命线排在每帧一次的 realpath 后面——realpath 快的机器无症状，慢
  // 路径（外接盘/重定向 profile/网络卷）上 delta 流整链积压。新形首帧
  // 缺席 pair 由缓存的补推帧收敛（TTL/冷启动语义见模块）。
  let pushStateRef: () => void = () => {};
  const petWorkspaceCache = opts.petDriver === undefined
    ? undefined
    : createPetWorkspaceCache({
        read: opts.petDriver.agentRootStatus === undefined ? undefined : () => opts.petDriver!.agentRootStatus!(),
        onChange: () => pushStateRef(),
      });
  const buildStateFrame = (laneStatuses: ReturnType<LaneTable["statuses"]>, petField: unknown): unknown => ({
    t: "state",
    state: opts.driver.getStatus(),
    ...(petField !== undefined ? { pet: petField } : {}),
    // 0.4.0 集成缝：laneFactory 在场=车道能力恒声明（空表也算——web 的
    // capable 判定=lanes 字段存在，鸡生蛋问题：车道只在首次 resume {sid}
    // 后才创建，但 web 只有看到 lanes 字段才走并发路径发 sid）。
    ...((laneStatuses !== undefined || opts.laneFactory !== undefined) ? { lanes: laneStatuses ?? {} } : {}),
  });
  // deliver 缺省=双写 send（一切常态 emit）；WS auth 引导传 sendWs（连接
  // 内重放），SSE 订阅引导传 sseBroadcast（订阅内首发）——帧构造零分叉。
  const pushState = (deliver: (frame: unknown) => void = send): void => {
    if (opts.petDriver === undefined) {
      deliver(buildStateFrame(laneTable.statuses(), undefined));
      return;
    }
    const pet = opts.petDriver;
    // I-1（评审修复轮）—— 失败隔离照旧（监听器失败隔离 DNA 的同构）：一次
    // 瞬态抛错只丢那一帧（一行 stderr 操作员收据），下一个 emit 照发——
    // 绝不让 pet 字段的构建毒化状态信道本身。
    try {
      let petField: unknown = pet.getStatus();
      const ws = petWorkspaceCache?.snapshot();
      if (ws !== undefined && typeof petField === "object" && petField !== null) {
        petField = {
          ...(petField as Record<string, unknown>),
          workspaceName: ws.name,
          workspacePath: ws.path,
        };
      }
      deliver(buildStateFrame(laneTable.statuses(), petField));
    } catch (e) {
      process.stderr.write(`wudao-server: state frame build failed (frame dropped, lane alive): ${errText(e)}\n`);
    }
  };
  pushStateRef = pushState;
  const laneTable: LaneTable = createLaneTable({
    main: opts.driver,
    onStatus: pushState,
    // 副车道历史帧带 sid（追加形与 reset 形同规则）；主车道帧永不带——老客
    // 户端只消费主车道帧，主车道中继两行保持字节不变。
    onSideHistory: (sid, entries, reset) =>
      send(reset ? { t: "history", entries, reset: true, sid } : { t: "history", entries, sid }),
  });
  for (const [sid, driver] of opts.laneDrivers ?? []) laneTable.mountLane(sid, driver);
  opts.petDriver?.subscribe(pushState);
  // 2026-12-03 §2.2 —— pet 会话的 delta 批按**全史邻接**过投影（批是
  // getHistory() 的尾段——appendHistory 先记后发；批内邻接会把「user 行在
  // 前一推送、答案在本批」误判成沉默拍静默丢弃）。非 pet 会话 entries 原引
  // 用原样过线（字节不变）。
  opts.driver.onHistory((entries, reset) => {
    const out = isPetConversationId(mainSessionId())
      ? petConversationBatch(
          opts.driver.getHistory() as readonly { kind: string; text?: string }[],
          entries as readonly { kind: string; text?: string }[],
        )
      : entries;
    send(reset ? { t: "history", entries: out, reset: true } : { t: "history", entries: out });
  });
  // 137（监督者三件）：事件帧带 at（epoch ms，转发时刻=发射同 tick）。裸
  // LoopEvent 自身无时间戳——消费者按序号即可，监督者做时序分析用本字段。
  opts.driver.onLoopEvent((event) => send({ t: "event", at: Date.now(), event }));

  // Heartbeat: ping every interval; a socket that never pongged since the
  // last sweep is terminated (dead-tab detection).
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      const marked = ws as WebSocket & { alive?: boolean };
      if (marked.alive === false) {
        ws.terminate();
        continue;
      }
      marked.alive = false;
      ws.ping();
    }
    // ω99-225: #3 — the orphan sweep rides the SAME interval (no new timer).
    // Double condition, zero false positives: ppid 1 means the parent app is
    // gone (macOS/Linux reparent to init; the app's tray-hide keeps a live
    // client, so this arm never fires for it), and the client count zero
    // means nobody is watching. Both must hold past the grace window — then
    // one stderr receipt for the operator and a clean exit(0): the residual
    // leases die with the process and the core lease's dead-pid steal
    // recovers them, so there is deliberately no lease release here.
    if (authedConnections === 0 && orphanArmedAt !== null &&
        getPpid() === 1 && Date.now() - orphanArmedAt >= orphanGraceMs) {
      clearInterval(pinger);
      process.stderr.write("wudao-server: parent gone and no clients — orphan self-exit\n");
      // ω99-242 invariant 3 — the orphan self-exit is a shutdown too: freeze
      // the in-flight session's recovery intent BEFORE exit(0), or this
      // path's own kill would erase it. Bounded (stop() is journal appends
      // only); without a mounted recovery the exit stays exactly as before.
      if (opts.recovery !== undefined) {
        void opts.recovery.stop().catch(() => {}).then(() => exitFn(0));
        return;
      }
      exitFn(0);
    }
  }, pingIntervalMs);
  pinger.unref?.();

  // A0 传输改形 H1 —— SSE 注活与清扫：每 pingMs 一条 `: ping` 注释行
  // （EventSource 零感知）；死订阅者（挂起端不读 → 服务端缓冲只涨）的
  // 清扫靠**停滞判据**：连续两拍注活时上一拍仍排不空 = 判死 destroy
  // （取代 WS pong 清扫的 SSE 对应物）。注意不因单次 backpressure 即杀
  // （MB 级全量史的一次大写瞬时 false 是正常的——杀掉即热重连循环）。
  // 断线期间的权限询问不丢（pendingPermission 是 state 帧字段，重连后的
  // 最新 state 帧天然恢复——spec §2.1）。
  const ssePingMs = opts.sse?.pingMs ?? 15_000;
  const ssePinger = setInterval(() => {
    for (const res of [...sseSubs]) {
      if (res.writableEnded || res.destroyed) { sseSubs.delete(res); sseStall.delete(res); continue; }
      if (res.writableLength > 0) {
        const ticks = (sseStall.get(res) ?? 0) + 1;
        if (ticks >= SSE_STALL_TICKS || res.writableLength > SSE_MAX_BUFFERED_BYTES) {
          sseSubs.delete(res); // 只杀该订阅者——不连坐其他连接
          sseStall.delete(res);
          res.destroy();
          continue;
        }
        sseStall.set(res, ticks);
      } else {
        sseStall.set(res, 0);
      }
      res.write(": ping\n\n");
    }
  }, ssePingMs);
  ssePinger.unref?.();

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(opts.port ?? 0, host, () => resolve());
  });
  const port = (http.address() as { port: number }).port;

  return {
    port,
    token,
    url: `http://127.0.0.1:${port}/#${token}`,
    mountLane: laneTable.mountLane,
    closeLane: laneTable.closeLane,
    // A0 传输改形 H1 —— SSE 只读诊断面（放大缺陷的可观测锚）：环的条目数/
    // 字节数/reset 条目数（硬不变量：0）+ 当前订阅者存活与积压。
    sseDiagnostics: (): SseDiagnostics => ({
      ringEntries: ring.length,
      resetEntries: ring.filter((e) => isResetFrame(e.frame)).length,
      ringBytes: ring.reduce((sum, e) => sum + e.bytes, 0),
      subscriberCount: sseSubs.size,
      subscriber: [...sseSubs][0] === undefined
        ? null
        : (() => { const r = [...sseSubs][0]!; return { alive: !r.writableEnded && !r.destroyed, bufferedBytes: r.writableLength }; })(),
    }),
    // 2026-12-03 §3 — 说话帧推送面：宠物车道收口判定「说出口」时由
    // cli 侧调用（文本随帧走，弹泡不等重拉史）。截 500 代理对安全
    // （core truncateSafe——ASCII/BMP 与 slice 字节同形）；空串不发
    // （fail-closed）。typeof 守卫：类型门之外的运行时防线（调用方
    // 是 cli 的收口闭包，坏形状静默不推，不炸车道）。A0 双路径：走
    // send（WS + SSE 双写扇出）——说话帧两条传输同达。
    pushPetSpoke(text: string): void {
      const t = typeof text === "string" ? truncateSafe(text, 500) : "";
      if (t !== "") send({ t: "pet-spoke", text: t });
    },
    close: async () => {
      clearInterval(pinger);
      clearInterval(ssePinger);
      // SSE 订阅者与 WS 客户端同待遇：终结而非优雅告别（重连/补发归客户
      // 端 EventSource 与 Last-Event-ID 机制）。
      for (const res of sseSubs) res.destroy();
      sseSubs.clear();
      sseStall.clear();
      probeRelay.close();
      // Shutdown must not WAIT on peers: a graceful ws.close() handshake
      // leaves the process alive until the client ACKs — a dead tab never
      // does, and Ctrl+C must exit promptly even with a run in flight.
      // Terminate every client (the web UI's reconnect machinery owns
      // recovery) and drop any dangling HTTP connections.
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      http.closeAllConnections?.();
      await new Promise<void>((resolve) => http.close(() => resolve()));
    },
  };
}

// Static serving: <staticDir> when it exists (the built web frontend),
// otherwise the protocol placeholder. Path traversal is normalized away.
async function handleStatic(req: IncomingMessage, res: ServerResponse, staticDir: string | undefined): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405).end();
    return;
  }
  const wants = url.pathname === "/" ? "/index.html" : url.pathname;
  const fallback = async (): Promise<void> => {
    if (wants !== "/index.html") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(placeholderPage());
  };
  if (staticDir === undefined) {
    await fallback();
    return;
  }
  const rel = normalize(decodeURIComponent(wants)).replace(/^(\.\.[/\\])+/, "");
  const abs = join(staticDir, rel);
  // Path-containment guard. Separator-agnostic: on win32 join() emits `\`, so
  // a plain `startsWith(staticDir + "/")` would reject every legit request.
  const prefix = staticDir.endsWith("/") || staticDir.endsWith("\\")
    ? staticDir
    : `${staticDir}${sep}`;
  if (!abs.startsWith(prefix)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const info = await stat(abs);
    if (!info.isFile()) {
      await fallback();
      return;
    }
    const body = await readFile(abs);
    res.writeHead(200, { "content-type": CONTENT_TYPES[extname(abs)] ?? "application/octet-stream" }).end(body);
  } catch {
    await fallback();
  }
}

// The placeholder template is exported for tests/inspection.
import { placeholderPage } from "./placeholder.js";
export { placeholderPage };
