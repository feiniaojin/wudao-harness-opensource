// QC r8 §C1（docs/research/42-qwen-code.md，Qwen Code core/prompt-context-order.ts
// :46-80）——缓存保全的注入上下文重排（wire-only 投影）。
//
// 问题：steering 注记、skills delta、system-reminder 等注入以普通 user 消息
// 推进 state.messages，且落在最新真实用户消息**之后**——模型最后读到的不是
// 用户指令而是注入块（Qwen #16259：多段指令被埋，模型答「没收到任务」），
// 且注入时机不同导致它们与用户文本的相对序漂移。
//
// 本实现（Qwen 纪律的 M24 安全收敛）：**只改 wire 副本**，把「紧随最新真实
// 用户消息之后的连续合成注入块」整体提升到该用户消息之前，块内保持相对序。
// 纯函数、对所有条目统一变形（同输入恒同输出字节）；无该块时原引用直通
// （字节零变化）；永不改写输入数组。
//
// 刻意不动的两类（M24 缓存不变量优先）：
//   · 与最新真实用户消息之间隔着 assistant/tool 的注入——其现有位置已是
//     已计费前缀的一部分（恢复重发/跨轮请求都以 append-only 保持字节稳定），
//     向前搬动会把已计费字节重排、重计费（ω99-9 恢复重发的 byte-prefix 上
//     限测试正是红线）。append-only 本身已让它们的前缀稳定——「交错」不是
//     它的问题。
//   · 真实用户与 assistant/tool 消息永不移动——两个不动区（Qwen 同款）：
//     首条真实用户消息锚定开头；最新真实用户消息留在末尾（模型正在回应的
//     就是它——重排后用户指令是模型读到的最后一件事）；tool 结果紧跟
//     assistant toolCalls 的 wire 不变量天然保住。
//
// 依赖方向：叶子（仅 import synthetic-user-notes 的清单判据），永不 import
// loop.ts——loop 经 buildModelInput 缝消费本模块（同 messagesProjection 的
// request-only 通道）。
import { isSyntheticUserNote } from "./synthetic-user-notes.js";
import type { AgentMessage, UserMessage } from "../types.js";

/** 真实用户消息：user 角色且未命中合成注入清单（internalContinuation 等
 *  持久化元数据不影响——判据只看内容前缀，与清单单一真值一致）。 */
export function isRealUserMessage(m: AgentMessage): m is UserMessage {
  return m.role === "user" && !isSyntheticUserNote(m.content);
}

/**
 * Request-only 重排（纯函数）：紧随最新真实用户消息之后的**连续**合成注入
 * 块提升到该用户消息之前（相对序保持）。真实用户与 assistant/tool 消息永不
 * 移动；与最新真实用户消息之间隔着 assistant/tool 的注入不动（M24：其位置
 * 已是已计费前缀）。无可提升块或无真实用户锚点时**原引用直通**（字节零变
 * 化）。永不改写输入数组。
 */
export function reorderInjectedContext(messages: readonly AgentMessage[]): AgentMessage[] {
  let lastReal = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (isRealUserMessage(messages[i] as AgentMessage)) {
      lastReal = i;
      break;
    }
  }
  // 无真实用户锚点（或锚点已是末条）→ 没有可提升的「之后」。
  if (lastReal < 0 || lastReal === messages.length - 1) return messages as AgentMessage[];

  // 紧随其后的连续合成注入块（一旦碰到非合成消息即止——隔着 assistant/tool
  // 的注入属于已计费前缀，不动）。
  const block: UserMessage[] = [];
  let end = lastReal + 1;
  while (end < messages.length) {
    const m = messages[end];
    if (m === undefined || m.role !== "user" || !isSyntheticUserNote(m.content)) break;
    block.push(m);
    end += 1;
  }
  if (block.length === 0) return messages as AgentMessage[];

  return [
    ...messages.slice(0, lastReal),
    ...block,
    messages[lastReal] as AgentMessage,
    ...messages.slice(end),
  ];
}
