// 内核架构弧 P3 T3.1 —— 模型/供应商切换族（自 agent-driver.ts 纯搬家）：
// /model /provider /effort /language 的命令面 + applyModelSwitch /
// applyProviderSwitch 落地纪律（context 窗口守卫、忙时停泊到运行收束、
// model_change / provider_change JSONL 条目）+ 轮界排空（settle）。
// 约定：本文件零模块级可变状态——一切经 ModelSwitchCore（driver 工厂装配，
// 可变量走 getter/setter 活视图）传入；函数体逐字搬，闭包变量引用改为
// core.* 显式寻址（纯搬家纪律的唯一豁免）。
// 分层门纪律（内核架构弧 P3）：driver 新件不直连 repl.ts / types.ts /
// contract.ts / commands/provider.ts——它们经 provider-registry-ops 参与
// 既有环（agent-driver → 本件 → … → agent-driver 会铸新环）。所需类型本地
// 镜像（同形，tsc 在 agent-driver 装配处结构校验兜底）；provider 命令机械
// 面经 core.providerCmd 注入（agent-driver 本就 import 该模块，边在基线内）。
import { providerPort } from "../ports/provider-port.js";
import type { ProviderConfig, ProviderName } from "../ports/provider-port.js";
import type { ModelClient } from "@wudao-org/core";


import {
  availableModels, formatModelList, formatEffortList, resolveModelArgument, resolveEffortArgument,
  recordModelSwitch, sameProviderModels, MODEL_SWITCH_CACHE_NOTE,
} from "../commands/model.js";
import type { ModelSelection, ModelChoice } from "../commands/model.js";
import { loadEffectiveProfiles } from "../services/provider-registry.js";
import { resolveLanguageArgument, formatLanguageStatus, type LanguagePreference } from "../services/language.js";

/** contract.ts SubmitOutcome 的同形镜像（环纪律见文件头注）。 */
type SubmitOutcome = "started" | "steered" | "notice" | "noop" | "cleared" | "frontend";

/** repl.ts ReplCommand 四个成员的同形镜像（环纪律见文件头注）。 */
type ModelCmd = { readonly kind: "model"; readonly name: string };
type ProviderCmd = { readonly kind: "provider"; readonly name: string };
type EffortCmd = { readonly kind: "effort"; readonly level: string };
type LanguageCmd = { readonly kind: "language"; readonly args: string };

/** commands/provider.ts ProviderDot / ProviderRow 的同形镜像。 */
type ProviderDot = "configured" | "missing-key" | "needs-endpoint" | "needs-model" | "unknown";
type ProviderRowMirror = { readonly name: ProviderName; readonly model: string; readonly dot: ProviderDot; readonly detail?: string };

/** commands/provider.ts ProviderSwitchResult 的同形镜像。 */
export type ProviderSwitchResult =
  | { readonly ok: true; readonly config: ProviderConfig; readonly borrowedKeyPool?: boolean }
  | { readonly ok: false; readonly error: string; readonly reason: "missing-key" | "needs-endpoint" | "needs-model" | "unknown" };

/** commands/provider.ts 的命令机械面（环纪律：经 core 注入，装配处结构校验）。 */
export interface ProviderCommandMachinery {
  readonly validateProviderName: (raw: string) => { readonly ok: true; readonly name: ProviderName } | { readonly ok: false; readonly error: string };
  readonly providerRows: (
    env: NodeJS.ProcessEnv,
    resolve: (name: string) => ProviderSwitchResult,
  ) => readonly ProviderRowMirror[];
  readonly formatProviderList: (rows: readonly ProviderRowMirror[], current: string | undefined) => string;
  readonly recordProviderChange: (args: {
    readonly workspaceRoot: string;
    readonly sessionId: string;
    readonly to: ProviderName;
    readonly model: string;
    readonly from?: string;
  }) => Promise<unknown>;
  readonly envOnlyProviderResolver: (env: NodeJS.ProcessEnv) => (name: string) => ProviderSwitchResult;
  readonly borrowedKeyPoolNote: (provider: string) => string;
  readonly PROVIDER_SWITCH_CACHE_NOTE: string;
}

/** opts（AgentDriverOptions）的只读结构子集——真实形状在 agent-driver 装配处
 *  经结构校验传入（环纪律：types.ts 同样在既有环上）。 */
export interface ModelSwitchOptionsView {
  readonly workspaceRoot?: string;
  readonly statusline?: { readonly model: string; readonly provider?: string };
  readonly availableModels?: readonly ModelChoice[];
  readonly onModelSwitch?: (selection: ModelSelection) => void;
  readonly onProviderSwitch?: {
    readonly resolve: (target: string) => ProviderSwitchResult;
    readonly build: (config: ProviderConfig) => ModelClient;
    readonly isPlaceholderLive?: () => boolean;
    readonly keyRefreshPending?: () => boolean;
    readonly configRefreshPending?: () => boolean;
  };
  readonly compaction?: { readonly contextWindowTokens?: number };
}

/** M63 §A: a provider switch parked behind a busy run（原 agent-driver 的
 *  pendingProviderApply 闭包变量形状，逐字）。 */
