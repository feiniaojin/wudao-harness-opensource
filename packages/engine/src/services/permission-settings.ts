// Permission settings tiers — module-level segment extracted from
// permission.ts (ω99 file-size discipline arc A): the `permissions` node of
// .wudao/settings.json (parse / union / per-tier load) and the
// hot-reloading settings watcher. File IO only — no decision logic.
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { ConfigChangePosition } from "@wudao-org/core";
import { loadLayeredSettings, globalSettingsPath, type SettingsTierReadFailure } from "./settings-layer.js";

/** The `permissions` node of .wudao/settings.json (M33 §1). ω99-27 T2 adds
 *  the fourth list, sidecarExempt: operator rules exempting a call from the
 *  auto-mode sidecar classifier (same selector grammar as allow; consumed
 *  by the sidecar layer ONLY — the static decision never consults it). */
export interface PermissionSettings {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
  readonly ask: readonly string[];
  readonly sidecarExempt: readonly string[];
}

export const EMPTY_PERMISSION_SETTINGS: PermissionSettings = { allow: [], deny: [], ask: [], sidecarExempt: [] };

// ---------------------------------------------------------------------------
// 调研 139 A2（hermes #166271 同形修复）——deny/settings 读取 fail-closed
// ---------------------------------------------------------------------------

/** 权限面的降级信号：一个「可能声明过 deny 规则」的 settings 层读不出/
 *  解析坏。丢失的 deny 名单绝不能读成空名单（hermes：a lost list must
 *  not read as an empty one）——decideRichPermission 层 2.7 据此把非只读
 *  调用一律送 ask。修复文件后经 watcher 热重载自动恢复（不粘死）。 */
export interface PermissionSettingsDegradation {
  readonly tier: "global" | "project" | "local";
  readonly path: string;
  /** 可修复指引：指明哪个文件坏了、为什么降级、怎么恢复。 */
  readonly message: string;
}

function degradationMessage(f: SettingsTierReadFailure): string {
  const why = f.kind === "unreadable"
    ? "文件在场但读不出"
    : f.kind === "malformed-json"
      ? "不是合法的 JSON"
      : "顶层应为对象";
  return `⚠️ ${f.path} ${why}——该层 settings 已忽略，其中可能声明的 deny/ask 规则无法确认（修复该文件后自动恢复）`;
}

/** 权限闸门消费的 settings 面：四张规则名单 + 可选降级信号。
 *  `degraded` 仅在非空时出现（干净输入的 JSON 序列化逐字节不变）；
 *  非空 ⇒ 可能声明过的 deny 规则读不出来，权限判定 fail-closed。 */
export interface GatePermissionSettings extends PermissionSettings {
  readonly degraded?: readonly PermissionSettingsDegradation[];
}

/** 139 A2 — ask 提示行的降级指引（degraded 非空时给出坏文件路径；干净
 *  输入 undefined，ask 提示字节不变）。 */
export function degradedSettingsWarning(settings: GatePermissionSettings): string | undefined {
  if (settings.degraded === undefined || settings.degraded.length === 0) return undefined;
  const paths = settings.degraded.map((d) => d.path).join("、");
  return `⚠️ ${paths} 读取失败——deny 规则可能丢失，本次调用需人工确认（修复该文件后自动恢复）`;
}

export type PermissionWarn = (message: string) => void;

/** Tolerant parse of the `permissions` value: non-object → empty + warning;
 *  a non-string[] list → that list empty + warning, the others kept.
 *  `origin` labels the warnings (which tier's file is at fault). */
export function parsePermissionSettings(value: unknown, warn?: PermissionWarn, origin = ".wudao/settings.json"): PermissionSettings {
  if (value === undefined || value === null) return EMPTY_PERMISSION_SETTINGS;
  if (typeof value !== "object" || Array.isArray(value)) {
    warn?.(`⚠️ ${origin}: "permissions" must be an object {allow,deny,ask}; ignored`);
    return EMPTY_PERMISSION_SETTINGS;
  }
  const rec = value as Record<string, unknown>;
  const list = (key: "allow" | "deny" | "ask" | "sidecarExempt"): string[] => {
    const v = rec[key];
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) {
      warn?.(`⚠️ ${origin}: permissions.${key} must be a string[]; ignored`);
      return [];
    }
    return v as string[];
  };
  return { allow: list("allow"), deny: list("deny"), ask: list("ask"), sidecarExempt: list("sidecarExempt") };
}

/** Union with global-first order and exact-string dedup — the same list the
 *  generic settings merge produced for permission arrays, kept as the one
 *  rule for the permission key so a type-confused node in ONE tier can never
 *  erase the other tier's guards (M57 fix). */
