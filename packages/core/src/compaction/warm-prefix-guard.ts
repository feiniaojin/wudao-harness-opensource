// Omp 调研 r7（cacheWarmSuffixTokens）—— warm-prefix 受害者守卫（纯函数，零 I/O）。
//
// 出处：Omp 压缩的 cacheWarmSuffixTokens 守卫——压缩不得碰当前正在命中缓存
// 的尾段：删掉热缓存段 = 下一请求从改写点起全量 miss，比不压缩更贵。我们的
// tier-0/tier-1 此前不看缓存状态，可能冻结掉热前缀里的工具结果，造成一次
// 未声明的缓存断裂（违反 M24 的缓存代价声明纪律）。
//
// 语义（与 Omp 的后缀窗口对齐）：命中窗口是「最近 hitTokens 个 token」的消
// 息段——从消息列表尾部向前走，累计 token 超过 hitTokens 之前的消息都在窗
// 口内。窗口内消息是 cache-hot 的受害者禁区；比窗口更老的候选照常可压（更
// 老的段要么本就不在缓存里，要么守卫放行后由调用方的缓存经济学决策兜底）。
//
// 守卫是**咨询性**（advisory）的：压缩管线在 tier-0/tier-1 施加于某消息区间
// 前咨询；被拦则该区间跳过（更老、窗口外的区间仍可压）。与既有面的配合：
//   · headKeep（KV 缓存弧）：保住**头部**前缀——本守卫保住**尾部**命中段，
//     两个方向互补；
//   · 缓存时钟（compaction-usage.ts B2）：缓存将逝窗口内压缩边际成本最低
//     ——时钟判 expired 时调用方应 invalidate/不传 cacheState，守卫自然放行。
//
// 无 cacheState / hitTokens ≤ 0 → no-op（向后兼容，行为逐字节不变）。

import type { AgentMessage } from "../types.js";
import { charCountTokens, messageCharCount, messageImagesTokens } from "./compaction-estimation.js";

/** 当前缓存命中状态：最近一次主车道 usage 回报的 cacheHitTokens。 */
export interface WarmPrefixCacheState {
  readonly hitTokens: number;
}

/** 守卫裁决。 */
export interface WarmPrefixGuardVerdict {
  readonly victimAllowed: boolean;
  readonly reason?: string;
}

/** 逐消息 token 估计（与 usage-calibration 的 baseEstimate 同一口径）。 */
function estimateOf(m: AgentMessage): number {
  return Math.ceil(charCountTokens(messageCharCount(m))) + messageImagesTokens(m);
}

/**
 * 命中窗口边界：最小的下标 b，使 messages[b..] 全部落在「最近 hitTokens 个
 * token」的窗口内（部分重叠的消息也算窗口内——保守方向）。hitTokens ≤ 0
 * 或空列表 → 无窗口：返回 messages.length（无消息受保护）。纯函数。
 */
export function warmSuffixBoundary(messages: readonly AgentMessage[], hitTokens: number): number {
  if (hitTokens <= 0 || messages.length === 0) return messages.length;
  // 从尾回走：tail = 消息 i 之后已累计的 token；消息 i 在窗口内 ⟺ tail < hitTokens。
  let tail = 0;
  let b = messages.length;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (tail >= hitTokens) break;
    b = i;
    tail += estimateOf(messages[i]!);
  }
  return b;
}

/**
 * 受害者咨询判定：victimMessages 是**候选受害区间**（压缩管线选出的、最老
 * 的一批待清除/待桩化消息）。候选全部落在命中窗口内 → 拦截；区间头比窗口
 * 更老 → 放行（老的那段照常可压）。无 cacheState → no-op 放行。
 *
 * 注意：本函数按区间自身的尾端计算窗口，是**保守低估**（区间之后还有更新、
 * 至少同样热的消息时，真实窗口更靠前）——「拦」是确定的，「放」需要调用方
 * 保证传入了完整的待压区间或改用 warmSuffixBoundary 在全量历史上精确切分
 * （tier-0/tier-1 的接线即后者）。
 */
export function warmPrefixGuard(
  victimMessages: readonly AgentMessage[],
  cacheState: WarmPrefixCacheState | undefined,
): WarmPrefixGuardVerdict {
  if (cacheState === undefined) return { victimAllowed: true };
  if (victimMessages.length === 0) return { victimAllowed: true };
  const hitTokens = Math.max(0, Math.floor(cacheState.hitTokens));
  if (hitTokens <= 0) return { victimAllowed: true };
  const b = warmSuffixBoundary(victimMessages, hitTokens);
  if (b > 0) {
    return {
      victimAllowed: true,
      reason: `oldest ${b} of ${victimMessages.length} victim messages precede the ${hitTokens}-token cache-hit window`,
    };
  }
  return {
    victimAllowed: false,
    reason: `all ${victimMessages.length} victim messages fall inside the ${hitTokens}-token cache-hit window — deleting them breaks the currently-hitting prefix (a full cold miss costs more than not compacting)`,
  };
}
