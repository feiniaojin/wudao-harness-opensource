// P1-5 (96 队列) — the WORKSPACE TRUST GATE's decision store + status math.
// pi core/trust-manager lineage, adapted to wudao's surfaces:
//   • decisions live in the USER global tier (`~/.wudao/trust.json`, keyed by
//     the CANONICAL workspace path — realpath so a symlinked clone can never
//     dodge its own record);
//   • lookup is NEAREST-ANCESTOR: accepting `/repo` covers `/repo/sub` (a
//     deeper entry shadows a shallower one);
//   • `hasTrustRequiringProjectResources` detects the project-carried
//     surfaces the gate suppresses (settings files, the three project skill
//     roots, project plugins). The USER global tiers (~/.wudao, ~/.claude)
//     NEVER count — the user's own machine is not repo-carried content;
//   • fail-closed: no decision + resources present ⇒ suppressed. A first
//     entry into a new repo costs one `/trust accept`; a clone can never
//     inject itself.
//
// 调研 143 #1（Reasonix e6b520c39 lineage）— 信任资源摘要钉扎：accept 不再是
// 「路径 → bool」一次性决定。accept 时对检测到的被信任资源（settings/mcp 文件
// + skills/plugins 目录树）计算 sha256 清单钉扎（目录 = 相对路径排序 + 每文件
// sha256 的复合哈希），连同 accept 时间落本存储；此后每次 trustGateStatus
// （启动装配、rescan、权限 watcher 的活体 getter 都汇到它）复验——失配 ⇒ 信任
// 失效回 fail-closed + 指引「被信任的资源已变更，重新 /trust」。正常变更流程
// 即设计意图：用户改了 hook 脚本 → 失配 → 重新 trust（新摘要钉扎）。
// 性能纪律：复验先走 mtime/size 预检（stat 清单与钉扎记录比对——不变不哈希，
// 零哈希）；疑点才全量复算（只哈希 stat 漂移/新增的文件）；digest 不含
// mtime/size——纯 touch 不失效。Reasonix 同款：读不出的文件 ≠ 被批准的自己
// （unreadable 哨兵摘要，双侧一致才通过）。
//
// The gate's four drop points live elsewhere (this module only DECIDES):
//   skills.ts (project roots) · plugins.ts (project scope) ·
//   settings-layer.ts (project+local permissions.allow/ask + hooks nodes) —
// each takes the suppression as an EXPLICIT caller-passed param (default =
// no gate, byte-stable for every existing caller/test). The one production
// assembly that computes the status is extension-state.buildExtensionState
// (+ index.ts's permission-gate wiring).
//
// Never crashes a boot: a missing/corrupt store reads as {} (warn once on
// corrupt) — which is exactly the no-decision, fail-closed posture.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { resolveGlobalHome } from "./settings-layer.js";

/** `~/.wudao/trust.json` (WUDAO_GLOBAL_HOME-sandboxed like every global-tier
 *  file — tests isolate it without touching the operator's real store). */
export function trustStorePath(env: NodeJS.ProcessEnv = process.env): string {
  return join(resolveGlobalHome(env), "trust.json");
}

/** The canonical spelling of a workspace path: realpath when it resolves
 *  (symlinks, macOS /var vs /private/var, worktrees), the resolved input
 *  when it does not (a deleted/phantom root must still compare/serialize,
 *  never throw). Same semantics as plugins.normalizeWorkspaceRoot — kept
 *  local because plugins.ts imports THIS module for its gate param, and an
 *  import back would close a cycle. */
export function canonicalizeWorkspacePath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

// ---------------------------------------------------------------------------
// Trust-requiring project resources（检测面：文件 + 目录树，一张表）
// ---------------------------------------------------------------------------

/** One trust-requiring project-carried surface. `rel` is workspace-relative
 *  POSIX (stable across platforms + the pin's manifest key); `label` is the
 *  display string /trust and boot notices have always shown. */
interface TrustResourceSpec {
  readonly rel: string;
  readonly kind: "file" | "dir";
  readonly label: string;
}