export type PendingProviderApply = {
  readonly config: ProviderConfig;
  readonly provider: string;
  readonly model: string;
  readonly from?: string;
  readonly writeEntry: () => void;
};

/** 模型切换族的核心缝：driver 工厂打包的闭包变量活视图。可变量（o /
 *  modelLive / 停泊槽 / languageLive）走 getter/setter——外提件读写的就是
 *  工厂闭包里的同一个变量，行为零变化。 */
export interface ModelSwitchCore {
  get o(): ModelSwitchOptionsView;
  /** 原地换 model client（原 `o = { ...o, model: client }` 的函数化——o 的
   *  完整形状不跨文件，写经工厂闭包收口，语义逐字等价）。 */
  readonly swapModelClient: (client: ModelClient) => void;
  /** 2026-12-24 sidecar 弧：以落地 config 重建审核器（工厂优先）。 */
  readonly rebuildSidecar: (config: ProviderConfig) => void;
  /** 2026-12-24 主车道 resume 洞修：client 实际端点记账（swapSessionRuntime 判据）。 */
  readonly noteClientProvider: (provider: string | undefined) => void;
  get modelLive(): { provider?: string; model?: string; effort?: string };
  set modelLive(v: { provider?: string; model?: string; effort?: string });
  get pendingModelApply(): ModelSelection | null;
  set pendingModelApply(v: ModelSelection | null);
  get pendingProviderApply(): PendingProviderApply | null;
  set pendingProviderApply(v: PendingProviderApply | null);
  get modelInFlight(): boolean;
  get busy(): boolean;
  get ctxTokens(): { used: number | null; window: number; nearLimit: boolean } | null;
  get sessionId(): string;
  get languageLive(): Partial<LanguagePreference>;
  set languageLive(v: Partial<LanguagePreference>);
  readonly appendHistory: (...entries: { kind: "notice"; text: string }[]) => void;
  readonly providerCmd: ProviderCommandMachinery;
  readonly emit: () => void;
  readonly languageFold: () => LanguagePreference;
}

export interface ModelSwitch {
  readonly contextSwitchGuard: (targetWindow: number | undefined, what: string) => { readonly refuse: string | null; readonly note: string };
  readonly selectionContextWindow: (selection: ModelSelection) => number | undefined;
  readonly applyModelSwitch: (selection: ModelSelection, label: string) => SubmitOutcome;
  readonly applyProviderSwitch: (config: ProviderConfig, provider: ProviderName, label: string, extra?: string) => SubmitOutcome;
  readonly effortResetNote: (from: string | undefined, to: string | undefined) => string;
  readonly settleParkedSwitches: () => void;
  readonly modelCommand: (cmd: ModelCmd) => SubmitOutcome;
  readonly providerCommand: (cmd: ProviderCmd) => SubmitOutcome;
  readonly effortCommand: (cmd: EffortCmd) => SubmitOutcome;
  readonly languageCommand: (cmd: LanguageCmd) => SubmitOutcome;
}

