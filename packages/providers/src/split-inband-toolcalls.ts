import type { ModelToolDefinition, ToolCall } from "@wudao-org/core";
import type { ProviderConfig } from "./config.js";
import { MAX_ACCUM_CHARS } from "./openai-messages.js";
import { parseToolCallArguments } from "./json-arguments.js";

// 调研 137 B1 (2026-12-14, omp f6f96850/a728c545/79b564fc): Qwen XML 内带
// tool-call 泄漏治疗。Qwen3-Coder 系模型经 Ollama / OpenAI 兼容网关服务时，
// 会把 chat-template 的工具调用标记当**可见文本**泄漏进 content
// （<tool_call><function=name><parameter=k>v</function>… 而非结构化
// tool_calls）——调用无法执行，原始 XML 直接展示给用户。治疗器在文本流里
// 增量识别完整段并治愈回真 tool call。形状照 split-inband-thinking.ts 的
// 纯状态机（push/finish、跨 delta 扣留、finish 兜底），解析纪律照 omp
// qwen-xml.ts：singular/plural 双开闭标签、FUNCTION_BLOCK/PARAMETER_BLOCK、
// hermes-JSON 兜底、TerminatorWait 防 O(n²)、singular 段禁自闭合元素扫描。
//
// 三条硬纪律（omp 生产实证，违反=返工）：
//   1. 声明为 string 类型的参数**永不 JSON 解码**、逐字保留（stringArgs 来源：
//      input.tools 的 JSON schema 顶层 type==="string" 参数名集合，按工具名索引）。
//   2. 治疗不出调用的段是字面文本，不是要吞的调用（原文回显，含开闭标签）。
//   3. 未终止段 flush 时原样可见（含 opener）。
//
// 安全边界：未闭合段超帽（MAX_ACCUM_CHARS 语义）→ 整段按字面文本放出 +
// 本流后续治疗禁用（诚实降级，永不静默丢）。