/** 安全审计 2026-11 C4（HIGH）：项目层 MCP 配置（CC 兼容 .mcp.json 与
 *  .wudao/mcp.json）的 stdio `command` 是任意本地命令，克隆即启动——与
 *  settings/hooks/skills/plugins 同为 trust 触发资源。 */
const TRUST_RESOURCE_SPECS: readonly TrustResourceSpec[] = [
  { rel: ".wudao/settings.json", kind: "file", label: "project settings (.wudao/settings.json)" },
  { rel: ".wudao/settings.local.json", kind: "file", label: "project settings (.wudao/settings.local.json)" },
  { rel: ".mcp.json", kind: "file", label: "project MCP config (.mcp.json)" },
  { rel: ".wudao/mcp.json", kind: "file", label: "project MCP config (.wudao/mcp.json)" },
  { rel: ".agents/skills", kind: "dir", label: "project skills (.agents/skills)" },
  { rel: ".wudao/skills", kind: "dir", label: "project skills (.wudao/skills)" },
  { rel: ".claude/skills", kind: "dir", label: "project skills (.claude/skills)" },
  { rel: ".wudao/plugins", kind: "dir", label: "project plugins (.wudao/plugins)" },
];

const specAbs = (workspaceRoot: string, rel: string): string => join(workspaceRoot, ...rel.split("/"));

/** The project-carried surfaces the gate suppresses, as display labels —
 *  derived from TRUST_RESOURCE_SPECS (the pin's walk uses the same table, so
 *  what a person is shown to approve is exactly what gets pinned). File
 *  specs count on EXISTENCE (any node at the path — the fail-closed posture
 *  the family pins); dir specs need a real directory. */
export function detectTrustRequiringProjectResources(workspaceRoot: string): readonly string[] {
  const found: string[] = [];
  for (const spec of TRUST_RESOURCE_SPECS) {
    if (spec.kind === "file") {
      if (existsSync(specAbs(workspaceRoot, spec.rel))) found.push(spec.label);
    } else {
      try {
        if (statSync(specAbs(workspaceRoot, spec.rel)).isDirectory()) found.push(spec.label);
      } catch {
        /* absent — not a resource */
      }
    }
  }
  return found;
}

/** True when ANY trust-requiring project resource exists. */
export function hasTrustRequiringProjectResources(workspaceRoot: string): boolean {
  return detectTrustRequiringProjectResources(workspaceRoot).length > 0;
}

// ---------------------------------------------------------------------------
// 摘要钉扎（调研 143 #1）：walk + 复合哈希 + 复验
// ---------------------------------------------------------------------------

/** The hash seam — injectable so tests COUNT calls (the zero-hash discipline:
 *  an unchanged file must never be hashed on re-verify). */
export type TrustHashFileFn = (absPath: string) => string;

/** Reasonix parity: "a file that can no longer be read hashes differently
 *  from its approved self" — the sentinel is a non-hex string, so an
 *  unreadable-at-accept file only ever verifies while it stays unreadable. */
const UNREADABLE_HASH = "\0unreadable";

const defaultHashFile: TrustHashFileFn = (absPath) => {
  try {
    return createHash("sha256").update(readFileSync(absPath)).digest("hex");
  } catch {
    return UNREADABLE_HASH;
  }
};

/** One pinned file: workspace-relative POSIX path + content sha256 + the stat
 *  snapshot the fast path compares. mtime/size NEVER enter the digest — a
 *  mere touch must not invalidate (the drift case re-hashes and matches). */
export interface TrustPinFile {
  readonly path: string;
  readonly sha256: string;
  readonly mtimeMs: number;
  readonly size: number;
}

/** The accept-time pin: when it was taken + the composite manifest digest +
 *  the per-file records the fast path stats against. */
export interface TrustPin {
  readonly pinnedAt: string;
  readonly digest: string;
  readonly files: readonly TrustPinFile[];
}

interface StattedResourceFile {
  readonly abs: string;
  readonly rel: string;
  readonly mtimeMs: number;
  readonly size: number;
}

