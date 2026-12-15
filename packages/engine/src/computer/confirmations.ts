// 调研 143 #2（dsh-computer-use confirmations.ts 同源）—— computer 面一次性
// 确认令牌：高危动作（type/click 目标为敏感域——密码框/支付面）先经用户确认
// 铸令牌，令牌=sha256(动作参数+observationId+过期戳)（确定性派生，非随机
// UUID——本件裁定：令牌值本身即绑定证明，记录面只存消费态），单次消费即焚。
// 同参数重放、过期、跨 observation 引用、换参数消费全部拒绝（防审批后被换
// 参数重放——dsh「确认与具体动作哈希绑定」纪律）。敏感判据在 harness 侧
// （观察表 role/title），绝不采信模型自报——Reasonix「工具参数是模型可控的，
// 永不能自报能力」同族纪律。
import { createHash } from "node:crypto";

/** 动作参数（工具调用的 args 原文）——哈希的绑定对象。 */
export type ComputerActionArgs = Record<string, unknown>;

/** 令牌铸出回执。 */
export interface MintedConfirmation {
  /** sha256(动作参数+observationId+过期戳) 的 hex（64 位）。 */
  readonly token: string;
  readonly expiresAt: number;
  readonly observationId: string;
}

/** 消费结果：ok 或带可操作 reason 的拒绝。 */
export type ConsumeResult = { readonly ok: true } | { readonly ok: false; readonly reason: string };

interface ConfirmationRecord {
  readonly observationId: string;
  readonly actionHash: string;
  readonly expiresAt: number;
}

/** 确认令牌缺省 TTL：够一次「确认→立即执行」的窗口，短到不构成跨任务授权。 */
export const CONFIRMATION_TTL_MS = 120_000;

/** 确定性 canonical 序列化（键排序、undefined 剔除、数组保序）——参数键序
 * 无关，同内容同哈希（dsh stable() 同形）。 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().filter((key) => record[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

/** 动作稳定哈希：sha256(stable(args))。 */
export function actionHashOf(action: ComputerActionArgs): string {
  return createHash("sha256").update(stableStringify(action)).digest("hex");
}

/** 令牌派生：sha256(动作参数+observationId+过期戳)。 */
function deriveToken(action: ComputerActionArgs, observationId: string, expiresAt: number): string {
  return createHash("sha256").update(`${actionHashOf(action)}\0${observationId}\0${String(expiresAt)}`).digest("hex");
}

/** 签发、验证、消费、弃牌 scoped 敏感动作令牌（进程内单例语义——随工具集
 * 闭包生命周期走，与 observeState 同缝同律：非模块级防跨会话泄漏）。 */
export class ComputerConfirmationManager {
  private readonly records = new Map<string, ConfirmationRecord>();

  constructor(
    private readonly opts: { readonly ttlMs?: number; readonly now?: () => number } = {},
  ) {}

  private get now(): number {
    return this.opts.now?.() ?? Date.now();
  }

  /** 铸一枚绑定精确动作+观察+TTL 的令牌（挂起待消费）。 */
  mint(action: ComputerActionArgs, observationId: string): MintedConfirmation {
    const expiresAt = this.now + (this.opts.ttlMs ?? CONFIRMATION_TTL_MS);
    const token = deriveToken(action, observationId, expiresAt);
    this.records.set(token, { observationId, actionHash: actionHashOf(action), expiresAt });
    return { token, expiresAt, observationId };
  }

  /** 要求并消费唯一匹配令牌：先焚后验（dsh 纪律——不匹配的消费尝试同样烧掉
   * 令牌，fail-closed），全部拒绝路径给可操作 reason。 */
  consume(token: string, action: ComputerActionArgs, observationId: string): ConsumeResult {
    const record = this.records.get(token);
    if (record === undefined) return { ok: false, reason: "confirmation token is unknown, expired, or already consumed（未知/已消费——单次有效，重放需重新确认）" };
    this.records.delete(token);
    if (record.expiresAt < this.now) return { ok: false, reason: "confirmation token expired（确认令牌已过期——请重新确认）" };
    if (record.observationId !== observationId) return { ok: false, reason: "confirmation token does not match this observation（令牌拴在铸出时的观察上——跨 observation 引用拒绝，请重新观察+确认）" };
    if (record.actionHash !== actionHashOf(action)) return { ok: false, reason: "confirmation token does not match this action（令牌绑定精确动作参数——换参数重放拒绝，请对新动作重新确认）" };
    return { ok: true };
  }

  /** 目标身份变化后弃牌一枚挂起令牌（dsh invalidate 同形）。 */
  invalidate(token: string | undefined): void {
    if (token !== undefined) this.records.delete(token);
  }

  /** 挂起令牌数（测试/观测面）。 */
  pending(): number {
    return this.records.size;
  }

  /** 清空全部挂起令牌（会话收口）。 */
  clear(): void {
    this.records.clear();
  }
}

// ---------------------------------------------------------------------------
// 敏感判据（密码框/支付面——dsh skill 分类的我方结构化等价物：角色+标题）。
// ---------------------------------------------------------------------------

/** 安全输入角色：AXSecureTextField（macOS 密码框）/ 含 password/secure 的角色。 */
const SECURE_ROLE_RE = /secure|password/i;

/** 支付面标题判据（中英）：支付/付款/结账/购买/订阅 + pay/payment/checkout/
 * purchase/buy now。词边界防 payload 误伤。 */
const PAYMENT_TITLE_RE = /支付|付款|结账|购买|订阅|\b(?:pay|payment|checkout|purchase|buy\s+now)\b/i;

/** 敏感目标判定：ref 路径的 role/title 命中密码框或支付面 → 人读 reason；
 *  否则 undefined。坐标/焦点路径无结构身份可判——不在本判据面（诚实边界，
 *  见 controls.ts 注记）。 */
export function sensitiveTargetReason(toolName: string, entry: { readonly role: string; readonly title: string }): string | undefined {
  if (SECURE_ROLE_RE.test(entry.role)) {
    return `${toolName}: 目标是安全输入框（密码类字段）——敏感动作，需一次性确认`;
  }
  if (entry.title !== "" && PAYMENT_TITLE_RE.test(entry.title)) {
    return `${toolName}: 目标在支付面（「${entry.title}」）——敏感动作，需一次性确认`;
  }
  return undefined;
}