const PLURAL_OPEN = "<tool_calls>";
const PLURAL_CLOSE = "</tool_calls>";
/** Singular `<tool_call>` sections: the Qwen-Coder chat-template leak shape. */
const SINGULAR_OPEN = "<tool_call>";
const SINGULAR_CLOSE = "</tool_call>";
const TOOL_ELEMENT = /^<([A-Za-z_][\w.-]*)(\s[^<>]*?)?\s*\/>$/s;
const ATTRIBUTE = /([A-Za-z_][\w.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
const FUNCTION_BLOCK = /<function=([^<>=\s]+)>([\s\S]*?)<\/function(?:=[^>]*)?>/g;
const PARAMETER_BLOCK = /<parameter=([^<>=\s]+)>([\s\S]*?)<\/parameter>/g;

/** One push's healing verdict: absent content = nothing visible to emit. */
export interface HealOutput {
  readonly content?: string;
}

/** Stream-end flush: an unterminated section becomes literal text, and every
 *  call healed over the stream's lifetime rides out here — ModelStreamEvent
 *  has no tool event, so the done message is the only carrier. */
export interface HealFlush {
  readonly content?: string;
  readonly calls: readonly ToolCall[];
}

/** O(n²) guard (omp terminator-wait.ts, 42 行形状)：段体等待一个固定闭标签
 *  期间，把每个 delta 追加进字符串缓冲再 indexOf 会随段增长反复摊平绳索
 *  （长 tool-call 参数 = O(n²) 复制+扫描）。武装期间 delta 暂存，只搜索
 *  新文本与终止符长度的重叠窗；闭标签出现或流结束时一次性重建段体。 */
class TerminatorWait {
  private terminator = "";
  private tail = "";
  private parts: string[] = [];
  private heldChars = 0;

  /** Bytes held for the unclosed section (base + every absorbed delta). */
  get size(): number {
    return this.heldChars;
  }

  /** Start deferring; `base` is the scanner's pending section body, known not
   *  to contain `terminator`. */
  arm(terminator: string, base: string): void {
    this.terminator = terminator;
    this.tail = base.slice(Math.max(0, base.length - (terminator.length - 1)));
    this.parts.length = 0;
    this.heldChars = base.length;
  }

  /** Take `text` while the terminator is still absent; false means the caller
   *  must {@link release} and scan. */
  absorb(text: string): boolean {
    if (this.terminator === "") return false;
    const window = this.tail + text;
    if (window.includes(this.terminator)) return false;
    this.parts.push(text);
    this.tail = window.slice(Math.max(0, window.length - (this.terminator.length - 1)));
    this.heldChars += text.length;
    return true;
  }

  /** Stop deferring and return `base` with every absorbed delta appended. */
  release(base: string): string {
    this.terminator = "";
    this.tail = "";
    this.heldChars = 0;
    if (this.parts.length === 0) return base;
    const joined = base + this.parts.join("");
    this.parts.length = 0;
    return joined;
  }
}

/** Longest suffix of `s` that is a PROPER prefix of `marker` ("" if none) —
 *  the delta-boundary holdback (same rule as InbandThinkSplitter). */
function heldPrefix(s: string, marker: string): string {
  const max = Math.min(s.length, marker.length - 1);
  for (let k = max; k > 0; k--) {
    if (s.endsWith(marker.slice(0, k))) return s.slice(s.length - k);
  }
  return "";
}

/** 值解码（omp coercion.decodeValue 语义）：解得开才解，否则原样——空值
 *  trim 后返回；解不开保留原始字节（含空白）。string 类型参数绕过这里，
 *  走逐字保留（硬纪律 ①）。 */
function decodeValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return trimmed;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Parse a self-closing tool element (`<read path="…" />`): attribute values
 *  are always strings, read verbatim (omp parity — the attribute form carries
 *  no stringArgs knowledge). */
function parseToolElement(element: string): { name: string; arguments: Record<string, unknown> } | undefined {
  const match = TOOL_ELEMENT.exec(element);
  if (!match) return undefined;
  const args: Record<string, unknown> = {};
  for (const attribute of match[2]?.matchAll(ATTRIBUTE) ?? []) {
    args[attribute[1]!] = attribute[3] ?? attribute[4] ?? "";
  }
  return { name: match[1]!, arguments: args };
}

/** Parse a Qwen-Coder chat-template call block:
 *  `<function=name>` … `<parameter=key>value</parameter>` … `</function>`
 *  (the closing tag may spell the name back, `</function=name>`). Parameter
 *  bodies are read literally by delimiter matching — never HTML-escaped. A
 *  string-typed parameter is kept verbatim (硬纪律 ①); any other value is
 *  JSON-decoded when it parses, raw otherwise. */
function parseFunctionBlock(
  name: string,
  body: string,
  stringArgs: ReadonlySet<string>,
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const [, key, raw = ""] of body.matchAll(PARAMETER_BLOCK)) {
    // The template writes the value on its own lines between the tags; strip
    // one boundary newline from each edge so the value matches what the model
    // meant.
    const value = raw.replace(/^\r?\n/, "").replace(/\r?\n$/, "");
    args[key!] = stringArgs.has(key!) ? value : decodeValue(value);
  }
  return args;
}

/** A singular section without a `<function=` block may be the hermes-JSON call
 *  shape the qwen class emits natively (`<tool_call>{"name": …,
 *  "arguments": …}</tool_call>`); `arguments` double-encoded as a string goes
 *  through the same repair ladder as structured tool-call arguments. */
function parseHermesSection(section: string): { name: string; arguments: Record<string, unknown> } | undefined {
  const trimmed = section.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as { name?: unknown; arguments?: unknown };
    if (typeof parsed.name !== "string" || parsed.name.length === 0) return undefined;
    const args = typeof parsed.arguments === "string" ? parseToolCallArguments(parsed.arguments) : asRecord(parsed.arguments);
    return { name: parsed.name, arguments: args };
  } catch {
    return undefined;
  }
}

