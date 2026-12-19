// engine/protocol/ops —— op 回执类型族（settings/provider/file/panel/recap
// 等读写的 reply 形状 + settingsSaveProvider 的 payload 构造；P5 T5.2 自
// web/protocol-core.ts 尾段整体迁入，纯搬家零语义变更）。
/** M57 §2: is this choice switchable in-session? Same provider only —
 *  baseURL + API key are provider-bound, everything else needs the restart
 *  (the picker disables those entries with the hint). Mirrors the driver's
 *  resolveModelArgument rule. M63 §A: the picker no longer DISABLES the
 *  false rows — it routes them through /provider; this predicate now names
 *  which LANE a row rides. */
/** The EffortSelector footer's provider-effort pin: the settingsSaveProvider
 *  payload REPLACES the registry row wholesale (the F1 rule), so the pin
 *  must echo EVERY field the wire card carries — exactly the ProviderDetail
 *  save payloads' rule, built from the card (server truth) instead of an
 *  edit draft. Pure. */
export function providerEffortSavePayload(card: ProviderCard, effort: string): Record<string, unknown> {
  const models = card.models.map((m) => (m.contextLength != null ? { name: m.name, contextLength: m.contextLength } : { name: m.name }));
  // 2026-12-02: keyless / preset are registry-only columns (§3.4) and the
  // server REPLACES the row wholesale — an unechoed one drops the local-
  // service semantics on any save. The two in-modal save branches echo them
  // (Task 11 I2); this THIRD settingsSaveProvider caller must too, or pinning
  // an effort on an Ollama row would silently turn it back into a cloud row.
  const keylessPreset = {
    ...(card.keyless !== undefined ? { keyless: card.keyless } : {}),
    ...(card.preset !== undefined ? { preset: card.preset } : {}),
  };
  return card.custom
    ? {
        ...(card.label !== "" ? { label: card.label } : {}),
        baseUrl: card.baseUrl ?? "",
        ...(card.defaultModel !== "" ? { defaultModel: card.defaultModel } : {}),
        ...(card.defaultContextLength != null ? { defaultContextLength: card.defaultContextLength } : {}),
        ...(card.reasoningFormat !== undefined ? { reasoningFormat: card.reasoningFormat } : {}),
        ...(card.wire !== undefined ? { wire: card.wire } : {}),
        ...(card.persona !== undefined ? { persona: card.persona } : {}),
        ...keylessPreset,
        models,
        effort,
      }
    : {
        // Builtin → OVERLAY payload: the compiled profile's fields ride
        // ALONGSIDE the pin, never replaced (a bare {effort} would eat the
        // overlay — the same reason ProviderDetail's builtin lane echoes).
        models,
        ...(card.reasoningFormat !== undefined ? { reasoningFormat: card.reasoningFormat } : {}),
        ...(card.wire !== undefined ? { wire: card.wire } : {}),
        ...(card.persona !== undefined ? { persona: card.persona } : {}),
        ...keylessPreset,
        effort,
      };
}

// ---------------------------------------------------------------------------
// M63 §B — the settings ops (PROTOCOL "settingsStatus" / "settingsSaveKey" /
// "settingsTestConnection" / "settingsSet"). No key material EVER flows
// downstream: the server strips secret fields from every settings reply, and
// the payloads below are the status-only shapes the handler returns.
// ---------------------------------------------------------------------------

/** One provider card's status dot data (deepseek/glm/qwen/wudao=兼容端点 +
 *  registry customs). Provider management §5 extends the card with the
 *  registry facts the detail panel renders; the pre-§5 fields are unchanged. */