/** Walk the EXISTING trust-requiring resources, stat only (no hashing):
 *  files contribute themselves; dir specs contribute every regular file
 *  under them (recursive, sorted by relative path). Symlinked dirs are
 *  followed once — a canonical-dir seen-set kills cycles. */
function walkResourceFiles(workspaceRoot: string): StattedResourceFile[] {
  const out: StattedResourceFile[] = [];
  const seenDirs = new Set<string>();
  const walkDir = (absDir: string, relPrefix: string): void => {
    const canonical = canonicalizeWorkspacePath(absDir);
    if (seenDirs.has(canonical)) return;
    seenDirs.add(canonical);
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      return; // vanished between detect and walk — nothing to pin from it
    }
    for (const entry of entries) {
      const abs = join(absDir, entry.name);
      const rel = relPrefix === "" ? entry.name : `${relPrefix}/${entry.name}`;
      let st;
      try {
        st = statSync(abs); // follows symlinks — a swapped-in link target is content
      } catch {
        continue;
      }
      if (st.isFile()) out.push({ abs, rel, mtimeMs: st.mtimeMs, size: st.size });
      else if (st.isDirectory()) walkDir(abs, rel);
      // fifos/sockets/etc are not loadable surface — skipped
    }
  };
  for (const spec of TRUST_RESOURCE_SPECS) {
    const abs = specAbs(workspaceRoot, spec.rel);
    let st;
    try {
      st = statSync(abs);
    } catch {
      continue;
    }
    if (st.isDirectory() !== (spec.kind === "dir")) continue;
    if (spec.kind === "file") out.push({ abs, rel: spec.rel, mtimeMs: st.mtimeMs, size: st.size });
    else walkDir(abs, spec.rel);
  }
  out.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return out;
}

/** The composite manifest digest: sorted (rel, sha256) pairs folded into one
 *  sha256. A changed file, a new file, a removed file — each moves it. */
function manifestDigest(files: readonly { readonly rel: string; readonly sha256: string }[]): string {
  const h = createHash("sha256");
  for (const f of files) {
    h.update(f.rel);
    h.update("\0");
    h.update(f.sha256);
    h.update("\n");
  }
  return h.digest("hex");
}

/** Compute the accept-time pin over the workspace's CURRENT detected
 *  resources (full hash — accept is a user command, the cost is paid once). */
export function computeTrustPin(workspaceRoot: string, opts: { now?: Date; hashFile?: TrustHashFileFn } = {}): TrustPin {
  const hashFile = opts.hashFile ?? defaultHashFile;
  const files = walkResourceFiles(workspaceRoot).map(
    (f): TrustPinFile => ({ path: f.rel, sha256: hashFile(f.abs), mtimeMs: f.mtimeMs, size: f.size }),
  );
  return {
    pinnedAt: (opts.now ?? new Date()).toISOString(),
    digest: manifestDigest(files.map((f) => ({ rel: f.path, sha256: f.sha256 }))),
    files,
  };
}

/** One pin re-verification. `mode` names the path taken:
 *   stat      — mtime/size pre-check hit every file (ZERO hashing);
 *   digest    — stat drifted, changed/new files re-hashed, content matched;
 *   backfill  — legacy boolean accept pinned on first evaluation;
 *   no-pin    — nothing to verify (no accept / explicit distrust). */
export type TrustPinVerify =
  | { readonly ok: true; readonly mode: "stat" | "digest" | "backfill" | "no-pin" }
  | {
      readonly ok: false;
      readonly mode: "digest";
      readonly changed: readonly string[];
      readonly added: readonly string[];
      readonly removed: readonly string[];
    };

/** Re-verify a pinned accept against the workspace as it stands NOW.
 *  Fast path: stat-walk only — every current file must match a pinned record
 *  (same rel, size, mtimeMs) for zero hashing. Any drift (changed stat, new
 *  file, missing file) re-hashes ONLY the drifted/new files (stat-stable
 *  files reuse their pinned sha) and re-folds the manifest for the digest
 *  compare. Known trade of the mtime/size doctrine (accepted by design): a
 *  forged stat (same mtime+size, swapped bytes) rides the fast path. */
