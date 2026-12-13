// 调研引入弧 R2（MiniMax Code r3 §1.4）——JSON 结构化缩短阶梯。
//
// 参考语义：minimax-code packages/harness/src/agent-host/execution/ptc/
// structured-return.ts（PTC 返回值超限的结构化缩短）。本模块按本仓惯用语
// 重写（不 vendor），口径差异声明：
//   · 预算单位 = UTF-16 code unit（generic-result 的 byteThreshold 本来就
//     是对 raw.length 比较——同口径同拍）；
//   · 字符串首尾切断复用 text-truncate 的 truncateSafe / truncateTailSafe
//     （113-A4 单一原语裁决：代理对永不劈开）；
//   · 纯函数、零 I/O；任何意外 = head 兜底（最坏情况 = ω-1b 旧行为）。
//
// 阶梯（一步比一步狠，先到先停）：
//   strings      每个长字符串保首尾（共享上限 L ≥ 48）；所有键/数组项/层级
//                全保——模型最需要的骨架零损失。
//   array_items  L=48 仍装不下 → 数组保首尾项（各 ≥1），L 再吃剩余空间。
//   object_keys  对象保首尾键（≥1），再数组项，再 L。
//   depth        深于 D 的非空容器值摘要化（"[array of N items]"），再键/
//                项/L。
//   head         兜底：保开头（旧 ω-1b 行为）。
//
// 字符串值内嵌的 JSON（工具把序列化结果塞进字符串字段）：扫描出首个完整
// JSON 值、≥ EMBED_MIN 时递归建树（embed 深度上限 4），渲染时同规则缩短、
// 紧凑重序列化后仍作为字符串值呈现。无空白短串（≤ATOMIC_MAX，URL/id/路
// 径）永不切。每一阶段产出 report：切了什么、切了多少、最热的 path（前 3）。
//
// 大整数保真：JSON.parse 的 Number 会圆掉 >2^53 的 id（324237400418742274
// → …300）。Node ≥22.17 的 reviver 第三参带 source 文本时用 RawNumber 保
// 原文重放；不支持的平台退化为 JSON.stringify(value)（精度行为同现状）。
import { truncateSafe, truncateTailSafe } from "../text-truncate.js";

export type JsonShortenPhase = "strings" | "array_items" | "object_keys" | "depth";
export type JsonShortenHeadReason = "not_json" | "parse_failed" | "too_large" | "too_deep" | "skeleton_over_budget";

export interface JsonShortenPathCount {
  readonly path: string;
  readonly count: number;
}

export interface JsonShortenReport {
  /** none：原样装下；structured：从 JSON 树重渲染；head：只保开头（兜底）。 */
  readonly mode: "none" | "structured" | "head";
  readonly phase?: JsonShortenPhase;
  readonly headReason?: JsonShortenHeadReason;
  /** 长字符串共享上限 L（code units）。 */
  readonly stringLimit?: number;
  readonly arrayItemLimit?: number;
  readonly objectKeyLimit?: number;
  readonly depthLimit?: number;
  readonly cutStrings: number;
  readonly cutChars: number;
  readonly omittedItems: number;
  readonly omittedKeys: number;
  readonly collapsedValues: number;
  readonly embeddedJson: number;
  readonly cutStringPaths: readonly JsonShortenPathCount[];
  readonly omittedItemPaths: readonly JsonShortenPathCount[];
  readonly omittedKeyPaths: readonly JsonShortenPathCount[];
  readonly collapsedPaths: readonly JsonShortenPathCount[];
}

export interface JsonShortenResult {
  readonly text: string;
  readonly report: JsonShortenReport;
}

const LIMITS = {
  /** L 的下限：低于它宁可进入 array_items 阶。 */
  minStringLimit: 48,
  /** 无空白短串（URL/id/路径）永不切。 */
  atomicMaxUnits: 256,
  /** 受限容器首尾各保至少 1 个孩子。 */
  minChildren: 2,
  /** 更短的字符串内嵌 JSON 不解析（保持文本）。 */
  embedMinUnits: 256,
  /** 更深的树直接 head 兜底。 */
  maxDepth: 512,
  /** 字符串里的 JSON 里的字符串里的 JSON……最多嵌几层。 */
  maxEmbedDepth: 4,
  /** 超过此长度的输入不解析（界定缩短本身的时间/内存）。 */
  maxParseUnits: 2_000_000,
} as const;