export interface ProviderCard {
  readonly provider: string;
  readonly label: string;
  /** ready = key resolvable (env or file) AND endpoint known. */
  readonly status: "ready" | "missing-key" | "missing-endpoint";
  readonly keySource: "env" | "credentials" | null;
  readonly endpoint: string | null;
  readonly defaultModel: string;
  /** §5: the REGISTERED/compiled baseUrl (the edit form's prefill source) —
   *  `endpoint` above stays the resolved URL (env override applied when this
   *  provider is the selected one). Absent when the profile has none (wudao). */
  readonly baseUrl?: string;
  /** 0.3.28 ②: the RAW registry overlay's baseUrl — the user's override on a
   *  BUILTIN. `baseUrl` above is the EFFECTIVE base (overlay ?? compiled
   *  default); THIS field is absent when no overlay exists. The builtin 端点
   *  edit input seeds from it (empty = revert to the compiled default) so an
   *  un-overlaid builtin never prefills-and-pins the compiled URL. */
  readonly registeredBaseUrl?: string;
  /** §5: user-registered (registry row) vs compiled-in. */
  readonly custom: boolean;
  /** §5: the provider's model catalog with optional context windows
   *  (registry rows; empty for a pure builtin). */
  readonly models: readonly { readonly name: string; readonly contextLength?: number }[];
  /** §5: the provider-level context-window default (registry rows only). */
  readonly defaultContextLength?: number;
  /** 模型配置反馈 ① (2026-08-29): the RESOLVED inheritance tail — what an
   *  empty per-model window actually resolves to (defaultContextLength ??
   *  WUDAO_CONTEXT_WINDOW ?? 200000). The edit form's 继承 hint shows this
   *  NUMBER, so「继承供应商默认」never hides the value again. */
  readonly windowFallback?: number;
  /** T4b (provider-management): the effective profile's reasoning format —
   *  the registry custom's registered format (customs materialize "none" when
   *  unset) or the builtin's compiled one. Display semantics for builtins;
   *  for customs it is the wire half of the round-trip — the edit form's FULL
   *  save payload echoes it back, because the server's custom save REPLACES
   *  the registry row wholesale (an unechoed field would be destroyed). */
  readonly reasoningFormat?: string;
  /** 0.3.13 (#215): the protocol the row speaks ("anthropic" for the
   *  anthropic builtin; a registry custom's `wire` column; absent = the
   *  dispatch default openai-chat). The detail panel's 协议 row: builtins
   *  render it fixed, customs seed their editable selector; both save
   *  payloads echo it (the save REPLACES the registry row wholesale). */
  readonly wire?: string;
  /** persona-settings T7 — the card's THREE-STATE persona binding (the
   *  registry row's `persona` column): absent = follow the global default;
   *  a string = bound persona id; null = forced none. The detail panel's
   *  「Persona 绑定」row seeds from it, and both save payloads echo the
   *  current state back — the server's save REPLACES the registry row
   *  wholesale (the F1 rule), so an unechoed binding would die. */
  readonly persona?: string | null;
  /** 推理档三级配置 S2/S5 (spec 2026-08-28 §1): the card's THREE-STATE
   *  effort binding (the registry row's `effort` column, the same rule the
   *  cli's readProviderEffortBinding reads): absent = follow the global
   *  default (settings model.defaultEffort); a string = bound level; null =
   *  explicit don't-send. The detail panel's 推理档绑定 row seeds from it,
   *  and every save payload echoes it (the wholesale-replace rule). */
  readonly effort?: string | null;
  /** §5 (fail-visible): the registry row REFUSED to load — the card is a
   *  grayed, minimal id+reason row (never selectable). */
  readonly invalidReason?: string;
  /** 2026-12-01 provider-page rebuild (§3.4): the keyless endpoint flag + the
   *  preset that minted the row (registry-only facts — never compiled-in).
   *  A keyless row reads ready without a key (the local service needs none);
   *  the list badges the preset. Absent = an ordinary keyed provider.
   *  Mirrors the cli's ProviderCardStatus optionality exactly. */
  readonly keyless?: boolean;
  readonly preset?: "ollama" | "vllm";
}