export function verifyTrustPin(workspaceRoot: string, pin: TrustPin, opts: { hashFile?: TrustHashFileFn } = {}): TrustPinVerify {
  const hashFile = opts.hashFile ?? defaultHashFile;
  const pinnedByRel = new Map(pin.files.map((f) => [f.path, f] as const));
  const current = walkResourceFiles(workspaceRoot);
  const statStable =
    current.length === pin.files.length &&
    current.every((f) => {
      const pinned = pinnedByRel.get(f.rel);
      return pinned !== undefined && pinned.mtimeMs === f.mtimeMs && pinned.size === f.size;
    });
  if (statStable) return { ok: true, mode: "stat" };

  const changed: string[] = [];
  const added: string[] = [];
  const currentRels = new Set(current.map((f) => f.rel));
  const manifest = current.map((f) => {
    const pinned = pinnedByRel.get(f.rel);
    if (pinned === undefined) {
      added.push(f.rel);
      return { rel: f.rel, sha256: hashFile(f.abs) };
    }
    if (pinned.mtimeMs === f.mtimeMs && pinned.size === f.size) return { rel: f.rel, sha256: pinned.sha256 }; // stat-stable — reuse
    const sha = hashFile(f.abs);
    if (sha !== pinned.sha256) changed.push(f.rel);
    return { rel: f.rel, sha256: sha };
  });
  const removed = pin.files.filter((f) => !currentRels.has(f.path)).map((f) => f.path);
  return manifestDigest(manifest) === pin.digest
    ? { ok: true, mode: "digest" } // e.g. mtime-only drift — content identical
    : { ok: false, mode: "digest", changed, added, removed };
}

// ---------------------------------------------------------------------------
// The decision store（v1 裸布尔；v2 accept 携带钉扎）
// ---------------------------------------------------------------------------

/** A v2 accepted entry: the pin rides the decision it secures. */
export interface TrustPinnedDecision {
  readonly accepted: true;
  readonly pinnedAt: string;
  readonly digest: string;
  readonly files: readonly TrustPinFile[];
}

/** On-disk value: v1 boolean (legacy true / explicit false) or v2 pin. */
export type TrustStoreEntry = boolean | TrustPinnedDecision;

/** The raw store shape (what is actually serialized). */
export type TrustStoreRaw = Readonly<Record<string, TrustStoreEntry>>;

const isTrustPinFile = (v: unknown): v is TrustPinFile =>
  typeof v === "object" && v !== null &&
  typeof (v as TrustPinFile).path === "string" &&
  typeof (v as TrustPinFile).sha256 === "string" &&
  typeof (v as TrustPinFile).mtimeMs === "number" &&
  typeof (v as TrustPinFile).size === "number";

const isPinnedDecision = (v: unknown): v is TrustPinnedDecision =>
  typeof v === "object" && v !== null && (v as { accepted?: unknown }).accepted === true &&
  typeof (v as TrustPinnedDecision).pinnedAt === "string" &&
  typeof (v as TrustPinnedDecision).digest === "string" &&
  Array.isArray((v as TrustPinnedDecision).files) &&
  ((v as TrustPinnedDecision).files as unknown[]).every(isTrustPinFile);

/** The projected boolean view every pre-v2 consumer keeps seeing. */
export type TrustStore = Readonly<Record<string, boolean>>;

/** Read the RAW store (pins intact). Missing → {}; malformed → one warning +
 *  {} (fail-closed: a corrupt store must read as "no decisions", never crash
 *  the boot). A malformed ENTRY (bad boolean, bad pin shape) is dropped with
 *  the same warning — dropped = no decision = fail-closed for that key. */