function mintCall(name: string, args: Record<string, unknown>): ToolCall {
  return { id: `call_${crypto.randomUUID().replace(/-/g, "").slice(0, 24)}`, name, arguments: args };
}

/** The pure streaming state machine. Not tied to SSE, fetch, or config —
 *  feed content deltas, get visible text back, call finish() once at stream
 *  end for the literal-tail flush and the healed calls. Single-turn: one
 *  instance per assistant turn. */
export class InbandToolCallHealer {
  private inside = false;
  private plural = false;
  private held = "";
  private disabled = false;
  private finished = false;
  private readonly calls: ToolCall[] = [];
  private readonly stringArgs: (toolName: string) => ReadonlySet<string>;
  private readonly maxSectionChars: number;
  private readonly wait = new TerminatorWait();

  constructor(
    stringArgs: (toolName: string) => ReadonlySet<string> = () => new Set<string>(),
    /** 未闭合段的诚实帽（默认复用 MAX_ACCUM_CHARS 语义）。超帽 → 整段按
     *  字面文本放出 + 本流后续治疗禁用。注入面仅供小帽测试。 */
    maxSectionChars: number = MAX_ACCUM_CHARS,
  ) {
    this.stringArgs = stringArgs;
    this.maxSectionChars = maxSectionChars;
  }

  private get sectionOpen(): string {
    return this.plural ? PLURAL_OPEN : SINGULAR_OPEN;
  }

  private get sectionClose(): string {
    return this.plural ? PLURAL_CLOSE : SINGULAR_CLOSE;
  }

  push(delta: string): HealOutput {
    if (delta === "" || this.finished) return {};
    if (this.disabled) return { content: delta }; // 诚实降级车道：字节直通
    if (this.wait.absorb(delta)) {
      if (this.wait.size <= this.maxSectionChars) return {};
      return { content: this.degrade() };
    }
    this.held = this.wait.release(this.held) + delta;
    const out = this.drain(false);
    if (!this.inside) return out;
    this.wait.arm(this.sectionClose, this.held);
    // A single giant delta can open a section already over the cap — check at
    // arm time too, not only on the next absorbed delta.
    if (this.wait.size <= this.maxSectionChars) return out;
    const literal = this.degrade();
    return out.content !== undefined ? { content: out.content + literal } : { content: literal };
  }

  /** Stream end: flush what the holdback still owes (an unterminated section
   *  is literal text, opener included — 硬纪律 ③) and hand out every healed
   *  call. */
  finish(): HealFlush {
    if (this.finished) return { calls: [] };
    this.finished = true;
    if (this.disabled) return { calls: [...this.calls] };
    this.held = this.wait.release(this.held);
    const out = this.drain(true);
    return out.content !== undefined ? { content: out.content, calls: [...this.calls] } : { calls: [...this.calls] };
  }

  /** 超帽降级：整段（含 opener）按字面文本放出 + 本流后续治疗禁用。 */
  private degrade(): string {
    const body = this.wait.release(this.held);
    const literal = this.sectionOpen + body;
    this.held = "";
    this.inside = false;
    this.disabled = true;
    return literal;
  }

