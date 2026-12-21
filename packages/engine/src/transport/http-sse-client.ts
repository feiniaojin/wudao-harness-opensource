// engine/transport/http-sse-client —— A0 传输改形 H2（spec 2026-12-06-transport-http-sse.md §2.2）：
// POST /op 一问一答 + GET /events SSE 下行的 HTTP/SSE 客户端。
//
// 设计纪律（与 WS 版 WudaoClient 的关系）：
//   - 公共契约逐面相同（subscribe/getSnapshot/submit/…全部 op 面 +
//     onForegroundResume/connect/close）——web/App 消费面零改动的保证；
//     钉件见 tests/http-sse-client.test.ts 的 expectTypeOf 面断言。
//   - 双端口注入（ports/http-transport）：fetchLike（POST /op）与
//     eventSourceLike（GET /events）——engine 零浏览器 API；web 注入原生
//     实现，测试注入假件（spec §6.5）。
//   - 下行帧喂入与 WS 版相同的快照语义（UiSnapshot + mergeLaneStatuses/
//     applyLaneHistory + historyEpoch 裁决）；result 不走 SSE——POST 的
//     响应即 result（spec §2.1），SSE 只有 state/history/event（probe 走
//     在场直播不补发，gap 帧是服务端溢出注记——均见 onFrame）。
//   - 重连 = EventSource 原生（readyState 0 CONNECTING 已含自动重连、重连
//     自动带 Last-Event-ID 头——浏览器网络栈负责连接，0.5.67 病灶「JS 事件
//     不投递」在原生重连路径上不存在）；onForegroundResume = 「readyState
//     ≠ OPEN 则 close()+重建」的重臂（0.5.68 判死的文明版——不判死，JS
//     只负责别挡路）；错误事件计数够帽（maxReconnectAttempts）→ gave-up
//     终态 + 手动重连语义保留（reconnect()）。
//   - op 重试：POST 网络失败/超时时 retryable mutation（isRetryableMutation
//     ——镜像服务端 vault 面）按原 id+cid 重发，服务端幂等 vault
//     （缓存回放/在飞 JOIN/conflict 拒答）兜底防重放；只读 op 失败即
//     reject。op 超时 = 客户端自带 AbortController（默认 15s——H1 交接：
//     服务端 POST 无超时，挂起期发起 op 必须快速失败非黑洞，H4 验收面）；
//     快照 netError 面承载该快速失败反馈（下一次 HTTP 往返成功即清）。
//   - WS 版（transport/client.ts）冻结不动——逃生阀（WUDAO_TRANSPORT=ws）
//     至退役弧。因此帧 reducer 在此复制而非从 client.ts 抽取共享；两传输
//     共存一个版本周期，退役弧一并合并清理。
import type {
  DriverStatus, HistoryEntry, ClientOp, Mode, SubmitOutcome, DetachVerdictWire, MemoryDecideResult,
  MemoryEditResult, PetTurnWire, CompanionSnapshotWire, SessionRow, SessionContinueResult, ScheduleListRow,
  ScheduleActionResult, SessionSearchHit, SessionDeleteResult, SessionRestoreResult, ResumeOutcome,
  ResumeForkOutcome, BranchLeaf, MemoryEntry, LaneStatusWire,
} from "../protocol/core.js";
import type {
  ImageBlockWire, ImageAttachmentRefWire, AttachmentSaveResult, AttachmentGetResult, FileBlockWire,
  FileSaveResult, PersonaDefinition, PersonaListResult, PersonaGetResult, PersonaSaveResult, PersonaDeleteResult,
} from "../protocol/blocks.js";
import {
  mintClientId, mergeLaneStatuses, applyLaneHistory, isRetryableMutation, defaultBackoff, MAX_RECONNECT_ATTEMPTS,
  type UiSnapshot, type LongtermMemoryEntryWire, type RecoveryStatusRowWire,
  type PluginListResult, type McpListResult, type PluginMarketListResult, type PluginMarketInfoWire,
  type PluginMarketRemoveResult, type PluginInstallResult, type PluginSpecInstallResult,
  type PluginUninstallResult, type PluginToggleResult, type ImprovementFaceResult,
} from "../protocol/wire.js";
export type { LongtermMemoryEntryWire };
import type { SlashCommandInfo } from "../protocol/slash.js";
import type { SettingsStatus, SaveKeyResult, DeleteKeyResult, TestConnectionResult, ProbeDraftPayload, ProbeDraftResult, SettingsSetResult, SaveProviderResult, DeleteProviderResult, ListModelsResult, CreatePresetResult, RecentWorkspacesResult, FileTreeResult, FileReadResult, FileWriteResult, FileRevertResult, SideQuestionResult, PanelRootSetResult, AgentRootStatusResult, AgentRootSwitchResult, ContextRootSetResult, CtxInfoResult, RecapPayload, SessionAnatomyResult } from "../protocol/ops.js";
import { ES_OPEN, ES_CLOSED, type EventSourceLike, type FetchLike } from "../ports/http-transport.js";

/** POST /op 的客户端超时（毫秒）——H1 交接裁定：服务端 POST 无超时，挂起
 *  的请求必须由客户端掐掉（挂起期发起 op → ≤15s 快速失败，非黑洞——
 *  H4 验收面）。可经 opTimeoutMs 覆盖（慢面如 settingsTestConnection 的
 *  装配方可以调大）。 */
export const OP_TIMEOUT_MS = 15_000;

/** UiSnapshot 的 HTTP/SSE 扩展面（加性——WS 版快照恒无此字段，消费方按
 *  可选读）。netError = 最近一次 POST 网络层失败（fetch 拒绝/超时）的
 *  摘要：挂起/断网期间发起 op 的快速失败反馈（重试中的 mutation promise
 *  仍挂起，这个面让 UI 有话可说）；下一次 HTTP 往返成功（200/400——服务
 *  端可达）即清空。 */
export interface HttpSseSnapshot extends UiSnapshot {
  readonly netError: string | null;
}

export interface HttpSseClientOptions {
  /** 服务端 origin（如 `http://127.0.0.1:8787`）——op 走
   *  `${url}/op?t=<token>`，SSE 走 `${url}/events?t=<token>`。 */
  readonly url: string;
  /** 共享密钥（走 query 参数——EventSource 不能设 header，spec §2.1
   *  裁决 4：loopback 单用户，攻击面不变）。 */
  readonly token: string;
  /** 上行端口（POST /op）——web 注入 DOM fetch（原生满足 FetchLike），
   * 测试注入假件。 */
  readonly fetch: FetchLike;
  /** 下行端口工厂（GET /events）——web 注入 EventSource 适配，测试注入
   *  假件。 */
  readonly eventSource: (url: string) => EventSourceLike;
  /** POST /op 超时（毫秒；默认 OP_TIMEOUT_MS）。 */
  readonly opTimeoutMs?: number;
  /** 错误事件是否计入 gave-up 帽后的自动放弃（default true；false = 首
   *  个致命错误即终态，对齐 WudaoClient.reconnect 的面）。 */
  readonly reconnect?: boolean;
  /** 重试退避（毫秒，按次数 1-based）——SSE 错误计数只用于帽，浏览器
   *  原生重连自有节奏；此缝实际驱动 op 网络失败的重发间隔。 */
  readonly backoff?: (attempt: number) => number;
  /** SSE 错误事件帽 + op 网络重试帽（default MAX_RECONNECT_ATTEMPTS）。 */
  readonly maxReconnectAttempts?: number;
  /** Timer seams (tests). Default: the global setTimeout/clearTimeout. */
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
}

/** 一次 op POST 的簿记：promise 悬挂在 pendingOps 直到 HTTP 往返（或重试
 *  帽/关 client）了结它；网络失败的 retryable mutation 以原 id+cid 原载荷
 *  重发（attempt 递增——vault 防重放兜底），只读 op 即拒。 */
