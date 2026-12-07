// packages/providers/src/model-fallback.ts — M62 §7 有序模型 fallback 链（r1a
// Task 3 从 openai-compatible.ts 工厂原样抽出，三工厂共用）。
//
// 模型故障 ≠ 凭据故障：本链与 M56 key 池正交（池在同一个模型内轮换 key；
// 链在梯子放弃后换模型）。语义与抽出前的 openai 工厂逐字段等价：
//   - 主模型自己的重试梯子耗尽且错误 fallback-ELIGIBLE（模型类：5xx/overload/
//     404/transport —— 不是 key 类 401/403、不是 abort、不是上下文溢出）后，
//     调用改试链中下一个配置的模型；
//   - 主模型连续失败 2 次后（sticky streak=2），后续调用直接从第一个 fallback
//     开始（一次失败下轮仍先试主模型）；只有主模型成功才清零 streak；
//   - fallback 调用的 usage receipt 打标注（fallbackModel + fallbackFrom），
//     /cost 与轮 receipt 能显示；M70 §2：fallback 行以 FALLBACK 的名字应答 ——
//     loop 的 usage-anchor 守卫看到模型切换即弃锚。
// 红线：fallback 只在失败路径生效，请求序列化零触碰（前缀缓存字节稳定）——
// 换模型只换 leg 配置，绝不改写请求字节。
//
// ═══ 真机缺陷修（2026-11-25，小精灵车道 56/71 轮全错）═══
// 病根两件（都在本文件）：
//  ① **焊死不恢复**：streak 到 2 之后每次调用都从第一条 fallback 起跳，主腿
//     永不再试；而 streak 只有主腿成功才清零——一次瞬时故障（429/过载）两拍
//     就被焊成永久降级，直到进程重启。修：焊死有期限（pinRecoveryMs，缺省
//     5 分钟）——期满后的下一次调用重新先试主腿（恢复探针）；探针失败即续焊
//     重新计时，成功则回正。
//  ② **主腿死因被盖**：全链失败抛的是最后一条腿的错误——配置了别家模型名
//     （同供应商链把它发去本供应商网关 → 「模型不存在」）时，用户看到的是
//     fallback 的错，主模型真正为什么挂无从得知。修：抛出的仍是最后一条腿的
//     错误对象（既有语义/类型判定零变），但多条腿失败时附 `fallbackTrail`
//     （每条腿的标签与错误）——错误尾/诊断面能看见全链。
// 另：链从「同供应商换模型名」扩到可挂**跨供应商腿**（dispatcher 组装，
// `fallbackProviders`）——本文件的链执行器与腿的来源无关。
import type { AssistantMessage, ModelClient, ModelInput, ModelStreamEvent, ModelUsage } from "@wudao-org/core";
import type { ProviderConfig } from "./config.js";
// r1b A1: 判定从 openai-compatible 下沉到 model-failure —— 消除
// openai-compatible ↔ model-fallback 的 import 环（语义零变，同一函数体）。
import { isModelFallbackEligible } from "./model-failure.js";

/** Consecutive primary failures after which the chain skips straight to the
 *  first fallback ("连续失败" — one blip retries the primary next call). */
export const FALLBACK_PIN_STREAK = 2;

/** 焊死期限（ms）：期满后的下一次调用重新先试主腿（恢复探针）。真机定谳：
 *  无期限的焊死把两拍瞬时故障变成进程级永久失声。 */
export const FALLBACK_PIN_RECOVERY_MS = 5 * 60_000;

/** One protocol adapter's per-model leg client: the shared retry ladder rides
 *  INSIDE each leg — the chain swaps the model only after a leg's ladder gave
 *  up. Both paths required (all three protocol adapters ship generate+stream). */
export interface StreamingModelClient extends ModelClient {
  stream(input: ModelInput): AsyncGenerator<ModelStreamEvent>;
}