/** The settingsStatus reply: the card matrix, the credentials COUNT (never
 *  values), the personal-settings values, and the env-resolved identity.
 *  M63 §C: `readiness` (any provider ready) + `settings.wizardCompletedVersion`
 *  drive the first-run wizard's gate (see wizard.ts).
 *  M63 §D: uiDefaultMode is tri-state — null = the key was never written
 *  (the web app's 简洁/高级 default resolves null → advanced, so existing
 *  users never flip modes without having chosen one). */
export interface SettingsStatus {
  readonly providers: readonly ProviderCard[];
  readonly credentials: { readonly path: string; readonly keyCount: number };
  readonly settings: {
    readonly memoryEnabled: boolean;
    /** M78-buddy §4: the shell pick is now tri+1 — "buddy" (the two-panel
     *  会话列表+对话 shell) joins simple/advanced; null still resolves
     *  advanced (existing users never flip without an explicit pick). */
    readonly uiDefaultMode: "simple" | "buddy" | "advanced" | null;
    /** The wizard copy version already completed/skipped (0 = never). */
    readonly wizardCompletedVersion: number;
    /** M64-visual §4: the theme/accent channels — the SAME tri-state shape
     *  as uiDefaultMode. null = never written → the app resolves the factory
     *  defaults (dark theme, green accent); an explicit value rides the ◐
     *  topbar toggle and the settings page's 外观 pickers. */
    readonly uiTheme: "light" | "dark" | null;
    readonly uiAccent: "black" | "blue" | "green" | null;
    /** persona-settings T5: the global default persona id (the persona
     *  tab's picker's current value). null / absent = never written (no
     *  default persona active). Optional so older fixtures stay
     *  shape-compatible. */
    readonly personaId?: string | null;
    /** 0.3.11（用户反馈：权限档两入口 1:1 联动）：持久默认权限档（全局
     *  settings.json permissions.defaultMode，向导⑤/设置页写；新会话起步
     *  档，CLI 旗标更高）。null = never written → 起步 "workspace"。
     *  与实时档（status.mode）语义分开——设置页据此绑「默认」，不再镜像
     *  实时档。0.3.14 四档值：workspace/ask/auto/plan（server 读取旧持久
     *  值时已迁移）。Optional so older fixtures stay shape-compatible. */
    readonly permissionsDefaultMode?: "workspace" | "ask" | "auto" | "plan" | null;
    /** 推理档三级配置 + 语言 chip S3: the RESOLVED boot-fold knobs (ablation
     *  > settings > env > auto — what the NEXT session starts at). Optional
     *  so older fixtures stay shape-compatible; the live session pair rides
     *  the top-level `language`. */
    readonly languageReply?: "auto" | "on" | "off";
    readonly languageReasoning?: "auto" | "zh" | "en" | "off";
    /** ω99-236: #1 — the doc trio's RESOLVED mount gate (docSuite.enabled;
     *  what the NEXT session starts at). The 插件 tab「内置」段's toggle
     *  initial value. Optional so older fixtures/servers stay shape-
     *  compatible — absent degrades to default-ON (the memoryEnabled `??
     *  true` 缺省门语义, the trio already ships on). */
    readonly docSuiteEnabled?: boolean;
    /** ω99-287: #1 — the desktop's 关窗后台 bit (desktop.backgroundOnClose
     * through the same layered read). Default false (Q1: 用户显式开) —
     * absent (old server) / false both read as off. The 偏好 tab's toggle
     * initial value (desktop shell only) and the close bridge's decision
     * bit. */
    readonly desktopBackgroundOnClose?: boolean;
    /** 122 项 2 — the 定时任务离线唤起 opt-in (schedules.launchAgent; junk/
     * absent reads false = off). The 偏好 tab's toggle initial value
     * (desktop shell + macOS only — schedulesLaunchAgentSupported gates
     * the render). */
    readonly schedulesLaunchAgent?: boolean;
    /** 122 项 2 — the platform gate (LaunchAgents are macOS-only); false
     * hides the toggle instead of promising a wake the OS cannot deliver. */
    readonly schedulesLaunchAgentSupported?: boolean;
  };
  readonly current: { readonly provider: string; readonly model: string; readonly effort?: string };
  /** 推理档三级配置 + 语言 chip S4: the SESSION-effective language pair
   *  (the live /language lane), overlaid by the cli's withSettingsOps onto
   *  this payload — what the web's language chip renders as current.
   *  Optional so older fixtures/servers stay shape-compatible. */
  readonly language?: { readonly reply: "auto" | "on" | "off"; readonly reasoning: "auto" | "zh" | "en" | "off" };
  readonly envKey: boolean;
  /** The readiness join (any provider ready = ready) — the wizard's gate. */
  readonly readiness: boolean;
  readonly efforts: readonly string[];
  /** R6 quickwin: the Ctrl+S-persisted pick defaults (null = never written)
   *  — the `wudao ui` boot applies them; the settings page badges them.
   *  Optional on the wire so older fixtures stay shape-compatible. */
  readonly defaultModel?: { readonly provider: string; readonly model: string } | null;
  readonly defaultEffort?: string | null;
}