export function readTrustStoreRaw(env: NodeJS.ProcessEnv = process.env, warn: (m: string) => void = () => {}): TrustStoreRaw {
  let text: string;
  try {
    text = readFileSync(trustStorePath(env), "utf8");
  } catch {
    return {};
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      warn(`⚠️ ${trustStorePath(env)} must be a JSON object { "<workspace>": true|false }; treating every workspace as untrusted until fixed`);
      return {};
    }
    const out: Record<string, TrustStoreEntry> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (value === true || value === false || isPinnedDecision(value)) out[key] = value;
      else warn(`⚠️ ${trustStorePath(env)}: entry for ${key} is not a valid decision — treating that workspace as untrusted until fixed`);
    }
    return out;
  } catch (err) {
    warn(`⚠️ ${trustStorePath(env)} is not valid JSON (${err instanceof Error ? err.message : String(err)}) — treating every workspace as untrusted until fixed`);
    return {};
  }
}

/** Read the store as booleans (the projected compat face): a pinned accept
 *  projects to true, exactly the bare `true` it replaced. */
export function readTrustStore(env: NodeJS.ProcessEnv = process.env, warn: (m: string) => void = () => {}): TrustStore {
  const raw = readTrustStoreRaw(env, warn);
  const out: Record<string, boolean> = {};
  for (const [key, entry] of Object.entries(raw)) {
    out[key] = typeof entry === "boolean" ? entry : entry.accepted;
  }
  return out;
}

/** Atomic store write (tmp + rename), mkdir-on-demand. Propagates to the
 *  caller — the /trust face surfaces it (silently swallowing a failed accept
 *  would leave the user BELIEVING they trusted). */
function writeTrustStoreRaw(env: NodeJS.ProcessEnv, store: TrustStoreRaw): void {
  const path = trustStorePath(env);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
  renameSync(tmp, path);
}

/** Write one decision. `decision: null` deletes the key (back to fail-closed
 *  for that workspace); `false` is an explicit distrust. `true` records the
 *  DIGEST PIN over the workspace's currently detected trust-requiring
 *  resources (调研 143 #1) — the accept anchors WHAT was approved, so a later
 *  silent swap (git pull / malicious edit / dependency tampering) cannot ride
 *  the old decision. Re-accept after a mismatch pins the NEW state. */
export function setTrustDecision(
  workspaceRoot: string,
  decision: boolean | null,
  env: NodeJS.ProcessEnv = process.env,
  opts: { now?: Date; hashFile?: TrustHashFileFn } = {},
): void {
  const store = { ...readTrustStoreRaw(env) };
  const key = canonicalizeWorkspacePath(workspaceRoot);
  if (decision === null) delete store[key];
  else if (decision === false) store[key] = false;
  else store[key] = { accepted: true, ...computeTrustPin(key, opts) };
  writeTrustStoreRaw(env, store);
}

/** The decision covering this workspace: NEAREST-ANCESTOR lookup over the
 *  store's canonical keys (`/repo/sub` uses `/repo`'s decision; a deeper
 *  entry shadows a shallower one). No covering entry → null (no decision).
 *  Pure store read — pin verification lives in trustGateStatus. */
export function getTrustDecision(workspaceRoot: string, env: NodeJS.ProcessEnv = process.env): boolean | null {
  const store = readTrustStore(env);
  let dir = canonicalizeWorkspacePath(workspaceRoot);
  for (;;) {
    if (dir in store) return store[dir] ?? null;
    const parent = dirname(dir);
    if (parent === dir) return null; // reached the root — no covering decision
    dir = parent;
  }
}

/** The covering RAW entry + the key it lives under (verification re-computes
 *  against the ACCEPTED root, not the current cwd). */
