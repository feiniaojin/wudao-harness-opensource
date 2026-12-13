// 前缀账本（Prefix Ledger）— 声明式前缀差异器的核心纯层（spec §1.1）。
// docs/superpowers/specs/2026-12-12-prefix-ledger-design.md（自审修正 A/B +
// 二审修正 C/D 均已并入）。
//
// 三层架构的第 ① 层：指纹 / 增量比较 / 指针提取 / 声明戳类型 + 内存账本。
// 对标 MiniMax Code 的 llm-context-inspector/prefix-comparator，三个超越点：
//   1. 声明式 + 字节验证——改写面主动声明，比较器只验证；未声明分歧 =
//      M24 不变量违规 = 真 bug 信号（响亮），声明的 = 预期冷启动（安静）。
//   2. canonicalJson 唯一序列化器（loop-safety.ts 既有事实源）+ 哈希链，
//      零捕获层、provider 无关。
//   3. 分歧挂 missedTokens + 估算成本（消费层 L3 的事，这里只备好形状）。
//
// 不变量（spec §2）：纯内存（唯一落盘是 L3 的 .wudao/debug 法证）；指纹
// 域是 ModelInput 的 canonical 投影，不含 provider 侧 cache_control 装配。

import { createHash } from "node:crypto";
import { canonicalJson } from "./loop-safety.js";
import { isSyntheticUserNote } from "./synthetic-user-notes.js";
import { truncateSafe } from "../text-truncate.js";
import type { ModelClient, ModelInput, ModelStreamEvent } from "../ports/model-client.js";
import type { AgentMessage } from "../types.js";
import type { ModelToolDefinition } from "../tools/tool.js";

// ---------------------------------------------------------------------------
// 声明戳（spec §1.1；多因并集 = 自审修正 B）
// ---------------------------------------------------------------------------

/** 改写面在调用时声明的原因。声明不进 ModelInput 线上字节——账本 API 的
 *  旁路元数据（零 wire 变更）。三审修正（2026-12-12 review）：补
 *  manual_compact（手动 /compact——与自动压缩分开归因）与 history_rewrite
 *  （整段 messages 替换：/clear、/rewind、/switch、/edit 剪枝、loadHistory
 *  挑选——重置主链，下一调用回到 session_start 语义）。 */
export type DeclaredPrefixCause =
  | "session_start"
  | "compaction"
  | "manual_compact"
  | "ladder_cold_start"
  | "model_switch"
  | "provider_switch"
  | "effort_change"
  | "skills_delta"
  | "prompt_tail_append"
  | "steering_inject"
  | "history_rewrite";

/** 每指针段的声明方文案（/ctx-diff 的「声明方」行 + L3 通知共用词表）。 */
const CAUSE_LABELS: Readonly<Record<DeclaredPrefixCause, string>> = {
  session_start: "会话首调用",
  compaction: "压缩边界",
  manual_compact: "手动压缩",
  ladder_cold_start: "R1 阶梯冷启动",
  model_switch: "模型切换",
  provider_switch: "provider 切换",
  effort_change: "推理档切换",
  skills_delta: "技能面变更",
  prompt_tail_append: "提示词尾缀追加",
  steering_inject: "转向注入",
  history_rewrite: "历史重写",
};

/** 声明原因 → 用户词表。 */
export function declaredCauseLabel(cause: DeclaredPrefixCause): string {
  return CAUSE_LABELS[cause];
}

// ---------------------------------------------------------------------------
// 指纹（spec §1.1；reasoningEffort 入 stable 段 = 二审修正 C）
// ---------------------------------------------------------------------------

export interface PrefixFingerprint {
  /** sha256(canonicalJson({systemPrompt, tools, reasoningEffort}))——stable
   *  段整体。effort 是请求参数：变更导致 provider 缓存全 miss 而其它字节
   *  不变（a reference harness #6540 纪律），不入指纹 = 未声明 effort 变化静默漏报。 */
  readonly stableHash: string;
  /** 逐消息 sha256(canonicalJson(message))。 */
  readonly messageHashes: readonly string[];
  /** 末批 Item 2（Omp r7 StablePrefix 形）：累积哈希链，chain[i] =
   *  sha256(chain[i-1] + "|" + messageHashes[i])（chain[-1] = ""）。前缀相等
   *  的 O(1) 证明：prev 的链头 vs curr 在同长度处的链值一次比较（见
   *  stablePrefixFingerprint）。可选字段——旧形状/外部构造缺它时比较器
   *  回落全扫（行为不变，只是没有快路径）。内存代价 O(n) 个 64 字符串，
   *  与 messageHashes 同阶。 */
  readonly messageChainHashes?: readonly string[];
}