interface Pending {
  readonly id: number;
  readonly op: ClientOp;
  readonly resolve: (v: unknown) => void;
  readonly reject: (e: Error) => void;
  /** 网络失败重试计数（0 = 首发）；超 maxReconnectAttempts 即终拒。 */
  attempt: number;
  timer: unknown | null;
}

export class HttpSseClient {
  private readonly opts: {
    readonly url: string;
    readonly token: string;
    readonly fetch: FetchLike;
    readonly eventSource: (url: string) => EventSourceLike;
    readonly opTimeoutMs: number;
    readonly reconnect: boolean;
    readonly backoff: (attempt: number) => number;
    readonly maxReconnectAttempts: number;
    readonly setTimeout: (fn: () => void, ms: number) => unknown;
    readonly clearTimeout: (handle: unknown) => void;
  };
  // 139：探针帧直通订阅（高频通道，独立于快照 notify）。
  private probeListeners = new Set<(event: unknown) => void>();
  // 140：LoopEvent 帧直通订阅（同上，独立于快照 notify）。
  private loopListeners = new Set<(event: unknown, at: number) => void>();
  // 2026-12-03 §3（e485ab12 移植）：pet-spoke 帧直通订阅（瞬态事件——伴侣轮说出的
  // 原文，不进快照，onPetSpoke 订阅者自取；relay 转发到宠物窗直达弹泡）。
  private petSpokeListeners = new Set<(text: string) => void>();
  private es: EventSourceLike | null = null;
  private nextId = 1;
  private readonly pendingOps = new Map<number, Pending>();
  private readonly listeners = new Set<() => void>();
  private snap: HttpSseSnapshot;
  private userClosed = false;
  private reconnectAttempt = 0;
  /** ω-3a: this client instance's vault namespace (see mintClientId). */
  private readonly clientId = mintClientId();
  /** The one queued setMode (latest wins — mode is idempotent state): a
   *  mode click while the SSE stream is down resolves optimistically and
   *  flushes right after the stream re-opens. */
  private queuedSetMode: Mode | null = null;

  constructor(opts: HttpSseClientOptions) {
    this.opts = {
      ...opts,
      opTimeoutMs: opts.opTimeoutMs ?? OP_TIMEOUT_MS,
      reconnect: opts.reconnect ?? true,
      backoff: opts.backoff ?? defaultBackoff,
      maxReconnectAttempts: opts.maxReconnectAttempts ?? MAX_RECONNECT_ATTEMPTS,
      setTimeout: opts.setTimeout ?? ((fn, ms) => setTimeout(fn, ms)),
      clearTimeout: opts.clearTimeout ?? ((h) => clearTimeout(h as Parameters<typeof clearTimeout>[0])),
    };
    this.snap = { connection: "connecting", reconnectAttempt: 0, lastClose: null, status: null, history: [], historyEpoch: 0, netError: null };
  }

  // --- store face (useSyncExternalStore) -----------------------------------

  readonly subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  readonly getSnapshot = (): HttpSseSnapshot => this.snap;

  private notify(): void {
    for (const cb of this.listeners) cb();
  }

  // --- lifecycle -------------------------------------------------------------

  /** 回前台重臂（spec §2.2——0.5.68 判死的文明版）：readyState ≠ OPEN 即
   *  close()+重建（换代重拨，不判死——浏览器网络栈负责连接，JS 只负责
   *  别挡路）。挂起复原后 EventSource 可能停在卡死的 CONNECTING（自动
   *  重连被挂起打断）或已被服务端清扫为 CLOSED；gave-up 也在此复活。
   *  readyState === OPEN 时零动作（活连接不碰——原生心跳/注活自管）。
   *  web 薄壳在 visibilitychange 回可见 / pageshow / focus 时调本方法
   *  （attachResumeGuard 事件面不变）。 */
  onForegroundResume(): void {
    if (this.userClosed) return;
    const es = this.es;
    if (es !== null && es.readyState === ES_OPEN) return; // 活连接——重臂零动作
    this.reconnect();
  }

  connect(): void {
    if (this.userClosed) return;
    const es = this.opts.eventSource(`${this.opts.url}/events?t=${encodeURIComponent(this.opts.token)}`);
    this.es = es;
    if (this.snap.connection !== "reconnecting") {
      this.snap = { ...this.snap, connection: "connecting" };
      this.notify();
    }
    // 连接代守卫（ω99-246 同款纪律）：一个 HttpSseClient 同时只有一代
    // EventSource；被换代旧流的迟到帧（message/error）一律不并流、不触发
    // 状态机——旧 history 尾帧不得把权威重放已收编的行追加成第二行。
    const isCurrent = (): boolean => this.es === es;
    es.addEventListener("open", () => {
      if (!isCurrent()) return; // superseded before it ever opened
      // SSE 无 auth 握手（token 走 query；拒订 = 不 open 直接致命 error）——
      // open 即 200 + 流建立。引导（首订全量 / 重连补发）随 open 送达；
      // WS 时代的 authenticating 态在此无对应物。
      this.reconnectAttempt = 0;
      this.snap = { ...this.snap, connection: "connected", reconnectAttempt: 0, lastClose: null };
      this.flushQueuedSetMode();
      this.notify();
    });
    es.addEventListener("message", (ev) => {
      if (!isCurrent()) return; // the superseded stream's late tail never merges
      this.onFrame(ev.data);
    });
    es.addEventListener("error", () => {
      if (!isCurrent() || this.userClosed) return;
      const rs = es.readyState;
      if (rs === ES_CLOSED) {
        // 致命关闭：EventSource 不再自愈（服务端拒订——403/非流响应；回环
        // 语境下几乎只有 token 失效一种，页面该重载）——auth-failed 终态，
        // 与 WS 4401 的 UX 对齐。status 码不可见（EventSource 无面），网络
        // 断不落这里（那是 CONNECTING 的自动重连）。
        this.es = null;
        this.snap = { ...this.snap, lastClose: { code: 0, reason: "event source closed (fatal)" }, connection: "auth-failed", reconnectAttempt: 0 };
        this.notify();
        return;
      }
      if (this.opts.reconnect === false) {
        try { es.close(); } catch { /* 已死 */ }
        this.es = null;
        this.snap = { ...this.snap, lastClose: { code: 0, reason: "connection lost" }, connection: "closed", reconnectAttempt: 0 };
        this.notify();
        return;
      }
      // CONNECTING = 浏览器原生自动重连进行中（重连自动带 Last-Event-ID，
      // 服务端分类补发缺口——spec §2.1）。计错误事件为尝试次数，够帽即
      // gave-up 终态（横幅的手动重连按钮 = reconnect()）。
      this.reconnectAttempt += 1;
      this.snap = { ...this.snap, lastClose: { code: 0, reason: "connection lost" }, connection: "reconnecting", reconnectAttempt: this.reconnectAttempt };
      this.notify();
      if (this.reconnectAttempt >= this.opts.maxReconnectAttempts) {
        try { es.close(); } catch { /* 已死 */ }
        this.es = null;
        this.snap = { ...this.snap, connection: "gave-up", reconnectAttempt: this.reconnectAttempt };
        this.notify();
      }
    });
  }

  /** User-initiated close: no reconnect, pending ops rejected. */
  close(): void {
    this.userClosed = true;
    try { this.es?.close(); } catch { /* 已死 */ }
    this.es = null;
    this.failPending(new Error("client closed"));
    this.queuedSetMode = null;
    this.snap = { ...this.snap, connection: "closed", reconnectAttempt: 0 };
    this.notify();
  }