const PATHS_REPORTED = 3;
const UNLIMITED = Number.MAX_SAFE_INTEGER;

/** Number 的原文（reviver source 缝）：重放原始数字文本，不经圆整。 */
class RawNumber {
  constructor(readonly source: string) {}
}

/** JSON.parse 的 reviver 第三参（{ source }）是否可用（Node ≥22.17）。 */
const SOURCE_TEXT_SUPPORTED = (() => {
  try {
    const source = JSON.parse(
      "1",
      (_key: string, _value: unknown, context?: { source?: string }) => context?.source,
    ) as unknown;
    return source === "1";
  } catch {
    return false;
  }
})();

function numberReviver(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === "number" && typeof context?.source === "string"
    ? new RawNumber(context.source)
    : value;
}

// ---------------------------------------------------------------------------
// 树
// ---------------------------------------------------------------------------

class TooDeep extends Error {}
/** 渲染一超预算即抛（试渲染早停）；绝不逃出本模块。 */
const OVER_BUDGET = Symbol("json-shorten-over-budget");

interface PrimitiveNode {
  readonly kind: "primitive";
  readonly text: string; // ASCII，长度即预算单位数
}
interface EmbeddedJson {
  readonly lead: string;
  readonly root: TreeNode;
  readonly trail?: string;
}
interface StringNode {
  readonly kind: "string";
  readonly value: string;
  readonly atomic: boolean;
  readonly embedded?: EmbeddedJson;
}
interface ArrayNode {
  readonly kind: "array";
  readonly items: readonly TreeNode[];
}
interface ObjectNode {
  readonly kind: "object";
  readonly entries: readonly { key: string; value: TreeNode }[];
}
type TreeNode = PrimitiveNode | StringNode | ArrayNode | ObjectNode;

interface TreeStats {
  maxStringUnits: number;
  maxArrayItems: number;
  maxObjectKeys: number;
  maxDepth: number;
}

function isAtomic(text: string): boolean {
  return text.length <= LIMITS.atomicMaxUnits && !/\s/u.test(text);
}

function buildTree(input: unknown): { root: TreeNode; stats: TreeStats } {
  const stats: TreeStats = { maxStringUnits: 0, maxArrayItems: 0, maxObjectKeys: 0, maxDepth: 0 };

  const embeddedJson = (text: string, depth: number, embedDepth: number): EmbeddedJson | undefined => {
    // 本仓扩展（对参考的泛化）：内嵌 JSON 不必在串首——扫到第一个 { 或 [
    // 即为候选（jsonValueEnd 找配对闭合、JSON.parse 把关；配不上就原样保
    // 留文本，永不劣化）。覆盖「prefix {...} suffix」的工具输出形态。
    let start = -1;
    for (let index = 0; index < text.length; index++) {
      const ch = text[index];
      if (ch === "{" || ch === "[") {
        start = index;
        break;
      }
    }
    if (start < 0) return undefined;
    const end = jsonValueEnd(text, start);
    if (end < 0) return undefined;
    const source = text.slice(start, end);
    if (source.length < LIMITS.embedMinUnits) return undefined;
    let parsed: unknown;
    try {
      parsed = SOURCE_TEXT_SUPPORTED ? JSON.parse(source, numberReviver) : JSON.parse(source);
    } catch {
      return undefined;
    }
    const trail = text.slice(end);
    return { lead: text.slice(0, start), root: build(parsed, depth + 1, embedDepth + 1), ...(trail ? { trail } : {}) };
  };

  const stringNode = (text: string, depth: number, embedDepth: number): StringNode => {
    const atomic = isAtomic(text);
    if (text.length > stats.maxStringUnits) stats.maxStringUnits = text.length;
    if (
      !atomic && SOURCE_TEXT_SUPPORTED && text.length >= LIMITS.embedMinUnits
      && embedDepth < LIMITS.maxEmbedDepth
    ) {
      const embedded = embeddedJson(text, depth, embedDepth);
      if (embedded !== undefined) return { kind: "string", value: text, atomic, embedded };
    }
    return { kind: "string", value: text, atomic };
  };

  const build = (value: unknown, depth: number, embedDepth: number): TreeNode => {
    if (depth > LIMITS.maxDepth) throw new TooDeep();
    if (depth > stats.maxDepth) stats.maxDepth = depth;
    if (typeof value === "string") return stringNode(value, depth, embedDepth);
    if (value instanceof RawNumber) return { kind: "primitive", text: value.source };
    if (value === null || typeof value !== "object") return { kind: "primitive", text: JSON.stringify(value) };
    if (Array.isArray(value)) {
      if (value.length > stats.maxArrayItems) stats.maxArrayItems = value.length;
      return { kind: "array", items: value.map((item) => build(item, depth + 1, embedDepth)) };
    }
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record);
    if (keys.length > stats.maxObjectKeys) stats.maxObjectKeys = keys.length;
    return { kind: "object", entries: keys.map((key) => ({ key, value: build(record[key], depth + 1, embedDepth) })) };
  };

  return { root: build(input, 0, 0), stats };
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

