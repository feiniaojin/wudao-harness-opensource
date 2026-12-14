// 调研 139 C10（qwen 2f76fb57）: MCP server instructions 汇集注入。
//
// 问题：MCP initialize 响应的 `instructions` 字段（server 自述使用说明——
// 鉴权姿势、限速约定、工具组合建议）在握手处理里被整个丢弃，server 想告诉
// 模型的操作要点到不了模型。
//
// 落地（qwen 的汇集面 + wudao 的放置面，前缀缓存纪律优先）：
//   · 汇集——connectServer 在 initialize 成功后把 instructions 收进本模块
//     的有序注册表（server 注册序；按 server 名去重——重连同内容零新条目；
//     qwen 二审教训照抄：条目不因瞬态断连清场，真下线/禁用的 server 本就不
//     在表里）。
//   · sanitize——注入文本走 MCP 文本边界的全链：夜移 021 sanitizeMcpText
//     （NFC + C0/DEL/C1/U+FFFD 剥除）+ 139 B5 stripUnicodeTagChars
//     （U+E0000-E007F 隐形指令通道剥除——自由文本剥而不拒）+ 去尾空白；
//     空串=缺席。
//   · 注入——system prompt 尾部动态段追加（replaceSystemPrompt 的追加语义 =
//     前缀字节不动；prompt_tail_append 已声明 cause 骑前缀账本弧的既有缝，
//     不新造注入点）。每次注入是 reconcile：内容未变零字节；变化则换尾
//     （旧块在尾 → 剥旧贴新；被 rescan 重建冲掉 → 重贴）。
//   · 多车道守卫——会话工具面没有 mcp__* 工具（pet 副车道共享本进程注册表）
//     零注入：说明只进真带着这些 server 工具的会话。
//   · 帽——单 server 4096 字符 + 总帽 16384 字符，超限截断并注明（模型
//     看得见被剪，绝不静默缩短——capMcpDescription 同款纪律）。
import { truncateSafe, replaceSystemPrompt } from "@wudao-org/core";
import type { AgentHooks, AgentState } from "@wudao-org/core";
import { sanitizeMcpText, stripUnicodeTagChars } from "./tools.js";

/** 单 server instructions 注入帽（字符）。 */
export const MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS = 4096;
/** 全部 server instructions 的总注入帽（字符）。 */
export const MAX_MCP_INSTRUCTIONS_TOTAL_CHARS = 16384;

/** 注入块的节标题（reconcile 换尾的定位锚；不要改——改了等于换前缀）。 */
export const MCP_INSTRUCTIONS_HEADING = "# MCP server 说明";

/** 注册表的一个条目（有序清单：server 注册序）。 */
export interface McpServerInstructionEntry {
  readonly name: string;
  readonly text: string;
}

/**
 * initialize 响应 `instructions` 字段的接收边界（纯）。非 string → ""（缺席）；
 * string → sanitizeMcpText + tag 剥除 + 去空白；结果空串 = 缺席。幂等。
 */
export function sanitizeMcpServerInstructions(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return stripUnicodeTagChars(sanitizeMcpText(raw)).trim();
}

// ---------------------------------------------------------------------------
// 汇集注册表（模块级，与 tools.ts 的 runtime 面同款纪律：连接处观察、
// 任何前端的注入器读同一真值）。Map 的插入序 = server 注册序。
// ---------------------------------------------------------------------------

const registry = new Map<string, string>();

/** 记一个 server 的 instructions（空串/undefined = 缺席 → 条目删除）。
 *  同名再记 = 去重更新（重连同内容零效果；内容变化自然落进下轮渲染）。 */
export function noteMcpServerInstruction(name: string, text: string | undefined): void {
  if (typeof text !== "string" || text.trim() === "") {
    registry.delete(name);
    return;
  }
  registry.set(name, text.trim());
}

/** 当前有序清单快照（副本）。 */
export function mcpServerInstructionsEntries(): readonly McpServerInstructionEntry[] {
  return [...registry.entries()].map(([name, text]) => ({ name, text }));
}

/** 清空注册表（closeMcpTools 随连接一起放空；测试复位）。 */
export function resetMcpServerInstructions(): void {
  registry.clear();
}

/** 按配置声明序重排队列（loadMcpTools 的收尾步：Promise.all 并发完成序
 *  不定，注册序必须是确定序——缺席名跳过，多余名按原序殿后）。纯重排，
 *  内容零改动（重排不改字节：注入器只在重排后的确定序上渲染）。 */
export function reorderMcpServerInstructions(order: readonly string[]): void {
  const prev = new Map(registry);
  registry.clear();
  for (const name of order) {
    const text = prev.get(name);
    if (text !== undefined) {
      registry.set(name, text);
      prev.delete(name);
    }
  }
  for (const [name, text] of prev) registry.set(name, text);
}

