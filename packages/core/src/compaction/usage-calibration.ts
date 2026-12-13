// Kimi Code r7 Item 1 —— usage 锚定的逐消息 token 校准（纯函数，零 I/O）。
//
// 出处：Kimi Code fullCompactionService.ts L992-1058 —— 逐消息 token 估计以
// assistant 消息携带的真实 usage 回报为锚：锚点处取精确值，锚点之间按 base
// 估计比例分摊增量，锚点之后的尾部保持 base。锚点回报做单调钳制（L1016-1020
// 的「向前单调不减」——一次错误采信旧低值 = 拿偏小计数约束下一请求）；
// usageAnchoredRequestTokens（L284）= 末锚回报 + 锚后估计，与 base 估算取
// max（过高估算是压缩阈值的安全方向，绝不低估）。
//
// 我们的缺口：compaction-estimation.ts 的 CJK 加权字符估算从不对照真实
// usage，长会话里漂移复利。本模块把校准做成纯函数基座：锚点由调用方从
// ModelUsage（ports/model-client.ts 的 onUsage 回执，promptTokens 减去
// system+tools 固定开销）构造；loop 侧 occupancyNow 的接线是后续工作
//（occupancyNow 调用点在 loop.ts，本轮不动）。
//
// 契约：
//   · reportedTokens 是**累计**口径——messages[0..messageIndex] 消息段的总
//     token（不含 system prompt / 工具 schema；调用方构造锚点时先减开销）；
//   · 锚点前（首个锚点之前）无下界约束 → 保持 base；
//   · 首锚 = max(base 累计, 回报)——低报不拉低曲线；
//   · 锚点间增量按 base 比例摊派，锚点消息吃精确残差（区段和恰等于增量）；
//   · 末锚之后保持 base；累计曲线全程单调不减。

import type { AgentMessage } from "../types.js";
import { charCountTokens, messageCharCount, messageImagesTokens } from "./compaction-estimation.js";

/** 一个 usage 锚点：到 messageIndex（含）为止的消息段真实 token 数。 */
export interface UsageAnchor {
  readonly messageIndex: number;
  readonly reportedTokens: number;
}

/** 单条消息的校准结果。 */
export interface CalibratedTokenEstimate {
  readonly messageIndex: number;
  /** 校准前的 base 估计（CJK 加权字符估算，逐条 ceil）。 */
  readonly baseTokens: number;
  /** 校准后的估计；无锚约束时 === baseTokens。 */
  readonly calibratedTokens: number;
  /** 该消息是否坐在锚点上（吃精确残差）。 */
  readonly anchored: boolean;
}

/** 逐条 base 估计（与 estimateTokens 的同一口径，逐条 ceil + 图片估算）。 */
function baseEstimate(m: AgentMessage): number {
  return Math.ceil(charCountTokens(messageCharCount(m))) + messageImagesTokens(m);
}

/** 锚点清洗：丢弃越界/非法项，按索引排序，累计口径单调不减钳制。 */
function sanitizeAnchors(messages: readonly AgentMessage[], anchors: readonly UsageAnchor[]): UsageAnchor[] {
  const valid = anchors.filter(
    (a) => Number.isInteger(a.messageIndex) && a.messageIndex >= 0 && a.messageIndex < messages.length,
  );
  valid.sort((x, y) => x.messageIndex - y.messageIndex);
  const out: UsageAnchor[] = [];
  let prev = 0;
  for (const a of valid) {
    // 同索引重复锚：保留钳制后的较大值；跨索引：单调不减。
    const rep = Math.max(Math.max(0, Math.floor(a.reportedTokens)), prev);
    const last = out[out.length - 1];
    if (last !== undefined && last.messageIndex === a.messageIndex) {
      out[out.length - 1] = { messageIndex: a.messageIndex, reportedTokens: rep };
    } else {
      out.push({ messageIndex: a.messageIndex, reportedTokens: rep });
    }
    prev = rep;
  }
  return out;
}

/**
 * 逐消息 token 校准：base 估计（CJK 加权估算）以 usage 锚点为真值约束。
 * 见文件头契约。纯函数：不改消息、不做 I/O；锚点数组乱序/含非法项皆安全。
 */
