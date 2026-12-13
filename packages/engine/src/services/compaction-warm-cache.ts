// Omp 调研 r7（cacheWarmSuffixTokens）—— 引擎侧 warm-cache 追踪器（服务装配层，零 I/O）。
//
// 主车道 usage 行（ModelUsage.cacheHitTokens，CacheWasteTurn 的同源字段）是
// warm-prefix 守卫（@wudao-org/core 的 warm-prefix-guard.ts）的唯一输入。
// 追踪器持有「最近一次主车道命中的 token 数」：
//   · observe —— session.ts 的模型包装 onUsage 缝在每条主车道回执上调用
//     （子代理行已在上游过滤）；
//   · invalidate —— 压缩边界落地（agent-driver 的 compacted 事件，紧邻
//     prefixLedger.declare("compaction")）后调用：前缀已改写，旧命中数不再
//     描述任何现存缓存段；
//   · snapshot —— 消费面（/compact 的 manualCompact options.cacheState）：
//     undefined = 无活动 warm 状态（守卫 no-op，行为逐字节不变）。
//
// 与缓存时钟（cold-cache / cache-clock.ts）的配合：时钟判 expired 时前缀
// 重写已不可避免，此刻压缩边际缓存代价为零——消费方应在时钟过期后不再把
// snapshot 当作约束（或 invalidate）；本追踪器不自己看时钟，保持单一职责。

/** 只读快照形状：直接喂给 core 的 WarmPrefixCacheState。 */
export interface WarmCacheSnapshot {
  readonly hitTokens: number;
}

export interface WarmCacheTracker {
  /** 记录最近一次主车道 usage 回报的命中 token（负值钳 0）。 */
  observe(usage: { readonly cacheHitTokens: number }): void;
  /** 作废当前快照（压缩边界 / 前缀改写后）。 */
  invalidate(): void;
  /** 当前快照；undefined = 无活动 warm 状态（守卫 no-op）。 */
  snapshot(): WarmCacheSnapshot | undefined;
}

export function createWarmCacheTracker(): WarmCacheTracker {
  let current: WarmCacheSnapshot | undefined;
  return {
    observe(usage) {
      current = { hitTokens: Math.max(0, Math.floor(usage.cacheHitTokens)) };
    },
    invalidate() {
      current = undefined;
    },
    snapshot() {
      return current;
    },
  };
}
