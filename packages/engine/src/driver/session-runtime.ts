// 用户裁定 12-19（会话级状态架构收敛）—— SessionRuntime：会话级可变状态的
// 唯一持有者。目标架构（用户裁定原话：「按照这个架构收敛，这才是我一直预期
// 的架构」+「消息每次只发当前会话——为什么模型/工作空间不能一样」）：
//
//   Driver（单例）
//   ├── bootDefaults（启动默认，只读——构造时快照）
//   └── activeSession（切换会话时整个换掉）
//       ├── id
//       ├── messages          ← state.messages（已会话级，loadHistory 换血）
//       ├── modelLive         ← 本文件（provider/model/effort 叠加）
//       ├── agentWorkspaceRoot ← 本文件（会话活根）
//       └── mode              ← 本文件（护盾档）
//
// 会话级三件（模型/强度/护盾/活根）此前是 driver 工厂闭包里的三个散装 let
// ——换 sessionId（resume/loadHistory 采纳、/clear 轮换）时没有任何机制保证
// 它们跟着换，A 会话的切换全程泄漏进 B。收敛后：存储收进 activeSession 一个
// 对象，换 sessionId 只经 swapSessionRuntime（agent-driver 闭包内）——「切换
// 会话时整个换掉」是结构性质，不再靠每个缝各自记得。
//
// 本文件是纯层：类型 + 从会话 JSONL 条目重放会话级状态的两个纯函数（IO 一概
// 在调用侧）。零模块级可变状态（拆分运动的同一纪律）。
import type { AgentMessage, SessionEntry } from "@wudao-org/core";
import { isMode, type Mode } from "../services/permission-modes.js";

/** modelLive 的形状（provider/model/effort 三位叠加——M55 §B7 起 /model //effort
 *  /provider 的落点；provider 位缺席=不覆盖）。 */
export interface SessionModelLive {
  provider?: string;
  model?: string;
  effort?: string;
}

/** 会话级可变字段（id 由 swap 缝盖印——见 SessionRuntime）。 */
export interface SessionRuntimeFields {
  /** 本会话的模型身份叠加（读侧：状态帧 model 块/请求参数折叠）。 */
  modelLive: SessionModelLive;
  /** 本会话的活根（工具边界/壳 cwd/git 分支面；boot 根与会话锚另置）。 */
  agentWorkspaceRoot: string;
  /** 本会话的护盾档（workspace/ask/auto/plan）。 */
  mode: Mode;
}

/** 活动会话的运行时：id 与三件会话级字段同生命周期（swap 时一起换）。 */
export interface SessionRuntime extends SessionRuntimeFields {
  readonly id: string;
}

/** 从会话自身 JSONL 条目重放 modelLive（纯；resumeFn/loadHistory 共用）。
 *
 * 语义（用户裁定 12-19「所有输入框设置=会话级」的读侧，c7e542cd 起为
 * resume 语义、本弧起为全部换 sessionId 缝的语义）：
 *  - 扫会话自身条目，最后一条胜：model_change/provider_change → model
 *    [+provider] 位、thinking_level_change → effort 位。
 *  - 无记录回落启动默认（bootModelLive 构造时快照）——绝不吃「上一个会话
 *    切到的值」（A 切 X → 打开无记录的 B：B 是启动默认，不是 X）。
 *  - provider 位只被自带它的行更新（同 provider 的 /model 不写 provider：
 *    既不残留更早行的值也绝不清空——0.3.31 kimi-400 的跨 provider 守卫依赖
 *    modelLive.provider 非空）。
 *  - "off" 是台账「未设档」词汇（非 wire 值）→ 重放为 undefined。 */
export function replaySessionModelLive(
  entries: readonly SessionEntry[],
  bootModelLive: Readonly<SessionModelLive>,
): SessionModelLive {
  let replayModel: string | undefined;
  let replayProvider: string | undefined;
  let replayEffort: string | undefined;
  for (const e of entries) {
    if ("role" in e) continue;
    if (e.type === "model_change") {
      const row = e as { model?: unknown; provider?: unknown };
      if (typeof row.model === "string" && row.model !== "") replayModel = row.model;
      if (typeof row.provider === "string" && row.provider !== "") replayProvider = row.provider;
    } else if (e.type === "provider_change") {
      const row = e as { provider?: unknown; model?: unknown };
      if (typeof row.provider === "string" && row.provider !== "") replayProvider = row.provider;
      if (typeof row.model === "string" && row.model !== "") replayModel = row.model;
    } else if (e.type === "thinking_level_change") {
      const row = e as { level?: unknown };
      if (typeof row.level === "string" && row.level !== "") replayEffort = row.level;
    }
  }
  return {
    provider: replayProvider ?? bootModelLive.provider,
    model: replayModel ?? bootModelLive.model,
    effort: replayEffort !== undefined
      ? replayEffort === "off" ? undefined : replayEffort
      : bootModelLive.effort,
  };
}

/** 从会话自身 JSONL 条目重放护盾档（纯）：最后一条过 isMode 形状门的
 *  mode_change 胜；无有效记录 → undefined（调用侧回落启动默认 bootMode——
 * 手改/损坏行 fail-closed，不是「保持上一会话翻到的档」）。 */
export function replaySessionMode(entries: readonly SessionEntry[]): Mode | undefined {
  let replayMode: string | undefined;
  for (const e of entries) {
    if ("role" in e) continue;
    if (e.type !== "mode_change") continue;
    const d = (e as { data?: unknown }).data;
    const m = d !== null && typeof d === "object" ? (d as { mode?: unknown }).mode : undefined;
    if (typeof m === "string" && m !== "" && isMode(m)) replayMode = m;
  }
  return replayMode !== undefined ? (replayMode as Mode) : undefined;
}

/** 从会话自身记录重放活根（纯）：归属链 agent_root（显式改绑的真相源，138）
 *  → 消息链 <workspace_changed> MetaNote 残迹（历史上从未落盘的历史形）→
 *  workspace_root（创建时定格的绑定，P0-3）→ 兜底会话锚（bootRoot——P0-5
 *  用户裁定 12-19：无记录回 bootRoot，不是进程级 contextRoot）。
 *  fromRecord：root 是否来自会话自身条目（resume 补记账 ensure 的加门位——
 *  纯兜底采纳只动内存活根，不落盘）。 */
export function sessionRootFromEntries(
  entries: readonly SessionEntry[],
  messages: readonly AgentMessage[],
  opts?: { readonly scanMessageNotes?: boolean },
): { root: string | undefined; fromRecord: boolean } {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i] as { type?: string; data?: { path?: string } };
    if (e?.type === "agent_root" && typeof e.data?.path === "string" && e.data.path !== "") {
      return { root: e.data.path, fromRecord: true };
    }
  }
  if (opts?.scanMessageNotes !== false) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m === undefined || m.role !== "user") continue;
      const wm = /<workspace_changed path="([^"]+)">/.exec(String(m.content));
      if (wm !== null) return { root: wm[1]!, fromRecord: true };
    }
  }
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const e = entries[i] as { type?: string; data?: { root?: string } };
    if (e?.type === "workspace_root" && typeof e.data?.root === "string" && e.data.root !== "") {
      return { root: e.data.root, fromRecord: true };
    }
  }
  return { root: undefined, fromRecord: false };
}
