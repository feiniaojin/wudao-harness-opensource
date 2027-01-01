// M0（2026-12-31 读文件 token 效率弧）：live-07 的五个「弯路」指标——全部从
// 既有 LoopEvent 算，循环零埋点。repeatReads 是「重复读一圈」的直接证据
// （loopDetected 在健康跑里几乎恒 0，区分度不够，故加它）。
import type { LoopEvent } from "@wudao-org/core";

export interface WanderingMetrics {
  readonly modelCalls: number;
  readonly toolCalls: number;
  readonly toolErrors: number;
  readonly loopDetected: number;
  readonly repeatReads: number;
}

/** repeatReads = 每个 read_file path 的调用数之和减一（同一 path 重读的证据）。
 *  路径按模型写的 `input.path` 原样分组；非字符串路径退回 JSON.stringify。 */
export function wanderingMetrics(events: readonly LoopEvent[]): WanderingMetrics {
  let modelCalls = 0;
  let toolCalls = 0;
  let toolErrors = 0;
  let loopDetected = 0;
  const readsByPath = new Map<string, number>();
  for (const e of events) {
    if (e.type === "usage") modelCalls += 1;
    else if (e.type === "tool_call_started") {
      toolCalls += 1;
      if (e.toolName === "read_file") {
        const key = typeof e.input.path === "string" ? e.input.path : JSON.stringify(e.input.path ?? null);
        readsByPath.set(key, (readsByPath.get(key) ?? 0) + 1);
      }
    } else if (e.type === "tool_call_finished" && e.isError) toolErrors += 1;
    else if (e.type === "loop_detected") loopDetected += 1;
  }
  let repeatReads = 0;
  for (const n of readsByPath.values()) if (n > 1) repeatReads += n - 1;
  return { modelCalls, toolCalls, toolErrors, loopDetected, repeatReads };
}

export interface TokenMetrics {
  readonly promptTokens: number;
  readonly cacheHitTokens: number;
  readonly cacheMissTokens: number;
  readonly completionTokens: number;
}

/** 2027-01-01 A/B 度量：把 usage 事件按调用求和——promptTokens 是「喂进去的
 *  上下文总量」（含缓存命中），cacheMiss 是新算的部分；completionTokens 缺省记 0。
 *  纯函数、零埋点，直接进 live 套件 metrics 与 last.json。 */
export function tokenMetrics(events: readonly LoopEvent[]): TokenMetrics {
  let promptTokens = 0;
  let cacheHitTokens = 0;
  let cacheMissTokens = 0;
  let completionTokens = 0;
  for (const e of events) {
    if (e.type !== "usage") continue;
    promptTokens += e.usage.promptTokens;
    cacheHitTokens += e.usage.cacheHitTokens;
    cacheMissTokens += e.usage.cacheMissTokens;
    completionTokens += e.usage.completionTokens ?? 0;
  }
  return { promptTokens, cacheHitTokens, cacheMissTokens, completionTokens };
}
