// `wudao ui` — the localhost web frontend (M43-A §2/Task 5): the AgentDriver
// wired exactly like the TUI's app.tsx (model/registry/tools/gates/persistence
// seams), minus React — the WS server relays the driver to the browser. The
// flag chain (buildRunPlan / resolveSession / recordModelState) stays in
// index.ts, shared with the TUI path; this module owns the server lifecycle.
// M60: the session wiring itself lives in driver/session-engine.ts (shared
// with the Slack interface); startUiSession composes engine + WS server.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAskUserTool, createRequestSecretTool, createJsonlSessionStore, activeBranchLeafKey, applyLatestSummaryWindow, repairOrphanedToolCalls, resumeChain, mergeConsecutiveAssistantText, spokeNaturally } from "@wudao-org/core";
import type { AgentMessage, LoopGates, ModelClient, SessionLeaseBox, Tool } from "@wudao-org/core";
import type { ProviderConfig } from "@wudao-org/providers";
import { createUiServer } from "@wudao-org/server";
import type { UiServer } from "@wudao-org/server";
// ω99-242 — 中断任务自动续跑：boot 恢复协调器（journal=append-only JSONL +
// 观察-分类-认领-限流 + graceful shutdown checkpoint）。M24 声明：恢复注入发
// 生在 resume 边界=冷转预期（cold turn expected）——细节见 recovery-admission.ts
// 头注与弧报告 §一。
import { createRecoveryCoordinator } from "@wudao-org/server";
import { createRecoveryPort } from "./recovery-admission.js";
import { createScheduleDaemon, SCHEDULES_SESSION_ID, scheduleWakeRequested } from "./schedules.js";
import type { ScheduleDaemon } from "./schedules.js";
import { loadSchedulesSettings } from "./misc-config.js";
import type { AgentDriver } from "./driver/agent-driver.js";
import { createDriverSession, type DriverSession, type DriverSessionOptions } from "./driver/session-engine.js";
// M63 §B: the settings/credentials ops behind the web settings page.
import { withSettingsOps, readGlobalDefaultPersonaId } from "./driver/settings-ops.js";
// 借鉴弧 α1/α2 — the ask lane (ask_user clarification cards over the wire)
// + the recall op mount (both OPTIONAL UiDriverPort members the wrapper adds).
import { createAskUserLane } from "./driver/ask-user-park.js";
// SDD 2026-08-23 persona Task 4 — the REAL persona-chain reads: the web
// entry supplies them (the session-engine prop defaults stay test stubs).
import { readProviderPersonaBinding } from "./driver/provider-registry-ops.js";
import type { AgentRegistry, RosterPluginAgent } from "./agents/index.js";
import type { LoadedSkill } from "./skills.js";
import type { PluginCommand } from "./plugins.js";
import type { ExtensionRuntime } from "./extensions/api.js";
import type { Sidecar } from "./sidecar.js";
import { readGlobalDefaultPermissionMode, readGlobalSettingsSync } from "./settings-layer.js";
// doc-138 — the web submit's server-side prompt-history ledger (the SAME
// history.jsonl the TUI/REPL keep; the server port closes over the launch
// workspaceRoot, so one server lifetime = one project's history).
import { appendPromptHistory, loadPromptHistory } from "./prompt-history.js";
import { VERSION } from "./version.js";
import { modelLabel } from "./log.js";
import { LaneManager, createLaneManager, adoptBootWorkspace } from "./driver/lane-manager.js";
// PB-2（探针基础设施弧）— 进程内 ProbeBus 单例挂上 server（三读面 op +
// {t:"probe"} 帧）；设置 probe.auditFile 开 JSONL 审计（缺省关：零写零帧）。
import { getDefaultProbeBus, setupProbeAudit } from "./probe.js";
// Plan8 T2 — pet 车道 companion runtime（注入进精灵会话）：runtime + 车道配置
// 读出（settings lanes/modes）+ 信号适配 + 同目录 store + [脉搏] speak 纯面。
// 开源断连弧：全部面改经 companion-bridge（在场=私有仓真面 / 缺席=降级面——
// 车道恒关、store 使用时 fail-visible；startUiSession 顶部 await ready 收口）。
import {
  createCompanionRuntime,
  laneTuple,
  readCompanionSettings,
  resolveLaneConfig,
  THOUGHT_PULSE_EVENT_KIND,
  USER_CHAT_BUCKET_MS,
  USER_CHAT_EVENT_KIND,
  companionBridgeReady,
  companionDirOf,
  createCompanionStore,
  createMemoryRecallTool,
  createPersonSaveTool,
  createSelfSaveTool,
  createWorldSenseFetcher,
  appendPersonSeedsForText,
  answerAfterDirective,
  decidePulseSpoken,
  pulseSpokenEvent,
  renderPulseSpokenNotice,
  hashString,
  readSignalInputs,
  type BridgeCompanionRuntime,
} from "./companion-bridge.js";