export function unionPermissionTiers(global: PermissionSettings, project: PermissionSettings): PermissionSettings {
  const cat = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];
  return {
    allow: cat(global.allow, project.allow),
    deny: cat(global.deny, project.deny),
    ask: cat(global.ask, project.ask),
    sidecarExempt: cat(global.sidecarExempt, project.sidecarExempt),
  };
}

/** Both tiers' permission rules, parsed SEPARATELY (fix-round M57): the gate
 *  consumes `effective` (the union); `/permissions` mutations consume
 *  `project` so a write never copies the global tier into the project file. */
export interface PermissionTiers {
  readonly global: PermissionSettings;
  readonly project: PermissionSettings;
  /** What the gate sees: union, global first, deduped. */
  readonly effective: PermissionSettings;
  /** The resolved global home (for notices naming the rule's home file). */
  readonly globalHome: string;
  /** 调研 139 A2：mayDeclareDeny 的读失败（不含纯展示性坏文件）。非空 ⇒
   *  权限判定 fail-closed（deny 面按「可能有规则」处理）。 */
  readonly degraded: readonly PermissionSettingsDegradation[];
}

export async function loadPermissionTiers(
  workspaceRoot: string,
  warn?: PermissionWarn,
  opts: { readonly suppressUntrustedProject?: boolean } = {},
): Promise<PermissionTiers> {
  const layered = await loadLayeredSettings(workspaceRoot, warn ?? (() => {}), undefined, { suppressUntrustedProject: opts.suppressUntrustedProject });
  const global = parsePermissionSettings(layered.global["permissions"], warn, join(layered.globalHome, "settings.json"));
  const project = parsePermissionSettings(layered.project["permissions"], warn, join(workspaceRoot, ".wudao", "settings.json"));
  const degraded = layered.degradedTiers.filter((f) => f.mayDeclareDeny).map((f) => ({ tier: f.tier, path: f.path, message: degradationMessage(f) }));
  return { global, project, effective: unionPermissionTiers(global, project), globalHome: layered.globalHome, degraded };
}

/** Read the permissions rules the GATE consumes: the per-tier union of the
 *  global (~/.wudao) and project (.wudao) settings — allow/deny/ask
 *  concatenated global-first, deduped. Each tier is parsed on its own, so a
 *  malformed or type-confused node in one tier drops only THAT tier with a
 *  warning naming it. Missing tiers → empty rules (never fatal).
 *  调研 139 A2：一个「可能声明过 deny」的层读不出/解析坏时，规则名单
 *  仍按空处理（旧行为），但 `degraded` 信号随行——decideRichPermission
 *  据此 fail-closed，绝不静默放行。 */
export async function loadPermissionSettings(
  workspaceRoot: string,
  warn?: PermissionWarn,
  opts: { readonly suppressUntrustedProject?: boolean } = {},
): Promise<GatePermissionSettings> {
  const tiers = await loadPermissionTiers(workspaceRoot, warn, opts);
  return tiers.degraded.length === 0 ? tiers.effective : { ...tiers.effective, degraded: tiers.degraded };
}

/** Hot-reloading settings reader (M33 §1: "变更即时生效并打印回执").
 *  get() re-stats the file at most once per `revalidateMs` (default 1s —
 *  "immediate" for a human editing the file, while keeping the permission
 *  gate's hot path free of filesystem waits); within the window the cached
 *  rules return synchronously-ish (one microtask). A detected change re-parses
 *  and — when the rules actually differ from the previous cached value —
 *  prints a one-line receipt through `notify`. The FIRST load is silent
 *  (startup is not a reload). 调研 139 A2：降级信号随规则同行（degraded
 *  出现/恢复各有一条指路回执；stat 键驱动，文件修复即自动恢复）。 */
export interface PermissionSettingsWatcher {
  get(): Promise<GatePermissionSettings>;
}

