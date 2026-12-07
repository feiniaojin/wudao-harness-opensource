// 2026-12-01 provider-page rebuild §4.1 — the session's key resolution chain.
// One authority, four consumers (engine / two probes / status matrix).
//
// The bug this replaces: the session copied credentials-file keys into
// liveConfig.apiKeys at boot and every request read THAT copy — deleting the
// key on disk left the copy intact and requests kept flowing (billing
// continued). The chain below reads the file per request instead.
//
// Chain (§3.5, the single authoritative definition):
//   1. env pool      — when provider === the env-selected provider
//                       (§3.5.0 gating: env keys have no provider identity,
//                       so they count for the selected one only) OR === the
//                       boot provider whose config carried the env pool (a
//                       `--provider X` boot with WUDAO_API_KEY; see
//                       KeyResolverDeps.bootEnvProvider)
//   2. credentials file[provider]   ← read per request, never cached
//   3. borrowed pool — only when 1 & 2 are empty (§4.1a); filtered against
//                       the CURRENT file/env by KEY VALUE, so a borrowed key
//                       the user deleted stops authenticating
//   4. empty → the pool returns null; whether the request may go keyless is
//      the config layer's call (resolveProviderConfigResult, Task 4).



import { providerPort } from "../ports/provider-port.js";
import type { KeyPool, ProviderConfig } from "../ports/provider-port.js";
import { readCredentialsFileSync, WIZARD_PLACEHOLDER_KEY } from "../services/credentials.js";
import type { CredentialsMap } from "../services/credentials.js";
// The env-selected provider lives in settings-ops (the matrix's same rule).
// settings-ops never imports this module or session-engine (no cycle), so a
// top-level import is safe here.
import { envSelectedProvider } from "./settings-ops.js";

export interface KeyResolverDeps {
  readonly env: NodeJS.ProcessEnv;
  /** The live provider id (mutated by /provider switches). */
  readonly provider: () => string | undefined;
  /** The env-selected provider — env keys count for it (§3.5.0 gating). In
   *  the session this is `envSelectedProvider`. */
  readonly selected: () => string;
  /** The provider whose BOOT config carried the env pool, or undefined when
   *  the boot config carried no env key. A `--provider X` boot is NOT written
   *  to WUDAO_PROVIDER (index.ts passes it as a selection), and the boot
   *  config resolver sources env keys UNGATED — so the boot provider must be
   *  recognized as an env-key owner or the first request silently 401s. This
   *  is boot-local state, not a claim that env keys belong to X generally;
   *  switching away to another provider still drops the env pool. */
  readonly bootEnvProvider: () => string | undefined;
  /** The BOOT config's keys that came from a source this resolver can never
   *  re-read — a hand-built or injected ProviderConfig (tests, embedders, a
   *  future --api-key flag), keyed by the provider they belong to. Empty for
   *  every production boot: those keys arrive from env or the credentials
   *  file, which steps 1-2 re-read, and a config SNAPSHOT of them must never
   *  be served (that is the very bug this module exists to kill).
   *
   *  Takes the LIVE provider: the keys belong to the boot provider ONLY. After
   *  a /provider switch the live provider differs and this returns [] — an
   *  external boot key must never ride a switch onto another endpoint. */
  readonly externalConfigKeys: (provider: string | undefined) => readonly string[];
  /** The same external set, UNSCOPED (boot-time). The borrowed-pool liveness
   *  filter consults it: a key borrowed off an injected config is still "live"
   *  while its source config still carries it — nothing on disk will ever
   *  show it, so file/env alone would kill every borrowed key on a
   *  test/embedder boot (and the target would 401 on its first request). */
  readonly externalBootKeys: () => readonly string[];
  /** The borrowed pool slot (owned by the key pool, not liveConfig). */
  readonly borrowed: () => readonly string[];
}

/** The borrowed slot survives only while its keys still exist somewhere the
 *  user controls (env or the credentials file). A borrowed key the user
 *  deleted must not keep authenticating (§4.1a). Comparison is by KEY VALUE,
 *  not provider id — the file is id-keyed, so we scan the whole map to ask
 *  "does ANY id still hold this value?". */
