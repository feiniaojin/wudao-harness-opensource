// M-Drive Plan5 T5 —— /wish 命令族（愿望卡的采纳面）。设计出自
// docs/superpowers/plans/2026-11-17-companion-drives-plan.md Task 5 与
// docs/specs/2026-11-16-drive-motivation-design.md（§心愿三律的人处置面）。
//
// 语法（prefix-neighbor 纪律沿 /mission；"/wishx" 保持普通 prompt）：
//   /wish               → 近 3 日 kind:"wish" 行渲染为卡（未处置=无对应手势行）
//   /wish adopt <id>    → 落 kind:"wish-adopted"（sourceId=`wish-adopted-<id>` 幂等）
//   /wish ignore <id>   → 落 kind:"wish-ignored"（sourceId=`wish-ignored-<id>` 幂等）
//
// 纪律（沿 commands/*.ts 命令面 + companion-drives.ts 摄取面双范式）：
// - **只动 store**（companionEventsStore 的 events 面）：不触发 tick、不建
//   mission、不改 mode——采纳后的立项是人的事（回执指向既有 /mission，
//   v1 不自动建 mission）；T6 feedback 消费这些手势行调教电路。
// - 手势行是人类显式动作的 append-only 事实记录，**不受 off 门约束**——
//   off 门挡的是背景观察者（生产者摄取，「记录≠激活」）；人主动处置永远
//   如实落账。列表面同样无门（空列表回执正要教人怎么开 signal 模式）。
// - 时间不入模块：nowMs 全由调用方注入（逐字节可重放）。
// - 幂等全靠 store.events.append 的 sourceId 去重（`wish-adopted-<id>` /
//   `wish-ignored-<id>`——卡 id 形如 `wish-<UTC日>-<seq>`，日位是数字，
//   与手势键的 adopted/ignored 字样不碰撞；drive/affect 前缀另族）。
// - 坏输入 typed discriminated result（不 throw——命令面渲染回执文本）；
//   wish 行 payload 防御解析（asAffectRow 同款最小契约，不合约跳过不炸）。






// T6 fold：手势行 kind 常量规范家在 companion-runtime（tick 回流消费面，与
// companionPort().WISH_EVENT_KIND 同族——避免 runtime↔commands 环引）；此处 re-export 保 T5 公共面
// （本模块测试与潜在消费者自 commands/wish.js import 的口径不变）。

import { companionPort } from "../ports/companion-port.js";
import type { CompanionEvent, CompanionStore, WishCard, WishKind } from "../ports/companion-port.js";
/** 列表窗：近 3 日（T5 拍板——愿望卡是短时的心绪产物，过期的亏欠已被
 *  饱足度衰减自然折旧，长清单只堆噪音；手势行不设窗=append-only 事实永在）。 */
export const WISH_LIST_WINDOW_MS = 3 * 86_400_000;

const WISH_USAGE =
  "用法：/wish —— 近 3 日愿望卡 · /wish adopt <id> —— 采纳（然后 /mission 立项） · /wish ignore <id> —— 忽略";

// companionPort().WISH_KINDS 单源在 私有器官包（T6 fold：派生自 WishKind 模板表键，值域
// 与类型不可能漂移）——本地副本已退役，防御解析直接用规范集。

/** /wish 的解析四态（bare 列表 / 两手势 / 坏动词或缺 id 的用法回执）。 */
export type WishCommand =
  | { readonly kind: "list" }
  | { readonly kind: "adopt"; readonly id: string }
  | { readonly kind: "ignore"; readonly id: string }
  | { readonly kind: "usage"; readonly message: string };

export function parseWishCommand(args: string): WishCommand {
  const trimmed = args.trim();
  if (trimmed === "") return { kind: "list" };
  const ws = trimmed.search(/\s+/);
  const verb = (ws === -1 ? trimmed : trimmed.slice(0, ws)).toLowerCase();
  const rest = ws === -1 ? "" : trimmed.slice(ws).trim();
  if ((verb === "adopt" || verb === "ignore") && rest !== "") {
    return { kind: verb, id: rest.split(/\s+/)[0]! };
  }
  return { kind: "usage", message: WISH_USAGE };
}

/** wish 行 payload → WishCard 防御视图（kind 门 + 最小契约逐字段；不合约 →
 *  null 跳过不炸——磁盘行/手工行的诚实收窄，asAffectRow 同款纪律）。 */