/** "" 归一为缺席（summaryPrefixDrift 的既有归一，同一纪律）。 */
function normalizeEffort(effort: string | undefined): string | undefined {
  return effort === "" ? undefined : effort;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** 评审修 5（内存诚实）：逐消息 canonical+hash 按对象身份 memoize——
 *  append-only 历史里旧消息对象跨调用复用，O(新增消息) 增量。盲区（纪律
 *  注记）：对**已入账消息对象的原地字段改写**（同对象同身份）不重算——
 *  受检威胁模型（槽位替换/数组重建，repairOrphanedToolCalls 等实际改写面
 *  均产新对象）仍全检出；原地改写需先落槽位替换才可见。 */
const messageHashCache = new WeakMap<object, string>();

function messageHashOf(m: AgentMessage): string {
  const key = m as object;
  let h = messageHashCache.get(key);
  if (h === undefined) {
    h = sha256(canonicalJson(normalizedMessageOf(m)));
    messageHashCache.set(key, h);
  }
  return h;
}

// ---------------------------------------------------------------------------
// 驱动级集成实测（评审修 6 的直接产物）暴露的真问题：loop 的合成注记投影
// （时间提醒/MetaNote/预算提醒——`<system_note>` 块，pure projection、never
// persisted）会让相邻两次调用的 ModelInput 在**持久前缀 append-only 完全
// 成立**时也判 diverged——账本若直接指纹原始 ModelInput，每个带注记的会话
// 都是假告警机。账本的执法对象是 M24 不变量 = **持久化历史**的 append-only，
// 故指纹域先做投影归一：剔除 `<system_note>` 块；剔除后为空且原本命中合成
// 注记清单的整条消息（降级尾随 user 形）整条丢弃。零 wire 变更——归一只发
// 生在账本的 canonical 投影里，provider 看到的字节不受影响。
// ---------------------------------------------------------------------------

const SYSTEM_NOTE_BLOCK = /<system_note>\n?[\s\S]*?<\/system_note>\n?/g;
const normalizedMessageCache = new WeakMap<object, AgentMessage>();

function normalizedMessageOf(m: AgentMessage): AgentMessage {
  const key = m as object;
  let cached = normalizedMessageCache.get(key);
  if (cached !== undefined) return cached;
  const content = (m as { content?: unknown }).content;
  cached = typeof content === "string"
    ? { ...m, content: content.replace(SYSTEM_NOTE_BLOCK, "").replace(/\s+$/, "") }
    : m;
  normalizedMessageCache.set(key, cached);
  return cached;
}

/** 指纹域的消息列：剥离合成注记块；纯注记消息（剥离后空 + 命中合成清单）
 *  整条丢弃。 */
function normalizedMessagesOf(messages: readonly AgentMessage[]): readonly AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const m of messages) {
    const n = normalizedMessageOf(m);
    if (typeof n.content === "string" && n.content.length === 0 && isSyntheticUserNote((m as { content: string }).content)) {
      continue; // 纯投影载荷——不在持久前缀域内
    }
    out.push(n);
  }
  return out;
}

/** 二审修正 C 之后的 stable 段 canonical 投影（提取与指纹共用同一形状）。 */
function stableBodyOf(input: {
  readonly systemPrompt: string;
  readonly tools: readonly ModelToolDefinition[];
  readonly reasoningEffort?: string;
}): { systemPrompt: string; tools: readonly ModelToolDefinition[]; reasoningEffort?: string } {
  const effort = normalizeEffort(input.reasoningEffort);
  return effort === undefined
    ? { systemPrompt: input.systemPrompt, tools: input.tools }
    : { systemPrompt: input.systemPrompt, tools: input.tools, reasoningEffort: effort };
}

/** 指纹域的完整 canonical body（法证保留 / 指针提取的形状）。 */
export interface PrefixCanonicalBody {
  readonly systemPrompt: string;
  readonly tools: readonly ModelToolDefinition[];
  readonly messages: readonly AgentMessage[];
  readonly reasoningEffort?: string;
}

/** canonical 化（键序稳定；undefined 字段剔除——loop-safety 的唯一序列化器；
 *  消息列先做合成注记归一——指纹域 = 持久化前缀的投影）。 */
function canonicalBodyOf(input: ModelInput): string {
  const body: Record<string, unknown> = {
    ...stableBodyOf(input),
    messages: normalizedMessagesOf(input.messages),
  };
  return canonicalJson(body);
}