function findCoveringEntry(workspaceRoot: string, env: NodeJS.ProcessEnv, warn: (m: string) => void): { key: string; entry: TrustStoreEntry } | null {
  const raw = readTrustStoreRaw(env, warn);
  let dir = canonicalizeWorkspacePath(workspaceRoot);
  for (;;) {
    if (dir in raw) return { key: dir, entry: raw[dir] as TrustStoreEntry };
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The gate's full status. `effectiveSuppressed` is THE boolean every drop
 *  point keys off: resources present AND NOT a verified accept ⇒ suppressed
 *  (fail-closed — an explicit `false` decision and a pin-mismatched accept
 *  both suppress exactly like no decision). */
export interface TrustGateStatus {
  /** The covering STORE decision (nearest ancestor); null = none recorded.
   *  A pin-mismatched accept still reads `true` HERE — the mismatch is
   *  `pinStale`/`pin`, and it is `effectiveSuppressed` that slams shut. */
  readonly decision: boolean | null;
  readonly hasResources: boolean;
  /** The detected trust-requiring project resources (display labels). */
  readonly resources: readonly string[];
  readonly effectiveSuppressed: boolean;
  /** 调研 143 #1：accept 钉扎的复验结果（mode=stat 零哈希；digest 复算；
   *  backfill 旧条目补算；no-pin 无需复验）。 */
  readonly pin: TrustPinVerify;
  /** decision===true 且复验失配——被信任的资源已变更，需重新 /trust。 */
  readonly pinStale: boolean;
  /** The covering accept's pin metadata (diagnostic face for /trust);
   *  null when no pinned accept covers this workspace. */
  readonly pinnedAt: string | null;
  /** How many files the covering pin anchors (0 = empty pin — still a pin:
   *  a resource appearing later moves the digest and fails it). */
  readonly pinnedFileCount: number;
}

export function trustGateStatus(
  workspaceRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  opts: { hashFile?: TrustHashFileFn; warn?: (m: string) => void } = {},
): TrustGateStatus {
  const resources = detectTrustRequiringProjectResources(workspaceRoot);
  const warn = opts.warn ?? (() => {});
  const covering = findCoveringEntry(workspaceRoot, env, warn);
  const entry = covering?.entry;
  const key = covering?.key;
  const decision =
    entry === undefined ? null : typeof entry === "boolean" ? entry : entry.accepted;

  let pin: TrustPinVerify = { ok: true, mode: "no-pin" };
  let pinnedAt: string | null = null;
  let pinnedFileCount = 0;
  if (typeof entry === "object" && key !== undefined) {
    // v2 钉扎条目——复验（fast path 零哈希；失配 ⇒ effectiveSuppressed）
    pin = verifyTrustPin(key, entry, opts);
    pinnedAt = entry.pinnedAt;
    pinnedFileCount = entry.files.length;
  } else if (entry === true && key !== undefined) {
    // 存储迁移（调研 143 #1）：旧版裸 true 无摘要——首次评估时补算钉扎并落册
    // （记一次；之后同律）。落册失败不 crash：本轮按补算通过处理（store 本身
    // 可读，只是升级写失败），下一次评估再试。注记：锚定的是首次评估时的
    // 现状——升级前已发生的篡改无法追溯，这是迁移的固有边界。
    const backfilled = computeTrustPin(key, opts);
    try {
      const pinned: TrustPinnedDecision = { accepted: true, ...backfilled };
      writeTrustStoreRaw(env, { ...readTrustStoreRaw(env, warn), [key]: pinned });
    } catch {
      /* 首次落册失败——见上，下轮再试 */
    }
    pin = { ok: true, mode: "backfill" };
    pinnedAt = null; // 补算面没有可信的 accept 时间——如实为空
    pinnedFileCount = backfilled.files.length;
  }

  const pinStale = decision === true && !pin.ok;
  return {
    decision,
    hasResources: resources.length > 0,
    resources,
    pin,
    pinStale,
    pinnedAt,
    pinnedFileCount,
    effectiveSuppressed: resources.length > 0 && !(decision === true && pin.ok),
  };
}

/** The single suppression notice text every frontend shares (driver
 *  appendHistory / REPL stdout / boot diagnostics — brief's 统一文案). A
 *  pin-stale accept appends the re-trust guidance: the gate did not open on
 *  a fresh clone — the WORKSPACE CHANGED UNDER a recorded accept (调研 143
 *  #1), and the fix is a NEW accept, not a bug report. */
export function formatTrustGateNotice(status: TrustGateStatus): string {
  const base = "⚠️ workspace not trusted — project skills/plugins/permission-allow/hooks suppressed; /trust to review";
  return status.pinStale
    ? `${base}\n⚠️ 被信任的资源已变更（摘要钉扎失配）——信任失效，重新 /trust accept 以新摘要钉扎`
    : base;
}