  private drain(flush: boolean): HealOutput {
    let text = "";
    while (this.held.length > 0) {
      if (!this.inside) {
        const pluralAt = this.held.indexOf(PLURAL_OPEN);
        const singularAt = this.held.indexOf(SINGULAR_OPEN);
        // A singular open cannot precede a plural one at the same offset
        // (`<tool_call>` never matches inside `<tool_calls>` — char 11 is
        // `>` vs `s`), so the earlier index wins as-is.
        const open = pluralAt >= 0 && (singularAt < 0 || pluralAt <= singularAt) ? pluralAt : singularAt;
        if (open >= 0) {
          if (open > 0) text += this.held.slice(0, open);
          this.plural = this.held.startsWith(PLURAL_OPEN, open);
          this.held = this.held.slice(open + this.sectionOpen.length);
          this.inside = true;
          continue;
        }
        if (flush) {
          text += this.held;
          this.held = "";
          break;
        }
        // Delta-boundary holdback: a tag fragment (`…<tool_c`) stays pending
        // until the next delta resolves it. Every proper prefix of the
        // singular opener is also a proper prefix of the plural one, so the
        // plural scan alone covers both.
        const hold = heldPrefix(this.held, PLURAL_OPEN);
        const visible = this.held.length - hold.length;
        if (visible > 0) {
          text += this.held.slice(0, visible);
          this.held = this.held.slice(visible);
        }
        break;
      }

      const close = this.held.indexOf(this.sectionClose);
      if (close < 0) {
        // An unterminated section is no call: what the model wrote stays
        // visible — withheld mid-stream (段内扣留不发 text_delta), flushed
        // literal at stream end.
        if (flush) {
          text += this.sectionOpen + this.held;
          this.held = "";
        }
        break;
      }
      const section = this.held.slice(0, close);
      const before = this.calls.length;
      this.healSection(section);
      // 硬纪律 ②：a section no shape parses is literal text the model wrote,
      // not a call to swallow.
      if (this.calls.length === before) {
        text += this.sectionOpen + section + this.sectionClose;
      }
      this.held = this.held.slice(close + this.sectionClose.length);
      this.inside = false;
    }
    return text === "" ? {} : { content: text };
  }

  private healSection(section: string): void {
    const singular = !this.plural;
    // Self-closing call elements (`<read path="…" />`) are a plural-section
    // shape only. A singular `<tool_call>` body is a function block or a
    // hermes-JSON object; scanning it for elements would turn any `<br/>`
    // inside a parameter value into a phantom tool call (omp 79b564fc).
    if (!singular) {
      for (const element of section.match(/<[^<>]+\/>/gs) ?? []) {
        const call = parseToolElement(element);
        if (call) this.calls.push(mintCall(call.name, call.arguments));
      }
    }
    let sawFunctionBlock = false;
    for (const block of section.matchAll(FUNCTION_BLOCK)) {
      sawFunctionBlock = true;
      const name = block[1]!;
      this.calls.push(mintCall(name, parseFunctionBlock(name, block[2] ?? "", this.stringArgs(name))));
    }
    if (singular && !sawFunctionBlock) {
      const call = parseHermesSection(section);
      if (call) this.calls.push(mintCall(call.name, call.arguments));
    }
  }
}

/** stringArgs 来源（硬纪律 ① 的数据面）：input.tools 的 JSON schema 顶层
 *  type==="string" 参数名集合，按工具名索引。未声明/未知的工具 → 空集
 *  （该工具所有参数走“解得开才解”的缺省——omp 同款）。 */
export function buildStringArgsResolver(
  tools: readonly ModelToolDefinition[] = [],
): (toolName: string) => ReadonlySet<string> {
  const shapes = new Map<string, ReadonlySet<string>>();
  for (const tool of tools) {
    const props = tool.parameters?.properties;
    if (!props) continue;
    const names = new Set<string>();
    for (const key of Object.keys(props)) {
      if (props[key]?.type === "string") names.add(key);
    }
    shapes.set(tool.name, names);
  }
  const empty = new Set<string>();
  return (toolName: string): ReadonlySet<string> => shapes.get(toolName) ?? empty;
}

/** 调研 137 B1: whether this config's content stream needs the leak healer.
 *  Qwen-named models through OpenAI-compatible gateways are the known
 * 当事人——模型名缺省开车道；显式 healInbandToolCalls 双向覆盖（同
 *  resolveSplitInbandThinking 的 precedence 形状：别的模型经行为不端的网关
 *  可 opt-in；qwen 模型经行为端正的端点可 opt-out）。车道关 = 字节不变零分配。 */
export function resolveHealInbandToolCalls(config: ProviderConfig): boolean {
  return config.healInbandToolCalls ?? /qwen/i.test(config.model);
}