function asWishCard(row: CompanionEvent): WishCard | null {
  if (row.kind !== companionPort().WISH_EVENT_KIND) return null;
  const p = row.payload as Partial<WishCard> | null;
  const why = p?.why as Partial<{ evidenceRefs: unknown; summary: unknown }> | undefined;
  if (
    typeof p?.id !== "string" ||
    typeof p.kind !== "string" ||
    !companionPort().WISH_KINDS.has(p.kind) ||
    typeof p.drive !== "string" ||
    !companionPort().isDriveId(p.drive) ||
    typeof p.title !== "string" ||
    !Array.isArray(why?.evidenceRefs) ||
    why.evidenceRefs.some((r) => typeof r !== "string") ||
    typeof why?.summary !== "string" ||
    typeof p.acceptance !== "string" ||
    typeof p.maxPerDay !== "number" ||
    !Number.isFinite(p.maxPerDay) ||
    typeof row.atMs !== "number"
  ) {
    return null;
  }
  return {
    id: p.id,
    kind: p.kind as WishKind,
    drive: p.drive,
    title: p.title,
    why: { evidenceRefs: [...why.evidenceRefs], summary: why.summary },
    acceptance: p.acceptance,
    maxPerDay: p.maxPerDay,
  };
}

/** 手势行 → 其指向的卡 id（kind 门 + payload.cardId 防御读取；不合约 → null）。 */
function gestureCardId(row: CompanionEvent): string | null {
  if (row.kind !== companionPort().WISH_ADOPTED_EVENT_KIND && row.kind !== companionPort().WISH_IGNORED_EVENT_KIND) return null;
  const id = (row.payload as Partial<{ cardId?: unknown }> | null)?.cardId;
  return typeof id === "string" ? id : null;
}

/** 列表视图：窗内卡 + 处置状态（未处置=无对应 wish-adopted/wish-ignored 行；
 *  同卡两手势都在场时后写者胜——文件序即事件序，append-only 事实不取舍，
 *  状态面只服务渲染）。未来行/NaN 行 fail-closed 剔除（T2 `!(atMs<=nowMs)` 口径）。 */
export interface WishCardView {
  readonly card: WishCard;
  readonly atMs: number;
  readonly status: "pending" | "adopted" | "ignored";
}

export function collectWishCards(
  events: readonly CompanionEvent[],
  nowMs: number,
): readonly WishCardView[] {
  const statusOf = new Map<string, "adopted" | "ignored">();
  for (const row of events) {
    const cardId = gestureCardId(row);
    if (cardId !== null) statusOf.set(cardId, row.kind === companionPort().WISH_ADOPTED_EVENT_KIND ? "adopted" : "ignored");
  }
  const lo = nowMs - WISH_LIST_WINDOW_MS;
  const out: WishCardView[] = [];
  for (const row of events) {
    const card = asWishCard(row);
    if (card === null) continue;
    if (!(row.atMs <= nowMs)) continue; // 未来/NaN：不可处置
    if (row.atMs < lo) continue; // 近 3 日窗
    const status = statusOf.get(card.id);
    out.push({ card, atMs: row.atMs, status: status ?? "pending" });
  }
  return out;
}

const STATUS_LABEL: Readonly<Record<WishCardView["status"], string>> = {
  pending: "未处置",
  adopted: "已采纳",
  ignored: "已忽略",
};

/** 空列表回执：教人怎么开（/pulse on——mode 真源 settings.json，重启保持）。 */
export function formatWishList(views: readonly WishCardView[]): string {
  if (views.length === 0) {
    return [
      "近 3 日没有愿望卡。",
      "愿望卡由 companion 在 signal 模式下按驱动亏欠自动生成。companion 出厂为 off——/pulse on 开启（会记住，重启后仍在）。",
    ].join("\n");
  }
  const pending = views.filter((v) => v.status === "pending").length;
  const lines = [`近 3 日愿望卡（${views.length} 张，${pending} 待处置）：`];
  for (const v of views) {
    lines.push(
      `  ${v.card.id} · ${STATUS_LABEL[v.status]}`,
      `    ${v.card.title}`,
      `    驱动 ${v.card.drive} · 类型 ${v.card.kind} · 验收 ${v.card.acceptance} · 当日上限 ${v.card.maxPerDay}`,
      `    出处：${v.card.why.summary}`,
    );
  }
  lines.push("处置：/wish adopt <id> 采纳（然后用 /mission 立项执行） · /wish ignore <id> 忽略");
  return lines.join("\n");
}

