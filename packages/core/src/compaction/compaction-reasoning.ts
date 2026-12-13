// Omp 调研 r7（41-omp-kimi-code）Item 2 —— tier-reasoning 域件：thinking 块
// 整体省略（Omp shake compaction 的 reasoning-elision 段，wudao 化）。
// 定位：pre-tier-0 的**免费**层 —— 比 tier-0（30k+ 字符工具结果 → 冻结标记）
// 与 tier-1（1k+ 字符 → 桩）更便宜；推理优先（本项目核心命题）下 reasoning
// 常是最大的上下文消费者，整体省略是单位字节回收成本最低的压缩动作。
// 纪律（与 house 各层一致）：
//   · REQUEST-ONLY —— 本层只产出模型可见投影（loop 在 buildModelInput 缝应
//     用）；持久化历史（session JSONL 的来源）保留完整 reasoning（M24
//     「模型可见 ≠ 持久化」，byte-compare 钉死）。
//   · 纯函数 + 幂等 —— 标记是 reasoning 字节数的纯函数，append-only 历史
//     上重推导字节不变（resume/跨 run 缓存稳定）；已省略（reasoning 以
//     REASONING_ELIDED_PREFIX 开头）的跳过。
//   · 边界复用 floorCutoff —— M52 配对安全 cutoff 夹 ω-3b 桩下限：与
//     tier-0/1 对「旧」的判定一致；最近 K 轮（keepRecent 消息窗，缺省 6）
//     的 reasoning 原样保留。
//   · 最旧优先 + 预算停 —— 与 clearTier 同形：估算一装下就停，多省一字节
//     都是白丢的推理上下文。
//   · 缓存代价声明（M24）：武装时旧字节被改写 → 一个冷转；此后推导确定
//     性 ⇒ 前缀稳定（loop 侧盖 coldTurnExpected 归因）。
import type { AgentMessage } from "../types.js";
import type { ModelToolDefinition } from "../tools/tool.js";
import { floorCutoff } from "./compaction-tiers.js";
import { REASONING_ELIDED_PREFIX, formatReasoningElidedMarker } from "./compaction-markers.js";
import { charCountTokens, countChars, estimateTokens } from "./compaction-estimation.js";

/** 低于此字符数的 reasoning 不省略（标记本身 ~30 字符，更短的省略是负收益）。 */
export const REASONING_ELISION_MIN_CHARS = 512;

/** The reasoning fields' own token estimate (script-aware, same accounting as
 *  estimateTokens). occupancy 的 estimateTokens/messageCharCount 刻意不计
 *  reasoning（摘要预算同理）——本函数是 reasoning 感知的度量面，只有本层
 *  与武装判定用它；不改任何既有估算语义。 */
export function reasoningTokensOf(messages: readonly AgentMessage[]): number {
  let tokens = 0;
  for (const m of messages) {
    if (m.role !== "assistant" || m.reasoning === undefined) continue;
    tokens += charCountTokens(countChars(m.reasoning));
  }
  return Math.ceil(tokens);
}

export interface ReasoningElisionOptions {
  /** 最近 N 条消息的 reasoning 原样保留（活跃工作集）。缺省 6（与 tier-0/1
   *  的 keepRecent 同一扇面 —— ≈ K=2 轮）。 */
  readonly keepRecent?: number;
  /** 只省略长于 N 字符的 reasoning。缺省 REASONING_ELISION_MIN_CHARS。 */
  readonly minChars?: number;
  /** 预算（token）：reasoning 感知估算一装下即停（最便宜层赢）。缺席 →
   *  省略全部候选。 */
  readonly fitsTokens?: number;
  /** 估算输入（system prompt + 工具定义）——仅 fitsTokens 需要。 */
  readonly systemPrompt?: string;
  readonly tools?: readonly ModelToolDefinition[];
}

export interface ReasoningElisionResult {
  readonly messages: readonly AgentMessage[];
  /** 省略的 reasoning 块数。 */
  readonly elided: number;
  /** 本次省略回收的 reasoning token 估算（武装判定的输入）。 */
  readonly tokens: number;
}

/** 整体省略旧的 assistant reasoning：换成冻结的 `[reasoning elided — N chars]`
 *  标记。纯 + 幂等 + 最旧优先 + 预算停；无 reasoning 的消息原引用直通。 */
export function elideReasoning(
  messages: readonly AgentMessage[],
  options: ReasoningElisionOptions = {},
): ReasoningElisionResult {
  const keepRecent = options.keepRecent ?? 6;
  const minChars = options.minChars ?? REASONING_ELISION_MIN_CHARS;
  const cutoff = floorCutoff(messages, keepRecent); // indices < cutoff are candidates
  const out: AgentMessage[] = [...messages];
  let elided = 0;
  let tokens = 0;
  // 与 tier-0 的 2026-12-02 perf 同构：预算检查只在「初始一次 + 每次省略后」
  // （省略之间估算不可能变）。
  const fitsBudget = (): boolean =>
    options.fitsTokens !== undefined
    && estimateTokens(options.systemPrompt ?? "", options.tools ?? [], out) + reasoningTokensOf(out) <= options.fitsTokens;
  if (fitsBudget()) return { messages: out, elided: 0, tokens: 0 };
  for (let i = 0; i < cutoff; i += 1) {
    const m = out[i];
    if (m === undefined || m.role !== "assistant") continue;
    if (m.reasoning === undefined || m.reasoning.length <= minChars) continue;
    if (m.reasoning.startsWith(REASONING_ELIDED_PREFIX)) continue; // idempotent
    out[i] = { ...m, reasoning: formatReasoningElidedMarker(m.reasoning.length) };
    elided += 1;
    tokens += charCountTokens(countChars(m.reasoning));
    if (fitsBudget()) break;
  }
  if (elided === 0) return { messages, elided: 0, tokens: 0 };
  return { messages: out, elided, tokens: Math.ceil(tokens) };
}