export function createPermissionSettingsWatcher(
  workspaceRoot: string,
  notify?: (line: string) => void,
  opts?: {
    readonly revalidateMs?: number;
    /** M63-B: the ConfigChange consult — called with the positions whose
     *  files changed BEFORE the reload applies. Returning false VETOES the
     *  swap: the previously accepted rules stay cached (a blocking
     *  onConfigChange hook freezes the permission policy). */
    readonly configChange?: (positions: readonly ConfigChangePosition[]) => Promise<boolean>;
    /** P1-5 (96 队列): the workspace trust gate as a LIVE getter (trust.ts's
     *  effectiveSuppressed). True ⇒ the project+local tiers' allow/ask rules
     *  drop on every reload (deny always merges). The getter's CURRENT value
     *  joins the cache key, so a mid-session /trust accept|revoke re-loads
     *  without a settings-file touch. Absent = no gate (byte-stable default). */
    readonly trustSuppressed?: () => boolean;
    /** P1-7 (96 队列): the OPERATION root as a live getter — workspace-tier
     *  rules interpret by the root the agent currently works in (hard
     *  constraint 5: after a /worktree switch the worktree's settings.json
     *  is the project tier). The root string joins the cache key, so a
     *  switch re-loads without a file touch. Absent = the fixed boot root
     *  (byte-stable default — every existing caller). */
    readonly root?: () => string;
  },
): PermissionSettingsWatcher {
  const revalidateMs = opts?.revalidateMs ?? 1000;
  let cacheKey: string | null = null;
  let cached: GatePermissionSettings = EMPTY_PERMISSION_SETTINGS;
  let loaded = false;
  let lastStatAt = 0;
  // 139 A2：上次降级面（路径集合）——出现/恢复的回执据此只在状态翻转时发。
  let prevDegradedKey = "";
  // M57 §1: BOTH tiers' files stat into the cache key — a hot edit of either
  // the global or the project settings re-parses the union. M63-B: the LOCAL
  // tier joins the key (it feeds the same effective union), and each part
  // carries its ConfigChange position so the consult can name what changed.
  // P1-7: with a live root getter the project+local files re-derive from the
  // OPERATION root on every get() (the user tier stays global-home fixed).
  const filesAt = (): readonly { readonly position: ConfigChangePosition; readonly file: string }[] => {
    const root = opts?.root !== undefined ? opts.root() : workspaceRoot;
    return [
      { position: "user", file: globalSettingsPath() },
      { position: "project", file: join(root, ".wudao", "settings.json") },
      { position: "local", file: join(root, ".wudao", "settings.local.json") },
    ];
  };
  const positionChanged = (position: ConfigChangePosition, part: string): boolean => {
    if (cacheKey === null) return false;
    const prev = cacheKey.split("|").find((k) => k.startsWith(`${position}:`));
    return prev !== undefined && prev !== part;
  };
  return {
    async get(): Promise<PermissionSettings> {
      if (loaded && Date.now() - lastStatAt < revalidateMs) return cached;
      lastStatAt = Date.now();
      // P1-7: the live operation root (boot root when no getter).
      const liveRoot = opts?.root !== undefined ? opts.root() : workspaceRoot;
      const parts: string[] = [`root:${liveRoot}`];
      const changedPositions: ConfigChangePosition[] = [];
      for (const { position, file } of filesAt()) {
        let part: string;
        try {
          const st = await stat(file);
          part = `${position}:${st.mtimeMs}:${st.size}`;
        } catch {
          part = `${position}:missing`;
        }
        if (positionChanged(position, part)) changedPositions.push(position);
        parts.push(part);
      }
      const key = [...parts, `trust:${opts?.trustSuppressed?.() ?? false}`].join("|");
      if (loaded && key === cacheKey) return cached;
      const wasLoaded = loaded;
      // M63-B: the ConfigChange gate — consult BEFORE swapping. A veto keeps
      // the previously accepted RULES but pins the key to the OBSERVED state
      // (R1 fix): otherwise every revalidation window re-detects the same
      // change, re-runs the consult commands, and re-emits the BLOCKED notice
      // forever. Pinning means repetition happens only on an ACTUAL further
      // rewrite (a new key), which re-proposes.
      if (wasLoaded && changedPositions.length > 0 && opts?.configChange !== undefined) {
        const allowed = await opts.configChange(changedPositions);
        if (!allowed) {
          notify?.(`⚙️ ${changedPositions.join(", ")} 的配置变更被 configChange 钩子拦截——保持原有权限规则`); // ω99-166f-iii: #17-孪生（config-change.test:61 钉读此处；随 driver #17 演进）
          cacheKey = key;
          return cached;
        }
      }
      cacheKey = key;
      const warns: string[] = [];
      // P1-5: the trust gate rides the reload (live getter — see opts).
      const suppressed = opts?.trustSuppressed?.() === true;
      const next = await loadPermissionSettings(liveRoot, (m) => warns.push(m), { suppressUntrustedProject: suppressed || undefined });
      const prev = cached;
      cached = next;
      loaded = true;
      for (const w of warns) notify?.(w);
      // 139 A2：降级出现/恢复的指路回执（只在状态翻转时发；首载静默沿
      // 旧律——启动不是 reload）。
      const degradedKey = (next.degraded ?? []).map((d) => d.path).join("|");
      if (wasLoaded && degradedKey !== prevDegradedKey) {
        for (const d of next.degraded ?? []) notify?.(d.message);
        if (degradedKey === "") notify?.("⚙️ settings 读取已恢复——deny/ask 规则重新生效");
      }
      prevDegradedKey = degradedKey;
      if (wasLoaded && JSON.stringify(next) !== JSON.stringify(prev)) {
        notify?.(
          `⚙️ permissions reloaded — allow ${next.allow.length} · deny ${next.deny.length} · ask ${next.ask.length} · sidecarExempt ${next.sidecarExempt.length} (global + project settings)`,
        );
      }
      return cached;
    },
  };

}
