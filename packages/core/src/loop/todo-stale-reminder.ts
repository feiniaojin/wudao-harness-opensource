// 调研 139 D15（deepseek ad9c7144d2 "feat(todo): remind agents to reconcile
// stale task lists"，2026-11-24）——todo 板腐烂：todo_write 之后模型一路工作，
// 清单项与实际进度脱节（忘了推进状态、忘了清掉已完成项）。deepseek 的形状
// 是「间隔门 + 有界摘录 + 历史派生节拍」，本文件是它的我方纯函数面：
//
//   · 间隔门（不是每轮打扰）：距上次**板变更** ≥ intervalTurns 个 assistant
//     轮，且距上次**提醒** ≥ cooldownTurns 个 assistant 轮，才提醒。
//     deepseek 用单一 64 步锚（提醒与板变更同锚重置）；我方阈值/冷却分离
//     （10/5 默认——我方一轮的粒度更粗），语义同构：板一变或提醒一发，
//     节拍即重置。
//   · 有界摘录（只摘 stale 候选不是整板）：open 项（pending + in_progress）
//     的编号清单，帽 TODO_STALE_EXCERPT_MAX_LINES 行 + 省略脚注。板内容
//     每项 ≤200 字符（todo.ts 校验），故行帽即字符硬界（≤ ~2KB）。
//   · 历史派生节拍：锚从消息链推——最后一条板消息之后的 assistant 数。
//     resume/压缩后自动重建（tier-2 restored board 照样 parse，锚落在恢复
//     点附近，节拍自然重置）；提醒本身走 MetaNote 投影永不落盘，故「上次
//     提醒」是 run 内计数（调用方持有，与 loop 的 lastTimeNoteAt 同性质）。
//
// 本模块是叶子（仅 import todo.ts 的 parse 面），永不 import loop.ts。
// 发射通道由 loop 接线（轮水位线 note 家族：timeReminder/turnBudget/
// sessionBudget 同一发射面）；判定的全部输入都是标量/只读数组——确定性、
// 无时钟无 IO，测试零 mock。板干净（无 open 项）或无板 → remind:false。
import type { AgentMessage } from "../types.js";
import { parseTodoBoard, TODO_LINE_MARKS } from "../tools/todo.js";

/** 距上次板变更的默认阈值（assistant 轮）。 */
export const DEFAULT_TODO_STALE_INTERVAL_TURNS = 10;
/** 距上次提醒的默认冷却（assistant 轮）。 */
export const DEFAULT_TODO_STALE_COOLDOWN_TURNS = 5;
/** 摘录行帽：超过则截断 + 省略脚注（板内容每项 ≤200 字符 ⇒ 行帽即字符硬界）。 */
export const TODO_STALE_EXCERPT_MAX_LINES = 10;

/** 消息链派生的事实（节拍锚全在这里——历史即真相）。 */
export interface TodoStaleChainFacts {
  /** open 项行（板消息里非 done 前缀的行，verbatim）。 */
  readonly openLines: readonly string[];
  /** open 项数（= openLines.length；摘录截断只影响 note，不影响此数）。 */
  readonly openLineCount: number;
  /** 最后一条板消息之后的 assistant 消息数（0 = 板就在链尾，最鲜活）。 */
  readonly assistantSinceBoard: number;
  /** 链上 assistant 消息总数（提醒锚的 run 内计数基准）。 */
  readonly assistantTotal: number;
}

/** 判定输入的 run 内侧（提醒永不落盘 → 上次提醒只能由调用方记账）。
 *  null = 本 run 从未提醒过（无冷却约束）。 */
export interface TodoStaleReminderCall {
  readonly assistantSinceReminder: number | null;
  readonly intervalTurns?: number;
  readonly cooldownTurns?: number;
}

export interface TodoStaleReminderDecision {
  readonly remind: boolean;
  /** 提醒全文（remind=true 时必有；[system note: 前缀——骑既有合成 user
   *  拒收清单的前缀，无需新增条目）。 */
  readonly note: string | undefined;
}

/** 纯派生：链 → 事实。反向扫最后一条板消息（与 stop-gate 的 backscan 同
 *  判据——parseTodoBoard 是唯一识别器），再数其后 assistant。防御式：非
 *  string content 的消息跳过；无板 → 全零事实。O(n) 单遍。 */
export function deriveTodoStaleFacts(messages: readonly AgentMessage[]): TodoStaleChainFacts {
  let boardIndex = -1;
  let board: ReturnType<typeof parseTodoBoard>;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const content = messages[i]?.content;
    if (typeof content !== "string") continue;
    const parsed = parseTodoBoard(content);
    if (parsed !== undefined) {
      boardIndex = i;
      board = parsed;
      break;
    }
  }
  if (boardIndex === -1 || board === undefined) {
    return { openLines: [], openLineCount: 0, assistantSinceBoard: 0, assistantTotal: 0 };
  }
  const openLines = board.lines.filter((l) => !l.startsWith(TODO_LINE_MARKS.done));
  let assistantSinceBoard = 0;
  let assistantTotal = 0;
  for (let i = 0; i < messages.length; i += 1) {
    if (messages[i]?.role !== "assistant") continue;
    assistantTotal += 1;
    if (i > boardIndex) assistantSinceBoard += 1;
  }
  return { openLines, openLineCount: openLines.length, assistantSinceBoard, assistantTotal };
}

/** 判定 + 摘录构造（纯）。规则：
 *  1. 无 open 项 → 不提醒（净板零打扰）；
 *  2. assistantSinceBoard < intervalTurns → 不提醒（间隔门）；
 *  3. 曾提醒过且 assistantSinceReminder < cooldownTurns → 不提醒（冷却）；
 *  4. 否则提醒——正文含项数/轮数/和解指令 + 有界摘录。 */
export function todoStaleReminder(
  facts: TodoStaleChainFacts,
  call: TodoStaleReminderCall,
): TodoStaleReminderDecision {
  const intervalTurns = call.intervalTurns ?? DEFAULT_TODO_STALE_INTERVAL_TURNS;
  const cooldownTurns = call.cooldownTurns ?? DEFAULT_TODO_STALE_COOLDOWN_TURNS;

  if (facts.openLineCount === 0) return { remind: false, note: undefined };
  if (facts.assistantSinceBoard < intervalTurns) return { remind: false, note: undefined };
  if (call.assistantSinceReminder !== null && call.assistantSinceReminder < cooldownTurns) {
    return { remind: false, note: undefined };
  }

  const lines: string[] = [];
  for (let i = 0; i < facts.openLines.length && lines.length < TODO_STALE_EXCERPT_MAX_LINES; i += 1) {
    lines.push(`${i + 1}. ${facts.openLines[i]}`);
  }
  const omitted = facts.openLineCount - lines.length;
  const note = [
    `[system note: todo board stale — ${facts.openLineCount} open item(s) unchanged for ${facts.assistantSinceBoard} assistant turns while work continued. `
      + `Reconcile the board with actual progress, then update it via todo_write (full replacement array — finished work to done, work underway to in_progress with its activeForm), `
      + `or clear the board with todos: [] if tracking no longer helps. Open items (excerpt):`,
    ...lines,
    ...(omitted > 0 ? [`… +${omitted} more open item(s) omitted — reconcile the whole board, not just this excerpt`] : []),
  ].join("\n");
  return { remind: true, note };
}