/** settingsSaveKey's reply: status only — the key never echoes back. */
export interface SaveKeyResult {
  readonly provider: string;
  readonly saved: boolean;
  readonly keyCount: number;
}

/** settingsDeleteKey's reply: counts only — never key material. `deleted:false`
 *  means the id was absent (the goal state), not that the op failed.
 *  2026-12-07（OSS PR#5 移植）：`liveSessionInvalidated` 如实带出被删 Key
 *  是否命中当前 live 会话并已 interrupt（删 ds 不动正用 glm 自有 Key 的
 *  会话时恒 false）——Web 回执据此区分「已中断」与「未受影响」。 */
export interface DeleteKeyResult {
  readonly provider: string;
  readonly deleted: boolean;
  readonly keyCount: number;
  readonly liveSessionInvalidated: boolean;
}

/** The human failure states of 测试连接 (spec §B/§C wording). */
export type TestConnectionState = "ok" | "auth" | "network" | "model" | "no-key" | "no-endpoint" | "http";

export interface TestConnectionResult {
  readonly ok: boolean;
  readonly state: TestConnectionState;
  readonly message: string;
}

/** 草稿探活的单次尝试记录（spec 2026-12-09 §3.1）。 */
export interface ProbeAttempt {
  readonly wire: string;
  readonly url: string;
  readonly status: number | null;
  readonly bodySnippet: string;
}

/** settingsProbeDraft 的回执：协议自动识别结论 + 可归因的失败尝试。 */
export interface ProbeDraftResult {
  readonly ok: boolean;
  readonly state: TestConnectionState;
  readonly message: string;
  readonly detectedWire?: "openai-chat" | "anthropic";
  readonly detectedAuth?: "bearer+x-api-key";
  readonly probeModel?: string;
  readonly attempts: readonly ProbeAttempt[];
  readonly effectiveBaseUrl: string;
}

/** settingsProbeDraft 的请求载荷。 */
export interface ProbeDraftPayload {
  readonly baseUrl: string;
  readonly wire?: "openai-chat" | "anthropic" | "responses";
  readonly key?: string;
  readonly model?: string;
  /** 用于回落该 provider 的已存凭据（只读，不落盘）。 */
  readonly provider?: string;
  /** keyless 端点（本地 Ollama/vLLM）允许无 Key 探活。 */
  readonly keyless?: boolean;
}

/** settingsSet's reply. */
export interface SettingsSetResult {
  readonly key: string;
  readonly saved: boolean;
}

// Provider management §5 — the registry ops' replies. Status-only shapes: no
// key material EVER appears (the server strips stray secret fields, and the
// handlers never echo the config or the request key).
/** settingsSaveProvider's reply: which provider landed (or why it refused). */
export type SaveProviderResult = { readonly ok: true; readonly provider: string } | { readonly ok: false; readonly error: string };

/** settingsDeleteProvider's reply (a builtin id refuses). */
export type DeleteProviderResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

/** settingsListModels's reply: the catalog with optional prefilled context
 *  windows (the OpenRouter/models.dev shape), or the testConnection failure
 *  classification. The request key never rides back. */