// ---------------------------------------------------------------------------
// 渲染（纯）：紧凑块 + 帽。空清单 → ""（零注入零字节）。
// ---------------------------------------------------------------------------

/** 单 server 文本的截断帽（可见标记——绝不静默缩短）。 */
function capServerText(text: string): string {
  if (text.length <= MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS) return text;
  return `${truncateSafe(text, MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS)} …(+${text.length - MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS} chars truncated)`;
}

/**
 * 有序清单 → 注入块（自带前导 `\n\n` 分隔，追加语义 = base + block）。
 * 总帽：正文累积超 16384 字符即停，注明剩余未注入的 server 数。
 */
export function renderMcpInstructionsSection(entries: readonly McpServerInstructionEntry[]): string {
  const usable = entries.filter((e) => e.name.length > 0 && e.text.trim().length > 0);
  if (usable.length === 0) return "";
  const paragraphs: string[] = [];
  let used = 0;
  for (const e of usable) {
    const para = `${e.name}: ${capServerText(e.text.trim())}`;
    // 首段无条件收（单 server 帽 4K+标记，天然远低于总帽）；此后超总帽即停。
    if (paragraphs.length > 0 && used + para.length > MAX_MCP_INSTRUCTIONS_TOTAL_CHARS) break;
    paragraphs.push(para);
    used += para.length;
  }
  const dropped = usable.length - paragraphs.length;
  let body = paragraphs.join("\n\n");
  if (dropped > 0) {
    body += `\n\n（MCP server 说明总帽 ${MAX_MCP_INSTRUCTIONS_TOTAL_CHARS} 字符已满：其余 ${dropped} 个 server 的说明未注入）`;
  }
  return body === "" ? "" : `\n\n${MCP_INSTRUCTIONS_HEADING}\n${body}`;
}

// ---------------------------------------------------------------------------
// 注入器（每会话一个持有者——driver 会话 / REPL / one-shot 各自创建）。
// reconcile 幂等：渲染块与已注入块一致且尾仍在 → 零字节；否则剥旧贴新。
// ---------------------------------------------------------------------------

export interface McpInstructionsInjector {
  /** 与当前注册表对账（轮界调用：onRunStart / runTurn 首轮 / 构造后）。
   *  返回是否实际改了提示词字节（true = 调用方应声明 prompt_tail_append）。 */
  reconcile(state: AgentState): boolean;
}

export function createMcpInstructionsInjector(args?: {
  /** 字节实际变化时的回调（driver 会话接 prefixLedger.declare）。 */
  readonly onChanged?: () => void;
}): McpInstructionsInjector {
  let injected = "";
  return {
    reconcile(state) {
      // 多车道守卫：工具面没有 mcp__* 工具的会话（共享进程注册表的副车道）
      // 零注入——说明只进真带着这些 server 工具的会话。
      const has = state.tools.some((t) => t.name.startsWith("mcp__"));
      const target = has ? renderMcpInstructionsSection(mcpServerInstructionsEntries()) : "";
      // 剥旧：上一轮注入的块还在尾 → 整段剥掉再贴新；不在（被 rescan 类
      // 重建冲掉 / 从未注入）→ 以现提示词为 base 重贴。追加语义 = 前缀字节
      // 不动（M24；prompt-tiers 同款断言面）。
      const base = injected !== "" && state.systemPrompt.endsWith(injected)
        ? state.systemPrompt.slice(0, state.systemPrompt.length - injected.length)
        : state.systemPrompt;
      const next = target === "" ? base : base + target;
      if (next === state.systemPrompt) {
        injected = target;
        return false; // 幂等：重连同内容零字节变化。
      }
      replaceSystemPrompt(state, next);
      injected = target;
      args?.onChanged?.();
      return true;
    },
  };
}

/**
 * driver hooks 的注入包裹（withFirstRunMemoryInjection 同形）。onRunStart 在
 * loop 的首个模型调用之前触发（loop.ts 的观察缝），注入块照样进本 run 第一
 * 个请求。装配方把它包在 memory 包裹的内层：记忆块先落、MCP 说明块居最外
 * 尾（最晚到达的动态内容最后——前缀缓存律）。
 */
export function withMcpInstructionsInjection(hooks: AgentHooks | undefined, injector: McpInstructionsInjector): AgentHooks {
  const mine = (state: AgentState): void => {
    injector.reconcile(state);
  };
  return hooks === undefined
    ? { onRunStart: mine }
    : { ...hooks, onRunStart: async (state: AgentState) => { mine(state); await hooks.onRunStart?.(state); } };
}