function liveBorrowed(deps: KeyResolverDeps, file: CredentialsMap): readonly string[] {
  const borrowed = deps.borrowed();
  if (borrowed.length === 0) return [];
  const fileValues = new Set(Object.values(file).map((v) => v.trim()).filter((v) => v !== ""));
  const envValues = new Set(providerPort().parseApiKeyPool(deps.env));
  const external = new Set(deps.externalBootKeys());
  return borrowed.filter((k) => fileValues.has(k) || envValues.has(k) || external.has(k));
}

/** 2026-12-02 — build the resolver deps ONCE from a boot config and a live
 *  provider getter. Every frontend shares this (session-engine, TUI, REPL):
 *  a second spelling of the provenance rule is exactly how one surface keeps
 *  serving a deleted key while another stops.
 *
 *  `borrowed` stays caller-owned (only the session-engine switch seam fills
 *  it); pass an empty array when the frontend has no borrow slot. */
export function createKeyResolverDeps(args: {
  readonly config: ProviderConfig;
  readonly provider: () => string | undefined;
  readonly env?: NodeJS.ProcessEnv;
  readonly borrowed?: () => readonly string[];
}): KeyResolverDeps {
  const env = args.env ?? process.env;
  const bootEnvPool = providerPort().parseApiKeyPool(env);
  const bootEnvProvider = providerPort().apiKeysOfConfig(args.config).some((k) => bootEnvPool.includes(k))
    ? args.config.provider
    : undefined;
  const bootFileKeys = new Set(
    Object.values(readCredentialsFileSync(env)).map((v) => v.trim()).filter((v) => v !== ""),
  );
  const externalBootKeys = providerPort().apiKeysOfConfig(args.config).filter(
    (k) => k !== "" && k !== WIZARD_PLACEHOLDER_KEY && !bootEnvPool.includes(k) && !bootFileKeys.has(k),
  );
  return {
    env,
    provider: args.provider,
    selected: () => envSelectedProvider(env),
    bootEnvProvider: () => bootEnvProvider,
    externalConfigKeys: (provider) =>
      // The keys belong to the BOOT config. Identity is the boot provider id —
      // including the undefined id (a hand-built config may name no provider
      // at all; the live provider is then undefined too, and the keys are
      // still the boot config's own). Anything that moved away from the boot
      // identity gets [].
      provider === args.config.provider ? externalBootKeys : [],
    externalBootKeys: () => externalBootKeys,
    borrowed: args.borrowed ?? (() => []),
  };
}

/** §4.1a — fill a frontend's borrowed slot at a provider switch.
 *
 *  A target with NO key of its own keeps serving with the keys the session
 *  was already serving (the deliberate cross-provider fallback — dropping it
 *  silently turns every switch into a 401). A KEYLESS target never borrows:
 *  an empty pool is that endpoint's legal state, and a cloud key would ride
 *  out as an Authorization header to a local server.
 *
 *  ONE spelling, three frontends (session engine / TUI / REPL) — a second
 *  spelling is how one surface keeps borrowing while another does not.
 *
 *  `previousKeys` must be captured BEFORE the live config is synced to the
 *  target (the borrow reads the PREVIOUS provider's keys). */
export function fillBorrowedKeys(args: {
  readonly borrowed: string[];
  readonly previousKeys: readonly string[];
  readonly next: ProviderConfig;
  readonly deps: KeyResolverDeps;
}): void {
  const { borrowed, previousKeys, next, deps } = args;
  borrowed.length = 0;
  const target = next.provider;
  // The target owns the env pool under the resolver's SAME ownership rule
  // (selected provider OR the boot env provider) — reading it through the
  // deps prevents a second spelling from disagreeing with the resolver.
  const targetOwnsEnv =
    target !== undefined &&
    (target === deps.selected() || target === deps.bootEnvProvider()) &&
    providerPort().parseApiKeyPool(deps.env).length > 0;
  const targetHasOwnKey = (readCredentialsFileSync(deps.env)[target ?? ""] ?? "").trim() !== "" || targetOwnsEnv;
  // `next.apiKey === undefined` is exactly "the target is keyless": a keyed
  // target that resolved without a key cannot exist (resolve refuses).
  if (target !== undefined && !targetHasOwnKey && next.apiKey !== undefined) {
    borrowed.push(...previousKeys.filter((k) => k !== "" && k !== WIZARD_PLACEHOLDER_KEY));
  }
}