export interface RunUiProps {
  readonly config: ProviderConfig;
  readonly workspaceRoot: string;
  /** workspace-ux B2: the caller's switchable agent-root box (index.ts hands
   *  its hookWorkspaceRoot). Flows to the session engine — the tool set and
   *  the driver share it. Absent → a private box pinned to workspaceRoot. */
  readonly agentRootBox?: { current: string };
  readonly contextWindowTokens: number;
  /** Provider management §7: the per-model window resolver — flows to the
   *  session engine so /provider switches re-resolve the compaction window
   *  knob-aware. Absent → the engine's knob-less chain. */
  readonly resolveWindowTokens?: (provider: string | undefined, model: string) => number;
  /** M62 §7: the auto-compaction master switch (session settings). */
  readonly compactionEnabled?: boolean;
  /** Resumed history (already latest-window-projected/repair-processed — 三文件 spec §4.1); seeds state.messages. */
  readonly resumeHistory?: AgentMessage[];
  readonly sessionId?: string;
  /** ω99-211: fresh-mint boot id → the engine defers the session file's
   *  materialization (boot bookkeeping) to the first user submit, so an
   *  abandoned entry leaves no empty session row. Flows straight into
   *  DriverSessionOptions.sessionFresh (see session-engine.ts). */
  readonly sessionFresh?: boolean;
  /** Test seam: scripted model in place of createProvider(config). */
  readonly modelOverride?: ModelClient;
  /** Test seam: stub tools in place of the full workspace tool set. */
  readonly tools?: readonly Tool[];
  /** Sandbox shell (M21); applied to shell only, fail-closed in core. */
  readonly sandbox?: { readonly image?: string };
  /** .wudao/settings.json-configured hooks (M19); forwarded to the loop.
   *  M63-A: also carries the session-surface events the driver fires. */
  readonly hooks?: import("@wudao-org/core").AgentHooks;
  /** M63-A: the SessionStart source at driver creation ("fork" for
   *  --fork-session); absent → derived from resumeHistory. Flows through the
   *  DriverSessionOptions spread below. */
  readonly sessionStartSource?: import("@wudao-org/core").SessionStartSource;
  /** M63-B: FileChanged watch targets (onFileChanged plain matchers). */
  readonly fileChangeTargets?: readonly string[];
  /** M63-B: the skills root for the skills-position ConfigChange face. */
  readonly configSkillsPath?: string;
  /** M63-C §3: the asyncRewake sink holder (flows to the driver). */
  readonly rewakeSink?: { current?: (message: string) => void };
  /** M63-C R1: the fire-runtime view + prompt_id box (flow to the driver — the skill-position compile is contract-complete). */
  readonly hookRuntime?: import("./hooks-config.js").NonNeverRuntime;
  readonly promptIdBox?: { current?: string };
  /** M63-C R1 follow-up: the live session id box (see agent-driver options). */
  readonly sessionIdBox?: { current?: string };
  /** R6-I1: the driver installs its notice sink here (hook warn output). */
  readonly hookWarnSink?: { current?: (message: string) => void };
  /** P1-5 (96 队列): boot-time notices appended to the driver's history at
   *  construction (the workspace-trust suppression notice when active). */
  readonly bootNotices?: readonly string[];
  /** P1-5 (96 队列): the workspace-trust gate's live getter feeding the
   *  permission settings watcher (absent = no gate). */
  readonly trustSuppressed?: () => boolean;
  /** MCP + extension tools — appended after the builtin set. */
  readonly extraTools?: readonly Tool[];
  /** 夜移 018 (延迟预取 wudao 适配): the UNAWAITED MCP-tool load the caller
   *  started before boot — the server listens and the web UI paints without
   *  waiting on server handshakes; resolving feeds the driver's addTools
   *  seam (idle append, or run-settle parking). */
  readonly deferredTools?: Promise<readonly Tool[]>;
  /** M23 long-task stop gates. */
  readonly gates?: LoopGates;
  /** M23 turn fuse. Falls back to the version default. */
  readonly maxTurns?: number;
  /** M27 skills: /skill: routing + the prompt tail manifest. */
  readonly skills?: readonly LoadedSkill[];
  /** M36 plugin slash commands (parse routing + the data face). */
  readonly pluginCommands?: readonly PluginCommand[];
  /** M40 plugin agents (the task tool's roster plugin layer). */
  readonly pluginAgents?: readonly RosterPluginAgent[];
  /** M39 extensions (tools + commands + the session entry channel). */
  readonly extensions?: ExtensionRuntime;
  /** M32: the session's read-state table (shared with a stub tool set in tests);
   *  absent → a fresh one per session (the same instance the tool set uses). */
  readonly readState?: import("@wudao-org/core").ReadStateTable;
  /** M46 §1: write-verify config injected into the core write tools. */
  readonly writeVerify?: import("@wudao-org/core").WriteVerifyConfig;
  /** M46 §2: long-output shaping config for shell. */
  readonly longOutput?: import("@wudao-org/core").LongOutputConfig;
  /** M59 §3: web runtime for the tool set (fetch caps + optional search). */
  readonly web?: import("./tools.js").WebToolsRuntime;
  /** M59 §2: web.allowDomains — the permission gate's pre-approval list. */
  readonly webAllowDomains?: readonly string[];
  /** M59 §3: the /doctor web node (search provider state). */
  readonly webDoctor?: import("./commands/doctor.js").WebDoctorInput;
  /** M45: the session's sidecar (auto-mode flash classifier). Absent → the
   *  pre-M45 gate; present → high verdicts/breaker escalations park as
   *  pendingPermission carrying the sidecar reason. */
  readonly sidecar?: Sidecar;
  /** 2026-12-24 sidecar 弧：审核器工厂（生产面）——工厂优先，见 session-types。 */
  readonly sidecarFactory?: (config: import("@wudao-org/providers").ProviderConfig) => Sidecar | undefined;
  /** --ui-port (0/absent = ephemeral). */
  readonly port?: number;
  /** Open the browser (default: darwin). */
  readonly openBrowser?: boolean;
  /** The built web frontend's directory (default: probe packages/web/dist). */
  readonly staticDir?: string;
  /** Print the banner (default true; tests pass false). */
  readonly announce?: boolean;
  /** ω99-235 (用户四指令 ②「你在小精灵的会话和主窗口应该是独立和隔离的」):
   *  mount the pet lane — a SECOND, isolated driver session (fixed id "pet",
   *  own pet.jsonl, own run state machine, own permission card, own status in
   *  the state frame's `pet` field). 缺省 false：既有调用/夹具零扰动；runUi
   *  显式传 true。车道锁被占（另一进程的精灵车道活着）→ 车道禁用 + 一行诚实
   *  stderr，不阻主窗（server 的 pet ops 得干净 "unsupported"，web relay 降级
   *  主车道 = 今日行为）。 */
  readonly petLane?: boolean;
  /** ω99-235: test seam — the pet lane's scripted model (镜像 modelOverride；
   *  absent → falls back to modelOverride). */
  readonly petModelOverride?: ModelClient;
}

/** M85-pet §3: the pet lane's driver face + 车道轮换编排。newPetSession 由
 * startUiSession 在装配后 Object.assign 钉上（鸭子型扩展：driver 是既有对象、
 * server 端口按结构型消费，比包一层新对象少一处全表面代理；agent-driver 不为
 * 车道特性带通用面）——Task 3 的 server pet 端口按本类型消费。 */
export type PetLaneDriver = AgentDriver & {
  /** 归档活 pet 会话（零轮次 → 跳过）+ 空史重开。返回归档 id 或 null（空跳过）。 */
  newPetSession(): Promise<string | null>;
};

