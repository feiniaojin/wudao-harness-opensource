// engine/protocol/probe —— 探针遥测的 wire 类型 + cat 域常量（P5 T5.2 自
// server/probe.ts 迁入：engine 侧消费迫使下沉，server re-export 保面——单一
// 事实源在此，PROBE_CATS 是运行时常量）。
/** 探针类别（PB-1 的 cat 域，单一来源）。 */
export const PROBE_CATS = ["model", "tool", "ui", "system", "agent"] as const;
export type ProbeCat = (typeof PROBE_CATS)[number];

/** 一条探针事件（PB-1 ProbeEvent 的 wire 镜像——结构端口，不 import core）。
 *  `data` 是探针自带的自由负载（JSON 可序列化），server 原样中继。 */
export interface ProbeEventWire {
  readonly ts: number;
  readonly cat: ProbeCat;
  readonly name: string;
  readonly sessionId?: string;
  readonly lane?: string;
  readonly data: Record<string, unknown>;
  readonly dur?: number;
}

/** 宿主挂载的探针 bus 面（PB-1 ProbeBus 的结构镜像；stats 按 name 计数——
 *  {count, lastTs}，与探针名一对一）。 */
export interface UiProbeBusPort {
  emit(e: ProbeEventWire): void;
  subscribe(cat: ProbeCat | "*", cb: (e: ProbeEventWire) => void): () => void;
  recent(cat?: string, limit?: number): readonly ProbeEventWire[];
  stats(): Record<string, { count: number; lastTs: number }>;
}