export function calibrateMessages(
  messages: readonly AgentMessage[],
  anchors: readonly UsageAnchor[],
): CalibratedTokenEstimate[] {
  const n = messages.length;
  const base = messages.map(baseEstimate);
  const baseCum = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i += 1) baseCum[i + 1] = (baseCum[i] ?? 0) + (base[i] ?? 0);
  const clean = sanitizeAnchors(messages, anchors);
  if (clean.length === 0) {
    return base.map((b, i) => ({ messageIndex: i, baseTokens: b, calibratedTokens: b, anchored: false }));
  }
  // 校准累计曲线：锚点之间线性插值（比例摊派），锚点处精确，锚点外沿 base 斜率。
  const cum = new Array<number>(n + 1).fill(0);
  const anchoredAt = new Set<number>(clean.map((a) => a.messageIndex));
  let anchorPos = 0; // 已落到曲线的锚点累计值
  let prevAnchorIdx = -1;
  for (let ai = 0; ai < clean.length; ai += 1) {
    const anchor = clean[ai]!;
    const idx = anchor.messageIndex;
    if (ai === 0) {
      // 首锚：锚点之前无下界 → base；锚点 = max(base 累计, 回报)。
      for (let i = 0; i <= idx; i += 1) cum[i] = baseCum[i] ?? 0;
      cum[idx + 1] = Math.max(baseCum[idx + 1] ?? 0, anchor.reportedTokens);
    } else {
      // 区段 (prevAnchorIdx..idx]：增量按 base 比例摊派，锚点吃残差。
      const span = idx - prevAnchorIdx;
      const segmentBase = (baseCum[idx + 1] ?? 0) - (baseCum[prevAnchorIdx + 1] ?? 0);
      const target = Math.max(anchorPos, anchor.reportedTokens);
      const delta = Math.max(0, target - anchorPos);
      if (segmentBase > 0) {
        for (let k = 1; k <= span; k += 1) {
          const i = prevAnchorIdx + k;
          cum[i + 1] = i === idx ? target : (cum[i] ?? 0) + (delta * (base[i] ?? 0)) / segmentBase;
        }
      } else {
        // 零内容区段：增量全部落在锚点消息上。
        for (let k = 1; k <= span; k += 1) cum[prevAnchorIdx + k + 1] = k === span ? target : (cum[prevAnchorIdx + k] ?? 0);
      }
    }
    anchorPos = cum[idx + 1] ?? 0;
    prevAnchorIdx = idx;
  }
  // 末锚之后：沿 base 斜率。
  for (let i = prevAnchorIdx + 1; i < n; i += 1) cum[i + 1] = (cum[i] ?? 0) + base[i]!;
  const out: CalibratedTokenEstimate[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push({
      messageIndex: i,
      baseTokens: base[i]!,
      calibratedTokens: (cum[i + 1] ?? 0) - (cum[i] ?? 0),
      anchored: anchoredAt.has(i),
    });
  }
  return out;
}

/** 校准估计的总和。 */
export function totalCalibrated(estimates: readonly CalibratedTokenEstimate[]): number {
  let n = 0;
  for (const e of estimates) n += e.calibratedTokens;
  return n;
}

/**
 * Kimi L284 的 usageAnchoredRequestTokens：整个请求的锚定总量 =
 * 末锚回报 + 固定开销（system prompt + 工具 schema）+ 锚后消息的 base
 * 估计，与 base 全量估算取 max（绝不低估——压缩阈值的触发宁早勿晚）。
 * 无锚 / 越界锚 → base 原样返回。
 */
export function usageAnchoredRequestTokens(
  messages: readonly AgentMessage[],
  anchor: UsageAnchor | undefined,
  overheadTokens: number,
  baseEstimateTotal: number,
): number {
  if (anchor === undefined) return baseEstimateTotal;
  if (!Number.isInteger(anchor.messageIndex) || anchor.messageIndex < 0 || anchor.messageIndex >= messages.length) {
    return baseEstimateTotal;
  }
  let trailing = 0;
  for (let i = anchor.messageIndex + 1; i < messages.length; i += 1) trailing += baseEstimate(messages[i]!);
  const anchored = Math.max(0, Math.floor(anchor.reportedTokens)) + Math.max(0, Math.floor(overheadTokens)) + trailing;
  return Math.max(baseEstimateTotal, anchored);
}