interface RenderLimits {
  /** 长字符串保首尾，合计 ≤ L。 */
  readonly L: number;
  readonly Ka: number;
  readonly Ko: number;
  readonly D: number;
}

/** 最终渲染的切账（含最热 path）。 */
class Tally {
  cutStrings = 0;
  cutChars = 0;
  omittedItems = 0;
  omittedKeys = 0;
  collapsedValues = 0;
  embeddedJson = 0;
  readonly cutAt = new Map<string, number>();
  readonly itemsAt = new Map<string, number>();
  readonly keysAt = new Map<string, number>();
  readonly collapsedAt = new Map<string, number>();
}

/** 长度累加器：一超 limit 抛 OVER_BUDGET（试渲染早停）。 */
class Sink {
  units = 0;
  constructor(
    private readonly limit: number,
    private readonly parts?: string[],
  ) {}
  push(text: string): void {
    this.units += text.length;
    if (this.units > this.limit) throw OVER_BUDGET;
    this.parts?.push(text);
  }
  remaining(): number {
    return this.limit - this.units;
  }
  text(): string {
    return this.parts?.join("") ?? "";
  }
}

function render(root: TreeNode, limits: RenderLimits, budget: number, tally?: Tally): string {
  const sink = new Sink(budget, tally === undefined ? undefined : []);
  new Renderer(limits, tally).emit(root, 0, tally === undefined ? undefined : "$", sink);
  return sink.text();
}

class Renderer {
  constructor(
    private readonly limits: RenderLimits,
    private readonly tally: Tally | undefined,
  ) {}

  /** 模块内公共（render 的入口）；本模块不导出 Renderer。 */
  emit(node: TreeNode, depth: number, path: string | undefined, sink: Sink): void {
    if (node.kind === "primitive") sink.push(node.text);
    else if (node.kind === "string") this.emitString(node, depth, path, sink);
    else this.emitContainer(node, depth, path, sink);
  }

  private emitString(node: StringNode, depth: number, path: string | undefined, sink: Sink): void {
    if (node.atomic || node.value.length <= this.limits.L) {
      sink.push(JSON.stringify(node.value));
      return;
    }
    if (node.embedded !== undefined) {
      // 内嵌 JSON：在剩余预算内递归渲染，前后缀（lead/trail）原样拼回。
      const inner = new Sink(sink.remaining(), []);
      this.emit(node.embedded.root, depth + 1, path === undefined ? undefined : `${path}<json>`, inner);
      if (this.tally !== undefined) this.tally.embeddedJson += 1;
      // R2 评审修复（对齐主路径 :282 的 shownWhole 守卫 + 参考 structured-
      // return.ts:449）：短尾巴（≤L 或 atomic）整发——旧代码无条件 cut，
      // truncateSafe/truncateTailSafe 各自返回整串时会渲染成
      // `tail…[-N chars cut]…tail`（尾巴重复、cutChars 为负、标记文本污染
      // 模型可见骨架）。
      const trailNode = node.embedded.trail;
      const trail = trailNode === undefined
        ? ""
        : trailNode.length <= this.limits.L
          ? trailNode
          : this.cut(trailNode, path);
      const text = `${node.embedded.lead}${inner.text()}${trail}`;
      sink.push(JSON.stringify(text));
      return;
    }
    sink.push(JSON.stringify(this.cut(node.value, path)));
  }