  /** Manual reconnect (the gave-up banner's 重连 button): resets the attempt
   *  count, drops the current generation, and dials again. Ignored after an
   *  explicit close(). */
  reconnect(): void {
    if (this.userClosed) return;
    try { this.es?.close(); } catch { /* 已死 */ }
    this.es = null;
    this.reconnectAttempt = 0;
    this.snap = { ...this.snap, connection: "connecting", reconnectAttempt: 0 };
    this.notify();
    this.connect();
  }

  /** View-level /clear (the offline/fallback arm of the unified clear — see
   *  App's performClear): wipes the rendered history locally. The server
   *  session persists — an SSE bootstrap replay or /resume restores it. */
  clearView(): void {
    // ui-review-r2 I7（随 WS 版语义）：VIEW-only 擦除对 append-watcher 仍是
    // 一次 history 替换——如 reset 帧一样 bump epoch，否则 clear 后前 N 次
    // write-tools 被静默跳过。
    this.snap = { ...this.snap, history: [], historyEpoch: this.snap.historyEpoch + 1 };
    this.notify();
  }

  // --- downstream（SSE 帧合流——与 WS 版同语义，result 除外） -----------------

  private onFrame(data: string): void {
    let frame: unknown;
    try {
      frame = JSON.parse(String(data));
    } catch {
      return; // a non-JSON frame is a protocol violation; ignore defensively
    }
    if (typeof frame !== "object" || frame === null) return;
    const f = frame as { t?: unknown };
    if (f.t === "state") {
      // ω99-235: #4 — the pet field rides the same frame (absent on a server
      // without the lane → snapshot keeps pet undefined, the relay degrades).
      this.snap = {
        ...this.snap,
        status: (f as { state: DriverStatus }).state,
        pet: (f as { pet?: DriverStatus | null }).pet,
        lanes: mergeLaneStatuses(this.snap.lanes, (f as { lanes?: Record<string, LaneStatusWire> | null }).lanes), // 弧 C：state 帧重读全部副车道（缺席=老 server，快照 lanes 不动）
      };
      this.notify();
      return;
    }
    if (f.t === "history") {
      const h = f as { entries: readonly HistoryEntry[]; reset?: boolean; sid?: string };
      if (typeof h.sid === "string" && h.sid !== "") { this.snap = { ...this.snap, lanes: applyLaneHistory(this.snap.lanes, h.sid, h.entries, h.reset === true) }; this.notify(); return; } // 弧 C：带 sid 的帧进对应车道（主车道不带 sid=字节不变）
      const history = h.reset === true ? [...h.entries] : [...this.snap.history, ...h.entries];
      // M74-ide §3: a reset is a REPLACEMENT (bootstrap replay / reconnect
      // degrade / clear / resume) — bump the epoch so append-watchers reseed.
      this.snap = {
        ...this.snap,
        history,
        ...(h.reset === true ? { historyEpoch: this.snap.historyEpoch + 1 } : {}),
      };
      this.notify();
      return;
    }
    if (f.t === "event") {
      // 140：原始 LoopEvent 直通（监控面板的实时时间线）。不进快照（高频），
      // onLoopEvent 订阅者自取。
      const ef = f as { event?: unknown; at?: number };
      if (ef.event !== undefined) for (const cb of [...this.loopListeners]) cb(ef.event, typeof ef.at === "number" ? ef.at : Date.now());
      return;
    }
    if (f.t === "probe") {
      // 139：高频直通——不建快照、不触发 notify（仪表盘自订阅）。SSE 上
      // probe 只走在场直播（H1：不进补发环），语义面不变。
      const ev = (f as { event?: unknown }).event;
      if (ev !== undefined) for (const cb of [...this.probeListeners]) cb(ev);
      return;
    }
    if (f.t === "pet-spoke") {
      // 2026-12-03 §3（e485ab12 移植）— 瞬态事件帧：不进快照、不触发 notify
      // （onPetSpoke 订阅者自取）。空串/非串=没说，整帧忽略。SSE 上说话帧
      // 只走在场直播（H1：state/probe/其他类不入环，pet-spoke 同类）——
      // 断线窗口的说话本就随史面可达，不补发。
      const text = (f as { text?: unknown }).text;
      if (typeof text === "string" && text !== "") {
        for (const cb of [...this.petSpokeListeners]) cb(text);
      }
      return;
    }
    // f.t === "gap"（H1：event 通道溢出注记 {channel,after,next}）——监督者
    // 时序面的缺口申报，快照无对应物，静默忽略（消费 onLoopEvent 的面板
    // 自行容忍事件流缺口）。f.t === "result" 不上 SSE（spec §2.1——POST
    // 响应即 result），防御性忽略。
  }

  private failPending(err: Error): void {
    for (const [, p] of this.pendingOps) {
      if (p.timer !== null) this.opts.clearTimeout(p.timer);
      p.reject(err);
    }
    this.pendingOps.clear();
  }

  // --- upstream（POST /op 一问一答 + 网络失败重试） ---------------------------

  /** 网络层失败的面（fetch reject / 超时）：置 netError（快速失败反馈——
   *  H4 验收面），HTTP 往返成功（onPostResponse）即清。 */
  private setNetError(message: string): void {
    if (this.snap.netError === message) return;
    this.snap = { ...this.snap, netError: message };
    this.notify();
  }

