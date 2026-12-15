// 调研 143 #4（Reasonix-computer-use `input_guard.py::reserve_text_input` 同形）
// —— 跨进程防重放打字熔断。143-2 的确认令牌盖住了「审批后被同参数重放」
//（进程内、敏感面）；本件补**跨进程**面：文件锁 + 签名登记（app/窗口/状态
// 哈希/目标/文本哈希五元），TTL 窗口内同签名=重放 → 熔断信号（调用位停并报
// 冲突）。签名**不含车道/进程身份**——那正是碰撞键：另一进程/车道向同一目标
// 输入相同文本序列必须撞上（Reasonix 同纪律：guard 不关心「谁」重放，签名
// 只锚「向哪里输入了什么」）。
// 三态返回（Reasonix 原语义）：
//   true     —— 签名已登记，输入可进行；
//   false    —— TTL 窗口内已有同签名（重放/并发同目标）→ 熔断；
//   undefined —— guard 基建故障（锁/IO）→ 调用方 fail-open，绝不因护栏自身
//               故障阻合法输入。
// 隐私纪律：登记只落哈希（文本只进 sha256，明文永不落盘——Reasonix
// "Only hashes are persisted" 同形）。
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { stableStringify } from "./confirmations.js";

/** 重放窗口（Reasonix 同值 600s）：够盖「并发持有」与「崩溃后盲重放」，短到
 *  不构成永久封禁——过期后同文本是合法的新输入。 */
export const INPUT_GUARD_TTL_MS = 600_000;
/** 登记上限（Reasonix 同值）：环形截尾，注册表不无界增长。 */
export const INPUT_GUARD_MAX_ENTRIES = 100;
/** 锁陈旧判据（Reasonix 同值 30s）：持锁进程崩溃留下的锁超过此时长即破。 */
export const INPUT_GUARD_STALE_LOCK_MS = 30_000;

/** 打字签名的五元身份（全部来自 harness 侧结构/参数——观察表与解析后的 ref，
 *  绝不采信模型自报的目标身份）。 */
export interface TypingSignatureInput {
  /** 目标 app（观察表 app；大小写不敏感——Reasonix casefold 同形）。 */
  readonly app: string;
  /** 目标窗口标题（观察表 window；trim + 大小写不敏感）。 */
  readonly window: string;
  /** 界面状态哈希（观察表 sha256——Reasonix state_hash 的我方等价物：换观察
   *  换状态，状态变了=新界面上的新输入，不算重放）。 */
  readonly stateHash: string;
  /** 目标元素 ref（解析后的 eN；焦点路径=""——目标不可知时文本哈希仍锚定）。 */
  readonly target: string;
  /** 输入文本（只进哈希，明文不落盘）。 */
  readonly text: string;
}

/** 签名派生（纯）：sha256(stable(五元))——键序无关、确定性。 */
export function typingSignature(input: TypingSignatureInput): string {
  return createHash("sha256").update(stableStringify({
    app: input.app.trim().toLowerCase(),
    class: input.window.trim().toLowerCase(),
    state: input.stateHash,
    target: input.target,
    text: createHash("sha256").update(input.text).digest("hex"),
  })).digest("hex");
}

/** 缺省注册表路径：tmpdir 是按用户隔离的（macOS per-user TMPDIR）；同机同用户
 *  的多个 wudao 进程/车道在此汇合——跨进程面成立。宿主要按工作区隔离时给
 *  registryPath（如 .wudao/ 下）。 */
export function defaultInputGuardRegistryPath(): string {
  return join(tmpdir(), "wudao-computer-input-guard.json");
}

interface GuardEntry {
  readonly signature: string;
  readonly at: number;
}

/** 跨进程打字防重放登记簿（文件锁 + 原子写；随 controls 装配生命周期走）。 */
export class ComputerInputGuard {
  private readonly registryPath: string;
  private readonly lockPath: string;
  private readonly ttlMs: number;
  private readonly lockTimeoutMs: number;
  private readonly now: () => number;
  private readonly waitMs: (ms: number) => Promise<void>;

  constructor(opts: {
    readonly registryPath?: string;
    readonly ttlMs?: number;
    readonly lockTimeoutMs?: number;
    readonly now?: () => number;
    readonly waitMs?: (ms: number) => Promise<void>;
  } = {}) {
    this.registryPath = opts.registryPath ?? defaultInputGuardRegistryPath();
    this.lockPath = `${this.registryPath}.lock`;
    this.ttlMs = opts.ttlMs ?? INPUT_GUARD_TTL_MS;
    this.lockTimeoutMs = opts.lockTimeoutMs ?? 1_000;
    this.now = opts.now ?? Date.now;
    this.waitMs = opts.waitMs ?? ((ms) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  }

  /** 预留一次打字签名（先留后输入——Reasonix 纪律：崩溃/重启的进程也无法盲
   *  重放同签名）。任何基建异常 → undefined（fail-open）。 */
  async reserve(input: TypingSignatureInput): Promise<boolean | undefined> {
    const signature = typingSignature(input);
    const at = this.now();
    const handle = await this.acquireLock();
    if (handle === undefined) return undefined; // 基建故障 → fail-open
    try {
      const entries = this.readEntries()
        .filter((e) => at - e.at < this.ttlMs); // TTL 内才有效
      if (entries.some((e) => e.signature === signature)) return false;
      entries.push({ signature, at });
      this.writeEntries(entries.slice(-INPUT_GUARD_MAX_ENTRIES));
      return true;
    } catch {
      return undefined; // 基建故障 → fail-open
    } finally {
      try {
        closeSync(handle);
      } finally {
        try { unlinkSync(this.lockPath); } catch { /* 释放竞态：锁已被破/已被清 */ }
      }
    }
  }

  /** 锁获取（O_CREAT|O_EXCL + 陈旧破锁 + 有界重试）。失败 → undefined。 */
  private async acquireLock(): Promise<number | undefined> {
    const deadline = Date.now() + Math.max(50, this.lockTimeoutMs);
    for (;;) {
      try {
        mkdirSync(dirname(this.lockPath), { recursive: true });
        return openSync(this.lockPath, "wx");
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") return undefined;
        // 陈旧锁破除：持锁进程崩溃遗留 >30s 的锁直接清（Reasonix 同形）。
        try {
          const mtime = statSync(this.lockPath).mtimeMs;
          if (Date.now() - mtime > INPUT_GUARD_STALE_LOCK_MS) {
            unlinkSync(this.lockPath);
            continue;
          }
        } catch {
          /* stat 失败（恰好被释放）→ 直接落到重试 */
        }
      }
      if (Date.now() >= deadline) return undefined;
      await this.waitMs(10);
    }
  }

  private readEntries(): GuardEntry[] {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.registryPath, "utf8"));
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return [];
      const entries = (parsed as { entries?: unknown }).entries;
      if (!Array.isArray(entries)) return [];
      const out: GuardEntry[] = [];
      for (const item of entries) {
        if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
        const signature = (item as { signature?: unknown }).signature;
        const at = (item as { at?: unknown }).at;
        if (typeof signature === "string" && typeof at === "number" && Number.isFinite(at)) {
          out.push({ signature, at });
        }
      }
      return out;
    } catch {
      return []; // 缺席/损坏 → 空登记（不误伤）
    }
  }

  /** 原子写（tmp + rename——Reasonix tempfile+replace 同形）。 */
  private writeEntries(entries: readonly GuardEntry[]): void {
    mkdirSync(dirname(this.registryPath), { recursive: true });
    const tmp = `${this.registryPath}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ version: 1, entries }), "utf8");
    renameSync(tmp, this.registryPath);
  }
}