  /** 长字符串保首尾（truncateSafe/truncateTailSafe——代理对安全），带计数
   *  标记。R2 评审修复（对齐参考 structured-return.ts:462）：标记长度先按
   *  全长过估并从 L 里扣掉——保首尾合计 ≤ L − 标记长，整串（含标记）恒
   *  ≤ L，report.stringLimit 不再乐观。 */
  private cut(value: string, path: string | undefined): string {
    const markerProbe = `…[${value.length} chars cut]…`;
    const keep = Math.max(0, this.limits.L - markerProbe.length);
    const head = truncateSafe(value, Math.ceil(keep / 2));
    const tail = truncateTailSafe(value, Math.max(0, keep - head.length));
    const cutChars = value.length - head.length - tail.length;
    if (this.tally !== undefined) {
      this.tally.cutStrings += 1;
      this.tally.cutChars += cutChars;
      bump(this.tally.cutAt, path);
    }
    return `${head}…[${cutChars} chars cut]…${tail}`;
  }

  private emitContainer(node: ArrayNode | ObjectNode, depth: number, path: string | undefined, sink: Sink): void {
    const length = node.kind === "array" ? node.items.length : node.entries.length;
    if (length > 0 && depth >= this.limits.D) {
      if (this.tally !== undefined) {
        this.tally.collapsedValues += 1;
        bump(this.tally.collapsedAt, path);
      }
      sink.push(JSON.stringify(node.kind === "array" ? `[array of ${length} items]` : `[object with ${length} keys]`));
      return;
    }
    const cap = node.kind === "array" ? this.limits.Ka : this.limits.Ko;
    const kept = keptRange(length, cap);
    const [open, close] = node.kind === "array" ? ["[", "]"] : ["{", "}"] as const;
    sink.push(open);
    for (let index = 0; index < kept.head; index++) {
      if (index > 0) sink.push(",");
      this.emitChild(node, index, depth, path, sink);
    }
    if (kept.tailStart > kept.head) {
      sink.push(",");
      this.emitOmitted(node, kept, path, sink);
      for (let index = kept.tailStart; index < length; index++) {
        sink.push(",");
        this.emitChild(node, index, depth, path, sink);
      }
    }
    sink.push(close);
  }

  private emitChild(node: ArrayNode | ObjectNode, index: number, depth: number, path: string | undefined, sink: Sink): void {
    if (node.kind === "array") {
      this.emit(node.items[index] as TreeNode, depth + 1, path === undefined ? undefined : `${path}[*]`, sink);
      return;
    }
    const entry = node.entries[index] as { key: string; value: TreeNode };
    sink.push(`${JSON.stringify(entry.key)}:`);
    this.emit(entry.value, depth + 1, path === undefined ? undefined : keyPath(path, entry.key), sink);
  }

  private emitOmitted(node: ArrayNode | ObjectNode, kept: { head: number; tailStart: number }, path: string | undefined, sink: Sink): void {
    const omitted = kept.tailStart - kept.head;
    if (node.kind === "array") {
      sink.push(JSON.stringify(`…[${omitted} items omitted]…`));
      if (this.tally !== undefined) {
        this.tally.omittedItems += omitted;
        bump(this.tally.itemsAt, path, omitted);
      }
      return;
    }
    // 标记键 "…"；与既有键撞名时加长（"……"）。
    const keys = new Set(node.entries.map((e) => e.key));
    let marker = "…";
    while (keys.has(marker)) marker += "…";
    sink.push(`${JSON.stringify(marker)}:${JSON.stringify(`[${omitted} keys omitted]`)}`);
    if (this.tally !== undefined) {
      this.tally.omittedKeys += omitted;
      bump(this.tally.keysAt, path, omitted);
    }
  }
}