export type ListModelsResult =
  | { readonly ok: true; readonly models: readonly { readonly name: string; readonly contextLength?: number }[] }
  | { readonly ok: false; readonly state: TestConnectionState; readonly message: string };

/** 2026-12-01 provider-page rebuild Task 8 — settingsCreatePreset's reply: the
 *  id that landed (base name, or the first free -2/-3… suffix), or the
 *  refusal reason. */
export type CreatePresetResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: string };

// M75-ux1 §2 — the workspace switcher's recents (PROTOCOL "recentWorkspaces").
/** One recent-workspace row (`lastUsed` is an ISO string — JSON has no Date). */
export interface RecentWorkspace {
  readonly path: string;
  readonly lastUsed: string;
}

/** The recentWorkspaces reply: max 5, most-recent-first (the ▾ menu's data). */
export interface RecentWorkspacesResult {
  readonly workspaces: ReadonlyArray<RecentWorkspace>;
}

// ---------------------------------------------------------------------------
// M74-ide §1 — the file-panel ops (PROTOCOL "fileTree" / "fileRead"). The
// shapes mirror the driver payloads in packages/cli/src/driver/agent-driver.ts.
// ---------------------------------------------------------------------------

/** One fileTree row: `size` is files-only; `hidden` marks dotfiles and the
 *  hidden list (.git, node_modules, .DS_Store, __pycache__, .env*, dist,
 *  target) — THIS side filters on the flag; the server only marks. */
export interface FileTreeEntry {
  readonly name: string;
  readonly type: "file" | "dir";
  readonly size?: number;
  readonly hidden?: boolean;
}

/** The fileTree reply: one directory level, dirs first alphabetically then
 *  files. */
export interface FileTreeResult {
  readonly entries: readonly FileTreeEntry[];
}

/** The fileRead reply: `lines` is pre-truncation; `binary: true` means the
 *  content is intentionally "" (render the binary placeholder). */
export interface FileReadResult {
  readonly content: string;
  readonly truncated: boolean;
  readonly totalBytes: number;
  readonly lines: number;
  readonly language: string;
  readonly binary?: boolean;
}

/** The fileWrite reply: `written` = the save landed; `conflict` = disk no
 *  longer matches `base` (nothing written; `current` is the 100KB-capped
 *  prefix of what IS on disk — the editor's 重开 draft). */
export type FileWriteResult =
  | { readonly written: true }
  | { readonly conflict: true; readonly current: string };

/** ω99-314 — the fileRevert verdict（驱动判决联合的 wire 镜像）。
 *  ok:true 唯一成功形：stale = 文件在快照之后被改过（回执已明示——UI 确认
 *  面先行，这里是事实回执）；false 四因：busy（任务正在跑）/ evicted（快照
 *  已被清理）/ bad-path（路径或快照编号无效）/ no-store（未启用快照）。 */
export type FileRevertResult =
  | { readonly ok: true; readonly stale: boolean; readonly message: string }
  | { readonly ok: false; readonly reason: "busy" | "evicted" | "bad-path" | "no-store"; readonly message: string };

/** ω99-316 — the sideQuestion reply（/btw 侧问的 wire 回执）。answer 是旁路
 *  回答全文（轮数用尽时自带诚实尾注「（旁路回答轮数用尽，可能不完整）」）；
 *  rounds 是实际花掉的模型调用轮数。传输层错误才 reject——会话不匹配/空
 *  文本走 err 通道（server relay 原样回）。 */
export interface SideQuestionResult {
  readonly answer: string;
  readonly rounds: number;
}

/** workspace-ux B1 — the panelRootSet reply: the root now in effect (the
 *  tree-top switcher's label/tooltip source). */
export interface PanelRootSetResult {
  readonly root: string;
}

/** workspace-ux B1 — the agentRootStatus reply: the dual-root snapshot.
 *  `panelRoot` is the file panel's view root; `agentRoot` is the session's
 *  workspace root; `aligned` is true until a panelRootSet diverges them. */