/** 手势（adopt/ignore 的统称）。 */
export type WishGesture = "adopt" | "ignore";

export type WishGestureResult =
  | {
      readonly ok: true;
      readonly gesture: WishGesture;
      readonly cardId: string;
      /** store 幂等语义镜像：true=新落行 / false=同键在场 no-op（重复手势）。 */
      readonly appended: boolean;
      /** 手势前该卡的处置状态（幂等重发=已处理过；跨手势切换=此前另一态）。 */
      readonly priorStatus: WishCardView["status"];
      readonly title: string;
    }
  | {
      readonly ok: false;
      readonly reason: "unknown-id";
      /** 可用（窗内待处置）卡 id——友好错误的「列出可用 id」面。 */
      readonly availableIds: readonly string[];
    };

/** 采纳/忽略手势 → 手势事件行。未知 id（窗内找不到该卡）→ typed 拒零落盘；
 *  命中则 append（sourceId=`wish-<gesture>-<id>` 幂等）。ignore 过的卡仍可
 *  采纳（append-only 事实，人是最终裁量——两行都在场，状态面后者胜）。 */
export async function runWishGesture(
  store: CompanionStore,
  input: { readonly gesture: WishGesture; readonly id: string; readonly nowMs: number },
): Promise<WishGestureResult> {
  const events = await store.events.list([
    companionPort().WISH_EVENT_KIND,
    companionPort().WISH_ADOPTED_EVENT_KIND,
    companionPort().WISH_IGNORED_EVENT_KIND,
  ]);
  const views = collectWishCards(events, input.nowMs);
  const target = views.find((v) => v.card.id === input.id) ?? null;
  if (target === null) {
    return {
      ok: false,
      reason: "unknown-id",
      availableIds: views.filter((v) => v.status === "pending").map((v) => v.card.id),
    };
  }
  const kind = input.gesture === "adopt" ? companionPort().WISH_ADOPTED_EVENT_KIND : companionPort().WISH_IGNORED_EVENT_KIND;
  const appended = await store.events.append({
    sourceId: `${kind}-${input.id}`,
    kind,
    payload: { cardId: input.id },
    atMs: input.nowMs,
  });
  return {
    ok: true,
    gesture: input.gesture,
    cardId: input.id,
    appended,
    priorStatus: target.status,
    title: target.card.title,
  };
}

/** /wish 命令面（repl 分发调用）：解析→列表或手势→回执文本（不 throw；
 *  底层 store 异常由调用方回执，本函数只渲染 typed result）。 */
export async function runWishCommand(args: {
  readonly store: CompanionStore;
  readonly args: string;
  readonly nowMs: number;
}): Promise<string> {
  const parsed = parseWishCommand(args.args);
  if (parsed.kind === "usage") return parsed.message;
  if (parsed.kind === "list") {
    const events = await args.store.events.list([
      companionPort().WISH_EVENT_KIND,
      companionPort().WISH_ADOPTED_EVENT_KIND,
      companionPort().WISH_IGNORED_EVENT_KIND,
    ]);
    return formatWishList(collectWishCards(events, args.nowMs));
  }
  const result = await runWishGesture(args.store, {
    gesture: parsed.kind,
    id: parsed.id,
    nowMs: args.nowMs,
  });
  if (!result.ok) {
    return result.availableIds.length > 0
      ? `未找到愿望卡 ${parsed.id}。可用（待处置）：${result.availableIds.join("、")}`
      : `未找到愿望卡 ${parsed.id}（近 3 日无待处置的愿望卡）。`;
  }
  const verb = result.gesture === "adopt" ? "采纳" : "忽略";
  if (!result.appended) {
    return `ℹ️ 愿望卡 ${result.cardId}（${result.title}）已${verb}过——手势事件此前已记录，不重复落行。`;
  }
  const priorNote =
    result.priorStatus !== "pending" && result.priorStatus !== (result.gesture === "adopt" ? "adopted" : "ignored")
      ? `（此前状态：${STATUS_LABEL[result.priorStatus]}；手势行 append-only，两条都是事实）`
      : "";
  return result.gesture === "adopt"
    ? `✅ 已采纳愿望卡 ${result.cardId}（${result.title}）——已记录 wish-adopted 事件${priorNote}。\n下一步：用既有 mission 命令立项执行（/mission <objective>；v1 不自动建 mission）。`
    : `✅ 已忽略愿望卡 ${result.cardId}（${result.title}）——已记录 wish-ignored 事件${priorNote}。`;
}
