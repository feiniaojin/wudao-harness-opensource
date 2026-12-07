// 2026-12-03 §2.3 — pet 车道的上下文合成：连续无 toolCalls、无 reasoning
// 载荷的 assistant 行合成一条（展示一句一泡、上下文合成一条——用户令）。
// 红线：任何一侧带 toolCalls（跨 tool_use 合并破坏配对）或 reasoning
// （replay 字节不受搅动）即断开。确定性纯函数：同史恒同输出，前缀缓存稳定。
import type { AgentMessage } from "./index.js";

const mergeable = (m: AgentMessage): boolean =>
  m.role === "assistant"
  && (m.toolCalls === undefined || m.toolCalls.length === 0)
  && (m.reasoning === undefined || m.reasoning === "");

export function mergeConsecutiveAssistantText(
  messages: readonly AgentMessage[],
): readonly AgentMessage[] {
  const out: AgentMessage[] = [];
  for (const m of messages) {
    const last = out[out.length - 1];
    if (last !== undefined && mergeable(last) && mergeable(m)) {
      out[out.length - 1] = { ...last, content: `${last.content}\n\n${m.content}` };
      continue;
    }
    out.push(m);
  }
  return out;
}
