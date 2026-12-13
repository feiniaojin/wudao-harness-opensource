// 调研引入弧 R1（MiniMax Code 对比，docs/research/34-minimax-code-comparison.md
// §2.3 + §4 R1；参照 minimax-code/packages/harness/src/compaction/algorithm/
// history-reduction.ts）——「摘要器塞不下」的候选阶梯，REQUEST-ONLY 投影。
//
// 缺口（对照 §3 判定）：summarizeSpan 的 replay 输入按 24000 字符从头部截，
// 尾部整段丢弃——200k 字符的 span 摘要器只见 ~12%，而被丢的尾部恰是最新
// 进展。MiniMax 的解：h0(原史)→hall(清空全部工具结果)→hmid(闭包中段删除)
// →hmin(只留最新真实用户问题) 四级候选，每级都配对完整（call 与 result
// 永不在边界拆开），保底「至少能摘」。
//
// 不变量（本域的最高约束）：阶梯只作用于「交给摘要模型的消息」。持久化
// 历史、落进 state 的 summary 消息、compact_boundary——形状一律不动。不改
// compactableSpan、不改 assembleTier2、不改任何落盘路径。变化的只有 span
// 单独超帽时**摘要器读什么**。级联投影绝不写回（对齐 3.1「模型可见 ≠
// 运行时已知」——这里连模型可见历史都不改，只改摘要请求这一份）。
//
// 纯函数模块：依赖仅 estimation（字符计数）与 markers（SUMMARY_MARKER
// 判定），零副作用、零运行时日志。确定性：同输入同输出（middle-out 序与
// 二分都是纯索引运算）。
//
// 缓存代价声明（M24 纪律）：帽内 span 请求字节零变化（h0 逐字节直通，
// REGRESSION 钉死）。超帽 span 上 hall/hmid/hmin 从第一个被改写/删除的
// 消息字节起偏离父请求暖前缀——这是声明的、有意的冷转：位阶上「摘要器
// 能看到全部任务与最新进展」高于「摘要请求骑暖缓存」，补偿是 (a) 该冷转
// 只发生在 span 单独超帽的老病态区间——旧头截断在那里的「前缀保全」买到
// 的是只见 12% 历史的残废摘要；(b) system prompt 与工具表字节恒不变，
// closure 0 受保护所以消息 0 恒原引用存活（冷转从第一个被改写字节起，
// 不从 byte 0 起）；(c) 压缩边界本就重写下一轮前缀，摘要这一转的冷前缀
// 不新增边界后的缓存面。
import type { AgentMessage } from "../types.js";
import { messageCharLength } from "./compaction-estimation.js";
import { SUMMARY_MARKER } from "./compaction-markers.js";
import { isSyntheticUserNote } from "../loop/synthetic-user-notes.js";

/** hall/hmin 共用的冻结工具结果标记（请求级投影专用——与 tier-0 的
 *  CLEARED_MARKER 刻意分开：那一个带恢复指针语义，会被桩化层幂等识别；
 *  这一个只存在于摘要请求的字节里，落盘历史永远看不到它）。对齐
 *  minimax-code 的 TOOL_RESULT_REMOVED_TEXT。 */
export const SUMMARY_TOOL_RESULT_MARKER = "[Tool result removed for summarization.]";

// ---------------------------------------------------------------------------
// 闭包（closure）——配对完整的不可拆单元
// ---------------------------------------------------------------------------

/** 一个闭包：assistant(toolCalls) + 其全部 tool 结果（ indivisible），
 *  或一条独立消息（user / assistant 纯文本 / 游离 tool 结果）。删除只以
 *  闭包为单位，边界永远不拆 call↔result 对。 */
export interface HistoryClosure {
  readonly messageIndexes: readonly number[];
}