/** 一条腿：同供应商换模型的腿由各协议工厂提供；跨供应商腿由 dispatcher 用
 *  那家自己的完整配置（key/网关/协议）构造。 */
export interface FallbackLeg {
  readonly client: StreamingModelClient;
  readonly model: string;
  readonly primary: boolean;
  /** 人读标签（轨迹/诊断用）：同供应商腿 = 模型名；跨供应商腿 = provider/model。 */
  readonly label: string;
}

/** The seam each factory provides: build one leg for one (model-swapped)
 *  config. `config.fallbackModels` stays the single configuration surface —
 *  the decorator never invents a second one. */
export type ModelClientFactory = (config: ProviderConfig) => StreamingModelClient;

export interface FallbackChainOptions {
  /** 腿序推进的 eligible 判据（同供应商 = isModelFallbackEligible；跨供应商 =
   *  isCrossProviderFallbackEligible——别家的凭据/配额是独立的）。 */
  readonly eligible: (err: unknown) => boolean;
  /** 注入钟（缺省 Date.now）——焊死期限的时间口径；测试注入假钟。 */
  readonly now?: () => number;
  /** 焊死多久后重新先试主腿（缺省 FALLBACK_PIN_RECOVERY_MS）。 */
  readonly pinRecoveryMs?: number;
}

/** 全链失败时附在错误上的轨迹（additive——不改错误类型，不改既有消息）。 */
export interface FallbackTrailEntry {
  readonly leg: string;
  readonly error: string;
}

/** 读错误上的回退轨迹（withFallbackChain 全链失败时附）；没有 → 空串。
 *  错误面用：`(error: …)` 尾/历史错误行后面带上全链——主模型真正为什么挂
 *  不再被最后一条 fallback 的错盖住（真机 2026-11-25：用户只看到 fallback 的
 *  「1211 模型不存在」，主模型的 429/过载无从得知）。 */
export function formatFallbackTrail(err: unknown): string {
  const trail = (err as { fallbackTrail?: unknown } | null)?.fallbackTrail;
  if (!Array.isArray(trail) || trail.length < 2) return "";
  const parts = trail.map((t) => {
    const e = t as FallbackTrailEntry;
    return typeof e?.leg === "string" ? `${e.leg} → ${String(e.error)}` : "";
  }).filter((x) => x !== "");
  return parts.length > 1 ? `；回退链（主→备）：${parts.join("；")}` : "";
}

const describeError = (err: unknown): string =>
  err instanceof Error ? `${err.name}: ${err.message}`.slice(0, 200) : String(err).slice(0, 200);

/** 链执行器：按序试腿；焊死/恢复探针；usage 标注；全链失败抛最后一条腿的
 *  错误并附轨迹。腿的来源（同供应商/跨供应商）对执行器透明。 */
