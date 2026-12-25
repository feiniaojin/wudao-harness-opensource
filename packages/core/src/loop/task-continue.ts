// 2026-12-25 task-autocomplete 弧（用户裁定 C——护盾联动）：run 自然结束
// ≠ 任务完成的续跑判据（纯函数）。调研实锤：大任务中途停的三模式全非轮数/
// 预算杀——模型 end_turn 提问/权限卡挂起/用户手动停；切片续跑只管 maxTurns
// 边界，不管 end_turn。本模块给「run settle 处要不要自动续」的唯一裁决：
//
//   auto 档=全自动：board 有未完项 + 无权限卡 → 续（模型的提问当报告收下）；
//   workspace/ask/plan 档=只灭假停：空 end_turn（无实质提问）且 board 未完
//   → 续；有实质提问 → 停（用户回答）。
//   权限卡两档都停（安全边界——敏感操作的显式确认不可越过）。
//
// 纯层：零 IO、零模块级状态。消费位在引擎 run 收束缝（见 plan Task 3）。
import type { AgentMessage } from "../types.js";
import { parseTodoBoard } from "../tools/todo.js";

/** 续跑计数帽：防真死循环（模型在打转时硬停+提示）。20 次续跑足够任何
 *  大任务——超过说明模型没有在推进 board，继续只会烧 token。 */
export const TASK_CONTINUE_CAP = 20;

/** 触发续跑的大任务门槛：board 总项数 ≥3。小任务（一两件事）不触发——
 * 用户的「做一下 X」不该被续跑机器接管。 */
const MIN_BOARD_ITEMS = 3;

/** 实质提问的启发式（workspace 档判据）：含问号（中英）或确认请求形
 * （「需要你/请确认/确认后/等你」）。命中=真提问，停；未命中=报告/收尾
 * 叙述，可续。auto 档不做此判（提问也当报告收下）。 */
export function isSubstantiveQuestion(content: string): boolean {
  if (/[？?]/.test(content)) return true;
  return /(需要你|请确认|确认后|等你|你来决定)/.test(content);
}

export interface TaskContinueInput {
  readonly messages: readonly AgentMessage[];
  /** 护盾档（会话级——activeSession.mode，不引入第二真源）。 */
  readonly mode: string;
  /** 权限卡在场（pendingPermission !== null）→ 恒停。 */
  readonly pendingPermission: boolean;
  /** 本任务已连续续跑次数（run 间累计）。 */
  readonly continueCount: number;
}

export interface TaskContinueVerdict {
  readonly cont: boolean;
  /** 续跑锚点：board 首个 pending/in_progress 项的显示文本（internalContinuation
   * 文案引用）。cont=false 时为 undefined。 */
  readonly anchor?: string;
}

/** 尾消息是否「自然 end_turn 收口」：最后一条是 assistant、无 toolCalls
 * （toolCalls 尾=工具轮中死，另有 286 未完成语义，不归本弧）。 */
function isNaturalEndTurn(messages: readonly AgentMessage[]): string | undefined {
  const last = messages[messages.length - 1];
  if (last === undefined || last.role !== "assistant") return undefined;
  if (last.toolCalls !== undefined && last.toolCalls.length > 0) return undefined;
  return typeof last.content === "string" ? last.content : "";
}

/** 从消息序里找最近的 board（倒扫——最新一块是当前真相；restore 的 user
 * 消息与工具结果同形识别）。无 board → undefined。 */
function latestBoard(messages: readonly AgentMessage[]): { incomplete: number; total: number; firstOpen?: string } | undefined {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m === undefined) continue;
    const parsed = parseTodoBoard(typeof m.content === "string" ? m.content : "");
    if (parsed === undefined) continue;
    const open = parsed.lines.find((l) => l.includes("☐") || l.includes("◐"));
    const text = open?.slice(2).trim();
    return { incomplete: parsed.incomplete, total: parsed.total, firstOpen: text === "" ? undefined : text };
  }
  return undefined;
}

/** 唯一裁决（纯）：四门全中才续——自然 end_turn + board 未完且 ≥MIN 项 +
 * 无权限卡 + 计数 < CAP；档位门决定「提问算不算停」。 */
export function shouldTaskContinue(input: TaskContinueInput): TaskContinueVerdict {
  if (input.pendingPermission) return { cont: false };
  if (input.continueCount >= TASK_CONTINUE_CAP) return { cont: false };
  const tail = isNaturalEndTurn(input.messages);
  if (tail === undefined) return { cont: false };
  const board = latestBoard(input.messages);
  if (board === undefined || board.incomplete <= 0 || board.total < MIN_BOARD_ITEMS) return { cont: false };
  // 档位门：workspace/ask/plan 只灭假停——非空尾文本含实质提问=停。
  const auto = input.mode === "auto";
  if (!auto && tail.trim() !== "" && isSubstantiveQuestion(tail)) return { cont: false };
  return { cont: true, anchor: board.firstOpen };
}

/** 续跑注入消息（internalContinuation 同族——驱动层打标，显示层不渲染；
 * 本模块只产文本，打标归消费位）。锚点在场时点名下一件事。 */
export function taskContinueMessage(anchor: string | undefined): string {
  return anchor === undefined
    ? "任务尚未完成——todo board 还有未完项，继续推进直到全部完成。"
    : `任务尚未完成——继续推进「${anchor}」及 board 上其余未完项，直到全部完成。`;
}