export interface AgentRootStatusResult {
  readonly panelRoot: string;
  readonly agentRoot: string;
  /** 138 续（2026-11-03 用户令）：boot 根（会话锚）——工作区菜单「默认空
   * 间」钉项的落点。可选：老 server 缺席 → 钉项不渲染，字节不变。 */
  readonly bootRoot?: string;
  /** P0-3 用户裁定 12-18（工作区=会话配置）——工作区上下文根：chip 纯上下
   *  文切换（contextRootSet）的目标、会话列表过滤根、新会话默认根。可选：
   *  老 server 缺席；agentRoot（会话自己的绑定根）与它分离是正常态（乙：
   *  当前对话保持打开）。 */
  readonly contextRoot?: string;
  readonly aligned: boolean;
}

/** P0-3 用户裁定 12-18（工作区=会话配置）— the contextRootSet reply：`contextRoot`
 *  = 落定后的上下文根；`movedSessionRoot` = 空对话时活根随上下文一起落的等价
 *  既有行为位（true = boot-adopt 形，无会话可改绑；false = 有会话打开，纯上
 *  下文——会话根未动，前端据此武装「会话跟随」确认卡）。 */
export interface ContextRootSetResult {
  readonly contextRoot: string;
  readonly movedSessionRoot: boolean;
}

/** workspace-ux B2 — the agentRootSwitch reply: `applied` = the switch
 *  landed NOW (idle); `queued` = a run was in flight, so it parks until the
 *  run's settle seam (the in-flight run keeps the OLD root throughout).
 *  Exactly one of the two is true. */
export interface AgentRootSwitchResult {
  readonly applied: boolean;
  readonly queued: boolean;
}

/** M76-ux2 §8 — the ctxInfo reply (PROTOCOL "ctxInfo"): the serialized
 *  prompt's per-section token estimates plus the free remainder against the
 *  context window — the StatusBar ctx segment's hover breakdown. R5-I1:
 *  `imagesTokens` is the image estimate; OPTIONAL because an old server
 *  predates it (absent = treat as 0 — no hover line). */
/** 140 — 会话解剖（PROTOCOL "sessionAnatomy"）：系统提示词 + 消息链全量
 * （监控面板的「会话解剖」区段）。消息行是持久 AgentMessage 的直读形：
 * role/user|assistant|tool、content、reasoning?（思考全文）、toolCalls?、
 * toolCallId?/name?（tool 行）、isError?。可选 op：老 server 拒答。 */
export interface SessionAnatomyResult {
  readonly systemPrompt: string;
  readonly messages: readonly Record<string, unknown>[];
}

export interface CtxInfoResult {
  readonly systemTokens: number;
  readonly toolsTokens: number;
  readonly messagesTokens: number;
  readonly imagesTokens?: number;
  readonly availableTokens: number;
}

/** The recap reply's deterministic half (PROTOCOL "recap"):
 *  counters the driver counted from structured history (never model-made).
 *  `sinceTs` echoes the caller's own last-visible timestamp (null when the
 *  caller sent none). */
export interface RecapStatsWire {
  readonly turns: number;
  readonly toolCalls: number;
  readonly filesTouched: number;
  readonly sinceTs: number | null;
}

/** The recap payload. `narrative` absent is LEGAL: the degraded
 *  stats-only card is the honest fallback (model failed / no key / nothing
 *  assistant-shaped to summarize), never an error. */
export interface RecapPayload {
  readonly stats: RecapStatsWire;
  readonly narrative?: string;
}

/** ω99-242 — one recoveryStatus row (the server coordinator's status shape,
 *  mirrored; `state` is its lifecycle word — the banner only reads the
 *  counts). `verifiedDone`/`remaining` absent until the first settle.
 *  ω99-248: #9 — `permissionAsk` rides a permission-blocked row (the
 *  persisted waiting-for-human evidence; the morning line's source, withdrawn
 *  once the record settles). */
