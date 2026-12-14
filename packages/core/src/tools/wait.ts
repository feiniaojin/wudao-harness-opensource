// 139 E17（opencode wait 工具族，调研 139 §E17）——单次工具调用内泊等后台
// 作业。问题：模型等一个后台作业（持久 shell 的长构建、monitor 的 watch）
// 只能 sleep+monitor_read/shell_read 轮询——每次轮询烧一个完整模型轮。
// wait 把等待搬进工具执行内部：模型调 wait(jobId) → execute 内 await 作业
// 终态 → 完成则结果内联返回（省 1-2 模型轮/次），超时则注明仍在跑+已等
// 时长（模型可再 wait），steer/stop 打断则返回打断形（作业继续跑）。
//
// opencode 四条纪律（f690ff30c6 + 9a09c47fd1 + 7b14f749e7 + b2bb625390）：
//   1. 帽 270s——锚 prompt-cache TTL：我方的锚是 compaction/cache-clock.ts
//      的 DEFAULT_CACHE_CLOCK_POLICY.idleFloorSeconds = 300（5 分钟缓存保
//      留窗的地板，Anthropic 5m TTL 语义）；270 = 300 − 30s 余量，帽上返回
//      时下一次模型调用仍在暖前缀窗内。到帽返回超时形（不失败）。
//   2. 仅 steer/stop 唤醒——挂既有 abort 信号面（execute 的第三参 signal，
//      弧 δ：分离车道的停止路径触发）；打断返回打断形，作业不受影响。
//      任务墙钟（taskWallBudget）在执行器层封顶截止——预算耗尽时的
//      budgetCapped isError 是「先落交付物」语义，与帽的超时形（可再
//      wait）刻意不同形。因此本工具【不】声明 tool.timeoutMs：执行器的
//      deadline 竞速只应在预算真正更紧时介入，帽上则由内部计时器先到
//      （返回超时形，不是 isError）。
//   3. 内联结果取消排队副本——作业终态内联返回后，其排队的结果通知
//      （monitor 队列的 [monitor <id>] 注入）不再重复发射；去重键=作业
//      id（该作业的全部排队事件都算副本——终态已内联，更早的唤醒是冗
//      余噪声）。持久 shell 家族无排队面（shell_read 是纯拉取），取消
//      是 no-op。
//   4. 并发安全——同作业多 wait 共享家族侧的同一个终态 promise（家族
//      memoize，见 persistent-shell.ts / engine monitor.ts 的 wait 面），
//      不重复注册监听；工具层不再包裹每调用状态。
//
// isReadOnly true：wait 是纯等待——不动文件、不起进程、不碰世界（作业
// 本身早已在跑，等待不产生新副作用），权限面自动放行（sleep 同款豁免
// 理由）。loopExempt true：超时→再 wait 是设计的泊等节奏（shell_read 轮
// 询同款），不是卡环。
//
// M24 契约声明：wait 不写任何历史、不发请求字节；工具 schema 进 tools
// 列表 = 声明过的跨版本一次性冷点（append-only 尾位，engine tools.ts 的
// 持久 shell 三件之后）。
import { buildTool } from "./tool.js";
import type { Tool } from "./tool.js";

/** 单次 wait 上限：270s，锚 5 分钟缓存保留窗（cache-clock 的
 *  idleFloorSeconds=300）减 30s 余量——帽上返回时下一次模型调用仍在暖
 * 前缀窗内（opencode MAX_WAIT_MS 同形）。 */
export const WAIT_CAP_MS = 270_000;

/** 作业终态（家族侧产出，已按家族预算塑形）。 */
export interface WaitJobTerminal {
  /** 短状态行："finished (exit 0)" / "error: killed by SIGTERM" / …。 */
  readonly status: string;
  /** 内联结果体（家族已塑形：持久 shell 的封顶窗口 / monitor 的注入体）。 */
  readonly body: string;
  /** true = 真终态（内联后取消排队副本）；false = 诚实的立即答（外进程
   *  持有 / 进程已消失 / 终态已作为注入投递过）——无副本可取消。 */
  readonly terminal: boolean;
}

