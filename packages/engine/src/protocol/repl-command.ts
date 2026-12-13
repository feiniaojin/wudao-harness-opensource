// ReplCommand —— 用户输入经 parseReplCommand 解析出的 op 意图联合类型（spec
// §2.2 术语表「op」）。P4 自 cli/src/repl.ts 迁入（原定义位 re-export 保面
// ——repl.ts 从 @wudao-org/engine/protocol re-export，单一事实源在此）。
// 生成方式：P4 迁包时自 repl.ts 原样搬运（scripts 面查证：union 体逐字）。
export type ReplCommand =
  | { kind: "prompt"; text: string }
  | { kind: "skill"; name: string; args: string }
  | { kind: "pluginCommand"; name: string; args: string }
  | { kind: "extensionCommand"; name: string; args: string }
  | { kind: "exit" }
  | { kind: "clear" }
  | { kind: "help" }
  | { kind: "resume" }
  | { kind: "plan"; goal: string }
  // M61 §2: /loop [interval] [prompt] — the recurring-work loop (raw args;
  // the controller parses interval/bare/dynamic).
  | { kind: "loop"; args: string }
  // M61 §3: /goal <condition> | bare status | clear aliases.
  | { kind: "goal"; args: string }
  // ω99-15: /mission <objective> | bare status | clear aliases — the task
  // campaign's human face (start/inspect/abandon; the model drives tasks
  // through the mission_* tool quartet).
  | { kind: "mission"; args: string }
  // M-Drive Plan5 T5: /wish [adopt|ignore <id>] — the wish cards' disposal
  // face (bare = near-3-day card list; gestures land companion events the
  // T6 feedback wiring consumes; store-only — never ticks nor starts a
  // mission).
  | { kind: "wish"; args: string }
  // M-Pulse P3 Plan6 T1: /pulse [on|signal|off|quiet <HH:MM-HH:MM>] — the
  // companion's status card + runtime mode switches + quiet hours. Status is
  // snapshot()-only (readable in off); switches are setMode-only; quiet
  // persists to settings.json — never ticks from the command face.
  | { kind: "pulse"; args: string }
  // M-Within/M-Remember P6 Plan6 T3: /journal [<n>] — the companion's diary
  // read face (bare = near-7-day entry list; <n> = that entry's full text).
  // Read-only over the companion store's journal.jsonl — zero writes, never
  // ticks.
  | { kind: "journal"; args: string }
  // M61 §4: /schedule — the durable task group.
  | { kind: "schedule"; args: string }
  | { kind: "rewind"; args: string }
  | { kind: "memory"; args: string }
  /** ω99-3a: /refine [instructions] | rollback <refineId> — the Continual
   *  Harness session refiner (needs the session model + live trajectory). */
  | { kind: "refine"; args: string }
  | { kind: "search"; query: string }
  /** ω99-62: /find <query> — the TUI's in-transcript overlay, parsed into
   *  the shared union so the NON-TUI frontends degrade deterministically
   *  (one local notice, zero model calls) instead of paying the
   *  unknown-slash round trip. The TUI is unaffected: app.tsx intercepts
   *  /find BEFORE this parse, so the overlay still owns the line there
   *  (test-pinned priority). Bare /find parses with an empty query (the
   *  TUI's own semantics). */
  | { kind: "find"; query: string }
  /** 夜移 014: /btw <question> — the cache-shared side question. Rides the
   *  session's prefix bytes (system + history + tools identical; the question
   *  is a pure suffix), answers without interrupting an in-flight run, and
   *  the answer never enters the main history. */
  | { kind: "btw"; question: string }
  | { kind: "compact"; focus?: string }
  | { kind: "context" }
  | { kind: "probe"; args: string }
  /** M53 §1: /edit [<n>] — list recent user messages, or arm message n for
   *  editing (the text returns to the input; resubmit branches). */
  | { kind: "edit"; n?: number; raw: string }
  /** M53 §1: /tree — ASCII branch topology of the session. */
  | { kind: "tree" }
  /** M53 §1: /switch [<n>] — list branches, or make branch n active. */
  | { kind: "switch"; n?: number; raw: string }
  // M55 §A: the command-parity pack (routed by the driver in the TUI/Web;
  // the REPL runs the same command modules directly below).
  | { kind: "init" }
  | { kind: "status" }
  /** P0-4 (96 队列): bare /cost keeps the session view; `/cost all` widens
   *  to the cross-session wallet ledger + provider balance. */
  | { kind: "cost"; scope?: "all" }
  | { kind: "rename"; name: string }
  | { kind: "diff" }
  /** 前缀账本（Prefix Ledger）：/ctx-diff [n]——最近两次（或与第 n 次前）
   *  模型调用的前缀差异报告（relation/声明方/首差异指针/证据摘录）。 */
  | { kind: "ctxDiff"; n?: number }
  | { kind: "config"; args: string }
  // M55 §B: the medium-command pack.
  | { kind: "model"; name: string }
  | { kind: "effort"; level: string }
  // M63 §A: /provider [name] — the in-session provider switch.
  | { kind: "provider"; name: string }
  // 2026-08-23 persona 层：/persona [<id> [--headers-only|--with-prompt]] | --off。
  | { kind: "persona"; rest: string }
  | { kind: "permissions"; args: string }
  // 推理档三级配置 S4: /language [reply|reasoning <mode>] — the session
  // language lane (双旋钮; bare = status). The DRIVER surfaces (web/TUI)
  // own the mutable tier; the plain REPL has no transient blocks (env/
  // settings only) and answers with the folded status instead.
  | { kind: "language"; args: string }
  | { kind: "export"; file: string }
  | { kind: "review"; focus: string }
  | { kind: "securityReview"; focus: string }
  // P2-16b（96 队列 #16）: /mcp [auth|unauth <server>] — bare = status（M55
  // §B11 原语义），auth/unauth 是 OAuth 流的人触发面（raw args——runner
  // 校验精确形；"/mcpx" 仍是 prompt，prefix-neighbor 纪律）。
  | { kind: "mcp"; args: string }
  | { kind: "agents" }
  // M55 §C: the command-parity finale pack.
  | { kind: "addDir"; path: string }
  | { kind: "doctor" }
  | { kind: "tasks" }
  // cc-plugins B1: /plugin <sub> [args] — the plugin/marketplace command
  // face (same engine as `wudao plugin`; raw args — the runner parses).
  | { kind: "plugin"; args: string }
  // P1-5 (96 队列): /trust [accept|revoke] — the workspace trust gate's
  // face (bare = status; raw args — the runner validates the exact forms).
  | { kind: "trust"; args: string }
  // P1-7 (96 队列): /worktree [enter [name]|exit keep|exit remove] — the
  // main session's isolated worktree (raw args — the driver's case owns the
  // semantics and validates the exact forms).
  | { kind: "worktree"; args: string }
  // P2-13 (96 队列 #13): /constitution [show|approve <n>|reject <n>] — the
  //  user constitution's human face (exact-match grammar; the runner
  //  validates the forms again — /trust discipline).
  | { kind: "constitution"; args: string }
  | { kind: "noop" };
