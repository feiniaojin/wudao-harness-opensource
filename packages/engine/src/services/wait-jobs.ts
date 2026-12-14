// 139 E17（opencode wait 工具族）——engine 侧的作业缝组装：把两个后台作
// 业家族接进 core 的 WaitJobs 接口——
//   · 持久 shell（core persistent-shell.ts 的 runtime.wait 面；与
//     shell_start 三件共享同一 root-memoized runtime 实例）；
//   · monitor watch（本包 monitor.ts 的 wait/cancelPending 面）。
// 解析序：先 shell 后 monitor（shell id 是 12-hex、watch id 是 8 位
// [a-z0-9]，现实不撞；顺序只定优先级，不定语义）。
// cancelQueued 只路由到 monitor（shell 家族是纯拉取面——shell_read，没有
// 排队通知可取消）；monitor 缺席（kill-switch/未装配）时整个 monitor 车道
// 退化，shell 车道照常。
import {
  persistentShellRuntime,
  type WaitJob,
  type WaitJobs,
  type WaitJobTerminal,
} from "@wudao-org/core";
import type { MonitorRuntime } from "./monitor.js";

export function createWaitJobs(opts: {
  /** 工作区锚：与 shell_start 三件同 root——同一 memoized runtime 实例。 */
  readonly workspaceRoot: string;
  /** monitor 运行时（结构兼容即可：wait + cancelPending 两面）。缺席 =
   *  monitor 车道退化（shell 车道照常）。 */
  readonly monitor?: Pick<MonitorRuntime, "wait" | "cancelPending">;
}): WaitJobs {
  const shells = persistentShellRuntime(opts.workspaceRoot);
  const monitor = opts.monitor;
  return {
    resolve(jobId: string): WaitJob | undefined {
      const shellJob = shells.wait(jobId);
      if (shellJob !== undefined) {
        return { jobId, label: shellJob.label, done: shellJob.done as Promise<WaitJobTerminal> };
      }
      const watchJob = monitor?.wait(jobId);
      if (watchJob !== undefined) {
        return { jobId, label: watchJob.label, done: watchJob.done as Promise<WaitJobTerminal> };
      }
      return undefined;
    },
    cancelQueued(jobId: string): void {
      monitor?.cancelPending(jobId);
    },
    hint(): string {
      const shellIds = shells
        .list()
        .map((s) => `${s.record.id}(${s.state})`);
      const shellFace = shellIds.length > 0
        ? `persistent shells: ${shellIds.join(", ")} — shell_start starts more`
        : "persistent shells: (none) — shell_start starts one";
      const monitorFace = "monitor watches: monitor_list lists them";
      return `${shellFace}; ${monitorFace}`;
    },
  };
}