  /** 一次 POST /op：AbortController 超时赛跑（H1 交接——服务端无超时，
   *  挂起的请求必须客户端掐掉）。超时/网络失败 → onPostNetFail；HTTP
   *  往返 → 状态分派。同一 Pending 的重试复用本方法（settled 守卫隔离
   *  上一轮迟到的解析）。 */
  private postOp(p: Pending): void {
    const controller = new AbortController();
    let settled = false;
    p.timer = this.opts.setTimeout(() => {
      if (settled) return;
      settled = true;
      try { controller.abort(); } catch { /* 已死 */ }
      this.onPostNetFail(p, new Error(`op timeout after ${this.opts.opTimeoutMs}ms`));
    }, this.opts.opTimeoutMs);
    this.opts.fetch(`${this.opts.url}/op?t=${encodeURIComponent(this.opts.token)}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: p.id, op: p.op, cid: this.clientId }),
      signal: controller.signal,
    }).then(
      (res) => {
        if (settled) return;
        settled = true;
        this.opts.clearTimeout(p.timer);
        p.timer = null;
        this.onPostResponse(p, res);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        this.opts.clearTimeout(p.timer);
        p.timer = null;
        this.onPostNetFail(p, err instanceof Error ? err : new Error(String(err)));
      },
    );
  }

  /** HTTP 往返到达：200/400 = result（ok/err——信封同 WS result 帧，去
   *  t 字段即 body）；403 = 拒订（token 失效——SSE 侧将独立报 auth-failed，
   *  本 op 即拒）；其他状态 = 协议外，即拒。 */
  private onPostResponse(p: Pending, res: { readonly status: number; json(): Promise<unknown> }): void {
    const done = (err?: string, ok?: unknown): void => {
      this.pendingOps.delete(p.id);
      if (this.snap.netError !== null) { this.snap = { ...this.snap, netError: null }; this.notify(); }
      if (err !== undefined) p.reject(new Error(err));
      else p.resolve(ok);
    };
    if (res.status === 403) { done("forbidden: bad token"); return; }
    if (res.status !== 200 && res.status !== 400) { done(`unexpected op status ${res.status}`); return; }
    res.json().then(
      (body) => {
        const r = (body ?? {}) as { ok?: unknown; err?: unknown };
        if (typeof r.err === "string") done(r.err);
        else done(undefined, r.ok);
        // H2 审查 M1（升为必采纳）：HTTP 往返成功（200/400 的应答信封——
        // 服务端在场且在正常 dispatch）而 SSE 停在 gave-up → 一次性重臂。
        // 堵「发出去但界面无推送」的静默分叉窗口：POST 与 SSE 是两条独立
        // 通道，op 成功即服务恢复的实证，SSE 却不会自愈（es 已 close、
        // 前台无事件时无重臂时机）。幂等无害——reconnect() 后 connection
        // 离开 gave-up，后续 op 往返不再触发；auth-failed 不在此复活
        // （token 失效重拨也是 fatal），403/协议外状态不走本路。
        if (this.snap.connection === "gave-up") this.reconnect();
      },
      (err: unknown) => {
        // 200/400 却不可解析 = 协议违约——非瞬时态，即拒（不进重试）。
        this.pendingOps.delete(p.id);
        p.reject(err instanceof Error ? err : new Error("malformed result body"));
      },
    );
  }

  /** 网络层失败（fetch reject / 超时）：retryable mutation 保 promise 挂起、
   *  原 id+cid 原载荷按 backoff 重发（服务端 vault：缓存回放 / 在飞
   *  JOIN / digest conflict——重放安全由其兜底）；只读 op 即拒。重试够帽
   *  （maxReconnectAttempts）终拒——总时长有界，promise 不进黑洞。 */
  private onPostNetFail(p: Pending, err: Error): void {
    this.setNetError(`${p.op.op}: ${err.message}`);
    if (!isRetryableMutation(p.op)) {
      this.pendingOps.delete(p.id);
      p.reject(err);
      return;
    }
    p.attempt += 1;
    if (p.attempt > this.opts.maxReconnectAttempts) {
      this.pendingOps.delete(p.id);
      p.reject(new Error(`${err.message} (gave up after ${p.attempt - 1} retries)`));
      return;
    }
    p.timer = this.opts.setTimeout(() => { p.timer = null; this.postOp(p); }, this.opts.backoff(p.attempt));
  }

  private sendOp<T>(op: ClientOp): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.userClosed) {
        reject(new Error("client closed"));
        return;
      }
      // 无连接态门（WS 版的「not connected」守卫在此无对应物）：POST 与
      // SSE 是两条独立端点，op 的成败由 HTTP 自身裁决——挂起/断网期发起
      // 会在 opTimeoutMs 内快速失败（超时/拒连），不是黑洞。
      const id = this.nextId++;
      const p: Pending = { id, op, resolve: resolve as (v: unknown) => void, reject, attempt: 0, timer: null };
      this.pendingOps.set(id, p);
      this.postOp(p);
    });
  }

  /** setMode queues while the stream is down (latest wins — mode is idempotent
   *  state) and flushes right after the stream re-opens; a click while offline
   *  never surfaces an error. 弧 C：带 sid 的车道档位不走离线队列（主车道
   *  档位的补偿路径），直接随连接态成败。 */
  setMode(mode: Mode, sid?: string): Promise<true> {
    if (sid === undefined && this.snap.connection !== "connected") {
      this.queuedSetMode = mode;
      return Promise.resolve(true);
    }
    return this.sendOp<true>({ op: "setMode", mode, ...(sid !== undefined ? { sid } : {}) });
  }

  private flushQueuedSetMode(): void {
    if (this.queuedSetMode === null) return;
    const mode = this.queuedSetMode;
    this.queuedSetMode = null;
    this.sendOp<true>({ op: "setMode", mode }).catch(() => { /* 网络重试帽自了结；the mode re-clicks */ });
  }

  /** Submit one input line. Driver-executable commands (/plan, /skill:…,
   *  /rewind, plan review ok/改…) route server-side; a "frontend" outcome
   *  means the line was a UI-presentational command THIS frontend renders. 弧 C：sid=副车道路由（缺省主车道）。 */
  submit(text: string, opts?: { readonly plan?: boolean; readonly expand?: boolean; readonly images?: readonly ImageBlockWire[]; readonly files?: readonly FileBlockWire[]; readonly steer?: "queue" | "now"; readonly sid?: string }): Promise<SubmitOutcome> {
    return this.sendOp<SubmitOutcome>({
      op: "submit",
      text,
      ...(opts?.plan === true ? { plan: true } : {}),
      ...(opts?.expand === false ? { expand: false } : {}),
      ...(opts?.images !== undefined && opts.images.length > 0 ? { images: opts.images } : {}),
      ...(opts?.files !== undefined && opts.files.length > 0 ? { files: opts.files } : {}),
      ...(opts?.steer === "now" ? { steer: "now" as const } : {}),
      ...(opts?.sid !== undefined ? { sid: opts.sid } : {}),
    });
  }

  interrupt(sid?: string): Promise<true> { // 弧 C：sid=打断对应副车道（缺省主车道）
    return this.sendOp<true>({ op: "interrupt", ...(sid !== undefined ? { sid } : {}) });
  }

  /** Answer the parked pendingPermission (false when nothing is parked).
   *  0.3.14 #1: scope "session"/"always" records a rule (once when absent). */
  answerPermission(allow: boolean, reason?: string, scope?: "session" | "always", sid?: string): Promise<boolean> {
    // 2026-12-20 运行中切换会话弧：sid=应答对应副车道的权限卡（缺省主车道
    // ——server 侧路由早已通用，此前 client 从不携带）。
    return this.sendOp<boolean>({ op: "answerPermission", allow, ...(reason !== undefined ? { reason } : {}), ...(scope !== undefined ? { scope } : {}), ...(sid !== undefined ? { sid } : {}) });
  }

  /** 借鉴弧 α2（CC 2.1.269 思想）— recall ONE still-queued steering message
   *  (CAS: index+text from the same state frame; consumed → false). */
  recallSteer(index: number, text: string): Promise<boolean> {
    return this.sendOp<boolean>({ op: "recallSteer", index, text });
  }

  /** 会话流四修 Task 4（spec §3）— preempt ONE still-queued steering message
   *  now (CAS hit → stream preempt + true; miss → false, zero action). */
  steerNow(index: number, text: string): Promise<boolean> {
    return this.sendOp<boolean>({ op: "steerNow", index, text });
  }

  /** 借鉴弧 α1（Codex 0.154 思想）— answer the parked ask_user clarification
   *  card (absent/empty answer = dismiss → the model decides itself). */
  answerAskUser(answer?: string): Promise<boolean> {
    return this.sendOp<boolean>({ op: "answerAskUser", ...(answer !== undefined ? { answer } : {}) });
  }

  /** 借鉴弧 δ（penguin 367ab084 思想）— move ONE in-flight tool call to the
   *  background (the turn unblocks; the run closes at the turn boundary;
   *  the landed result merges later). Typed verdict: ok, or refused with
   *  not_detachable (block family) / not_in_flight. */
  detachToolCall(callId?: string): Promise<DetachVerdictWire> {
    return this.sendOp<DetachVerdictWire>({ op: "detachToolCall", ...(callId !== undefined ? { callId } : {}) });
  }

  // --- ω99-235: #6 — pet lane ops (the sprite's own SECOND driver session) ----

  /** Submit one line into the PET lane (text + optional imagePaths —
   *  pet-file-command v1.2: images ride workspace-relative paths (the drop
   *  already copied them into the inbox); ZERO base64 crosses the client —
   *  the server reads the bytes from disk and mints attachment refs).
   *  Rejects with "pet ops not supported by this driver" on a server without
   *  the lane — the relay degrades to the main submit before ever calling
   *  this. */
  petSubmit(text: string, imagePaths?: readonly string[]): Promise<SubmitOutcome> {
    return this.sendOp<SubmitOutcome>({ op: "petSubmit", text, ...(imagePaths !== undefined && imagePaths.length > 0 ? { imagePaths } : {}) });
  }

  /** Interrupt the PET lane's run (never the main run). */
  petInterrupt(): Promise<true> {
    return this.sendOp<true>({ op: "petInterrupt" });
  }

  /** Answer the PET lane's parked permission card (the sprite window's own
   *  ask; the main modal keeps answerPermission). */
  petAnswerPermission(allow: boolean, reason?: string, scope?: "session" | "always"): Promise<boolean> {
    return this.sendOp<boolean>({ op: "petAnswerPermission", allow, ...(reason !== undefined ? { reason } : {}), ...(scope !== undefined ? { scope } : {}) });
  }

  /** ω99-271 — read the PET lane's paired session history (pet.jsonl, paired
   *  server-side into {q,a} turns, capped 50 turns / 8000 chars per turn).
   *  Rejects with "pet ops not supported by this driver" on a lane-less
   *  server — callers degrade silently (the local transcript stands). */
  petHistory(): Promise<readonly PetTurnWire[]> {
    return this.sendOp<readonly PetTurnWire[]>({ op: "petHistory" });
  }

  /** M-Fly L2/L3 — companion 只读快照（脑状态面板：census/脑波/自我版本）。
   *  无 companion 面的车道（纯 driver）→ reject "pet ops not supported"，
   *  调用方静默降级（面板显示不可用）。 */
  companionSnapshot(): Promise<CompanionSnapshotWire> {
    return this.sendOp<CompanionSnapshotWire>({ op: "companionSnapshot" });
  }

  // --- M85-pet §2 — the pet toolbar's four ops（宠物窗工具栏的动作面） -------

  /** Rotate the PET lane to a fresh session (archive the current pet.jsonl
   *  under a stamped id → reset keep-id). Resolves the archived session id,
   *  or null when there was nothing to archive (the empty-session boundary).
   *  Rejects with "pet ops not supported by this driver" on a lane-less
   *  server — the toolbar degrades silently. */
  petNewSession(): Promise<string | null> {
    return this.sendOp<string | null>({ op: "petNewSession" });
  }

  /** The model chip: provider is the selector's primary key; model/effort
   *  are optional refinements riding the same write (the driver-side
   *  liveConfig re-parse seam). The reply is a constant true — the honest
   *  face of a bad provider/model lands in the lane's session notices. */
  petSetModel(provider: string, model?: string, effort?: string): Promise<true> {
    return this.sendOp<true>({ op: "petSetModel", provider, ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) });
  }

  /** The effort chip: the configureModel seam's single-slot narrowing (the
   *  /effort twin landing on the pet lane's own config). */
  petSetEffort(effort: string): Promise<true> {
    return this.sendOp<true>({ op: "petSetEffort", effort });
  }

  /** The workspace chip: the pet lane's agentRootSwitch mirror — the reply
   *  is the AgentRootSwitchResult shape verbatim (applied now, or queued at
   *  the run's settle seam); existence/dir validation and busy-parking all
   *  live driver-side. */
  petSetWorkspace(path: string): Promise<AgentRootSwitchResult> {
    return this.sendOp<AgentRootSwitchResult>({ op: "petSetWorkspace", path });
  }

  listSlashCommands(): Promise<readonly SlashCommandInfo[]> {
    return this.sendOp<readonly SlashCommandInfo[]>({ op: "listSlashCommands" });
  }

  sessions(opts?: { readonly scope?: "workspace" | "all" }): Promise<readonly SessionRow[]> {
    // 用户需求 12-17 全部会话出口 — scope 只在显式给时上车（缺省调用保持
    // `{op:"sessions"}` 字节不变，老 server/既有断言零扰动）。
    return this.sendOp<readonly SessionRow[]>({ op: "sessions", ...(opts?.scope !== undefined ? { scope: opts.scope } : {}) });
  }

  /** ω99-277: full-text search every session's visible text (the picker's
   *  search box) — one hit per matching message, newest sessions first. */
  sessionSearch(q: string): Promise<readonly SessionSearchHit[]> {
    return this.sendOp<readonly SessionSearchHit[]>({ op: "sessionSearch", q });
  }

  /** ω99-279（续，标记见上）— trash-delete one session (the picker's 🗑 — the file moves to
   *  .trash/, recoverable). Resolves the verdict; the caller branches its
   *  toast on the three refusal reasons. */
  sessionDelete(id: string): Promise<SessionDeleteResult> {
    return this.sendOp<SessionDeleteResult>({ op: "sessionDelete", id });
  }

  /** ω99-283（续，标记见上）— the trashed sessions' rows (the picker's 回收站
   *  face; the SAME SessionRow shape sessions() answers, mtime-desc cap 20).
   *  Rejects on old servers — the trash entry degrades (hidden), never
   *  crashes. */
  sessionTrashList(): Promise<readonly SessionRow[]> {
    return this.sendOp<readonly SessionRow[]>({ op: "sessionTrashList" });
  }

  /** ω99-283（续，标记见上）— restore one trashed session (link+unlink back
   *  into the sessions dir — atomic no-overwrite). Resolves the verdict; the
   *  caller branches its toast on the three refusal reasons. */
  sessionRestore(id: string): Promise<SessionRestoreResult> {
    return this.sendOp<SessionRestoreResult>({ op: "sessionRestore", id });
  }

  /** ω99-286（续，标记见上）— continue the unfinished session's interrupted
   *  turn as-is (no new user message; the historical tail is the model input
   *  tail). Resolves {started}; false = nothing to continue. */
  sessionContinue(id: string): Promise<SessionContinueResult> {
    return this.sendOp<SessionContinueResult>({ op: "sessionContinue", id });
  }

  /** ω99-313 — 定时任务与提醒的读面（侧栏 ⏰ 标记的数据源；失败时调用方
   *  把面藏掉——undefined 先例同 awaitingIds）。 */
  schedulesList(): Promise<readonly ScheduleListRow[]> {
    return this.sendOp<readonly ScheduleListRow[]>({ op: "schedulesList" });
  }

  /** ω99-317（续，标记见上）— 暂停/恢复一条定时任务（enabled:false=暂停；
   *  true=恢复——unpause 兼任熔断重开，313 语义零动）。回执联合原样中
   *  继，调用方按 ok 分叉通知语气。 */
  schedulesSetEnabled(id: string, enabled: boolean): Promise<ScheduleActionResult> {
    return this.sendOp<ScheduleActionResult>({ op: "schedulesSetEnabled", id, enabled });
  }

  /** ω99-317（续，标记见上）— 删除一条定时任务（只动 .wudao 调度条目，
   *  绝不触碰用户文件；删除收敛）。 */
  schedulesRemove(id: string): Promise<ScheduleActionResult> {
    return this.sendOp<ScheduleActionResult>({ op: "schedulesRemove", id });
  }

  /** ω99-317（续，标记见上）— 立即试跑（手动运行——计划不变）。busy 守卫
   *  与 in-flight 拒答走 ok:false；resetBreaker 是熔断行的显式复位旗（确认
   *  弹框后才带——复位计数 + 重新打开后跑）。 */
  schedulesRunNow(id: string, opts?: { readonly resetBreaker?: boolean }): Promise<ScheduleActionResult> {
    return this.sendOp<ScheduleActionResult>({ op: "schedulesRunNow", id, ...(opts?.resetBreaker === true ? { resetBreaker: true } : {}) });
  }

  /** ω99-225: returns the outcome object — ok / not_found / occupied (with
   *  the holder pid). Request shape unchanged (`{op:"resume", id}`).
   *  弧 C：sid=把会话采纳进该副车道（server 按需开车道；车道侧 reset 重放帧带同一 sid 收据）。 */
  resume(id: string, sid?: string): Promise<ResumeOutcome> {
    return this.sendOp<ResumeOutcome>({ op: "resume", id, ...(sid !== undefined ? { sid } : {}) });
  }

  /** 小精灵会话弧 — 追问形 resume：字节复制该会话到全新 id 后 resume 副本
   *  （原会话永不改写）。回执联合=ResumeForkOutcome（busy/not_found/
   *  occupied 三路拒答各有 toast 文案）。不带 sid——fork 永远落在主车道。 */
  resumeFork(id: string): Promise<ResumeForkOutcome> {
    return this.sendOp<ResumeForkOutcome>({ op: "resume", id, fork: true });
  }

  rewind(target: number | "last" | "list"): Promise<string> {
    return this.sendOp<string>({ op: "rewind", target });
  }

  /** M53 §1: arm /edit target n — the original text for the input box. */
  edit(n: number): Promise<string | null> {
    return this.sendOp<string | null>({ op: "edit", n });
  }

  /** M53 §1: the ASCII branch topology (/tree). */
  tree(): Promise<string> {
    return this.sendOp<string>({ op: "tree" });
  }

  /** M53 §1: list branches (no n) or switch the active chain (n). */
  switchBranch(n?: number): Promise<string> {
    return this.sendOp<string>({ op: "switch", ...(n !== undefined ? { n } : {}) });
  }

  /** ω99-258: void a pending /edit arm (the banner's 取消) — the edit op's
   *  n:0 form; true once the mainline owns the next submit again. */
  disarmEdit(): Promise<true> {
    return this.sendOp<true>({ op: "edit", n: 0 });
  }

  /** ω99-258: the structured branch leaf table (the branch panel's rows).
   *  Rejects on old servers — callers degrade (chip hidden), never crash. */
  branchLeaves(): Promise<readonly BranchLeaf[]> {
    return this.sendOp<readonly BranchLeaf[]>({ op: "branchLeaves" });
  }

  /** ω99-260: the full memory ledger (the 待审卡/管理面's data — file order,
   *  active + pending). 永续 v6 弧 A（reef C3）: blocked = 被拦学习输入计数
   *  （凭据值/指令注入形状，未入库）——「已拦 N 条」提示行的数据源；老
   *  server 不回该字段（undefined=零渲染，静默降级）。Rejects on old
   *  servers — callers degrade (faces hidden), never crash. */
  memoryList(): Promise<{ readonly entries: readonly MemoryEntry[]; readonly blocked?: number }> {
    return this.sendOp<{ readonly entries: readonly MemoryEntry[]; readonly blocked?: number }>({ op: "memoryList" });
  }

  /** ω99-260: decide one pending memory — ok confirms (pending→active), del
   *  drops the line; the reply is the structured {ok, message} verdict. */
  memoryDecide(id: string, action: "ok" | "del"): Promise<MemoryDecideResult> {
    return this.sendOp<MemoryDecideResult>({ op: "memoryDecide", id, action });
  }

  /** ω99-264: rewrite one memory entry's content — status-preserving (active
   *  stays active, pending stays pending); the reply is the structured
   *  {ok, message} verdict (the driver short-circuits a content-equal
   *  replay, so a re-sent edit never double-bumps version). */
  memoryEdit(id: string, content: string): Promise<MemoryEditResult> {
    return this.sendOp<MemoryEditResult>({ op: "memoryEdit", id, content });
  }

  /** 永续 v6 wave2（reef C1）：门控自改进面——list 拉全部提案记录卡（设置→
   *  偏好→改进提案 的数据）；决策动作用同一方法（consent/ignore/activate/
   *  reject/undo + id）。老 server 缺 op → reject，调用面隐藏整节。 */
  improvementFace(action: "list"): Promise<ImprovementFaceResult>;
  improvementFace(action: "consent" | "ignore" | "activate" | "reject" | "undo", id: string): Promise<ImprovementFaceResult>;
  improvementFace(action: "list" | "consent" | "ignore" | "activate" | "reject" | "undo", id?: string): Promise<ImprovementFaceResult> {
    return this.sendOp<ImprovementFaceResult>({ op: "improvementFace", action, ...(id !== undefined ? { id } : {}) });
  }

  // --- M63 §B settings ops ---------------------------------------------------

  /** The provider-card matrix + credentials count + settings values. */
  settingsStatus(): Promise<SettingsStatus> {
    return this.sendOp<SettingsStatus>({ op: "settingsStatus" });
  }

  /** Persist one provider key to the credentials file (0600). The reply is a
   *  status — the saved key NEVER comes back (the input clears on
   *  success; there is nothing to read here even on reconnect). */
  settingsSaveKey(provider: string, key: string): Promise<SaveKeyResult> {
    return this.sendOp<SaveKeyResult>({ op: "settingsSaveKey", provider, key });
  }

  /** Remove one provider's key from the credentials file — the symmetric
   *  twin of settingsSaveKey. The reply is counts only; `deleted:false` means
   *  the id was already absent (the goal state), never an error. */
  settingsDeleteKey(provider: string): Promise<DeleteKeyResult> {
    return this.sendOp<DeleteKeyResult>({ op: "settingsDeleteKey", provider });
  }

  /** One minimal request through the target provider. `key` tests an
   *  unsaved paste (the wizard flow); absent → the resolved key. */
  settingsTestConnection(provider: string, opts?: { readonly key?: string; readonly model?: string }): Promise<TestConnectionResult> {
    return this.sendOp<TestConnectionResult>({
      op: "settingsTestConnection",
      provider,
      ...(opts?.key !== undefined ? { key: opts.key } : {}),
      ...(opts?.model !== undefined ? { model: opts.model } : {}),
    });
  }

  /** 草稿探活：不保存即测（零落盘；spec 2026-12-09）。 */
  settingsProbeDraft(input: ProbeDraftPayload): Promise<ProbeDraftResult> {
    return this.sendOp<ProbeDraftResult>({ op: "settingsProbeDraft", ...input });
  }

  /** Write one allowlisted personal preference (ui.defaultMode / memoryEnabled). */
  settingsSet(key: string, value: unknown): Promise<SettingsSetResult> {
    return this.sendOp<SettingsSetResult>({ op: "settingsSet", key, value });
  }

  // --- provider management §5 — the registry ops ------------------------------

  /** Register/update one provider (custom or builtin overlay). `config` is
   *  registry config only — API keys go through settingsSaveKey, never here. */
  settingsSaveProvider(id: string, config: unknown): Promise<SaveProviderResult> {
    return this.sendOp<SaveProviderResult>({ op: "settingsSaveProvider", id, config });
  }

  /** Remove one registry entry (customs only — builtin ids refuse; a stored
   *  defaultModel pointing at the id falls back). */
  settingsDeleteProvider(id: string): Promise<DeleteProviderResult> {
    return this.sendOp<DeleteProviderResult>({ op: "settingsDeleteProvider", id });
  }

  /** Probe GET ${endpoint}/models — the model catalog with optional context
   *  windows; failures reuse the testConnection states. The key never echoes. */
  settingsListModels(provider: string, opts?: { readonly key?: string }): Promise<ListModelsResult> {
    return this.sendOp<ListModelsResult>({
      op: "settingsListModels",
      provider,
      ...(opts?.key !== undefined ? { key: opts.key } : {}),
    });
  }

  /** 2026-12-01 provider-page rebuild Task 8: mint one registry row from a
   *  local-service preset. The id is de-duplicated server-side (ollama /
   *  ollama-2 / …) — resolve the reply's id to open the new entry. */
  settingsCreatePreset(preset: "ollama" | "vllm"): Promise<CreatePresetResult> {
    return this.sendOp<CreatePresetResult>({ op: "settingsCreatePreset", preset });
  }

  /** M75-ux1 §2: the workspace switcher's recents — the list (max 5,
   *  most-recent-first); with `add`, the path is unshifted + persisted first
   *  (the switch click's write rides this same op). */
  recentWorkspaces(add?: string): Promise<RecentWorkspacesResult> {
    return this.sendOp<RecentWorkspacesResult>({ op: "recentWorkspaces", ...(add !== undefined ? { add } : {}) });
  }

  /** M77-workspace §1: same-window switch — returns the new session's URL.
   *  @deprecated workspace-ux B: no web call site remains (panelRootSet +
   *  agentRootSwitch replaced the flow). Kept for the wire shape only. */
  switchWorkspace(path: string): Promise<{ url: string }> {
    return this.sendOp<{ url: string }>({ op: "switchWorkspace", path });
  }

  /** doc-138 — this project's cross-session prompt history (oldest→newest,
   *  the composer's up-arrow seed). Server-answered read (the host-mounted
   *  prompt-history port, recoveryStatus precedent — no driver round-trip);
   *  an old server without the port answers a clean error the caller
   *  swallows (recall stays session-local). */
  promptHistory(): Promise<readonly string[]> {
    return this.sendOp<readonly string[]>({ op: "promptHistory" });
  }

  // --- M74-ide §1 file-panel ops ---------------------------------------------

  /** One directory level for the tree (path = workspace-relative, "" = root):
   *  dirs first alphabetically then files; hidden:true marks dotfiles + the
   *  hidden list — the CALLER filters on that flag. */
  fileTree(path: string): Promise<FileTreeResult> {
    return this.sendOp<FileTreeResult>({ op: "fileTree", path });
  }

  /** One file's UTF-8 content for the viewer. Over 1MB → truncated:true with
   *  the first 100KB; binary:true → content is "" (placeholder); sensitive
   *  paths reject. */
  fileRead(path: string): Promise<FileReadResult> {
    return this.sendOp<FileReadResult>({ op: "fileRead", path });
  }

  /** 高亮/编辑 spec §3: the viewer's save — user-hand edit with a
   *  compare-and-swap `base`. written | conflict(current) | rejects on the
   *  read-side guards / IO. */
  fileWrite(path: string, content: string, base: string): Promise<FileWriteResult> {
    return this.sendOp<FileWriteResult>({ op: "fileWrite", path, content, base });
  }

  /** ω99-314 — 把指定文件恢复到指定快照（「恢复到这里」的引擎）。拒答
   *  （busy/evicted/…）不 reject——判决联合原样 resolve，调用方按 reason
   *  分叉回执；仅传输层错误 reject（与其他 op 同）。 */
  fileRevert(path: string, sha: string): Promise<FileRevertResult> {
    return this.sendOp<FileRevertResult>({ op: "fileRevert", path, sha });
  }

  /** ω99-316 — /btw 侧问（「顺便问」chip 的引擎）：不打断主 run，克隆请求
   *  时刻的投影旁路作答，不写回主会话。busy/idle 双态同一入口；错误
   *  （会话不匹配 / 模型失败）reject——调用方落 err 气泡。 */
  sideQuestion(sessionId: string, text: string): Promise<SideQuestionResult> {
    return this.sendOp<SideQuestionResult>({ op: "sideQuestion", sessionId, text });
  }

  /** workspace-ux B1: switch the file panel's view root — the reply's root
   *  drives the tree-top label and the tree's re-render. Never touches the
   *  session (no restart, no navigate); rejects on a nonexistent or
   *  non-directory path. */
  panelRootSet(path: string): Promise<PanelRootSetResult> {
    return this.sendOp<PanelRootSetResult>({ op: "panelRootSet", path });
  }

  /** workspace-ux B1: the dual-root snapshot (panel vs agent root). */
  agentRootStatus(): Promise<AgentRootStatusResult> {
    return this.sendOp<AgentRootStatusResult>({ op: "agentRootStatus" });
  }

  // ── 139 探针仪表盘面（PROTOCOL "probeStream"/"probeRecent"/"probeStats"/
  //    "probeEnable"）。事件本体走 {t:"probe"} 帧 → onProbe 订阅（不进快照，
  //    高频通道不给 React 快照面加抖动）。老 server 拒答 → 调用方降级。
  /** 订阅探针流（cat 缺省=全部五类；"off"=退订——关页停流）。 */
  probeStream(cat?: string): Promise<boolean> {
    return this.sendOp<boolean>({ op: "probeStream", ...(cat !== undefined ? { cat } : {}) });
  }
  /** 环形缓冲尾拉（backfill；limit 1..1000）。 */
  probeRecent(cat?: string, limit?: number): Promise<readonly unknown[]> {
    return this.sendOp<readonly unknown[]>({ op: "probeRecent", ...(cat !== undefined ? { cat } : {}), ...(limit !== undefined ? { limit } : {}) });
  }
  /** 统计面（各类目累计计数 + 最近时间戳）。 */
  probeStats(): Promise<Record<string, unknown>> {
    return this.sendOp<Record<string, unknown>>({ op: "probeStats" });
  }
  /** 139：运行时翻转探针总闸（agent.* 与 tool.* 下一 run 起；model.call 需
   *  带 WUDAO_PROBE=on 启动——回执字段照实说明）。 */
  probeEnable(on: boolean): Promise<{ enabled: boolean; modelCallNeedsRestart: boolean }> {
    return this.sendOp<{ enabled: boolean; modelCallNeedsRestart: boolean }>({ op: "probeEnable", on });
  }
  /** {t:"probe"} 帧的直通订阅（高频：不进快照）。返回退订。 */
  onProbe(cb: (event: unknown) => void): () => void {
    this.probeListeners.add(cb);
    return () => this.probeListeners.delete(cb);
  }
  /** 140 — 会话解剖（系统提示词 + 消息链全量）。老 server 拒答 → 调用方
   *  降级为「暂无数据」。 */
  sessionAnatomy(): Promise<SessionAnatomyResult> {
    return this.sendOp<SessionAnatomyResult>({ op: "sessionAnatomy" });
  }
  /** 140 — {t:"event"} 原始 LoopEvent 帧的直通订阅（思考流/工具入参出参/
   *  轮界，137 起带 at）。高频：不进快照。返回退订。 */
  onLoopEvent(cb: (event: unknown, at: number) => void): () => void {
    this.loopListeners.add(cb);
    return () => this.loopListeners.delete(cb);
  }
  /** 2026-12-03 §3（e485ab12 移植）— {t:"pet-spoke"} 帧的直通订阅（伴侣轮说出
   *  的原文；relay 转发 WUDAO_PET_SPOKE_EVENT 到宠物窗直达弹泡）。瞬态事件
   *  不进快照（onProbe/onLoopEvent 同款）。返回退订。 */
  onPetSpoke(cb: (text: string) => void): () => void {
    this.petSpokeListeners.add(cb);
    return () => this.petSpokeListeners.delete(cb);
  }

  /** workspace-ux B2: switch the agent's workspace root — idle applies now
   *  ({applied:true}); busy parks until the run's settle seam ({queued:true}).
   *  The landing notice rides the driver's history channel — the caller never
   *  re-appends it. */
  agentRootSwitch(path: string, sid?: string): Promise<AgentRootSwitchResult> {
    // 2026-12-20 运行中切换会话弧：sid=车道视图的确认卡「切换」答只改该车
    // 道会话的绑定根（P0-3/P0-4 语义——上下文根仍进程级不带 sid）。
    return this.sendOp<AgentRootSwitchResult>({ op: "agentRootSwitch", path, ...(sid !== undefined ? { sid } : {}) });
  }
  /** P0-3 用户裁定 12-18（工作区=会话配置）：chip 的纯上下文切换——只改上
   *  下文根（列表过滤根+新会话默认根）；有会话打开时不 append agent_root、
   *  不动活根（movedSessionRoot=false，前端据此武装「会话跟随」确认卡）；
   *  空对话时活根随上下文一起落（movedSessionRoot=true）。 */
  contextRootSet(path: string): Promise<ContextRootSetResult> {
    return this.sendOp<ContextRootSetResult>({ op: "contextRootSet", path });
  }

  /** M76-ux2 §8: the ctx hover's breakdown — the serialized prompt's section
   *  estimates + availableTokens. Rejects on an old server (unknown op) —
   *  callers treat that as "no breakdown, keep the generic title". */
  ctxInfo(): Promise<CtxInfoResult> {
    return this.sendOp<CtxInfoResult>({ op: "ctxInfo" });
  }

  /** The away recap: stats since the viewer's mark + an
   *  optional narrative. Resolves undefined on zero action (session mismatch
   *  / below the dual gate); rejects on an old server (the hook shows no
   *  card — recap is best-effort). */
  recap(sessionId: string, sinceMark: number, sinceTs?: number): Promise<RecapPayload | undefined> {
    return this.sendOp<RecapPayload | undefined>({
      op: "recap",
      sessionId,
      sinceMark,
      ...(sinceTs !== undefined ? { sinceTs } : {}),
    });
  }

  /** ω99-242 — the recovery reconciliation rows (the current session's row
   *  drives the 「已验证完成 X / 待续 Y」 banner). Rejects on an old server —
   *  the hook shows no banner (recovery is informational, best-effort). */
  recoveryStatus(): Promise<readonly RecoveryStatusRowWire[] | undefined> {
    return this.sendOp<readonly RecoveryStatusRowWire[] | undefined>({ op: "recoveryStatus" });
  }

  // --- M79 §4 attachment ops (TYPES surface; the M79b composer uses them) ---

  /** Admit a base64 image batch → durable refs (same admission policy as the
   *  CLI's --image: maxImages 9, 20MiB request budget, media-type allowlist).
   *  Rejects with the store's error string on any admission failure. */
  attachmentSave(inputs: readonly { data: string; mediaType: string }[]): Promise<AttachmentSaveResult> {
    return this.sendOp<AttachmentSaveResult>({ op: "attachmentSave", inputs });
  }

  /** One stored image back as base64 — the history-image render source. */
  attachmentGet(ref: ImageAttachmentRefWire): Promise<AttachmentGetResult> {
    return this.sendOp<AttachmentGetResult>({ op: "attachmentGet", ref });
  }

  /** ω99-55: admit a base64 generic-file batch → content-addressed blocks. */
  fileSave(inputs: readonly { data: string; name: string }[]): Promise<FileSaveResult> {
    return this.sendOp<FileSaveResult>({ op: "fileSave", inputs });
  }

  // --- cc-plugins C1 plugin ops (the settings page's 插件 tab is C2) ---------

  /** The install registry + enable state (the 已装 list). */
  pluginList(): Promise<PluginListResult> {
    return this.sendOp<PluginListResult>({ op: "pluginList" });
  }

  /** Every configured MCP server (three tiers) with runtime status. */
  mcpList(): Promise<McpListResult> {
    return this.sendOp<McpListResult>({ op: "mcpList" });
  }

  /** Every registered market + its discover entries (with install-preview
   *  counts for local-dir sources; null for git-location sources). */
  pluginMarketList(): Promise<PluginMarketListResult> {
    return this.sendOp<PluginMarketListResult>({ op: "pluginMarketList" });
  }

  /** Add a market (owner/repo · git URL#ref · 本地目录 · marketplace.json
   *  路径); `name` overrides the manifest's own. Rejects with the engine's
   *  message on a bad source. */
  pluginMarketAdd(source: string, name?: string): Promise<PluginMarketInfoWire> {
    return this.sendOp<PluginMarketInfoWire>({ op: "pluginMarketAdd", source, ...(name !== undefined ? { name } : {}) });
  }

  /** Re-pull / re-copy one registered market. */
  pluginMarketUpdate(name: string): Promise<PluginMarketInfoWire> {
    return this.sendOp<PluginMarketInfoWire>({ op: "pluginMarketUpdate", name });
  }

  /** Remove a market (cascade-uninstalls the plugins it installed). Refuses
   *  while a run is in flight — the cascade deletes plugin dirs. */
  pluginMarketRemove(name: string): Promise<PluginMarketRemoveResult> {
    return this.sendOp<PluginMarketRemoveResult>({ op: "pluginMarketRemove", name });
  }

  /** Install a market's plugin into a scope root; the reply carries the
   *  install preview (InstallDetail) + the rescan receipt. */
  pluginInstall(name: string, market: string, scope: "user" | "project"): Promise<PluginInstallResult> {
    return this.sendOp<PluginInstallResult>({ op: "pluginInstall", name, market, scope });
  }

  /** 长期记忆（M-Memory 新库）：跨会话记忆条目。 */
  longtermMemoryList(): Promise<{ readonly entries: readonly LongtermMemoryEntryWire[] }> {
    return this.sendOp<{ readonly entries: readonly LongtermMemoryEntryWire[] }>({ op: "longtermMemoryList" });
  }

  /** 长期记忆：tombstone 删除。 */
  longtermMemoryForget(id: string): Promise<void> {
    return this.sendOp<void>({ op: "longtermMemoryForget", id });
  }

  /** 引导安装（guided-install）：spec 三形态；preview 只 inspect 不装。 */
  pluginInstallSpec(spec: string, preview?: boolean): Promise<PluginSpecInstallResult> {
    return this.sendOp<PluginSpecInstallResult>({ op: "pluginInstallSpec", spec, ...(preview === true ? { preview: true } : {}) });
  }

  /** Uninstall (delete dir + registry record + enable key). Refuses while a
   *  run is in flight. */
  pluginUninstall(id: string): Promise<PluginUninstallResult> {
    return this.sendOp<PluginUninstallResult>({ op: "pluginUninstall", id });
  }

  /** Re-enable a disabled plugin. */
  pluginEnable(id: string): Promise<PluginToggleResult> {
    return this.sendOp<PluginToggleResult>({ op: "pluginEnable", id });
  }

  /** Hide a plugin from the current mapping (record kept). */
  pluginDisable(id: string): Promise<PluginToggleResult> {
    return this.sendOp<PluginToggleResult>({ op: "pluginDisable", id });
  }

  // --- persona-settings T5 persona ops (the settings page's persona tab) -----

  /** Every registered persona (builtin + global + workspace) — the master
   *  list's rows. `editable` is source === "global" (builtin/workspace are
   *  read-only surfaces). */
  personaList(): Promise<PersonaListResult> {
    return this.sendOp<PersonaListResult>({ op: "personaList" });
  }

  /** One persona's full definition (the detail form's data). An unknown id
   *  rejects with the server's error. */
  personaGet(id: string): Promise<PersonaGetResult> {
    return this.sendOp<PersonaGetResult>({ op: "personaGet", id });
  }

  /** Create/update one GLOBAL persona (the definition's id is the key). The
   *  reply carries the server's per-field error list on a refused save —
   *  the form matches the field-path prefixes back to its rows. */
  personaSave(definition: PersonaDefinition): Promise<PersonaSaveResult> {
    return this.sendOp<PersonaSaveResult>({ op: "personaSave", definition });
  }

  /** Delete one global persona. The first call reports the reference
   *  inventory when the persona is still bound (providers + the global
   *  default); the second call with `unbind: true` clears the bindings and
   *  lands. */
  personaDelete(req: { readonly id: string; readonly unbind?: boolean }): Promise<PersonaDeleteResult> {
    return this.sendOp<PersonaDeleteResult>({
      op: "personaDelete",
      id: req.id,
      ...(req.unbind === true ? { unbind: true } : {}),
    });
  }
}