export function buildModelSwitch(core: ModelSwitchCore): ModelSwitch {
  const { appendHistory, emit, languageFold } = core;

  // 0.3.31 context-window guard (反馈 2026-08-30): a model/provider switch
  // may not land on a window smaller than the context the session already
  // carries — the next request would overflow with no recovery but a manual
  // rewind. The measure is the same occupancy the compactor triggers on
  // (core.ctxTokens.used = max(estimate, last real usage)); unknown (null, e.g.
  // right after a compaction) stays permissive — nothing proves overflow.
  // Over → REFUSED, naming /compact; a shrink that still fits → allowed
  // with the shrink noted (长窗→短窗提示). Pure: reads, returns lines.
  const contextSwitchGuard = (
    targetWindow: number | undefined,
    what: string,
  ): { readonly refuse: string | null; readonly note: string } => {
    const used = core.ctxTokens?.used ?? null;
    if (targetWindow === undefined || used === null) return { refuse: null, note: "" };
    if (used > targetWindow) {
      return {
        refuse: `⚠️ ${what} — 禁止切换：当前上下文已用约 ${used.toLocaleString("en-US")} tokens，超过目标模型窗口 ${targetWindow.toLocaleString("en-US")} — 先 /compact 压缩再切换，或改选更大窗口的模型`,
        note: "",
      };
    }
    const curWindow = core.ctxTokens?.window;
    if (curWindow !== undefined && targetWindow < curWindow) {
      return {
        refuse: null,
        note: `\n  (context window ${curWindow.toLocaleString("en-US")} → ${targetWindow.toLocaleString("en-US")} — 当前已用约 ${used.toLocaleString("en-US")} tokens，注意余量)`,
      };
    }
    return { refuse: null, note: "" };
  };

  /** The /model lane's target window: the matrix entry's cataloged
   *  contextLength (absent on uncataloged customs → undefined → guard
   *  permissive — nothing proves a shrink either). */
  const selectionContextWindow = (selection: ModelSelection): number | undefined =>
    selection.model === undefined
      ? undefined
      : (core.o.availableModels ?? availableModels()).find(
          (c) => c.model === selection.model && c.provider === (selection.provider ?? core.modelLive.provider),
        )?.contextLength;

  // 调研 137 D1（2026-12-14）—— 模型选择的落地读边界（显示面 + 递交 seam 的
  // selection）：退役别名先解析（条目/泊车/显示面全用替代名），携带的伴随
  // 参数按目标目录逐项核，目录拒绝的剥（kimi-k2.7-code 拒 effort none 这类
  // ——不剥则下一请求即 400）。effort 语义不变：值仍来自会话叠加/新链推导，
  // 边界只负责「陈旧参数不得携带」。数据面孪生在 applyModelSelection
  // （commands/model.ts）跑同一边界删字段——单一规则、两处读（纯函数同输入
  // 同结论）。纯 /effort（无模型落地）不经此边界。
  const landModelSelection = (raw: ModelSelection): { sel: ModelSelection; note: string; clearedEffort: boolean } => {
    if (raw.model === undefined) return { sel: raw, note: "", clearedEffort: false };
    const provider = raw.provider ?? core.modelLive.provider;
    const carried = raw.effort ?? core.modelLive.effort;
    const hasCarried = carried !== undefined && carried !== "";
    const landed = providerPort().sanitizeModelSelection(
      provider,
      raw.model,
      hasCarried ? { reasoningEffort: carried } : {},
      loadEffectiveProfiles(),
    );
    let sel = raw;
    let note = "";
    if (landed.model !== raw.model) {
      sel = { ...sel, model: landed.model };
      note += `\n  （退役模型名 ${raw.model} → ${landed.model}——按映射表落替代模型，旧参数不携带）`;
    }
    if (hasCarried && landed.companions.reasoningEffort === undefined) {
      sel = { ...sel, effort: undefined };
      note += `\n  （effort ${carried} 已剥——${landed.model} 的能力目录不接受该档；/effort 可再选）`;
      return { sel, note, clearedEffort: true };
    }
    return { sel, note, clearedEffort: false };
  };

  // 调研 137 D1 —— 供应商落地配置的边界读（纯）：退役别名解析 + 伴随参数按
  // (provider, model) 目录逐项核，拒绝的剥（构建/条目/泊车/显示面全用边界后
  // 的 config）。effort 语义不变：值仍来自新链推导（resolveProviderSwitch 的
  // env > binding > global 折叠），边界只负责「陈旧参数不得携带」——并兜住
  // 不经该缝的显式档（configureModel 的 next 展开就是一例）。idle 落地与
  // 轮界停泊落地两处读，同一边界。
  const landedProviderConfig = (config: ProviderConfig): { config: ProviderConfig; note: string } => {
    const { reasoningEffort, ...rest } = config;
    const landed = providerPort().sanitizeModelSelection(
      config.provider,
      config.model,
      reasoningEffort !== undefined ? { reasoningEffort } : {},
      loadEffectiveProfiles(),
    );
    // 2026-12-21 用户裁定（provider 主权）：显式 /provider 切换构建的配置
    // **不带回退链**——用户选的端点就是唯一端点，失败如实报错，绝不私下换
    // 厂商/模型（一切未经用户授权的操作都是非法的）。settings 链只对 boot
    // 默认配置生效（那是用户配置的授权面）。
    const sovereign: ProviderConfig = {
      ...rest,
      fallbackModels: undefined,
      fallbackProviders: undefined,
      model: landed.model,
      ...(landed.companions.reasoningEffort !== undefined ? { reasoningEffort: landed.companions.reasoningEffort } : {}),
    };
    let note = "";
    if (landed.replaced) note += `\n  （退役模型名 ${config.model} → ${landed.model}——按映射表落替代模型，旧参数不携带）`;
    if (landed.stripped.includes("reasoningEffort")) note += `\n  （effort ${reasoningEffort} 已剥——${config.provider ?? "?"}/${landed.model} 的能力目录不接受该档；/effort 可再选）`;
    return { config: sovereign, note };
  };

  // M55 §B7 — the shared /model //effort switch path: record the M28 entries
  // (the JSONL is the transcript's model-state record), overlay the live
  // labels, and hand the selection to the frontend. Idle → applied now (the
  // NEXT request carries it); mid-run → parked for run settle so the in-flight
  // run's requests stay provider-consistent.
  const applyModelSwitch = (rawSelection: ModelSelection, label: string): SubmitOutcome => {
    // 调研 137 D1: 落地读边界先行——条目、泊车、递交 seam、显示面全用边界
    // 后的 selection（替代模型名 + 剥参后的档）。
    const landing = landModelSelection(rawSelection);
    const selection = landing.sel;
    // M58 §C#13: the cache-cost note rides MODEL switches only (see the
    // constant's doc — effort prefixes don't move).
    const cacheNote = selection.model !== undefined ? `\n${MODEL_SWITCH_CACHE_NOTE}` : "";
    // 0.3.31: the context guard runs BEFORE the entry write — a refused
    // switch records nothing (the JSONL must never claim a switch that did
    // not land, the /provider funnel's rule).
    const guard = contextSwitchGuard(selectionContextWindow(selection), label);
    if (guard.refuse !== null) {
      appendHistory({ kind: "notice", text: guard.refuse });
      return "notice";
    }
    const finish = (): void => {
      if (selection.model !== undefined) core.modelLive = { ...core.modelLive, model: selection.model, ...(selection.provider !== undefined ? { provider: selection.provider } : {}) };
      // 2026-12-24 sidecar 弧：/model 落地同缝重建审核器——unpinned 分类器
      // 模型串跟随新模型（pinned 由 sidecarClassifierConfig 的 settings.model
      // 钉死项保持）。config 来源零新缝：经 onProviderSwitch.resolve 取该家
      // landed config + modelLive.model 合成；seam 缺席（测试桩）→ no-op。
      {
        const prov = core.modelLive.provider;
        if (prov !== undefined && core.o.onProviderSwitch !== undefined) {
          const res = core.o.onProviderSwitch.resolve(prov);
          if (res.ok) core.rebuildSidecar({ ...res.config, model: core.modelLive.model ?? res.config.model });
        }
      }
      if (selection.effort !== undefined) core.modelLive = { ...core.modelLive, effort: selection.effort };
      else if (landing.clearedEffort) core.modelLive = { ...core.modelLive, effort: undefined }; // 调研 137 D1: 剥参清显示档
      try {
        core.o.onModelSwitch?.(selection);
      } catch {
        // a frontend seam failure must not eat the switch — the entry is written
      }
      emit();
      appendHistory({ kind: "notice", text: `${label} —— 已记录（model_change 条目）并应用；下一个模型请求即生效${guard.note}${cacheNote}${landing.note}` }); // ω99-166f-ii: #6
    };
    if (core.o.workspaceRoot !== undefined) {
      void recordModelSwitch({ workspaceRoot: core.o.workspaceRoot, sessionId: core.sessionId, selection })
        .catch((err) => {
          appendHistory({ kind: "notice", text: `⚠️ 模型切换记录未写入：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-iii: #4
        });
    }
    if (core.busy) {
      core.pendingModelApply = selection;
      // 泊车显示律（报障 2026-12-13）：泊车即 emit——状态帧的 model 块读
      // 停泊槽（agent-driver buildStatus），订阅者立刻看到「下一条请求将
      // 用什么」；与空闲路径 finish() 内的 emit() 同缝（:198）。
      emit();
      appendHistory({ kind: "notice", text: `${label} —— 已记录；有运行在飞，切换在其收束时落地（下一轮）${guard.note}${cacheNote}${landing.note}` }); // ω99-166f-ii: #7
      return "notice";
    }
    finish();
    return "notice";
  };

  // M63 §A — the shared /provider switch path: build the replacement client,
  // and only on SUCCESS record the provider_change entry and swap the live
  // client. The JSONL must never claim a switch that did not land (review
  // LOW 2): a build that throws — now or at a parked switch's settle —
  // leaves the entry unwritten and the session on the old provider. Idle →
  // build + apply now (the NEXT run reads it); mid-run (tool phase / between
  // model calls) → the already-resolved config parks for run settle, and
  // `build` is deferred to exactly that boundary so the in-flight run's
  // requests stay on the old provider end-to-end. Mid-STREAM submissions
  // never reach here (refused in the routing below).
  const applyProviderSwitch = (
    config: ProviderConfig,
    provider: ProviderName,
    label: string,
    /** 0.3.32c kimi-401: an optional receipt line appended to BOTH the
     *  parked and the landing notice (the borrow warning today). */
    extra?: string,
  ): SubmitOutcome => {
    const from = core.modelLive.provider ?? core.o.statusline?.provider;
    // 调研 137 D1: 落地读边界先行——构建/条目/泊车/显示面全用边界后的
    // config（替代模型名 + 目录核后的伴随参数）。
    const landed = landedProviderConfig(config);
    const landedConfig = landed.config;
    const model = landedConfig.model;
    // 0.3.31 context guard: BEFORE the park/build — a refused switch never
    // parks, never builds, never records. The target's window comes from
    // the same resolver the compactor's window uses (profile catalog >
    // session-configured fallback).
    const guard = contextSwitchGuard(
      providerPort().resolveContextWindowTokens(loadEffectiveProfiles(), provider, model, core.o.compaction?.contextWindowTokens ?? 64_000),
      label,
    );
    if (guard.refuse !== null) {
      appendHistory({ kind: "notice", text: guard.refuse });
      return "notice";
    }
    // Entry write AFTER a successful build (idle: below; parked: at settle).
    const writeEntry = (): void => {
      if (core.o.workspaceRoot === undefined) return;
      void core.providerCmd.recordProviderChange({ workspaceRoot: core.o.workspaceRoot, sessionId: core.sessionId, to: provider, model, ...(from !== undefined ? { from } : {}) })
        .catch((err) => {
          appendHistory({ kind: "notice", text: `⚠️ provider 切换记录未写入：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-iii: #5
        });
    };
    if (core.busy) {
      // Last-wins: a second park replaces the first — the superseded switch
      // never builds, so it never records an entry (say so, visibly).
      if (core.pendingProviderApply !== null && core.pendingProviderApply.provider !== provider) {
        appendHistory({ kind: "notice", text: `（取代排队的到 ${core.pendingProviderApply.provider} 的切换——它永不构建，也不记录任何条目）` }); // ω99-166f-ii: #8
      }
      core.pendingProviderApply = { config: landedConfig, provider, model, from, writeEntry };
      // 泊车显示律（报障 2026-12-13）：泊车即 emit——last-wins 的第二次泊车
      // 同样经此刷新显示面到最新选择；与空闲路径落地后的 emit()（:294）同缝。
      emit();
      appendHistory({ kind: "notice", text: `${label} —— 已排队；有运行在飞，切换在其收束时构建、落地并记录条目（下一轮界）${guard.note}${landed.note}\n${core.providerCmd.PROVIDER_SWITCH_CACHE_NOTE}${extra ?? ""}` }); // ω99-166f-ii: #9
      return "notice";
    }
    let client: ModelClient | undefined;
    try {
      client = core.o.onProviderSwitch?.build(landedConfig);
    } catch (err) {
      appendHistory({ kind: "notice", text: `⚠️ provider 切换到 ${provider} 失败：${err instanceof Error ? err.message : String(err)}——会话仍留在 ${from ?? "当前 provider"}（未记录切换）` }); // ω99-166c-i: #4 特款（动词前移款镜像 repl :2851；err 三元原样；全角括号收尾子句；m63:924 整句钉随改）。
      return "notice";
    }
    if (client === undefined) return "notice";
    core.swapModelClient(client);
    core.rebuildSidecar(landedConfig); // 2026-12-24：换端点必换审核（与 client 同缝同拍）
    core.noteClientProvider(provider); // 2026-12-24：client 端点记账（resume 重放判据）
    writeEntry();
    // 0.3.31: the shrink note rides the landing notice (same fold as /model).
    // 推理档三级配置 S2 (spec 2026-08-28 §1) — the switch RESETS the session
    // effort overlay to the new provider's re-derived chain value (the seam's
    // resolve already folded env pin > binding > global into
    // config.reasoningEffort). A pre-switch /effort override does NOT survive
    // the endpoint change — the intentional behavior change of this arc; a
    // post-switch /effort re-overrides. Fresh construction (not a spread):
    // the reset must also DROP a stale effort when the new chain is empty.
    // 调研 137 D1: 落值经边界目录核——链推导值被目录剥时只出剥参行（重置行
    // 会谎称「绑定 ?? 全局」）。
    const fromEffort = core.modelLive.effort;
    core.modelLive = { provider, model, ...(landedConfig.reasoningEffort !== undefined ? { effort: landedConfig.reasoningEffort } : {}) };
    const strippedEffort = config.reasoningEffort !== undefined && landedConfig.reasoningEffort === undefined;
    const effortNote = strippedEffort
      ? landed.note
      : effortResetNote(fromEffort, core.modelLive.effort) + landed.note;
    emit();
    appendHistory({ kind: "notice", text: `${label} —— 已记录（provider_change 条目）并应用；下一轮的请求即生效\n  （task 工具的子代理在下次会话前仍走原端点）${guard.note}${effortNote}\n${core.providerCmd.PROVIDER_SWITCH_CACHE_NOTE}${extra ?? ""}` }); // ω99-166f-ii: #10
    return "notice";
  };

  /** 推理档三级配置 S2 — the provider-switch effort reset line: emitted only
   *  when the switch MOVED the effective effort (a chain that lands where it
   *  stood says nothing new). "off" names the send-nothing state (binding
   *  null / empty chain), matching formatEffortList's off vocabulary. */
  const effortResetNote = (from: string | undefined, to: string | undefined): string =>
    (from ?? undefined) === (to ?? undefined)
      ? ""
      : `\n  (effort ${from ?? "off"} → ${to ?? "off"} — 供应商切换重置推理档为新供应商的配置（绑定 ?? 全局）；/effort 可再覆盖)`;

  // —— 运行收束（轮界）排空：原 startRun settle 缝里的两个停泊 if 块逐字搬 ——
  const settleParkedSwitches = (): void => {
    // M55 §B7: a /model //effort switch parked while this run was in
    // flight lands HERE — the next run's first request carries it.
    if (core.pendingModelApply !== null) {
      const parked = core.pendingModelApply;
      core.pendingModelApply = null;
      // 调研 137 D1: 轮界落地再读一次边界（纯函数——停泊期目录可能演化，
      // 注册表写会使 memo 失效）。落地/递交/显示面全用再核后的 selection。
      const landing = landModelSelection(parked);
      const sel = landing.sel;
      // 0.3.31 re-check: the run may have grown the context past the
      // parked target — dropping the switch at the boundary beats a
      // guaranteed overflow on the next request. The submit-time entry
      // stands as the record of what was PARKED; this notice is the
      // visible drop.
      const settleGuard = contextSwitchGuard(selectionContextWindow(sel), `模型 → ${sel.provider ?? core.modelLive.provider}/${sel.model}`); // ω99-195: #2
      if (settleGuard.refuse !== null) {
        appendHistory({ kind: "notice", text: settleGuard.refuse });
        appendHistory({ kind: "notice", text: `（排队的模型切换在轮界被丢弃——会话保持 ${core.modelLive.provider ?? "当前供应商"}/${core.modelLive.model ?? "?"}）` }); // ω99-166f-ii: #2
      } else {
        if (sel.model !== undefined) core.modelLive = { ...core.modelLive, model: sel.model, ...(sel.provider !== undefined ? { provider: sel.provider } : {}) };
        if (sel.effort !== undefined) core.modelLive = { ...core.modelLive, effort: sel.effort };
        else if (landing.clearedEffort) core.modelLive = { ...core.modelLive, effort: undefined }; // 调研 137 D1: 剥参清显示档
        try {
          core.o.onModelSwitch?.(sel);
        } catch {
          // the entry is written; a frontend seam failure must not wedge the run end
        }
        appendHistory({ kind: "notice", text: `模型切换已在运行收束时落地——下一个请求即生效${settleGuard.note}${landing.note}` }); // ω99-166f-ii: #3
      }
    }
    // M63 §A: a provider switch parked while this run was in flight
    // lands HERE — the turn boundary (an aborted run settles here too:
    // deliberate symmetry with core.pendingModelApply — the user's queued
    // switch survives an interrupt). The client rebuild was deferred to
    // exactly this point, so the settled run's requests all stayed on
    // the old provider; the NEXT run reads the replacement client. A
    // build that throws drops the switch AND writes no entry (LOW 2).
    if (core.pendingProviderApply !== null) {
      const p = core.pendingProviderApply;
      core.pendingProviderApply = null;
      // 调研 137 D1: 轮界落地再读一次边界（同 landModelSelection 的再核理由）。
      // 构建/显示面用再核后的 config；条目闭包记的是泊车时刻的落地值
      // （writeEntry 在泊车时捕获 model——停泊期目录演化导致再核改名时，
      // 条目与落地可能分叉，接受：条目是「泊了什么」的记录）。
      const landed = landedProviderConfig(p.config);
      // 0.3.31 re-check (same rule as the parked model switch): a run
      // that outgrew the parked target drops the switch here — the
      // build never runs, so the entry never records (LOW 2 symmetry).
      const settleGuard = contextSwitchGuard(
        providerPort().resolveContextWindowTokens(loadEffectiveProfiles(), p.provider, landed.config.model, core.o.compaction?.contextWindowTokens ?? 64_000),
        `供应商 → ${p.provider}`, // ω99-199: #2；ω99-311: 称谓产品级统一（随 web 310）
      );
      if (settleGuard.refuse !== null) {
        appendHistory({ kind: "notice", text: settleGuard.refuse });
        appendHistory({ kind: "notice", text: `（排队的供应商切换在轮界被丢弃——会话留在 ${p.from ?? "当前供应商"}；未记录条目）` }); // ω99-166f-ii: #4
      } else {
        let next: ModelClient | undefined;
        try {
          next = core.o.onProviderSwitch?.build(landed.config);
        } catch (err) {
          appendHistory({ kind: "notice", text: `⚠️ provider 切换到 ${p.provider} 失败：${err instanceof Error ? err.message : String(err)}——会话仍留在 ${p.from ?? "当前 provider"}（未记录切换）` }); // ω99-166c-iii: #3
        }
        if (next !== undefined) {
          core.swapModelClient(next);
          core.rebuildSidecar(landed.config); // 2026-12-24：停泊落地同缝重建（再核后的边界 config）
          core.noteClientProvider(p.provider); // 2026-12-24：client 端点记账
          p.writeEntry();
          // 推理档三级配置 S2 — the same effort reset as the idle switch
          // (the parked config's reasoningEffort already carries the
          // re-derived chain; the overlay mirrors it, stale value dropped).
          // 调研 137 D1: 落值经边界目录核——被剥时只出剥参行（同 idle 落地）。
          const fromEffort = core.modelLive.effort;
          core.modelLive = { provider: p.provider, model: landed.config.model, ...(landed.config.reasoningEffort !== undefined ? { effort: landed.config.reasoningEffort } : {}) };
          const strippedEffort = p.config.reasoningEffort !== undefined && landed.config.reasoningEffort === undefined;
          const effortNote = strippedEffort
            ? landed.note
            : effortResetNote(fromEffort, core.modelLive.effort) + landed.note;
          emit();
          appendHistory({ kind: "notice", text: `供应商切换已在运行收束时落地——下一轮的请求走 ${p.provider}/${landed.config.model}\n  （task 工具的子代理在下次会话前仍走原端点）${effortNote}${settleGuard.note}\n${core.providerCmd.PROVIDER_SWITCH_CACHE_NOTE}` }); // ω99-166f-ii: #5
        }
      }
    }
  };

  // M55 §B7: /model [name] — bare lists the switchable matrix (profile
  // defaults + WUDAO_MODEL); with an argument the switch writes the M28
  // model_change entry and reaches the provider through onModelSwitch
  // (idle → now; mid-run → parked for run settle; either way the NEXT
  // request carries the new model).
  const modelCommand = (cmd: ModelCmd): SubmitOutcome => {
    const list = core.o.availableModels ?? availableModels();
    if (cmd.name === "") {
      appendHistory({ kind: "notice", text: formatModelList(list, core.modelLive) });
      return "notice";
    }
    // M57 §2: the argument may be a NAME or a NUMBER (the 1-based
    // ordinal the listing prints). Same-endpoint switches only: baseURL
    // + API key are provider-bound, a cross-provider pick explains the
    // restart (resolveModelArgument carries the message).
    // 0.3.31 kimi-400: the guard's "current" falls back to the
    // statusline pair exactly like the /provider case below — an
    // unseeded core.modelLive alone left provider undefined, which fails
    // sameProviderModels OPEN (the full matrix) and a cross-provider
    // pick then relabeled config.provider without moving the endpoint.
    // Deliberately NO fail-closed refusal beyond this: a config with NO
    // provider (an anonymous custom endpoint) resolves against the full
    // matrix BY DESIGN — the §7 window catalog needs the relabel, and a
    // proxy endpoint serves whatever the user names.
    const currentProvider = core.modelLive.provider ?? core.o.statusline?.provider;
    const v = resolveModelArgument(list, cmd.name, { ...core.modelLive, ...(currentProvider !== undefined ? { provider: currentProvider } : {}) });
    if (!v.ok) {
      appendHistory({ kind: "notice", text: v.error });
      return "notice";
    }
    const selection: ModelSelection = { model: v.choice.model, provider: v.choice.provider };
    return applyModelSwitch(selection, `模型 → ${v.choice.provider}/${v.choice.model}`); // ω99-195: #3（中文尾 applyModelSwitch 组装零触）
  };

  // M63 §A: /provider [name] — bare lists the profile matrix with status
  // dots (configured / missing-key / needs-endpoint + the current one);
  // with an argument the switch validates UP FRONT (unknown profile,
  // missing key — refused immediately, naming the fix), then applies at
  // the turn boundary: idle → now; busy → parked for run settle;
  // mid-stream (a model call in flight) → refused for a REAL switch —
  // the 0.3.33 same-name key refresh is the carve-out (it parks too).
  const providerCommand = (cmd: ProviderCmd): SubmitOutcome => {
    const currentProvider = core.modelLive.provider ?? core.o.statusline?.provider;
    if (cmd.name === "") {
      const resolve = core.o.onProviderSwitch?.resolve ?? core.providerCmd.envOnlyProviderResolver(process.env);
      const text = core.providerCmd.formatProviderList(core.providerCmd.providerRows(process.env, resolve), currentProvider);
      appendHistory({
        kind: "notice",
        text: core.o.onProviderSwitch === undefined
          ? `${text}\n  (switching unavailable in this frontend — no provider construction seam)`
          : text,
      });
      return "notice";
    }
    // 2026-12-03（报障「输入框切换模型失败」）：跨端点点位携带所点模型——
    // /provider <id> [model]。旧语法只带 id，切换落在目标家的默认模型
    // （点的 glm-5.4 落成 glm-5.3），点位像丢了。裸 /provider <id> 的
    // 旧行为（落默认模型）保持——ProviderDetail 的「切换到该供应商」钮
    // 与手工命令都靠它。
    const providerTokens = cmd.name.trim().split(/\s+/);
    const rawProviderName = providerTokens[0] ?? "";
    const pickedModel = providerTokens.length > 1 ? providerTokens.slice(1).join(" ") : undefined;
    const v = core.providerCmd.validateProviderName(rawProviderName);
    if (!v.ok) {
      appendHistory({ kind: "notice", text: v.error });
      return "notice";
    }
    const seam = core.o.onProviderSwitch;
    // M63 §C carve-out: on the wizard boot's placeholder the session is
    // NOT really "on" its nominal provider (no key has ever
    // authenticated) — a same-name switch must resolve-then-rebuild like
    // any other, or the just-saved key never reaches the live config and
    // the first prompt calls the endpoint with the placeholder key (raw
    // 401). Only a genuinely keyed same-provider switch is the no-op.
    // 0.3.32c kimi-401: the second same-name leg — the credentials file
    // now holds a key the live pool lacks (the settings page just saved
    // it; the pool may be the T0 cross-provider fallback's mislabeled
    // borrow of the OLD provider's key). Re-resolve picks the saved key
    // up; without the leg the 401 persists until a restart.
    const sameNameRefresh =
      v.name === currentProvider && (seam?.keyRefreshPending?.() === true || seam?.configRefreshPending?.() === true);
    // 0.3.33 kimi-401 (second layer): the mid-stream refusal below is
    // spec §A for a REAL switch — never move the endpoint under a
    // streaming call. But the same-name KEY refresh is
    // settings-originated and endpoint-preserving, and its only trigger
    // (the settings page's one-shot submit) fires exactly when the user
    // saves — which is overwhelmingly mid-retry, i.e. mid-stream. The
    // one-shot died at this guard and the saved key never landed (every
    // later prompt kept the borrowed pool → 401 forever). The refresh
    // falls through to applyProviderSwitch, which PARKS it when busy and
    // lands the rebuild at run settle.
    if (core.modelInFlight && !sameNameRefresh) {
      appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /provider（任务进行中）" });
      return "notice";
    }
    if (v.name === currentProvider && seam?.isPlaceholderLive?.() !== true && !sameNameRefresh) {
      // 2026-12-03：同名且点位带模型 → 就是 /model 的意图（picker 的
      // 路由保证跨端点才走 /provider，这里只兜手工输入的同形命令）。
      if (pickedModel !== undefined) {
        const list = core.o.availableModels ?? availableModels();
        const mv = resolveModelArgument(list, pickedModel, { provider: v.name });
        if (!mv.ok) {
          appendHistory({ kind: "notice", text: mv.error });
          return "notice";
        }
        return applyModelSwitch({ model: mv.choice.model, provider: v.name }, `模型 → ${v.name}/${mv.choice.model}`);
      }
      appendHistory({ kind: "notice", text: `（已在 ${v.name} 上——/model 在其内切换模型；/provider <name> 换端点）` }); // ω99-166f-ii: #15
      return "notice";
    }
    if (seam === undefined) {
      appendHistory({ kind: "notice", text: `（此前端不支持切换供应商——没有供应商构建接口；用 --provider ${v.name} 重启即可）` }); // ω99-166f-ii: #16
      return "notice";
    }
    const r = seam.resolve(v.name);
    if (!r.ok) {
      appendHistory({ kind: "notice", text: `⚠️ 拒绝切换到 provider ${v.name}：${r.error}` }); // ω99-166c-iii: #10
      return "notice";
    }
    // 0.3.32c: a same-name KEY refresh keeps the session's model — the
    // resolve lands the profile default, which would silently reset a
    // /model pick (kimi-for-coding → k3-256k) when only the key moved.
    // Kept only when the pick is still in the target's matrix.
    let config =
      sameNameRefresh &&
      core.modelLive.model !== undefined &&
      core.modelLive.model !== r.config.model &&
      (core.o.availableModels ?? availableModels()).some((c) => c.provider === v.name && c.model === core.modelLive.model)
        ? { ...r.config, model: core.modelLive.model }
        : r.config;
    // 2026-12-03：点位带模型 → 校验在场后覆盖（缺省保持默认模型行为）。
    // 不在矩阵 → 拒绝整次切换（fail-closed：用户点的是这个模型，静默落
    // 默认模型就是本次报障的病根）。
    if (pickedModel !== undefined) {
      const inMatrix = (core.o.availableModels ?? availableModels()).some((c) => c.provider === v.name && c.model === pickedModel);
      if (!inMatrix) {
        const theirs = sameProviderModels(core.o.availableModels ?? availableModels(), v.name).map((c) => c.model).join(", ");
        appendHistory({ kind: "notice", text: `⚠️ /provider ${v.name} ${pickedModel}：该模型不在 ${v.name} 的可切换清单（${theirs}）——先在设置里加模型` });
        return "notice";
      }
      config = { ...config, model: pickedModel };
    }
    return applyProviderSwitch(
      config,
      v.name,
      `供应商 → ${v.name} (${config.model})`, // ω99-199: #3；ω99-311: 称谓产品级统一（随 web 310）
      // 0.3.32c: a cross-provider switch that borrowed the session's key
      // pool (no target file key) names the 401 risk and the fix.
      r.borrowedKeyPool === true ? core.providerCmd.borrowedKeyPoolNote(v.name) : undefined,
    );
  };

  // M55 §B7: /effort [level] — the reasoning-effort switch (matrix levels
  // low|medium|high|max|none); thinking_level_change entry + the same
  // next-turn semantics as /model.
  const effortCommand = (cmd: EffortCmd): SubmitOutcome => {
    if (cmd.level === "") {
      appendHistory({ kind: "notice", text: formatEffortList(core.modelLive.effort) });
      return "notice";
    }
    const v = resolveEffortArgument(cmd.level);
    if (!v.ok) {
      appendHistory({ kind: "notice", text: v.error });
      return "notice";
    }
    return applyModelSwitch({ effort: v.level }, `effort → ${v.level}`);
  };

  // 推理档三级配置 S4: /language [reply|reasoning <mode>] — the session
  // language lane (双旋钮; bare = status). core.modelLive's twin: the mutation
  // lands on core.languageLive NOW, the NEXT submit's transient blocks fold it
  // (session > env by construction; the ablation env stays live-checked).
  const languageCommand = (cmd: LanguageCmd): SubmitOutcome => {
    if (cmd.args === "") {
      appendHistory({ kind: "notice", text: formatLanguageStatus(languageFold()) });
      return "notice";
    }
    const v = resolveLanguageArgument(cmd.args);
    if (!v.ok) {
      appendHistory({ kind: "notice", text: `⚠️ ${v.error}` });
      return "notice";
    }
    core.languageLive = { ...core.languageLive, ...v.pref };
    const knob = v.pref.reply !== undefined ? `reply → ${v.pref.reply}` : `reasoning → ${v.pref.reasoning}`;
    appendHistory({ kind: "notice", text: `language ${knob} — 会话级覆盖，下一轮生效（裸 /language 看当前双旋钮）` });
    return "notice";
  };

  return {
    contextSwitchGuard, selectionContextWindow, applyModelSwitch, applyProviderSwitch, effortResetNote,
    settleParkedSwitches, modelCommand, providerCommand, effortCommand, languageCommand,
  };
}