/** 把消息序列切成闭包序列。配对规则：assistant 带非空 toolCalls 时，其紧
 *  随的、toolCallId 命中本轮调用集合的连续 tool 消息并入同一闭包（对齐
 *  minimax-code buildHistoryClosures/parseToolRounds 的形状，但按我们的
 *  AgentMessage 形——tool 结果是 role:"tool" 独立消息）。纯函数。 */
export function buildHistoryClosures(messages: readonly AgentMessage[]): HistoryClosure[] {
  const closures: HistoryClosure[] = [];
  let i = 0;
  while (i < messages.length) {
    const m = messages[i]!;
    if (m.role === "assistant" && m.toolCalls !== undefined && m.toolCalls.length > 0) {
      const callIds = new Set(m.toolCalls.map((tc) => tc.id));
      const indexes = [i];
      let j = i + 1;
      while (j < messages.length) {
        const r = messages[j]!;
        if (r.role !== "tool" || !callIds.has(r.toolCallId)) break;
        indexes.push(j);
        j += 1;
      }
      closures.push({ messageIndexes: indexes });
      i = j;
    } else {
      closures.push({ messageIndexes: [i] });
      i += 1;
    }
  }
  return closures;
}

/** 受保护闭包：包含 user 消息的闭包 + 第 0 个闭包（minimax-code 的保护集
 *  形状）。它们在中段删除里永不删——任务原话（user 闭包）与开篇上下文
 *  （closure 0）是摘要质量的地基。纯函数，返回闭包下标集合。 */
export function protectedClosures(
  messages: readonly AgentMessage[],
  closures: readonly HistoryClosure[],
): ReadonlySet<number> {
  const prot = new Set<number>([0]);
  closures.forEach((closure, ci) => {
    if (closure.messageIndexes.some((mi) => messages[mi]?.role === "user")) prot.add(ci);
  });
  return prot;
}

/** middle-out 删除序：从中间闭包起、向两侧交替展开（minimax-code
 *  middleOutOrder 的形状——middle, middle-1, middle+1, middle-2, …）。
 *  中段是「既不新也不旧」的躯干，先删它：头部的任务语境与尾部的最新进
 *  展都优先存活。输入是**未受保护**闭包的下标序列，输出是删除次序。 */
export function middleOutOrder(closureIndexes: readonly number[]): number[] {
  if (closureIndexes.length === 0) return [];
  const order: number[] = [];
  const middle = Math.floor((closureIndexes.length - 1) / 2);
  for (let distance = 0; order.length < closureIndexes.length; distance += 1) {
    const backward = closureIndexes[middle - distance];
    if (backward !== undefined) order.push(backward);
    if (distance === 0) continue;
    const forward = closureIndexes[middle + distance];
    if (forward !== undefined) order.push(forward);
  }
  return order;
}

// ---------------------------------------------------------------------------
// 候选构造
// ---------------------------------------------------------------------------

/** hall：把 span 内**每一个** tool 结果内容替换为冻结标记，call/result 配
 *  对原样保留（minimax-code buildAllToolResultsCandidate 的形状，去掉其
 *  PTC 专属分支——我们没有那类宿主强制内容）。幂等：已是标记的结果不重
 *  复替换（字节稳定，重复投影恒等）。纯函数；无 tool 结果时原数组直通。 */
export interface AllToolResultsCandidate {
  readonly messages: readonly AgentMessage[];
  readonly trimmedResultCount: number;
}

export function buildAllToolResultsCandidate(
  messages: readonly AgentMessage[],
): AllToolResultsCandidate {
  const out: AgentMessage[] = [];
  let trimmed = 0;
  for (const m of messages) {
    if (m.role === "tool" && m.content !== SUMMARY_TOOL_RESULT_MARKER) {
      trimmed += 1;
      out.push({ ...m, content: SUMMARY_TOOL_RESULT_MARKER });
    } else {
      out.push(m);
    }
  }
  return { messages: out, trimmedResultCount: trimmed };
}