export function fingerprintOf(input: ModelInput): PrefixFingerprint {
  const messageHashes = normalizedMessagesOf(input.messages).map(messageHashOf);
  return {
    stableHash: sha256(canonicalJson(stableBodyOf(input))),
    messageHashes,
    // Omp r7：累积链随指纹一次性铺好（O(n)，与逐消息哈希同阶）——此后每次
    // append-only 比较都是 O(1)。
    messageChainHashes: chainHashesOf(messageHashes),
  };
}

/** 累积哈希链：chain[i] = sha256(chain[i-1] + "|" + messageHashes[i])，
 *  chain[-1] = ""。前缀 [0, k) 的相等由 chain[k-1] 一次比较证明。 */
function chainHashesOf(messageHashes: readonly string[]): string[] {
  const out: string[] = [];
  let acc = "";
  for (const h of messageHashes) {
    acc = sha256(`${acc}|${h}`);
    out.push(acc);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 增量比较（spec §1.1）+ 指针（自命名，与 summaryPrefixDrift 同词表）
// ---------------------------------------------------------------------------

export type PrefixRelation = "identical" | "append_only" | "diverged";

/** 我们自己的指针命名（不抄 RFC 6901——我们控制序列化域，更可读）。 */
export type PrefixPointer =
  | { segment: "stable"; field: "systemPrompt" }
  | { segment: "stable"; field: "tools"; index: number; key?: string } // key = 工具对象内首异字段
  | { segment: "stable"; field: "reasoningEffort" } // 二审修正 C
  | { segment: "messages"; index: number; field?: string }; // field = 消息对象内首异字段

export interface PrefixDiff {
  readonly relation: PrefixRelation;
  /** diverged only。stable 段分歧在 diff 层只到 segment 粒度——字段级细分
   *  由 extractPrefixPointer 对保留 canonical body 对做（spec §1.1 原文）。 */
  readonly pointer?: PrefixPointer;
  /** 本次判定的哈希字符串比较次数（末批 Item 2 的确定性成本回执——快路径
   *  O(1)、全扫 O(n)；测试与 /ctx-diff 消费，断言次数而非墙钟）。 */
  readonly comparisons: number;
}

/** messageHashes 共同前缀内的首个不等点（无差异 = -1；长度差不在此报）。
 *  返回 [index, comparisons]——比较次数随回执（快路径的对照成本基线）。 */
function firstMessageMismatch(
  prev: readonly string[],
  curr: readonly string[],
): [number, number] {
  const n = Math.min(prev.length, curr.length);
  for (let i = 0; i < n; i += 1) {
    if (prev[i] !== curr[i]) return [i, i + 1];
  }
  return [-1, n];
}

/** 末批 Item 2（Omp r7 StablePrefix 形）：O(1) 快路径——stable 段相等且
 *  curr 不短于 prev 时，prev 的累积链头与 curr 在同长度处的链值一次比较
 *  即证「前 prev.length 条逐消息哈希全部相等」（哈希链的单向性：任何一处
 *  改写都会让其后所有链值不同）。链值不等或任一侧缺链字段 → undefined
 *  （不适用/不结论——**绝不**据链不等直接判 diverged，回落 diffPrefix 的
 *  全扫拿真关系与指针；链不等而全扫相等在实现正确时不可能，回落是防御
 *  不是语义）。纯函数。 */
export function stablePrefixFingerprint(prev: PrefixFingerprint, curr: PrefixFingerprint): PrefixDiff | undefined {
  if (prev.stableHash !== curr.stableHash) return undefined;
  const pc = prev.messageChainHashes;
  const cc = curr.messageChainHashes;
  if (pc === undefined || cc === undefined) return undefined;
  if (pc.length === 0 || cc.length < pc.length) return undefined;
  if (cc[pc.length - 1] !== pc[pc.length - 1]) return undefined;
  return {
    relation: cc.length === pc.length ? "identical" : "append_only",
    comparisons: 1,
  };
}

/** 纯指纹比较。stable 段先于 messages（过期的工具定义使整个前缀作废）。
 *  Item 2：两侧带链字段时先走 stablePrefixFingerprint 的 O(1) 快路径
 *  （append-only 会话的常态）；不结论再全扫。 */
export function diffPrefix(prev: PrefixFingerprint, curr: PrefixFingerprint): PrefixDiff {
  if (prev.stableHash !== curr.stableHash) return { relation: "diverged", comparisons: 1 };
  const fast = stablePrefixFingerprint(prev, curr);
  if (fast !== undefined) return fast;
  const [mismatch, comparisons] = firstMessageMismatch(prev.messageHashes, curr.messageHashes);
  if (mismatch !== -1) {
    // 共同前缀内首异（改写/插入）——无论长度关系都是 diverged。
    return { relation: "diverged", pointer: { segment: "messages", index: mismatch }, comparisons };
  }
  if (prev.messageHashes.length === curr.messageHashes.length) return { relation: "identical", comparisons };
  if (curr.messageHashes.length > prev.messageHashes.length) return { relation: "append_only", comparisons };
  // 缩短（尾部删除/分支剪枝）——首异点落在被删位置。
  return {
    relation: "diverged",
    pointer: { segment: "messages", index: prev.messageHashes.length < curr.messageHashes.length ? prev.messageHashes.length : curr.messageHashes.length },
    comparisons,
  };
}

// —— 指针提取：对（解析回的）canonical body 对做 stable-first 字段级走 ——

type BodyLike = {
  readonly systemPrompt?: string;
  readonly tools?: readonly unknown[];
  readonly messages?: readonly unknown[];
  readonly reasoningEffort?: string;
};

/** 首异字段的字段名（对两个同形对象的键并集逐键 canonical 比较）。 */
function firstDifferingKey(a: unknown, b: unknown): string | undefined {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return undefined;
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  for (const k of keys) {
    const av = (a as Record<string, unknown>)[k];
    const bv = (b as Record<string, unknown>)[k];
    if (canonicalJson(av) !== canonicalJson(bv)) return k;
  }
  return undefined;
}

/**
 * 字段级首差异指针（只在 DIVERGED 时调用）。stable-first：systemPrompt →
 * tools[i].key → reasoningEffort → messages[i].field。入参是 canonical body
 * 对（ModelInput 本身即同形——canonical 化在逐字段比较时进行，键序无关）。
 */
export function extractPrefixPointer(prev: BodyLike, curr: BodyLike): PrefixPointer {
  if (canonicalJson(prev.systemPrompt) !== canonicalJson(curr.systemPrompt)) {
    return { segment: "stable", field: "systemPrompt" };
  }
  const pt = prev.tools ?? [];
  const ct = curr.tools ?? [];
  const toolCount = Math.min(pt.length, ct.length);
  for (let i = 0; i < toolCount; i += 1) {
    if (canonicalJson(pt[i]) !== canonicalJson(ct[i])) {
      const key = firstDifferingKey(pt[i], ct[i]);
      return { segment: "stable", field: "tools", index: i, ...(key !== undefined ? { key } : {}) };
    }
  }
  if (pt.length !== ct.length) {
    return { segment: "stable", field: "tools", index: toolCount };
  }
  if (canonicalJson(normalizeEffort(prev.reasoningEffort)) !== canonicalJson(normalizeEffort(curr.reasoningEffort))) {
    return { segment: "stable", field: "reasoningEffort" };
  }
  const pm = prev.messages ?? [];
  const cm = curr.messages ?? [];
  const msgCount = Math.min(pm.length, cm.length);
  for (let i = 0; i < msgCount; i += 1) {
    if (canonicalJson(pm[i]) !== canonicalJson(cm[i])) {
      const field = firstDifferingKey(pm[i], cm[i]);
      return { segment: "messages", index: i, ...(field !== undefined ? { field } : {}) };
    }
  }
  return { segment: "messages", index: msgCount };
}

/** 指针的单行可读形（drift 行同词表）：stable.tools[3].description / messages[14].content。 */
export function formatPrefixPointer(pointer: PrefixPointer): string {
  if (pointer.segment === "stable") {
    if (pointer.field === "tools") {
      return pointer.key !== undefined ? `stable.tools[${pointer.index}].${pointer.key}` : `stable.tools[${pointer.index}]`;
    }
    return `stable.${pointer.field}`;
  }
  return pointer.field !== undefined ? `messages[${pointer.index}].${pointer.field}` : `messages[${pointer.index}]`;
}

/** 指针去重键（L3「每指针段一次」纪律的因）。 */
export function prefixPointerKey(pointer: PrefixPointer): string {
  return formatPrefixPointer(pointer);
}

// ---------------------------------------------------------------------------
// 内存账本（spec §1.1/§1.2；流键 = 自审修正 A，多因并集 = 修正 B）
// ---------------------------------------------------------------------------

export interface LedgerRecord {
  readonly fingerprint: PrefixFingerprint;
  /** 本调用声明的原因并集（多因并集，修正 B）。 */
  readonly declaredCauses: readonly DeclaredPrefixCause[];
  readonly at: number;
  readonly streamKey: string;
  readonly callSeq: number;
  /** 本调用相对同流上一调用的关系；首调用无上一条（诚实：不是 identical）。 */
  readonly relation: PrefixRelation | "first";
  /** diverged 时的字段级首差异指针（提取在本体保留的 canonical 对上做）。 */
  readonly pointer?: PrefixPointer;
  /** L3 回填：该调用的浪费归因 token 数（usage 行存在时）。 */
  readonly missedTokens?: number;
  /** DeepSeek-Reasonix PrefixShape.ToolSchemaTokens 对位（round 4）：本调用
   *  工具面的 canonical 字符数（canonicalJson(input.tools).length——既有唯一
   *  序列化器，零新估算器）。指纹回答「变没变」，这里回答「多大」。 */
  readonly toolSchemaChars: number;
}

/** record() 的观察回执（装饰器/L3 消费的形状）。 */
export interface PrefixCallObservation extends LedgerRecord {
  /** diverged 且零声明——唯一要响亮报的形状（仅 main 流参与 L3 告警）。 */
  readonly undeclaredDiverged?: true;
}

/** DIVERGED 且未声明时保留的完整 canonical body 对（指针提取 + 法证）。 */
export interface RetainedPrefixPair {
  readonly streamKey: string;
  readonly callSeq: number;
  readonly at: number;
  readonly pointer: PrefixPointer;
  readonly declaredCauses: readonly DeclaredPrefixCause[];
  /** 两侧 canonical body（JSON 字符串——冻结快照，免疫事后原地改写）。 */
  readonly prev: string;
  readonly curr: string;
}

/** /ctx-diff 的回溯环（每流独立，哈希级，几 KB）。 */
export const PREFIX_LEDGER_RING_SIZE = 64;
/** 法证保留对数（内存 + 落盘同帽）。 */
export const PREFIX_RETAINED_PAIRS = 8;

interface LaneState {
  fingerprint: PrefixFingerprint;
  canonical: string;
  /** 供 extractPointer 复原 body（canonical 字符串即冻结快照）。 */
  seq: number;
}

export interface PrefixLedgerOptions {
  readonly sessionId: string;
  readonly now?: () => number;
  /** 观察者纪律（spec §2-5）：账本内部异常静默吞，记 debug 一次。 */
  readonly onInternalError?: (err: unknown) => void;
  /** 评审修 4（二审修正 C 在主车道的生效通道）：主车道 ModelInput 不带
   *  reasoningEffort（它骑 ProviderConfig，loop 不设）——挂载点注入活体
   *  effort 解析器，指纹/指针的 stable 段读它（input 显式值优先）。 */
  readonly ambientEffort?: () => string | undefined;
}

/**
 * 会话级前缀账本。每个 streamKey 一条独立指纹链 + 回溯环；声明盒按流
 * 分桶（读取即清空并返回全部——多因并集）。纯内存，无 I/O。
 */
export class PrefixLedger {
  private seq = 0;
  private readonly lanes = new Map<string, LaneState>();
  private readonly rings = new Map<string, LedgerRecord[]>();
  private readonly boxes = new Map<string, Set<DeclaredPrefixCause>>();
  /** 评审修 11（minors）：保留对按流分环（每流各 8 对，互不挤占）。 */
  private readonly retainedByStream = new Map<string, RetainedPrefixPair[]>();
  private readonly observations = new Map<string, PrefixCallObservation>();
  /** 二审修正 D：运行边界设盒——当前流键（driver 启动 run 时设一次，
   *  loop 内所有未打 querySource 的调用自然继承；默认 "main"）。 */
  private currentStream = "main";

  constructor(private readonly options: PrefixLedgerOptions) {}

  get sessionId(): string {
    return this.options.sessionId;
  }

  /** 当前流键盒（二审修正 D 的主通道）。 */
  beginStream(streamKey: string): void {
    this.currentStream = streamKey;
  }

  /** 当前流键（装饰器对无标签调用的解析结果）。 */
  get currentStreamKey(): string {
    return this.currentStream;
  }

  /** 评审修 3：整段历史替换（/clear、/rewind、/switch、/edit 剪枝、
   *  loadHistory）后重置该流的比较链——下一调用回到 first/session_start
   *  语义（回溯环保留：/ctx-diff 仍可查旧记录）。 */
  resetStream(streamKey: string = "main"): void {
    this.lanes.delete(streamKey);
    this.observations.delete(streamKey);
  }

  /** 评审修 8（声明过期）：run 收口时清空全部声明盒——声明不被「读取即
   *  清空」烧掉（同轮声明可覆盖后续多次调用），只在 run 边界过期。 */
  expireDeclarations(): void {
    for (const box of this.boxes.values()) box.clear();
  }

  /** set-and-restore 形（tier2Compact 等唯一直调点的前后包裹）。 */
  withStream<R>(streamKey: string, fn: () => R): R {
    const prev = this.currentStream;
    this.currentStream = streamKey;
    try {
      return fn();
    } finally {
      this.currentStream = prev;
    }
  }

  /** 声明一个原因（缺省定向 main 流；每缝各自加一次——多因并集）。 */
  declare(cause: DeclaredPrefixCause, streamKey: string = "main"): void {
    let box = this.boxes.get(streamKey);
    if (box === undefined) {
      box = new Set();
      this.boxes.set(streamKey, box);
    }
    box.add(cause);
  }

  /** 每流回溯环（只读视图）。 */
  records(streamKey: string = "main"): readonly LedgerRecord[] {
    return this.rings.get(streamKey) ?? [];
  }

  /** 最近一次观察（L3 与 usage 行联合的入口；缺省 main 流）。 */
  lastObservation(streamKey: string = "main"): PrefixCallObservation | undefined {
    return this.observations.get(streamKey);
  }

  /** 保留的未声明分歧对（法证源；只读视图；评审修 11：按流各留环）。 */
  retainedPairs(streamKey: string = "main"): readonly RetainedPrefixPair[] {
    return this.retainedByStream.get(streamKey) ?? [];
  }

  /** L3 回填：把浪费归因 token 数挂到该流最新记录上。 */
  attachUsage(streamKey: string, missedTokens: number): void {
    const ring = this.rings.get(streamKey);
    if (ring === undefined || ring.length === 0) return;
    const last = ring[ring.length - 1]!;
    ring[ring.length - 1] = { ...last, ...(missedTokens > 0 ? { missedTokens } : {}) };
    const obs = this.observations.get(streamKey);
    if (obs !== undefined && obs.callSeq === last.callSeq) {
      this.observations.set(streamKey, { ...obs, ...(missedTokens > 0 ? { missedTokens } : {}) });
    }
  }

  /**
   * 观察一次调用（装饰器在 client.generate/stream 之前调）。canonical 化
   * 当前 body → 指纹 → 与同流上一条 diff → 声明盒读取即清空 → 记环 +
   * （未声明 diverged 时）保留 body 对。不抛（观察者纪律由装饰器兜底，
   * 这里自身也 fail-soft：onInternalError 后返回 undefined）。
   */
  record(input: ModelInput, streamKey: string = this.currentStream): PrefixCallObservation | undefined {
    try {
      // 评审修 4：input 显式 effort 优先；缺席时回落挂载点的活体解析器
      //（主车道 effort 骑 ProviderConfig——不回落则二审修正 C 在主车道失效）。
      const ambient = this.options.ambientEffort !== undefined ? normalizeEffort(this.options.ambientEffort()) : undefined;
      const resolved: ModelInput =
        input.reasoningEffort === undefined && ambient !== undefined
          ? { ...input, reasoningEffort: ambient }
          : input;
      const canonical = canonicalBodyOf(resolved);
      const fingerprint = fingerprintOf(resolved);
      const lane = this.lanes.get(streamKey);
      const declared = this.takeDeclared(streamKey, lane === undefined);
      const diff = lane === undefined ? undefined : diffPrefix(lane.fingerprint, fingerprint);
      const pointer =
        diff?.relation === "diverged" && lane !== undefined
          ? extractPrefixPointer(JSON.parse(lane.canonical) as BodyLike, JSON.parse(canonical) as BodyLike)
          : diff?.pointer;
      this.seq += 1;
      const observation: PrefixCallObservation = {
        fingerprint,
        declaredCauses: declared,
        at: (this.options.now ?? Date.now)(),
        streamKey,
        callSeq: this.seq,
        relation: diff?.relation ?? "first",
        ...(pointer !== undefined ? { pointer } : {}),
        ...(diff?.relation === "diverged" && declared.length === 0 ? { undeclaredDiverged: true as const } : {}),
        // DeepSeek-Reasonix round 4：工具面体积随回执骑行（/ctx-diff 与
        // L3 浪费归因通知消费；canonicalJson 与指纹同一序列化器）。
        toolSchemaChars: canonicalJson(resolved.tools).length,
      };
      // 环 + 链推进（append-only：无论关系如何，本条成为新的比较基点）。
      this.lanes.set(streamKey, { fingerprint, canonical, seq: this.seq });
      const ring = this.rings.get(streamKey) ?? [];
      ring.push(observation);
      if (ring.length > PREFIX_LEDGER_RING_SIZE) ring.splice(0, ring.length - PREFIX_LEDGER_RING_SIZE);
      this.rings.set(streamKey, ring);
      this.observations.set(streamKey, observation);
      // body 对只保留未声明 diverged（声明过的 diverge 不保留——spec §1.2）。
      if (observation.undeclaredDiverged === true && lane !== undefined && pointer !== undefined) {
        const retained = this.retainedByStream.get(streamKey) ?? [];
        retained.push({
          streamKey,
          callSeq: this.seq,
          at: observation.at,
          pointer,
          declaredCauses: declared,
          prev: lane.canonical,
          curr: canonical,
        });
        if (retained.length > PREFIX_RETAINED_PAIRS) {
          retained.splice(0, retained.length - PREFIX_RETAINED_PAIRS);
        }
        this.retainedByStream.set(streamKey, retained);
      }
      return observation;
    } catch (err) {
      this.options.onInternalError?.(err);
      return undefined;
    }
  }

  /** 读取**不清空**（评审修 8：读取即清空会把声明烧在非分歧调用上——
   *  skills_delta 打戳后下一调用恰为 append_only，真正落地的分歧就未声明
   *  了）。声明只在 run 收口过期（expireDeclarations）。首调用自动补
   *  session_start；summarizer 流自动声明 compaction + ladder_cold_start——
   *  该流键唯一产生点就是压缩摘要器调用点（querySource="summarizer"），
   *  流键本身即声明事实（零 loop 改动下的等价线）。 */
  private takeDeclared(streamKey: string, firstForStream: boolean): readonly DeclaredPrefixCause[] {
    const causes = new Set<DeclaredPrefixCause>();
    if (firstForStream) causes.add("session_start");
    if (streamKey === "summarizer") {
      causes.add("compaction");
      causes.add("ladder_cold_start");
    }
    const box = this.boxes.get(streamKey);
    if (box !== undefined) {
      for (const c of box) causes.add(c);
    }
    return [...causes];
  }
}

// ---------------------------------------------------------------------------
// 装饰器（spec §1.2）——零 loop 改动，provider 无关
// ---------------------------------------------------------------------------

/** querySource → 流键的映射（唯一直调点 tier2Compact 自带 "summarizer"
 *  标签；子代理调用自带 "subagent" 标签——core 的 CHILD_QUERY_SOURCE 模块
 *  级包装戳）。无标签 → 运行边界盒的当前流（缺省 "main"；二审修正 D）。
 *  标签是并发安全的主通道：盒是单值，交错 run 会串道。 */
export function streamKeyOfInput(input: ModelInput, ledger: PrefixLedger): string {
  const tag = input.querySource;
  if (tag === undefined) return ledger.currentStreamKey;
  if (tag === "summarizer") return "summarizer";
  if (tag === "btw") return "btw";
  if (tag === "pet") return "pet";
  return `side:${tag}`;
}

/**
 * ModelClient 装饰器：每次 generate/stream 前观察一次账本。观察者纪律
 * （Events≠Hooks）：账本内部异常静默吞（onInternalError 记一次 debug），
 * 绝不影响调用；ModelInput 与请求字节零改动。
 */
export function withPrefixLedger(client: ModelClient, ledger: PrefixLedger): ModelClient {
  const observe = (input: ModelInput): void => {
    try {
      ledger.record(input, streamKeyOfInput(input, ledger));
    } catch {
      // 双保险：record 自身 fail-soft；这里兜住 record 之外的意外。
    }
  };
  const wrapped: { generate(input: ModelInput): Promise<unknown>; stream?(input: ModelInput): AsyncGenerator<ModelStreamEvent>; modelId?: string } = {
    async generate(input: ModelInput) {
      observe(input);
      return client.generate(input);
    },
  };
  if (client.stream !== undefined) {
    wrapped.stream = async function* (input: ModelInput): AsyncGenerator<ModelStreamEvent> {
      observe(input);
      yield* client.stream!(input);
    };
  }
  if (client.modelId !== undefined) wrapped.modelId = client.modelId;
  return wrapped as ModelClient;
}

// ---------------------------------------------------------------------------
// /ctx-diff 报告（spec §1.3；纯格式化，engine 的 driver 斜杠面调用）
// ---------------------------------------------------------------------------

function evidenceSide(value: unknown): string {
  const s = typeof value === "string" ? value : canonicalJson(value);
  const lines = s.split("\n").slice(0, 3).join("\n");
  return truncateSafe(lines, 200);
}

/** 指针定位到的字段值（解析后的 body 上取；miss 时整对象兜底）。 */
function valueAt(body: BodyLike, pointer: PrefixPointer): unknown {
  if (pointer.segment === "stable") {
    if (pointer.field === "systemPrompt") return body.systemPrompt;
    if (pointer.field === "reasoningEffort") return body.reasoningEffort ?? "(absent)";
    return body.tools?.[pointer.index];
  }
  return body.messages?.[pointer.index];
}

export interface CtxDiffOptions {
  /** 与第 n 次前比（缺省 1 = 最近两次）。 */
  readonly n?: number;
  readonly streamKey?: string;
}

/** 未声明分歧的证据摘录（差异字段两侧各 ~3 行）。 */
export function prefixEvidenceExcerpt(pair: RetainedPrefixPair): { prev: string; curr: string } {
  const prevBody = JSON.parse(pair.prev) as BodyLike;
  const currBody = JSON.parse(pair.curr) as BodyLike;
  return {
    prev: evidenceSide(valueAt(prevBody, pair.pointer)),
    curr: evidenceSide(valueAt(currBody, pair.pointer)),
  };
}

/**
 * /ctx-diff 报告（缺省最近两次调用）。诚实纪律：指纹缺失 / 回溯窗外 →
 * 明确拒绝比较，绝不猜（NOT_COMPARABLE，对标同款）。
 */
export function formatCtxDiffReport(ledger: PrefixLedger, options: CtxDiffOptions = {}): string {
  const streamKey = options.streamKey ?? "main";
  const n = options.n ?? 1;
  const recs = ledger.records(streamKey);
  if (recs.length < 2) return `（ctx-diff）流 ${streamKey}：尚无两笔可比较的调用记录。`;
  if (!Number.isInteger(n) || n < 1 || n >= recs.length) {
    return `（ctx-diff）超出回溯窗：当前保留 ${recs.length} 条记录（环容量 ${PREFIX_LEDGER_RING_SIZE}），无法与第 ${n} 次前比较。`;
  }
  const curr = recs[recs.length - 1]!;
  const prev = recs[recs.length - 1 - n]!;
  const diff = diffPrefix(prev.fingerprint, curr.fingerprint);
  const declarer =
    curr.declaredCauses.length > 0
      ? curr.declaredCauses.map((c) => declaredCauseLabel(c)).join(" + ") + " 声明"
      : "未声明";
  const lines = [
    `（ctx-diff）流 ${streamKey}：第 ${prev.callSeq} → ${curr.callSeq} 次调用为 ${diff.relation}（${declarer}）`,
  ];
  // DeepSeek-Reasonix round 4：工具 schema 体积（canonical 字符数）随报告
  // 骑行——不变时也出示数字（体积是一等观察），变更时追加 Δ。
  {
    const delta = curr.toolSchemaChars - prev.toolSchemaChars;
    lines.push(
      `工具 schema：${prev.toolSchemaChars} → ${curr.toolSchemaChars} 字符` + (delta !== 0 ? `（Δ ${delta > 0 ? "+" : ""}${delta}）` : ""),
    );
  }
  if (diff.relation === "diverged") {
    // 评审修 9：指针/摘录只在 n=1 展示——记录的指针与保留的 body 对都锚定
    // 「本条 vs 其直接前驱」的转换，n>1 展示它们就是张冠李戴（诚实纪律）。
    if (n === 1) {
      const pointer = curr.pointer ?? diff.pointer;
      if (pointer !== undefined) lines.push(`首差异指针：${formatPrefixPointer(pointer)}`);
      const pair = ledger.retainedPairs(streamKey).find((p) => p.callSeq === curr.callSeq);
      if (pair !== undefined) {
        const excerpt = prefixEvidenceExcerpt(pair);
        lines.push(`前值摘录：${excerpt.prev}`);
        lines.push(`现值摘录：${excerpt.curr}`);
      } else {
        lines.push("（证据体未保留——该分歧已声明或非告警流）");
      }
    } else {
      lines.push("（首差异指针与证据摘录仅在 n=1 提供——更早转换的 body 对未保留）");
    }
  }
  if (curr.missedTokens !== undefined) {
    lines.push(`该调用浪费归因：missedTokens=${curr.missedTokens}`);
  }
  return lines.join("\n");
}