/** 一个可等待的作业句柄（家族 resolve 的产物）。 */
export interface WaitJob {
  readonly jobId: string;
  /** 人读标签（回执里点名家族+目标）。 */
  readonly label: string;
  /** 共享终态 promise：每作业一个（家族 memoize），绝不 reject。多个
   *  waiter 拿到同一个 promise——不重复注册。 */
  readonly done: Promise<WaitJobTerminal>;
}

/** 家族缝（engine 的 createWaitJobs 组装持久 shell + monitor 两家；工具
 *  只依赖此接口，core 不反向依赖 engine——monitor 三件套的同款纪律）。 */
export interface WaitJobs {
  /** 跨家族解析作业 id；undefined = 无此作业。 */
  resolve(jobId: string): WaitJob | undefined;
  /** 终态内联返回后取消该作业的排队通知副本（去重键=作业 id）。无排队
   *  面的家族是 no-op。 */
  cancelQueued(jobId: string): void;
  /** unknown-id 错误里的列表提示（两家各自的 id 面）。 */
  hint(): string;
}

/** 270s 帽的展示形（opencode formatElapsed 同形："45s" / "4m 30s"）。 */
export function formatWaitElapsed(ms: number): string {
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${min}m` : `${min}m ${rem}s`;
}

export function createWaitTool(opts: {
  readonly jobs: WaitJobs;
  /** 测试缝：缩帽不做真实 4.5 分钟等待（opencode MaxWaitMs 同款）。 */
  readonly capMs?: number;
}): Tool {
  const capMs = opts.capMs ?? WAIT_CAP_MS;

  return buildTool({
    name: "wait",
    promptSnippet: "park inside one tool call until a background job finishes",
    promptGuidelines: [
      "After starting a long build/test with shell_start (or a monitor_start watch), call wait(id) instead of looping sleep + re-read — each poll costs a full model turn, wait costs none.",
      "wait returns the job's result inline when it finishes; on the 270s cap it reports the job still running — just wait again.",
      "A result returned by wait is not sent again later (no duplicate [monitor] notice for it).",
    ],
    description:
      `Park inside this single tool call until a background job reaches a terminal state, then return its result INLINE — no polling, no extra model turns. `
      + `jobId is a persistent shell id (from shell_start) or a monitor watch id (from monitor_start). `
      + `On completion the job's exit status and output ride inline; on timeoutMs (default ${Math.round(capMs / 1000)}s, hard cap ${Math.round(WAIT_CAP_MS / 1000)}s — just under the 5-minute prompt-cache window) it reports the job still running and how long it ran — call wait again to keep waiting; `
      + `if the run is stopped or steered meanwhile it returns immediately with an interrupted note (the job keeps running). `
      + `A result returned here is not delivered again later (a queued [monitor] copy for it is cancelled).`,
    parameters: {
      type: "object",
      properties: {
        jobId: { type: "string", description: "The job to wait on: a persistent shell id (shell_start) or a monitor watch id (monitor_start)." },
        timeoutMs: { type: "number", description: `Optional wait window in ms (default ${Math.round(capMs / 1000)}s; at most ${WAIT_CAP_MS} — larger is an error, not a clamp).` },
      },
      required: ["jobId"],
      additionalProperties: false,
    },
    // 纯等待：不动文件、不起进程、不碰世界。作业早已在跑，等待不产生新
    // 副作用——权限面自动放行（sleep 同款豁免理由）。
    isReadOnly: () => true,
    isConcurrencySafe: () => true,
    isDestructive: () => false,
    isOpenWorld: () => false,
    // 超时→再 wait 是设计的泊等节奏（shell_read 轮询同款），不是卡环。
    loopExempt: () => true,
    // 【不】声明 timeoutMs：执行器 deadline 竞速只应在任务墙钟预算真正
    // 更紧时介入（budgetCapped isError=「先落交付物」语义）；帽上由内部
    // 计时器先到，返回超时形（可再 wait），不是 isError。见文件头纪律 2。
    async execute({ jobId, timeoutMs }, _onUpdate?, signal?: AbortSignal) {
      const id = typeof jobId === "string" ? jobId.trim() : "";
      if (id === "") {
        return { content: 'wait failed: "jobId" must be a non-empty string (a shell_start shell id or a monitor_start watch id)', isError: true };
      }
      let windowMs = capMs;
      if (timeoutMs !== undefined) {
        const ms = Number(timeoutMs);
        if (!Number.isFinite(ms) || ms <= 0) {
          return { content: `wait failed: "timeoutMs" must be a positive finite number of milliseconds (got ${String(timeoutMs)})`, isError: true };
        }
        if (ms > WAIT_CAP_MS) {
          return { content: `wait failed: "timeoutMs" exceeds the ${WAIT_CAP_MS} hard cap — pass at most ${WAIT_CAP_MS} (the cap is anchored just under the 5-minute prompt-cache window; call wait again to keep waiting)`, isError: true };
        }
        windowMs = ms;
      }
      const job = opts.jobs.resolve(id);
      if (job === undefined) {
        return { content: `wait failed: no waitable job "${id}" — ${opts.jobs.hint()}`, isError: true };
      }

      const startedAt = Date.now();
      // 三方竞速：终态 vs 帽计时器 vs 信号（steer/stop 唤醒）。计时器
      // unref——被弃的等待绝不拽住 headless 事件循环（sleep 同款修补）。
      const raced = new Promise<{ kind: "done" } | { kind: "timeout" } | { kind: "interrupted" }>((resolveRace) => {
        let settled = false;
        const settle = (kind: "done" | "timeout" | "interrupted"): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          signal?.removeEventListener("abort", onAbort);
          resolveRace({ kind });
        };
        const timer = setTimeout(() => settle("timeout"), windowMs);
        timer.unref?.();
        const onAbort = () => settle("interrupted");
        signal?.addEventListener("abort", onAbort, { once: true });
        if (signal?.aborted === true) settle("interrupted");
        void job.done.then(() => settle("done"), () => settle("done")); // 家族终态绝不 reject；防御性兜底同走 done
      });
      const outcome = await raced;
      const waitedMs = Date.now() - startedAt;
      const waited = formatWaitElapsed(waitedMs);

      if (outcome.kind === "timeout") {
        return {
          content:
            `wait: job "${id}" still running after ${waited} (wait window ${formatWaitElapsed(windowMs)}) — the job keeps running untouched. `
            + `Call wait("${id}") again to keep waiting, or peek at it with shell_read("${id}") / monitor_read("${id}") without stopping the wait.`,
        };
      }
      if (outcome.kind === "interrupted") {
        return {
          content:
            `wait: interrupted after ${waited} (the run was stopped or steered) — job "${id}" keeps running untouched. `
            + `Its result stays retrievable: shell_read("${id}") / its [monitor] events, or wait("${id}") again.`,
        };
      }
      // done：终态内联。terminal=false 的诚实立即答（外进程持有/进程已
      // 消失/已投递过）没有排队副本可取消；真终态则取消该作业的全部排
      // 队副本（去重键=作业 id——更早的唤醒在终态已内联后是冗余噪声）。
      const terminal = await job.done;
      if (terminal.terminal) opts.jobs.cancelQueued(id);
      if (!terminal.terminal) {
        return { content: `wait: ${job.label} — ${terminal.status}\n${terminal.body}` };
      }
      return {
        content:
          `wait: job finished — result inline (not delivered again later):\n`
          + `${job.label} — ${terminal.status}\n${terminal.body}`,
      };
    },
  });
}
