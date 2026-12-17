// 会话三文件存储 spec（2026-12-11）§1.3 — `<id>.meta.json` 元信息 sidecar。
// 本模块是 sidecar 的全部文件面：读（缺失/损坏/形状不对 → undefined，绝不
// throw——它是缓存不是事实源）、原子写（tmp + rename）、以及**单一派生**
// deriveSessionMeta——快路径（sidecar 行）与 fallback（全量读行）共用它，
// 使「sidecar 行 == 全量读行」成为构造保证，而非测试巧合。写语义是**懒设
// 计**（步骤 2 范围）：只有列表路径读到缺失/过期的 sidecar 才回填刷新，
// store.ts 的写漏斗零改动（§2.2 的 eager 更新是后续步骤的事）。ctx 字段
// （ctxBytes/ctxLines/ctxLastEntryId/windowIndex）不属于本步骤——那是步骤
// 3 的领域，这里只留 v1 的 fullLog/行派生位。
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SESSION_ID_RE, type AgentMessage, type SessionEntry } from "@wudao-org/core";
import { lastModelState } from "./run.js";
import {
  firstUserMessage,
  sessionNameSource,
  sessionOwnerRoot,
  isUnfinishedTail,
  isErrorTail,
  collapseFirstUser,
  type SessionRow,
} from "./session-list.js";

/** Spec §1.3 — the sidecar's persisted shape. Absent fields are OMITTED
 *  (never `undefined` in JSON). The ctx.* fields of the spec's example are
 *  step 3's territory and deliberately not modeled here.
 *  P0 用户报障 12-17 — v: 2：workspaceRoot 的派生从「最后一条
 *  workspace_root」升级为 sessionOwnerRoot（agent_root 优先的归属根）。
 *  v 是升级门：所有 v1 sidecar 携带旧派生值，读侧一律拒收 → 首列回落
 *  全量读、按新派生重写 v2——旧语义的缓存绝不复活，迁移一次性自愈。 */
export interface SessionMeta {
  readonly v: 2;
  /** Bytes of `<id>.jsonl` at derivation time — THE validity coin: a list
   *  re-derives (full read + rewrite) whenever stat().size differs. */
  readonly fullLogBytes: number;
  /** Non-empty line count of the full log at derivation time (info only). */
  readonly fullLogLines: number;
  readonly name?: string;
  readonly nameSource?: "derived" | "manual" | "llm";
  /** First real user message, collapsed to the row shape (≤50 chars + …). */
  readonly firstUser?: string;
  readonly model?: string;
  readonly provider?: string;
  readonly messages: number;
  readonly unfinished: boolean;
  readonly errored: boolean;
  readonly workspaceRoot?: string;
}

/** Read and validate `<id>.meta.json`. Any failure — bad id shape, missing
 *  file, corrupt JSON, wrong shape, wrong version — is `undefined`; the
 *  sidecar is a cache and never a source of truth (spec §1.1: the jsonl
 *  is). */
export async function readSessionMeta(sessionsDir: string, id: string): Promise<SessionMeta | undefined> {
  if (!SESSION_ID_RE.test(id)) return undefined; // read-side twin of the write gate
  let text: string;
  try {
    text = await readFile(join(sessionsDir, `${id}.meta.json`), "utf8");
  } catch {
    return undefined; // missing (the common pre-backfill case) or IO error
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined; // corrupt — half-written or foreign bytes
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const m = parsed as Partial<SessionMeta>;
  // Shape gate: v + the numeric trio are load-bearing (v gates upgrades, the
  // numbers feed the row and the byte check). Anything else degrades to a
  // row-default, not a rejection.
  if (m.v !== 2) return undefined;
  if (typeof m.fullLogBytes !== "number" || typeof m.fullLogLines !== "number" || typeof m.messages !== "number") {
    return undefined;
  }
  return m as SessionMeta;
}

/** Atomically write the sidecar (tmp + rename — a reader never sees a torn
 *  file). Fail-closed id shape gate before any path is built. The tmp name
 *  carries pid + a process-local counter: two concurrent fallback lists of
 *  the same session must never share one tmp path (last rename would win
 *  with the other writer's content). */
let tmpSeq = 0;
export async function writeSessionMeta(sessionsDir: string, id: string, meta: SessionMeta): Promise<void> {
  if (!SESSION_ID_RE.test(id)) throw new Error(`invalid session id: ${id}`);
  tmpSeq += 1;
  const tmp = join(sessionsDir, `.${id}.meta.json.${process.pid}.${tmpSeq}.tmp`);
  const final = join(sessionsDir, `${id}.meta.json`);
  await writeFile(tmp, `${JSON.stringify(meta)}\n`, "utf8");
  await rename(tmp, final);
}

/** THE single derivation (spec §5.3 #7's "cannot drift" guarantee): compute
 *  every meta row-field from loaded entries. Both the sidecar fast path and
 *  the full-read fallback build their `SessionRow` through this helper +
 *  sessionRowFromMeta — there is exactly one place where entries become row
 *  fields. Pure: no IO, no clock. */
export function deriveSessionMeta(entries: readonly SessionEntry[], fullLogBytes: number, fullLogLines: number): SessionMeta {
  const messages = entries.filter((e): e is AgentMessage => "role" in e);
  const named = sessionNameSource(entries);
  const firstUser = firstUserMessage(entries);
  const last = lastModelState(entries);
  // P0 12-17：归属根（agent_root 优先）——列表/搜索/回收站过滤的单一真相。
  const root = sessionOwnerRoot(entries);
  return {
    v: 2,
    fullLogBytes,
    fullLogLines,
    ...(named !== undefined ? { name: named.name, ...(named.source !== undefined ? { nameSource: named.source } : {}) } : {}),
    ...(firstUser !== undefined ? { firstUser: collapseFirstUser(firstUser) } : {}),
    ...(last.model !== undefined ? { model: last.model } : {}),
    ...(last.provider !== undefined ? { provider: last.provider } : {}),
    messages: messages.length,
    unfinished: isUnfinishedTail(messages),
    errored: isErrorTail(messages),
    ...(root !== undefined ? { workspaceRoot: root } : {}),
  };
}

/** Meta → row (the fast path's entire row construction). Field-for-field the
 *  old inline construction in collectSessionRows: absent meta fields degrade
 *  to the row's empty-string defaults. */
export function sessionRowFromMeta(id: string, mtime: Date, meta: SessionMeta): SessionRow {
  return {
    id,
    mtime,
    messages: meta.messages,
    firstUser: meta.firstUser ?? "",
    model: meta.model ?? "",
    ...(meta.name !== undefined ? { name: meta.name } : {}),
    unfinished: meta.unfinished === true,
    errored: meta.errored === true,
    // 用户需求 12-17 全部会话出口 — 归属根随行下发（「全部」态的工作区名
    // 后缀数据源）；与过滤读同一字段（sidecar workspaceRoot），零第二真相。
    ...(meta.workspaceRoot !== undefined ? { ownerRoot: meta.workspaceRoot } : {}),
  };
}