export interface UiSession {
  readonly driver: AgentDriver;
  readonly server: UiServer;
  readonly registry: AgentRegistry;
  /** M61 §4: the durable scheduling daemon this process hosts. */
  readonly schedules: ScheduleDaemon;
  /** ω99-235: the pet lane's driver — present iff petLane:true AND the lane
   *  lock was acquirable (occupied → absent: the pet ops degrade to a clean
   *  "unsupported" and the web relay falls back to the main lane). M85-pet §3:
   *  恒带车道轮换面 newPetSession（装配处钉上，见 PetLaneDriver）。 */
  readonly petDriver?: PetLaneDriver;
  /** Plan8 T2: the pet lane's companion runtime — present iff petLane:true AND
   *  the lane lock was acquirable AND settings lanes.pet enabled it (缺省
   *  true). /pulse 状态卡（T5 车道化）经 server 端口读它的 snapshot()/车道面。 */
  readonly petCompanion?: BridgeCompanionRuntime;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// ω99-235: #2 — the pet lane (小精灵会话隔离). 车道即隔离单位：pet 不是主
// driver 的一个输入源，而是同进程第二 driver session。本文件自有：固定 id、
// 原始车道锁、no-op 租约盒、startUiSession 的第二会话装配（降配清单+mode 钳
// 制）。引擎侧三缝见 session-engine.ts #1；runUi 调用点见 index.ts #3。
// ---------------------------------------------------------------------------

/** ω99-235 — the pet lane's fixed session id（schedules.ts:28
 *  SCHEDULES_SESSION_ID 同款注释范式：固定短 id 合法——store.ts 的
 *  SESSION_ID_RE 放行、appendEntry 只拒 side- 前缀），所以精灵自己的 JSONL 就是
 *  同一 sessions 目录下的 pet.jsonl——历史可见免费：store.list() 收一切非
 *  side- 的 *.jsonl，pet.jsonl 自动进主窗会话列表（server 给该行标
 *  lane:"pet"）。 */
export const PET_SESSION_ID = "pet";

/** ω99-235 — the pet lane's boot lease: a RAW exclusive-create of the same
 *  .leases/pet.json the core lease machinery writes (identical payload shape
 *  {pid, at, gen}, so every foreign process's readLock/isAlive/dead-pid-steal
 *  logic applies verbatim), deliberately NOT registered in the process-global
 *  `held` registry behind acquireSessionLease: THIS process's main lane must
 *  see the pet lock as a live FOREIGN holder (resume("pet") → occupied, the
 *  ω99-225 三态真话) — a registry entry would make the same-process re-acquire
 *  idempotent (ok:true) and let the main driver ADOPT a live pet session.
 *  Symmetric root cause: the memoized root box tracks ONE current id — a
 *  second session through it would release the main lane's lease at every
 *  acquire (ping-pong); the pet driver therefore rides the no-op box below
 *  (its whole-lifetime protection IS this raw lock — the pet lane never
 *  rotates ids). Stale holders are stolen by rename+read-back (the core
 *  lease's exact posture). No unlink on close by the 09-09 red-line
 *  discipline: the lock's gen survives until the process dies and the next
 *  boot's dead-pid steal recovers it — the same recovery path a crashed
 *  holder always had. */
type PetLaneLock = { readonly ok: true } | { readonly ok: false; readonly holderPid: number };

async function readLaneLock(path: string): Promise<{ pid: number; at: string; gen: string } | undefined> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as { pid?: unknown; at?: unknown; gen?: unknown };
    if (typeof parsed.pid !== "number" || typeof parsed.at !== "string" || typeof parsed.gen !== "string") return undefined;
    return { pid: parsed.pid, at: parsed.at, gen: parsed.gen };
  } catch {
    return undefined; // unreadable/corrupt — the fail-safe reading is STALE (steal)
  }
}

function lanePidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM"; // EPERM = exists, another user
  }
}

async function acquirePetLaneLock(sessionsDir: string): Promise<PetLaneLock> {
  const dir = join(sessionsDir, ".leases");
  const path = join(dir, `${PET_SESSION_ID}.json`);
  const gen = randomUUID();
  const payload = JSON.stringify({ pid: process.pid, at: new Date().toISOString(), gen });
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(path, payload, { flag: "wx" });
    return { ok: true };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; // infrastructure → 上抛（诚实）
    const lock = await readLaneLock(path);
    if (lock !== undefined && lanePidAlive(lock.pid)) return { ok: false, holderPid: lock.pid };
    // Stale (dead holder / junk bytes) — steal by rename + read-back: a
    // concurrent stealer that won the rename keeps its lock, we see its live
    // pid and refuse (our temp is consumed by the rename itself).
    const temp = join(dir, `.steal-${gen}.json`);
    await writeFile(temp, payload, "utf8");
    await rename(temp, path);
    const back = await readLaneLock(path);
    return back !== undefined && back.gen === gen ? { ok: true } : { ok: false, holderPid: back?.pid ?? 0 };
  }
}

/** ω99-235 — the pet lane's no-op lease box: the cross-process guard is the
 *  raw lane lock above (held for the process lifetime); the box hands the
 *  driver's run gate an always-ok lease so the pet lane never touches the
 *  root-memoized box (whose single `current` would ping-pong between the two
 *  lanes' acquires — see acquirePetLaneLock's comment). */
const PET_LANE_LEASE_BOX: SessionLeaseBox = {
  acquire: async () => ({ ok: true, lease: { sessionId: PET_SESSION_ID, release: async () => {} } }),
  rotate: () => {},
  heldNow: () => undefined,
  release: async () => {},
};