/** hmid：在未受保护闭包上按 middle-out 序二分查找**最短删除前缀**，使剩余
 *  消息满足 fits()（minimax-code buildMiddleDeletionCandidate 的形状）。
 *  二分的存在理由（他们的 :226-230 注）：每次 fits() 对整个候选做全量估
 *  计是 O(n)——逐闭包线性删除在数千闭包的历史上会阻塞事件循环数分钟；
 *  「多删必不增」的单调性使二分成立。找不到任何 fitting 前缀时返回
 *  undefined（即使删光未保护闭包也塞不下——保护集本身就超帽）。fits 可
 *  注入（测试数调用次数）。纯函数。 */
export function buildMiddleDeletionCandidate(
  messages: readonly AgentMessage[],
  fits: (messages: readonly AgentMessage[]) => boolean,
): readonly AgentMessage[] | undefined {
  const closures = buildHistoryClosures(messages);
  const prot = protectedClosures(messages, closures);
  const order = middleOutOrder(
    closures.flatMap((_c, ci) => (prot.has(ci) ? [] : [ci])),
  );
  if (order.length === 0) return undefined;
  const afterDeleting = (count: number): readonly AgentMessage[] => {
    const removed = new Set<number>();
    for (const ci of order.slice(0, count)) {
      for (const mi of closures[ci]!.messageIndexes) removed.add(mi);
    }
    return messages.filter((_m, mi) => !removed.has(mi));
  };
  const first = afterDeleting(1);
  if (fits(first)) return first;
  if (order.length === 1) return undefined;
  // 删除单调性：多删一个闭包，请求只会更短——保护骨架先测一次（删光全部
  // 未保护闭包仍不 fitting 则整梯失败），再二分收最短 fitting 前缀。
  let fitting = afterDeleting(order.length);
  if (!fits(fitting)) return undefined;
  let tooFew = 1;
  let enough = order.length;
  while (enough - tooFew > 1) {
    const count = tooFew + Math.floor((enough - tooFew) / 2);
    const candidate = afterDeleting(count);
    if (fits(candidate)) {
      enough = count;
      fitting = candidate;
    } else {
      tooFew = count;
    }
  }
  return fitting;
}

/** hmin：只留**最新一条真实用户消息**（minimax-code 的 :203-208）。「真实」
 *  判据（R1 评审修复项 2——loop 的合成 user 注入必须拒收）：role==="user"、
 *  非 internalContinuation（弧 C 的预算切片注入）、非 SUMMARY_MARKER 开头
 *  （冻结摘要消息不是用户输入）、不命中 SYNTHETIC_USER_NOTE_PREFIXES
 *  （loop 的恢复/门控/预算注记族——单一清单见 loop/synthetic-user-notes.ts，
 *  新增合成注入只改那一份）、非 /compact 命令（参照 minimax-code :454 也
 *  滤压缩命令）、内容非空白。返回单消息数组或 undefined（全程无真实用户
 *  输入）。纯投影：只取 role/content，元数据字段不带（这是发给摘要器的一
 *  条引子，不是恢复点）。 */
export function buildMinimalQueryCandidate(
  messages: readonly AgentMessage[],
): readonly AgentMessage[] | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m === undefined || m.role !== "user") continue;
    if (m.internalContinuation !== undefined) continue;
    if (m.content.startsWith(SUMMARY_MARKER)) continue;
    if (isSyntheticUserNote(m.content)) continue;
    if (/^\/compact(?:\s|$)/iu.test(m.content.trim())) continue;
    if (m.content.trim() === "") continue;
    return [{ role: "user", content: m.content }];
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 阶梯编排（summarizeSpan 侧的纯选择函数，测试直测）
// ---------------------------------------------------------------------------

/** 哪一级候选被采用。h0 = span 本身在帽内（逐字节原样）；"h0-trunc" = 终局
 *  头部截断兜底（那条老路径只在 hmin 也失败的病态角——无任何真实用户输入
 *  且全级皆塞不下——才作为终局出现；与 h0 区分，trace 能看出发生了截断）。 */