/** The frontend key surface: the live pool + the deps that feed it + the
 *  borrow slot a switch fills. ONE construction for every surface (session
 *  engine / TUI / REPL / one-shot / sidecar) — a frontend that builds its own
 *  pool from a config copy is exactly how a deleted key kept billing on that
 *  surface while it stopped on the others.
 *
 *  2026-12-02: the REPL/TUI/one-shot/sidecar now ride this. Before, they
 *  read `providerPort().apiKeysOfConfig(liveConfig)` — an in-memory copy only a /provider
 *  switch refreshed — so deleting a key from the credentials file left the
 *  default terminal UI billing with it. The web session engine already used
 *  the resolver; this makes the whole product behave alike. */
export interface FrontendKeySurface {
  /** The pool adapters read (adapters treat an explicit pool as authoritative). */
  readonly keyPool: KeyPool;
  /** The resolver deps — a switch seam needs them for the borrow decision. */
  readonly deps: KeyResolverDeps;
  /** The borrow slot (§4.1a) — a switch fills it, the resolver filters it. */
  readonly borrowed: string[];
}

export function createFrontendKeySurface(args: {
  readonly config: ProviderConfig;
  /** The LIVE provider id (mutated by /provider switches). */
  readonly provider: () => string | undefined;
  readonly env?: NodeJS.ProcessEnv;
}): FrontendKeySurface {
  const env = args.env ?? process.env;
  const borrowed: string[] = [];
  const deps = createKeyResolverDeps({
    config: args.config,
    provider: args.provider,
    env,
    borrowed: () => borrowed,
  });
  return {
    keyPool: providerPort().createLiveKeyPool(() => resolveSessionKeys(deps), { allowEmpty: true }),
    deps,
    borrowed,
  };
}

export function resolveSessionKeys(deps: KeyResolverDeps): readonly string[] {
  const provider = deps.provider();
  // 0. Keys the boot config carries from a source we CANNOT re-read.
  //
  //    Production boots leave this EMPTY: their keys come from env or the
  //    credentials file, which steps 1-2 re-read per request, so the config's
  //    copy is a snapshot we deliberately ignore (serving it is the deleted-
  //    key bug). It is non-empty only for a hand-built / injected config —
  //    tests, embedders — where nothing on disk will ever carry the key.
  //
  //    Computed once at boot by session-engine (which knows the provenance);
  //    the wizard placeholder is filtered there, and the leg is scoped to the
  //    boot provider so a /provider switch never carries it across.
  const configKeys = deps.externalConfigKeys(provider);
  if (configKeys.length > 0) return configKeys;

  // 1. env pool — gated to the env-selected provider (§3.5.0), PLUS the boot
  //    provider when its config carried the env pool (a `--provider X` boot
  //    with WUDAO_API_KEY: X ∉ envSelectedProvider, yet X's boot config holds
  //    the env key and must keep authenticating). `bootEnvProvider` is
  //    boot-local — undefined when the boot config carried no env key.
  const envOwner = provider !== undefined && (provider === deps.selected() || provider === deps.bootEnvProvider());
  const envKeys = envOwner ? providerPort().parseApiKeyPool(deps.env) : [];
  if (envKeys.length > 0) return envKeys;

  // The credentials file is the authority — ONE read per request (§4.1's
  // documented cost: the file is a few hundred bytes, ~0.1ms). Steps 2 and 3
  // share it.
  const file = readCredentialsFileSync(deps.env);

  // 2. the provider's own credentials-file key.
  const fileKey = provider !== undefined ? (file[provider] ?? "").trim() : "";
  if (fileKey !== "" && fileKey !== WIZARD_PLACEHOLDER_KEY) return [fileKey];

  // 3. the borrowed pool, filtered for liveness (§4.1a).
  return liveBorrowed(deps, file);
}
