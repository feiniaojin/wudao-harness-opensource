// engine/protocol/recovery —— 崩溃恢复协调器的端口类型族（观察/收据/端口；
// P5 T5.2 自 server/recovery.ts 迁入：engine/services/recovery-admission 消费
// 迫使下沉，server re-export 保面。协调器运行时本体留 server）。

/** One observation of a candidate session — the port's evidence bundle. */
export interface RecoveryObservation {
  /** Another LIVE process holds the session's run lease → active (observe
   *  only, never re-send into a live engine). */
  readonly leaseHeldByOther: boolean;
  /** A permission ask is pending on the session → blocked (may unlock via a
   *  permission reply — invariant 7's exception). ω99-248: #8 — the evidence
   *  is now persistent for non-current sessions (the session's own
   *  permission_ask record) — the verdict survives restarts. */
  readonly permissionPending: boolean;
  /** The persisted pending ask's evidence (RECORD-sourced only: a
   *  cross-restart waiting-for-human marker for the web's morning line).
   *  Absent when the session is not record-blocked. Evidence, never
   *  authorization: nothing auto-allows off it. */
  readonly pendingAsk?: {
    readonly toolName: string;
    readonly summary: string;
    readonly question: string;
  };
  /** A delegated child task is unresolved (父等子) → blocked (the parent is
   *  not independently recovered). */
  readonly childPending: boolean;
  /** The same unfinished turn stands in the session record (half-turn
   *  evidence: orphaned tool calls, or a trailing user turn with no reply). */
  readonly turnOpen: boolean;
  /** The mission ledger is terminal (completed/abandoned/stale) → terminal. */
  readonly missionTerminal: boolean;
  /** The mission DAG topological rank of the session's bound task
   *  (Number.POSITIVE_INFINITY = mission-unbound). */
  readonly dagRank: number;
}
/** The admission ACK's counts — the web's reconciliation numbers (R6: counted
 *  from structured data by the cli projection, never fabricated here). */
export interface RecoverySettle {
  readonly verifiedDone: number;
  readonly remaining: number;
}
/** The driver-shaped surface this coordinator speaks to (structural — no CLI
 *  import, the pet-lane precedent). M24 声明（§二.10）：port.admit 的注入发生
 *  在 resume 边界=冷转预期（cold turn expected）——恢复注入必然重放历史前
 *  缀之外的全新 user turn，前缀缓存不命中是本设计的已知代价，轮界时机补
 *  偿（恢复只在 boot/间隔≥2s 的轮界发生，绝不在运行中打断）。 */
export interface RecoveryPort {
  /** Boot-time extra candidates (mission in-flight sessions the disk scan
   *  names); merged with the journal-tracked set, deduped. */
  bootCandidates(): Promise<readonly string[]>;
  /** Observe one session; undefined = the session is gone/unreadable (the
   *  coordinator cancels its tracking — an honest drop, never a crash). */
  observe(sessionId: string): Promise<RecoveryObservation | undefined>;
  /** Resume the session and inject the verify-first recovery prompt (the
   *  NORMAL permission pipeline — invariant 8; this coordinator never
   *  bypasses anything). Resolves with the reconciliation counts; a
   *  rejection means the admission did not land (no settle is written). */
  admit(sessionId: string): Promise<RecoverySettle>;
  /** The driver's current session id (manual-input invalidation target). */
  currentSession(): string | undefined;
  /** Is a run in flight? (The admission gate — never interrupt a live run.) */
  busy(): boolean;
}