export type SummaryLadderTier = "h0" | "hall" | "hmid" | "hmin" | "h0-trunc";

/** summarizeSpan 的可选出参：调用方（测试/遥测）观察哪级候选生效。运行时
 *  不打日志（纯度纪律）；compacted 事件的 beforeTokens/afterTokens 已经
 *  观察到效果本身。 */
export interface SummaryLadderTrace {
  tier?: SummaryLadderTier;
}

/** 阶梯（R1 评审修复项 1——hmid 复合 hall 的输出，不做「在原始 span 上删」）：
 *  span 在帽内 → h0（逐字节原样，**原引用直通**——调用方持有的数组本身被
 *  返回，无任何拷贝/替换，帽内路径零分配零投影）；否则 hall（清空全部工具
 *  结果）→ hmid(**hall 的输出**——参照 minimax-code §2.3 的复合序
 *  buildAttachmentFreeCandidate(hall) → buildMiddleDeletionCandidate(...)：
 *  中段删除作用在已清空的历史上，删的是「已缩成标记的轮次 + 叙事」，而非
 *  原始 span 的整段工具往返——同样塞进帽内时删除量小一个量级，且幸存闭包
 *  保留 hall 语义即工具结果恒为标记形) → hmin → 头部截断终局兜底
 *  （"h0-trunc"）。原始 span 永远只作为 h0 的输入，逐级候选不回写。返回
 *  采用的消息列表。纯函数。 */
export function selectSummaryCandidate(
  messages: readonly AgentMessage[],
  capChars: number,
  trace?: SummaryLadderTrace,
): readonly AgentMessage[] {
  const total = messages.reduce((n, m) => n + messageCharLength(m), 0);
  if (total <= capChars) {
    if (trace !== undefined) trace.tier = "h0";
    return messages;
  }
  const hall = buildAllToolResultsCandidate(messages).messages;
  if (hall.reduce((n, m) => n + messageCharLength(m), 0) <= capChars) {
    if (trace !== undefined) trace.tier = "hall";
    return hall;
  }
  // R1 评审修复项 1：hmid 在 hall 的输出上做中段删除（复合序，对齐
  // minimax-code §2.3 与参照 history-reduction.ts 的 recoverAfterHall 形）。
  const hmid = buildMiddleDeletionCandidate(
    hall,
    (ms) => ms.reduce((n, m) => n + messageCharLength(m), 0) <= capChars,
  );
  if (hmid !== undefined) {
    if (trace !== undefined) trace.tier = "hmid";
    return hmid;
  }
  // hmin 是地板：最新真实用户问题整条发出——单条消息超帽时也发（头部截断
  // 只会更糟：它保的第一条消息同样可能超帽，且丢掉这条问题就丢掉了任务本
  // 身）。无任何真实用户输入的病态角（全工具轮 span）才回落头部截断。
  const hmin = buildMinimalQueryCandidate(messages);
  if (hmin !== undefined) {
    if (trace !== undefined) trace.tier = "hmin";
    return hmin;
  }
  if (trace !== undefined) trace.tier = "h0-trunc";
  return headKeepTruncate(messages, capChars);
}

/** 旧路径（R1 前的唯一路径）：从头部保消息直到帽（恒保 ≥1 条）。现在只作
 *  hmin 也失败时的终局兜底。形状与 R1 前的 summarizeSpan 内联循环逐行
 *  等价（尾部孤儿 tool_call 的弹出留在 summarizeSpan 侧，对每级候选统一
 *  施加）。 */
function headKeepTruncate(messages: readonly AgentMessage[], capChars: number): readonly AgentMessage[] {
  const kept: AgentMessage[] = [];
  let chars = 0;
  for (const m of messages) {
    const len = messageCharLength(m);
    if (kept.length > 0 && chars + len > capChars) break;
    kept.push(m);
    chars += len;
  }
  return kept;
}