/** 受限容器：保 head 个首孩子，tailStart 起的尾孩子（cap ≥ 2 ⇒ 两端各 ≥1）。 */
function keptRange(length: number, cap: number): { head: number; tailStart: number } {
  if (length <= cap) return { head: length, tailStart: length };
  return { head: Math.ceil(cap / 2), tailStart: length - Math.floor(cap / 2) };
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

function keyPath(path: string, key: string): string {
  return IDENTIFIER.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
}

function bump(counts: Map<string, number>, path: string | undefined, by = 1): void {
  const key = path ?? "$";
  counts.set(key, (counts.get(key) ?? 0) + by);
}

// ---------------------------------------------------------------------------
// 阶梯搜索（一次二分一个维度；先到先停）
// ---------------------------------------------------------------------------

interface LimitSearch {
  budget: number;
  fits(limits: RenderLimits): boolean;
  largest(low: number, high: number, limitsFor: (value: number) => RenderLimits): number | undefined;
}

function makeSearch(root: TreeNode, budget: number): LimitSearch {
  const fits = (limits: RenderLimits): boolean => {
    try {
      render(root, limits, budget);
      return true;
    } catch (error) {
      if (error === OVER_BUDGET) return false;
      throw error;
    }
  };
  return {
    budget,
    fits,
    largest(low, high, limitsFor) {
      let lo = low;
      let hi = Math.max(low, high);
      if (!fits(limitsFor(lo))) return undefined;
      while (lo < hi) {
        const mid = Math.floor((lo + hi + 1) / 2);
        if (fits(limitsFor(mid))) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    },
  };
}

function chooseLimits(search: LimitSearch, stats: TreeStats): { limits: RenderLimits; phase: JsonShortenPhase } | undefined {
  const floor = LIMITS.minStringLimit;
  const fewest = LIMITS.minChildren;
  const longest = Math.min(stats.maxStringUnits, Math.max(0, search.budget));
  const unlimited = { Ka: UNLIMITED, Ko: UNLIMITED, D: UNLIMITED };
  const withLargestL = (limits: Omit<RenderLimits, "L">): RenderLimits => ({
    ...limits,
    L: search.largest(floor, longest, (L) => ({ ...limits, L })) ?? floor,
  });
  const largestItems = (limits: Omit<RenderLimits, "Ka">): number =>
    search.largest(fewest, stats.maxArrayItems, (Ka) => ({ ...limits, Ka })) ?? fewest;
  const largestKeys = (limits: Omit<RenderLimits, "Ko">): number =>
    search.largest(fewest, stats.maxObjectKeys, (Ko) => ({ ...limits, Ko })) ?? fewest;

  const strings = search.largest(floor, longest, (L) => ({ ...unlimited, L }));
  if (strings !== undefined) return { limits: { ...unlimited, L: strings }, phase: "strings" };
  const Ka = search.largest(fewest, stats.maxArrayItems, (value) => ({ ...unlimited, L: floor, Ka: value }));
  if (Ka !== undefined) return { limits: withLargestL({ ...unlimited, Ka }), phase: "array_items" };
  const Ko = search.largest(fewest, stats.maxObjectKeys, (value) => ({
    L: floor, Ka: fewest, Ko: value, D: UNLIMITED,
  }));
  if (Ko !== undefined) {
    const ka = largestItems({ L: floor, Ko, D: UNLIMITED });
    return { limits: withLargestL({ Ka: ka, Ko, D: UNLIMITED }), phase: "object_keys" };
  }
  const D = search.largest(1, stats.maxDepth, (value) => ({ L: floor, Ka: fewest, Ko: fewest, D: value }));
  if (D !== undefined) {
    const ko = largestKeys({ L: floor, Ka: fewest, D });
    const ka = largestItems({ L: floor, Ko: ko, D });
    return { limits: withLargestL({ Ka: ka, Ko: ko, D }), phase: "depth" };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

function emptyReport(mode: JsonShortenReport["mode"]): JsonShortenReport {
  return {
    mode,
    cutStrings: 0,
    cutChars: 0,
    omittedItems: 0,
    omittedKeys: 0,
    collapsedValues: 0,
    embeddedJson: 0,
    cutStringPaths: [],
    omittedItemPaths: [],
    omittedKeyPaths: [],
    collapsedPaths: [],
  };
}

function headResult(raw: string, budget: number, reason: JsonShortenHeadReason): JsonShortenResult {
  return { text: truncateSafe(raw, Math.max(0, budget)), report: { ...emptyReport("head"), headReason: reason } };
}

function topPaths(counts: ReadonlyMap<string, number>): readonly JsonShortenPathCount[] {
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, PATHS_REPORTED)
    .map(([path, count]) => ({ path, count }));
}

/**
 * 把 JSON 形文本缩短到 ≤ budgetUnits（UTF-16 code units）。永不抛出；
 * 最坏情况 = head 兜底（保开头，与 ω-1b 的旧行为同族）。
 */
export function shortenJsonResult(raw: string, budgetUnits: number): JsonShortenResult {
  try {
    if (raw.length <= budgetUnits) return { text: raw, report: emptyReport("none") };
    if (raw.length > LIMITS.maxParseUnits) return headResult(raw, budgetUnits, "too_large");
    const lead = /^\s*/u.exec(raw)?.[0] ?? "";
    const first = raw[lead.length];
    if (first !== "{" && first !== "[") return headResult(raw, budgetUnits, "not_json");
    let parsed: unknown;
    try {
      parsed = SOURCE_TEXT_SUPPORTED ? JSON.parse(raw, numberReviver) : JSON.parse(raw);
    } catch {
      return headResult(raw, budgetUnits, "parse_failed");
    }
    let tree: { root: TreeNode; stats: TreeStats };
    try {
      tree = buildTree(parsed);
    } catch (error) {
      if (error instanceof TooDeep) return headResult(raw, budgetUnits, "too_deep");
      return headResult(raw, budgetUnits, "parse_failed");
    }
    const chosen = chooseLimits(makeSearch(tree.root, budgetUnits), tree.stats);
    if (chosen === undefined) return headResult(raw, budgetUnits, "skeleton_over_budget");
    const tally = new Tally();
    const text = render(tree.root, chosen.limits, budgetUnits, tally);
    const finite = (key: string, value: number) => (value === UNLIMITED ? {} : { [key]: value });
    return {
      text,
      report: {
        ...emptyReport("structured"),
        phase: chosen.phase,
        stringLimit: chosen.limits.L,
        ...finite("arrayItemLimit", chosen.limits.Ka),
        ...finite("objectKeyLimit", chosen.limits.Ko),
        ...finite("depthLimit", chosen.limits.D),
        cutStrings: tally.cutStrings,
        cutChars: tally.cutChars,
        omittedItems: tally.omittedItems,
        omittedKeys: tally.omittedKeys,
        collapsedValues: tally.collapsedValues,
        embeddedJson: tally.embeddedJson,
        cutStringPaths: topPaths(tally.cutAt),
        omittedItemPaths: topPaths(tally.itemsAt),
        omittedKeyPaths: topPaths(tally.keysAt),
        collapsedPaths: topPaths(tally.collapsedAt),
      },
    };
  } catch {
    return headResult(raw, budgetUnits, "parse_failed");
  }
}

/**
 * 可解析的 object/array 根 → 无损紧凑重渲染（压掉缩进/换行，大整数保真，
 * 走同一棵树与 RawNumber 面子）；否则 undefined。行数车道（byte 未超、行数
 * 超）的 JSON 结果用它就够了——压完是单行，无需切任何东西。
 */
export function compactJsonText(raw: string): string | undefined {
  try {
    if (raw.length > LIMITS.maxParseUnits) return undefined;
    const lead = /^\s*/u.exec(raw)?.[0] ?? "";
    const first = raw[lead.length];
    if (first !== "{" && first !== "[") return undefined;
    const parsed = SOURCE_TEXT_SUPPORTED ? JSON.parse(raw, numberReviver) : JSON.parse(raw);
    const { root } = buildTree(parsed);
    // 传一个账本只为让 Sink 收集文本（试渲染才不收集）。
    return render(root, { L: UNLIMITED, Ka: UNLIMITED, Ko: UNLIMITED, D: UNLIMITED }, LIMITS.maxParseUnits, new Tally());
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 文本扫描（内嵌 JSON 边界）
// ---------------------------------------------------------------------------

/** text 中自 start 起的 JSON object/array 值的结束下标（开区间）；不闭合 → -1。 */
function jsonValueEnd(text: string, start: number): number {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 0x22) index = closingQuote(text, index);
    else if (code === 0x7b || code === 0x5b) depth += 1;
    else if (code === 0x7d || code === 0x5d) {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return -1;
}

/** text 中 open 处开启的 JSON 字符串的闭合引号下标；永不返回小于 open+1。 */
function closingQuote(text: string, open: number): number {
  for (let index = open + 1; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code === 0x5c) index += 1;
    else if (code === 0x22) return index;
  }
  return text.length;
}