// M85-pet §3 — 车道轮换的两个本地时区时间格式（归档 id 戳 + 归档行显示名）。
// 仓内无共享时间工具（doc-*/loop-synthetics 各自本地 pad），照此范式。
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** 归档 id 的时间戳：YYYYMMDD-HHMMSS（本地时区；SESSION_ID_RE 放行字母数字连字符）。 */
function formatPetStamp(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

/** 归档行 session_name 的显示名：YYYY-MM-DD HH:MM（本地时区，分钟粒度够回看定位）。 */
function formatPetTitle(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** --ui-port <n>: 1-65535. Absent → undefined (ephemeral); malformed → throw. */
export function parseUiPort(argv: readonly string[]): number | undefined {
  const idx = argv.indexOf("--ui-port");
  if (idx === -1) return undefined;
  const raw = argv[idx + 1];
  const n = Number(raw);
  if (raw === undefined || !Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`--ui-port needs a port number 1-65535 (got "${raw ?? ""}")`);
  }
  return n;
}

// The web build, when it exists (v1-A serves the placeholder otherwise).
export async function probeStaticDir(
  here: string = dirname(fileURLToPath(import.meta.url)),
): Promise<string | undefined> {
  // M43-C: standalone packaging (the desktop sidecar) can't probe relative to
  // dist/ — the SEA entry extracts the embedded web build and names it here.
  // Purely an override: unset/invalid falls through to the probe below.
  const override = process.env.WUDAO_UI_STATIC_DIR;
  if (override !== undefined && override !== "") {
    try {
      const info = await stat(override);
      if (info.isDirectory()) return override;
    } catch {
      // fall through to the packaged-dist probe
    }
  }
  // 两个候选：仓内（packages/cli/dist → packages/web/dist）与 npm 安装形态
  // （node_modules/wudao-harness/dist → node_modules/@wudao-org/web/dist）——
  // 后者随 0.4.20 的 npm 首发线进来（@wudao-org/web 成为 CLI 的正式依赖）。
  for (const candidate of [
    join(here, "..", "..", "web", "dist"),
    join(here, "..", "..", "@wudao-org", "web", "dist"),
  ]) {
    try {
      const info = await stat(candidate);
      if (info.isDirectory()) return candidate;
    } catch {
      // 试下一个候选
    }
  }
  return undefined;
}

function openOnMacOS(url: string): void {
  if (process.platform !== "darwin") return;
  try {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
  } catch {
    // Opening the browser is best-effort; the printed URL is the contract.
  }
}

export async function startUiSession(props: RunUiProps): Promise<UiSession> {
  // 开源断连弧：先收口伴侣装载（在场=真面；缺席=降级）再进装配——pet 车道门
  // （resolveLaneConfig）与 companion store 构造都在其后的确定态上走。
  await companionBridgeReady;
  const { config, workspaceRoot } = props;
  // M60: the session wiring (gate stack, tool set, persistence, probers) is
  // the shared engine — the web frontend asks park as pendingPermission (no
  // askRelay) exactly as before the extraction.
  // M61 §4: the durable scheduling daemon — THIS resident process is the
  // scheduling host. Created before the driver (the driver routes /schedule
  // and /doctor to it); its notifications land in the driver's history (the
  // web statusline channel), run results append to the dedicated "schedules"
  // session log.
  const schedulesStore = createJsonlSessionStore(join(workspaceRoot, ".wudao", "sessions"));
  const scheduleNotify: { notify?: (line: string) => void } = {};
  // ω99-313: the bound-session continue lane's late-bound seams — the daemon
  // is created BEFORE the driver, so the fire-time reads go through this box
  // (the notify twin's discipline).
  const scheduleExec: {
    continueRun?: (id: string) => Promise<{ readonly started: boolean }>;
    isBusy?: () => boolean;
    lastActivityAt?: () => number;
  } = {};
  // 122 项 1 — 临火睡眠守卫窗（misc 家族：schedules.sleepGuardMs，缺省
  // 10min、0=关；malformed→warning+缺省，never fatal）。等火期间 Mac 不
  // 入睡——「一定能唤起执行」的睡眠半边；读一次、随守护走。
  // 122 项 2 — 离线唤起（schedules.launchAgent，缺省关）：daemon 的
  // reconcile 每轮 live 读设置（设置页开关落地后 ≤ 一个 tick 生效，无需
  // 重启）；这里读一次只是为了跟守卫窗共用同一次 layered 读。
  const schedulesSettings = await loadSchedulesSettings(workspaceRoot);
  const schedules = await createScheduleDaemon({
    workspaceRoot,
    nearFireGuardMs: schedulesSettings.nearFireMs,
    launchAgent: {
      readEnabled: async () => (await loadSchedulesSettings(workspaceRoot)).launchAgent,
    },
    notify: (line) => {
      // Late-bound: the driver exists by the time a fire can land.
      scheduleNotify.notify?.(line);
    },
    appendRun: async (entry) => {
      await schedulesStore.appendEntry(SCHEDULES_SESSION_ID, entry);
    },
    continueRun: (id) => scheduleExec.continueRun?.(id) ?? Promise.resolve({ started: false }),
    isBusy: () => scheduleExec.isBusy?.() ?? false,
    lastActivityAt: () => scheduleExec.lastActivityAt?.() ?? Date.now(),
  });
  // 0.3.11（用户反馈：权限档两入口 1:1 联动）：持久默认档从全局层读入（CLI
  // 旗标在引擎内仍最高）。The engine's prop default stays inert (hermetic
  // direct-construction tests); THIS is the production read. ω99-235: read
  // ONCE — the pet lane's clamp below reads the same value.
  const globalDefaultMode = readGlobalDefaultPermissionMode(readGlobalSettingsSync());
  // 借鉴弧 α1 — the clarification lane: ask_user rides the MAIN session's
  // top-level tail (outside the child pool, the M34 §1 placement discipline).
  // The park is created first so the tool's seam can close over it; the port
  // wrapper below mounts the card on the state frames + the answer op.
  const askLane = createAskUserLane();
  const session = await createDriverSession({
    ...(props as DriverSessionOptions),
    defaultPermissionMode: globalDefaultMode,
    // SDD 2026-08-23 persona Task 4 — the production chain reads (the engine's
    // prop defaults stay test stubs).
    readProviderPersonaBinding,
    readGlobalDefaultPersonaId,
    schedule: schedules,
    // 调研 141 #1 — request_secret mounts fail-closed on the web lane: the
    // credential card UI (a password-type modal + its state-frame/answer-op
    // protocol) is a later arc; until it lands the tool answers with the
    // never-in-chat guidance instead of being an unknown tool the model is
    // pointed at by ask_user's description.
    topLevelTools: [createAskUserTool({ askUser: askLane.park.askUser }), createRequestSecretTool()],
  });
  const { driver, registry } = session;
  // 138 续：桌面端 boot 会话从上次工作区起步（main.rs 读 recents 首行经
  // WUDAO_BOOT_WORKSPACE 下发；仅桌面端设置）。boot 会话空闲 → 立即落地
  // 全链（agent_root 条目落盘，resume/fork 可继承）。
  await adoptBootWorkspace(driver, process.env.WUDAO_BOOT_WORKSPACE, workspaceRoot);
  scheduleNotify.notify = (line: string) => driver.notify(line);
  // 122 项 2 — LaunchAgent 定时唤起回执：launchd 到点用 `open -a` 把 app
  // 拉起，Tauri 壳把 --schedule-wake 译成 WUDAO_SCHEDULE_WAKE=1 递进来
  // （sea-entry 会重写 argv，env 存活）。补跑本身走 daemon boot 的既有
  // applyMissedFire + 立即 tick——这里只补一行诚实回执，不发明新补跑路径。
  if (scheduleWakeRequested(process.env, process.argv)) {
    driver.notify("⏰ 本次启动来自系统定时唤起——到龄的定时任务已在启动时立即补跑（台账可查）");
  }
  // ω99-313: a bound-session fire continues THAT session through the
  // driver's own continueSession (the ω99-286 machine — same prefix, the
  // cache law); a fire landing mid-run skips (notified) instead of forking.
  scheduleExec.continueRun = (id) => driver.continueSession(id);
  scheduleExec.isBusy = () => !driver.isIdle();
  // 131 弧（zcode off-peak 引进）— the idle lane's activity clock：用户活动
  // 的入口点（submit/权限应答/澄清应答/续跑）轻包裹刷新时刻；run settle
  // 刻意不算活动（跑完的宿主就是空闲——defer 的产品语义）。fire 自身的
  // submit 也会刷钟（排队中的第二个闲时任务自然顺延一窗，131 §3.2）。
  // typeof 守卫：未来 driver 面变化时静默降级为钟面语义，不炸。
  const lastActivity = { at: Date.now() };
  for (const key of ["submit", "answerPermission", "answerAskUser", "continueSession"] as const) {
    const orig = (driver as unknown as Record<string, unknown>)[key];
    if (typeof orig !== "function") continue;
    (driver as unknown as Record<string, unknown>)[key] = (...args: unknown[]) => {
      lastActivity.at = Date.now();
      return (orig as (...a: unknown[]) => unknown).apply(driver, args);
    };
  }
  scheduleExec.lastActivityAt = () => lastActivity.at;
  // 121 项 2 — the agent-set schedule's birthplace: schedule_add reads the
  // LIVE session id at execute time (a post-resume rotation is honored; the
  // tool closes over THIS daemon object, so the late bind is visible).
  schedules.liveSessionId = () => driver.getSessionId();

  // ω99-235 — the pet lane（用户指令 ②）: a second, isolated driver session in
  // this same process. 车道即隔离单位：①转写不混流（精灵问答只落 pet.jsonl）；
  // ②主窗 run 进行中的精灵提问是对 PET run 的提交，不再 steer 主 run；③权限卡
  // 各归各道（pet 卡答 pet 的 pendingPermission，主窗 modal 答主车道）；④状态帧
  // 的 `pet` 字段喂精灵窗（主窗不再代喂——主窗忙时精灵窗不映主任务进度，是纯
  // 隔离的有意行为变化）。历史可见免费：store.list() 收一切非 side- 的
  // *.jsonl，pet.jsonl 自动进主窗会话列表。
  let petSession: DriverSession | undefined;
  let petPort: PetLaneDriver | undefined;
  // Plan8 T2 — pet 车道 companion runtime（注入进精灵会话）。接入位 = settings
  // lanes.pet（缺省 true——小精灵开箱即陪伴）。开 → 同 workspaceRoot 建第二
  // runtime：同 store 同 owner 电路一份内心（一个工作区一个小精灵）；mode 走
  // pet 道（构造 lane:"pet"，缺省 signal）。tick 15s unref（repl 范式）；
  // readSignals 接主车道 mission 面（精灵看着你的任务长大/停摆——同进程同事实
  // 源；pet 会话自身无 mission，goal 面 v1 恒 null）；readActivity/isRunInFlight
  // 接 PET driver 的 busy 面（isIdle + 活动钟）；buildTuple 的 workspace 维
  // "pet"（affect 元组的车道归因）。lanes.pet=false → 零 runtime 零注入零文件；
  // modes.pet=off 的零痕迹早退在 runtime 内继承（off 连证据 IO 都不发生）。
  let petCompanion: BridgeCompanionRuntime | undefined;
  let petCompanionPoll: ReturnType<typeof setInterval> | undefined;
  /** 收口归因：drain 出去的 directive 暂存（run settle 时认作 companion 轮）。
   *  v1 最小面：mid-run steering drain 会把脉冲泄进当前用户轮、settle 时整轮
   *  被认作 companion 轮——认轮/让位硬化是 T3（repl park-and-defer 的 driver
   *  侧移植）。 */
  const petPulsePending: { directive?: string } = {};
  const petDriverRef: { current?: AgentDriver } = {};
  let petActivityLastUserMs: number | undefined;
  /** Plan8.7 —— 陪伴信号的判距锚：本进程内用户最后一次跟小精灵说话的时刻。
   *  只认内存事实（pet.jsonl 的行不带时间戳，从史里推不出时刻——不臆造）；
   *  本次启动还没说过话 → null（无从判距，不发陪伴信号；初识三拍会先开口）。 */
  const petLastUserTurnMs = (): number | null => petActivityLastUserMs ?? null;
  let petActivityLastNowMs: number | undefined;
  const PET_COMPANION_TICK_MS = 15_000;
  const PET_COMPANION_ACTIVITY_COOLDOWN_MS = 120_000;
  /** directive 的「念头：」行前缀（repl.ts COMPANION_THOUGHT_LINE_PREFIX 孪生
   *  纪律——canonical 模板钉死在 @wudao-org/companion formatDirective）。 */
  const PET_THOUGHT_LINE_PREFIX = "- 念头：";
  /** pet 收口的念头/事件面（同 runtime 同目录——一份内心一份账本）。 */
  const petCompanionEvents = createCompanionStore(workspaceRoot);
  const inheritedPetOnRunComplete = (props as DriverSessionOptions).onRunComplete;
  /** 2026-12-03 §3 —— 说话帧推送面：settle 定义在 server 创建之前（本函数
   *  顺序），外提一层让收口闭包可及；server 起来后赋值。可选链兜底：极端
   *  早射（server 未起 settle 先跑）降级为不发帧——fail-closed 不炸车道。 */
  let pushPetSpoke: ((t: string) => void) | undefined;
  /** Plan8 T2 — pet 车道 companion 轮收口（repl settleCompanionTurnOutput 的
   *  等价最小面）：产出落 pulse_thought 行（id = directive 文本哈希——同
   *  directive 重放幂等只落一行；中断/异常轮的空尾也是事实照落）+ [脉搏] 行首
   *  标记识别（companion-spoken 纯函数，fail-closed 不误报）→ 操作员道通知卡
   *  （stderr——pet 车道启动提示同款纪律，不混主窗 banner）+ kind:"pulse-spoken"
   *  事件行（采纳率观测）。fire-and-forget——silent 产物失败绝不弄断轮；反思类
   *  教训抽取/记忆面不在最小面（留后续弧）。 */
  const settlePetCompanionTurn = (messages: readonly AgentMessage[]): void => {
    const runtime = petCompanion;
    if (runtime === undefined) return;
    const directive = petPulsePending.directive;
    petPulsePending.directive = undefined;
    if (directive === undefined) return; // 普通轮——不认（认轮硬化=T3）
    if (runtime.getMode() === "off") return;
    // Plan8.6 —— 只认本指令之后的产出：配额挂起/中断的轮没有 assistant 时，
    // 旧的尾部倒扫会捞到上一轮用户问答的回答，把人的话记成精灵的念头（实测：
    // 「我想吃蛋糕」的回答被写成了 first-contact:news 的产出）。取不到就是
    // 本轮没产出——念头行不落、spoken 不报，等下一拍。
    const answerText = answerAfterDirective(messages, directive);
    if (answerText === null) return;
    let spoken = decidePulseSpoken(answerText);
    // 2026-12-03 §4.2 — 声音黑名单：命中降级为沉默（fail-closed：宁可不
    // 说话不念日志；念头照常进账本——下方 thoughts.append 不动）。降级在
    // 通知卡/事件行/推送之前：三条用户道全静，操作员道（stderr）也不响。
    if (spoken !== null && !spokeNaturally(spoken.text)) spoken = null;
    if (spoken !== null) process.stderr.write(`${renderPulseSpokenNotice(spoken.text)}\n`);
    const thoughtId = `thought-${hashString(directive).toString(16)}`;
    const line = directive.split(/\r?\n/).find((l) => l.startsWith(PET_THOUGHT_LINE_PREFIX));
    const topic = line !== undefined ? line.slice(PET_THOUGHT_LINE_PREFIX.length) : "";
    void (async () => {
      try {
        await petCompanionEvents.thoughts.append({ id: thoughtId, topic, text: answerText, createdAtMs: Date.now() });
        if (spoken !== null) {
          // 2026-12-03 §3 主路：说话帧直达宠物窗（文本随帧走，弹泡不等
          // 重拉史；截断/空串防线在 server 侧收口）。
          pushPetSpoke?.(spoken.text);
          await petCompanionEvents.events.append(pulseSpokenEvent(thoughtId, spoken.text, Date.now()));
        }
        // M-Sense 现行熏种子：念头提及已知人名 → person-seed 行（越想越容易
        // 想起——阿赖耶识「现行熏种子」；人名来自 people 面，绝不匹配空气）。
        const people = await petCompanionEvents.people.list();
        await appendPersonSeedsForText(petCompanionEvents, people, answerText, thoughtId, Date.now());
        // M-Fly L10 —— 念头脉冲：念头落地即落行（下一拍图谱 KC 种子加注——
        // 念头过处突触被赫布增强；现行熏种子的突触级闭环）。幂等键=念头 id。
        await petCompanionEvents.events.append({
          sourceId: `pulse-${thoughtId}`,
          kind: THOUGHT_PULSE_EVENT_KIND,
          payload: { spoken: spoken !== null },
          atMs: Date.now(),
        });
      } catch {
        /* silent 产物——失败绝不弄断轮 */
      }
    })();
  };
  if (props.petLane === true) {
    const laneLock = await acquirePetLaneLock(join(workspaceRoot, ".wudao", "sessions"));
    if (!laneLock.ok) {
      // occupied → 车道禁用：一行诚实 stderr，不阻主窗（server 无 petDriver →
      // pet ops 干净 unsupported → web relay 降级主车道 = 今日行为）。
      process.stderr.write(
        `⚠️ 小精灵车道不可用：会话 ${PET_SESSION_ID} 正被进程 ${laneLock.holderPid} 占用 — 小精灵本次将并入主会话车道\n`,
      );
    } else {
      // resumeHistory 走既有 load 预处理缝（index.ts resolveSession 同款变换：
      // branch-walk → 最新窗口投影（三文件 spec §4.1）→ orphan repair）；文件
      // 不存在/零消息 = fresh（sessionFresh:true 沿 ω99-211 落盘延迟——一个
      // 从未提问的精灵不落 pet.jsonl 空行）。
      const petStore = createJsonlSessionStore(join(workspaceRoot, ".wudao", "sessions"));
      const petEntries = await petStore.loadSessionEntries(PET_SESSION_ID);
      const petMessages = petEntries.filter((e): e is AgentMessage => "role" in e);
      const petHistory = petMessages.length > 0
        ? repairOrphanedToolCalls(applyLatestSummaryWindow(resumeChain(petMessages, activeBranchLeafKey(petEntries))))
        : undefined;
      // Plan8 T2 — companion 接入位门（settings lanes.pet 真源；缺省 true）。
      // runtime 的 late-bound driver 引用：takeInjection 要在 createDriverSession
      // 之前递进去（driver opts），而 busy/活动面来自之后的 driver——盒子解环。
      if (resolveLaneConfig(await readCompanionSettings(companionDirOf(workspaceRoot))).lanes.pet) {
        petCompanion = createCompanionRuntime({
          rootDir: workspaceRoot,
          tickMs: PET_COMPANION_TICK_MS,
          lane: "pet",
          // M-Sense —— 世界感官（IP 定位→Open-Meteo 实况；缓存/失败处理全在
          // fetcher 内部，永不 throw——网络失败只剩时序+社交感官）。
          senseFetcher: createWorldSenseFetcher(companionDirOf(workspaceRoot)),
          buildTuple: laneTuple("pet"),
          readSignals: (nowMs) =>
            readSignalInputs({
              nowMs,
              // Plan8.7 —— 陪伴面：本进程内用户最后一次跟小精灵说话的时刻；
              // 还没说过 → null（无从判距，不发信号——不臆造「沉默很久」）。
              lastUserTurnMs: petLastUserTurnMs(),
              missionFace: {
                listMissions: () => {
                  const m = session.missionBox.current?.snapshot();
                  if (m === undefined) return [];
                  const pending = m.tasks.filter((t) => t.status === "todo" || t.status === "doing");
                  const since = Date.parse(m.createdAt);
                  return [{
                    status: m.status,
                    oldestTodoSinceMs: pending.length > 0 && !Number.isNaN(since) ? since : null,
                  }];
                },
              },
              // pet 会话自身无 goal 面（v1 恒 null——主窗 goal 停摆观察留后续弧）。
              goalFace: { replay: () => null },
            }),
          readActivity: (nowMs) => {
            const interval = petActivityLastNowMs === undefined ? 0 : Math.max(0, nowMs - petActivityLastNowMs);
            petActivityLastNowMs = nowMs;
            // 活动 = PET run 在途且非 companion 自身轮（防自我充压——repl 的
            // companionTurnGate 排除面，此处以「注入在途未收口」近似）或用户
            // 活动冷却窗内（repl 同款两态近似）。
            const runActive = petDriverRef.current !== undefined
              && !petDriverRef.current.isIdle()
              && petPulsePending.directive === undefined;
            const recent = petActivityLastUserMs !== undefined
              && nowMs - petActivityLastUserMs < PET_COMPANION_ACTIVITY_COOLDOWN_MS;
            const activityMs = recent || runActive ? Math.min(interval, PET_COMPANION_ACTIVITY_COOLDOWN_MS) : 0;
            // Plan8.9 —— 没有安静时段：不活跃的那段时间就是它的休息时间（idle 段放电）。
            return { activityMs, idleMs: Math.max(0, interval - activityMs) };
          },
          isRunInFlight: () => petDriverRef.current !== undefined && !petDriverRef.current.isIdle(),
        });
        petCompanionPoll = setInterval(() => {
          void petCompanion!.tick().catch(() => { /* 定时器绝不因 IO 抖动变 unhandled */ });
        }, PET_COMPANION_TICK_MS);
        petCompanionPoll.unref?.();
      }
      petSession = await createDriverSession({
        ...(props as DriverSessionOptions),
        sessionId: PET_SESSION_ID,
        // 2026-12-04 车道归属（报障「主窗把小精灵的记忆拿过来了」）：
        // ① 长期记忆开精灵自己的库（守夜日记不再进主车道 boot 注入）；
        // ② M49 记忆面关闭（副车道同款纪律——memory.jsonl 是主车道工作
        //    知识，不该反向漏进精灵的脑子；精灵的记忆三件套在 extraTools）。
        memoryLane: "pet",
        memoryDisabled: true,
        resumeHistory: petHistory,
        sessionFresh: petHistory === undefined,
        ...(props.petModelOverride !== undefined || props.modelOverride !== undefined
          ? { modelOverride: props.petModelOverride ?? props.modelOverride }
          : {}),
        // —— 降配清单（进程级纠葛，逐条）——
        // 不带 extraTools：terminal 的 setTerminalHistorySink 是进程全局单例
        // （第二会话挂载会偷走主会话的终端审计流），lspToolsFor 与
        // extensions.tools 同理——车道不带任何**进程单例**工具。M-Sense 例外：
        // person_save 不是进程单例（独立 store 实例，绑定本工作区），人物记忆
        // 是陪伴的地基——宠物车道常驻。
        extraTools: [
          createPersonSaveTool(petCompanionEvents),
          // L91 —— 记忆回取：脑给指针与引用（L88），工具把话取全（只读）。
          createMemoryRecallTool(petCompanionEvents),
          // 末那识：self_save 的出处供应商——当日真实材料（念头 id + 日记日键）
          // 确定性生成，模型无权自报（反表演）。
          createSelfSaveTool(petCompanionEvents, async () => {
            try {
              const thoughts = await petCompanionEvents.thoughts.list();
              const journal = await petCompanionEvents.journal.list();
              return [
                ...thoughts.slice(-5).map((t) => `thought:${t.id}`),
                ...journal.slice(-3).map((j) => `journal:${j.dayUtc}`),
              ];
            } catch {
              return [];
            }
          }),
        ],
        // 不带 deferredTools：MCP 工具只喂主 driver（runUi 的 resolved 回调只
        // 调 session.driver.addTools；本对象里该键本就不进 DriverSessionOptions）。
        // 不带 hooks/fileChangeTargets/configSkillsPath 与各 hook 盒：hook 是会话
        // 级装配面，精灵车道不挂（诚实降配，后续弧按需补）。
        hooks: undefined,
        fileChangeTargets: undefined,
        configSkillsPath: undefined,
        hookRuntime: undefined,
        rewakeSink: undefined,
        promptIdBox: undefined,
        sessionIdBox: undefined,
        hookWarnSink: undefined,
        // 不带 schedules 守护：/schedule 与 /doctor 的 durable 面是主窗独占
        //（pet 的 cron 工具也走 inert refusal——见 cronDisabled）。
        schedule: undefined,
        // sidecar 共享实例跟车（ω99-270）：精灵车道恒 auto 放行后，逐动作审计
        // 走主车道同一 in-process 实例——check 无会话态（纯函数分类器），breaker
        // 进程级共享是诚实语义（高危连击熔断对两车道一起生效）。托付但有审计：
        // 226「auto 档真化」的契约在精灵车道同构成立，不因车道分叉而裸奔。
        sidecarFactory: props.sidecarFactory,
        // 不带 pluginCommands/pluginAgents/extensions：插件面随主车道。
        pluginCommands: undefined,
        pluginAgents: undefined,
        extensions: undefined,
        // read-state 表车道隔离：主车道共享表是测试缝，精灵车道读自己的。
        readState: undefined,
        // agentRootBox 不传递：精灵车道锚 boot 工作区（主车道 agentRootSwitch
        // 不牵动精灵——引擎缺省即私有盒钉 workspaceRoot）。
        agentRootBox: undefined,
        // 主窗 boot 提示不重复进精灵车道。
        bootNotices: undefined,
        trustSuppressed: undefined,
        webDoctor: undefined,
        // 精灵车道的启动提示走 stderr（操作员道，不混主窗 banner）。
        startupNotice: (line: string) => {
          process.stderr.write(`${line}\n`);
        },
        // mode 恒 auto（ω99-270: #1 热修，用户令 09-10）：「我都用小精灵了，还找我
        // 要权限……比我自己去完成任务更费劲」——唤起小精灵=托付行为本身，精灵
        // 车道就是托付车道，不再随主窗缺省档钳到 workspace/ask（235 时代的「精
        // 灵车道未获托付」设定作废：托付在入口处已给，不在档位里再要一次）。
        // 安全边界不变：layers 1-4 运营 deny 规则照管、4.65 凭据闸 mode 免疫
        // （读真实凭据仍问）、bypass 免疫安全检查照跑——托付不等于敞开凭据。
        defaultPermissionMode: "auto",
        // 精灵车道自有的 no-op 租约盒 + inert cron + 无自动命名（显示层固定
        // 「小精灵」，pet.jsonl 不写 session_name 条目）——三者的根因注释见
        // DriverSessionOptions 对应 prop 与 acquirePetLaneLock。
        sessionLeases: PET_LANE_LEASE_BOX,
        cronDisabled: true,
        autoTitle: false,
        // ω99-248: #13 — pet 权限不入持久面：精灵车道的 ask 由本进程的车道卡
        // 即答，pet.jsonl 不落 permission_ask 证据（车道隔离；恢复协调器本就
        // 排除 pet——持久面也不写，纪律两侧都成立）。
        persistPermissionAsks: false,
        // 2026-12-03 §2.3：pet 车道专属——展示一句一泡、上下文合成一条。
        // 只挂本车道构造点（主车道构造点不传 = 直通，字节零变化）；core 仅在
        // buildModelInput 缝应用，pet.jsonl 落盘的仍是逐条原文。
        messagesProjection: mergeConsecutiveAssistantText,
        // Plan8 T2 — companion 注入 + 收口（agent-driver Plan3 T6 预留 seam 的
        // 首个引擎侧调用方）：o.companion.takeInjection 在 driver 的空闲 seam
        // drain 起轮（💓 通知 + startRun）——beats 经既有
        // 链进 pet 会话，缓存法则继承；onRunComplete 是 run settled 回调面，
        // pet 收口在此挂。归因包装：drain 出的 directive 暂存进 petPulsePending，
        // settle 时认作 companion 轮（settlePetCompanionTurn）。
        ...(petCompanion !== undefined
          ? {
              companion: {
                takeInjection: () => {
                  const directive = petCompanion!.takeInjection();
                  if (directive !== undefined) petPulsePending.directive = directive;
                  return directive;
                },
              },
              onRunComplete: (messages: readonly AgentMessage[]) => {
                // Plan8 遗留（公共 seam 无 try/catch）：收口产物失败绝不弄断
                // 轮持久化/后续 settle 读者——两侧各自兜底。
                try {
                  settlePetCompanionTurn(messages);
                } catch {
                  /* silent 产物——失败绝不弄断轮 */
                }
                try {
                  inheritedPetOnRunComplete?.(messages);
                } catch {
                  /* 宿主回调同款纪律 */
                }
              },
            }
          : {}),
      });
      // M85-pet §3: 车道轮换编排——归档（rename + session_name）+ Task1 重置面。
      // 归档行 id≠"pet" → server 的 lane 派生标记自动失效（普通行，主窗可恢复）。
      // 顺序即 brief 原文：先 rename 原子迁史、再补归档名、最后 resetSessionKeepId
      // （interrupt+清史+回钉 id；rename 后 pet.jsonl 不存在 = fresh 语义，下一问
      // 懒物化回归——211 纪律）。零轮次 → 无史可归，仍 reset（点新会话=明确停跑
      // 清态的意图）后返回 null。
      const petDrv = petSession.driver;
      // Plan8 T2 — pet driver 的活动钟 + busy 面（131 式轻包裹：submit/权限
      // 应答/澄清应答/续跑刷时刻；companion 自身的 seam 起轮不走这些面——天然
      // 不算活动）。typeof 守卫：未来 driver 面变化时静默降级，不炸。
      petDriverRef.current = petDrv;
      for (const key of ["submit", "answerPermission", "answerAskUser", "continueSession"] as const) {
        const orig = (petDrv as unknown as Record<string, unknown>)[key];
        if (typeof orig !== "function") continue;
        (petDrv as unknown as Record<string, unknown>)[key] = (...args: unknown[]) => {
          petActivityLastUserMs = Date.now();
          // M-Sense 社交感官锚：用户开口了——落 user-chat 行（5 分钟幂等桶；
          // fire-and-forget：社交记忆是感知面，不许弄断用户动作）。
          void petCompanionEvents.events.append({
            sourceId: `user-chat-${Math.floor(Date.now() / USER_CHAT_BUCKET_MS)}`,
            kind: USER_CHAT_EVENT_KIND,
            payload: { lane: "pet" },
            atMs: Date.now(),
          }).catch(() => {});
          return (orig as (...a: unknown[]) => unknown).apply(petDrv, args);
        };
      }
      const petCompanionLive = petCompanion; // 闭包收窄锚（undefined 检查后稳态）
      petPort = Object.assign(petDrv, {
        // M-Fly — 脑状态面板：pet 车道 companion runtime 的只读快照直通。
        ...(petCompanionLive !== undefined
          ? { companionSnapshot: () => petCompanionLive.snapshot() }
          : {}),
        async newPetSession(): Promise<string | null> {
          if (petDrv.getHistory().length === 0) {
            petDrv.resetSessionKeepId();
            return null; // 空会话边界
          }
          const now = new Date();
          const archived = `pet-${formatPetStamp(now)}`;
          await rename(
            join(workspaceRoot, ".wudao", "sessions", `${PET_SESSION_ID}.jsonl`),
            join(workspaceRoot, ".wudao", "sessions", `${archived}.jsonl`),
          );
          await petStore.appendEntry(archived, {
            type: "session_name",
            name: `精灵 · ${formatPetTitle(now)}`,
            source: "derived",
          });
          petDrv.resetSessionKeepId();
          return archived;
        },
      });
    }
  }

  const staticDir = props.staticDir !== undefined ? props.staticDir : await probeStaticDir();
  // ω99-242: #7 — the crash-recovery coordinator (重启不丢托付): boot 时观察-分类-
  // 认领-限流地续跑被中断的托付会话；journal 是 <root>/.wudao/recovery.jsonl
  // （append-only 单文件，绝不进各 session JSONL）。无 journal 且无 active
  // mission 的老工作区零行为零 IO（fold 空 + bootCandidates 空）。恢复 admission
  // = resume + verify-first submit，全程正常权限管线（§二.8 零旁路）。
  const recovery = createRecoveryCoordinator({
    journalPath: join(workspaceRoot, ".wudao", "recovery.jsonl"),
    port: createRecoveryPort({ driver, workspaceRoot }),
  });
  // M63 §B: the settings/credentials ops ride the same driver port (same
  // first-frame auth as every op); the setMode mode list is the 0.3.14
  // four-tier set (workspace/ask/auto/plan — the retired read-only and the
  // 0.3.11 default/acceptEdits pair are gone).
  // ω99-235: the pet lane's driver rides the same server as an OPTIONAL
  // narrow port (absent → the pet ops answer "unsupported" and state frames
  // carry no `pet` field — the settings-ops precedent).
  // 0.4.0 集成缝：车道管理器+工厂——web 发 resume {id, sid} 到未挂 sid 时
  // 自动开副车道（LaneManager.open 降配 preset 装配），打通多 driver 并发。
  const laneManager = createLaneManager({ main: session, base: props as DriverSessionOptions });
  // PB-2 — 探针遥测车道：audit 的 boot notice 归 announce 块统一排（此处静默
  // 装配）；bus 无论 audit 与否都挂上（读面 op 恒可用）。
  const probeAuditPath = await setupProbeAudit({ workspaceRoot, out: () => {} });
  const server = await createUiServer({
    driver: askLane.mount(withSettingsOps(driver, { workspaceRoot, startUiSession }), driver),
    ...(petPort !== undefined ? { petDriver: petPort } : {}),
    recovery,
    // doc-138: fire-and-forget append (a history write never breaks a
    // submit) + the project read the web seeds its up-arrow history from.
    promptHistory: {
      append: (text) => void appendPromptHistory(text, workspaceRoot).catch(() => {}),
      load: () => loadPromptHistory(workspaceRoot),
    },
    port: props.port,
    staticDir,
    modes: ["workspace", "ask", "auto", "plan"],
    laneFactory: (sessionId) => laneManager.open(sessionId),
    probeBus: getDefaultProbeBus(),
  });
  // 2026-12-03 §3 — 说话帧推送面接上：settle 收口闭包经外提的 let 读到这里
  // （唯一 createUiServer 调用点——本函数只起一个 server，pet 车道与主车道
  // 同进程同连接，无第二处可接）。
  pushPetSpoke = server.pushPetSpoke;

  if (props.announce !== false) {
    process.stdout.write(
      `wudao ui v${VERSION} · ${modelLabel(config)} · session ${driver.getSessionId().slice(0, 8)} · ${workspaceRoot}\n` +
        `open: ${server.url}\n` +
        `(loopback only · token 过线：WS 逃生阀走 URL fragment，默认 HTTP+SSE 传输走 ?t= query——spec A0 裁决 4)\n` +
        `Ctrl+C to stop\n`,
    );
    if (probeAuditPath !== undefined) {
      process.stdout.write(`探针审计已开启 → ${probeAuditPath}\n`);
    }
    if (props.openBrowser !== false) openOnMacOS(server.url);
  }

  return {
    driver,
    server,
    registry,
    schedules,
    ...(petPort !== undefined ? { petDriver: petPort } : {}),
    ...(petCompanion !== undefined ? { petCompanion } : {}),
    close: async () => {
      // ω99-242 invariant 3 — the graceful-shutdown checkpoint MUST land
      // before the engine dies: stop() freezes the in-flight session's
      // recovery intent (journal append only), so the close/abort below can
      // never erase it. Bounded and idempotent.
      await recovery.stop();
      // Plan8 T2 — the pet lane's companion heart stops with the host（定时器
      // 停跳 + runtime 停 tick；收口的 fire-and-forget 落盘是 best-effort）。
      if (petCompanionPoll !== undefined) clearInterval(petCompanionPoll);
      petCompanion?.stop();
      // M43-B review: SIGINT must exit even with a run in flight — abort the
      // driver's fetch/tool race first (its pending request would otherwise
      // hold the event loop open past the server close).
      await session.close();
      // ω99-235: the pet lane goes down with the host (the raw lane lock's
      // release posture: no unlink — the dead-pid steal owns recovery).
      await petSession?.close();
      await server.close();
      // M61 §4: stop the daemon's tick with the host.
      schedules.stop();
    },
  };
}

/** The CLI entry: serve until SIGINT (the http listener keeps the process alive). */
export async function runUi(props: RunUiProps): Promise<void> {
  const session = await startUiSession(props);
  // 夜移 018: the deferred MCP load lands once the server is already
  // listening — the desktop's time-to-UI never pays the handshake sum.
  if (props.deferredTools !== undefined) {
    void props.deferredTools.then(
      (tools) => { if (tools.length > 0) session.driver.addTools(tools); },
      () => { /* loadMcpToolsFor warns per-server; boot stays up */ },
    );
  }
  await new Promise<void>((resolve) => {
    const stop = (): void => {
      process.stdout.write("⏹ wudao ui stopped\n");
      resolve();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
  await session.close();
}