export function withFallbackChain(legs: readonly FallbackLeg[], opts: FallbackChainOptions): StreamingModelClient {
  const now = opts.now ?? Date.now;
  const pinRecoveryMs = opts.pinRecoveryMs ?? FALLBACK_PIN_RECOVERY_MS;
  const primaryModel = legs[0]?.model ?? "";
  let primaryFailStreak = 0;
  let pinnedAt: number | null = null;
  // 起点：未焊死 → 主腿；焊死且在期限内 → 第一条 fallback；焊死期满 → 恢复
  // 探针（重新先试主腿——成败见下方两处落点）。
  const startAt = (): number => {
    if (primaryFailStreak < FALLBACK_PIN_STREAK || legs.length <= 1) return 0;
    if (pinnedAt !== null && now() - pinnedAt < pinRecoveryMs) return 1;
    return 0;
  };
  const onPrimaryFailed = (): void => {
    primaryFailStreak += 1;
    pinnedAt = now();
  };
  const annotateUsage = (input: ModelInput, leg: FallbackLeg): ModelInput => ({
    ...input,
    onUsage: input.onUsage === undefined
      ? undefined
      // M70 §2: a failover row answers under the FALLBACK's name — the loop's
      // usage-anchor guard (a) sees the model switch and drops the anchor.
      : (u: ModelUsage) => input.onUsage?.({ ...u, model: leg.model, fallbackModel: leg.model, fallbackFrom: primaryModel }),
  });
  const attachTrail = (lastErr: unknown, trail: readonly FallbackTrailEntry[]): unknown => {
    if (trail.length < 2) return lastErr; // 单腿失败：错误原样（零噪音）
    try {
      Object.defineProperty(lastErr, "fallbackTrail", { value: trail, enumerable: false, writable: false, configurable: true });
    } catch {
      /* 不可扩展的错误对象：轨迹丢弃，错误照抛 */
    }
    return lastErr;
  };

  return {
    // M70 §2: the client's primary model identity (the loop's usage-anchor
    // guards compare it against the answering model on each usage row).
    modelId: primaryModel,
    async generate(input: ModelInput): Promise<AssistantMessage> {
      const trail: FallbackTrailEntry[] = [];
      let lastErr: unknown;
      for (let i = startAt(); i < legs.length; i += 1) {
        const leg = legs[i]!;
        const callInput = leg.primary ? input : annotateUsage(input, leg);
        try {
          const out = await leg.client.generate(callInput);
          if (leg.primary) {
            primaryFailStreak = 0;
            pinnedAt = null;
          }
          return out;
        } catch (err) {
          if (!opts.eligible(err)) throw err;
          if (leg.primary) onPrimaryFailed();
          trail.push({ leg: leg.label, error: describeError(err) });
          lastErr = err;
        }
      }
      throw attachTrail(lastErr, trail);
    },

    // M62 §7: the stream path mirrors generate; a fallback is only possible
    // BEFORE the first yielded delta (a post-delta break is rethrown —
    // replaying would duplicate output). The done message is always the last
    // attempt's.
    async *stream(input: ModelInput): AsyncGenerator<ModelStreamEvent> {
      const trail: FallbackTrailEntry[] = [];
      let lastErr: unknown;
      for (let i = startAt(); i < legs.length; i += 1) {
        const leg = legs[i]!;
        const callInput = leg.primary ? input : annotateUsage(input, leg);
        let produced = false;
        try {
          for await (const ev of leg.client.stream(callInput)) {
            if (ev.type === "reasoning_delta" || ev.type === "text_delta") produced = true;
            yield ev;
          }
          if (leg.primary) {
            primaryFailStreak = 0;
            pinnedAt = null;
          }
          return;
        } catch (err) {
          if (produced || !opts.eligible(err)) throw err;
          if (leg.primary) onPrimaryFailed();
          trail.push({ leg: leg.label, error: describeError(err) });
          lastErr = err;
        }
      }
      throw attachTrail(lastErr, trail);
    },
  };
}

/** Wrap one protocol adapter's per-model leg factory with the ordered
 *  model-fallback chain. Zero `fallbackModels` = a one-leg chain: the wrapper
 *  is pass-through shape (same error, one extra async frame, no behavior
 *  change). */
export function withModelFallback(
  makeClient: ModelClientFactory,
  config: ProviderConfig,
  chainOpts: Pick<FallbackChainOptions, "now" | "pinRecoveryMs"> = {},
): StreamingModelClient {
  // 有序链：主模型 + fallbackModels（过滤与主模型相同的项，与抽出前同款）。
  // 各 leg 共享同一 key 池/梯子选项 —— 池在模型内换 key，链在梯子放弃后换模型。
  const fallbacks: readonly string[] = (config.fallbackModels ?? []).filter((m) => m !== config.model);
  const legs: readonly FallbackLeg[] = [
    { client: makeClient(config), model: config.model, primary: true, label: config.model },
    ...fallbacks.map((m) => ({ client: makeClient({ ...config, model: m }), model: m, primary: false, label: m })),
  ];
  return withFallbackChain(legs, { eligible: isModelFallbackEligible, ...chainOpts });
}
