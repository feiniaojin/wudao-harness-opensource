// 拆分运动 C：从 ProviderDetail.tsx 原样外提的编辑/新增两面板共享域
//（errText、格式/档位/协议选项表、sentinel 值、DetailDraft + draftOf）。
// 2026-12-01 Task 11: RowDraft + modelsPayload moved back HERE from the
// (deleted) ModelConfigModal — the single form owns the model rows now, and
// this module is their shared shape.
import type { ProviderCard, TestConnectionState } from "../protocol.js";

export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** 144 P3 §1/§3 顺带外提（ProviderDetail 999/1000 行帽减压）：拉取菜单的
 *  /models 目录行 + 测试连接失败态的「下一步」行。 */
export interface PullCandidate {
  readonly name: string;
  readonly contextLength?: number;
}

/** 144 P3 §3（错误恢复路径）：测试连接 fail verdict 的「下一步」——协议已
 *  给结构化失败归因（TestConnectionState），按 state 键控指路，不猜文本。
 *  与 P2 表单族错因行同语言：点名可行动位（Key 框/端点/模型行），裸红
 *  verdict 的收口。ok 态不问（无错可指）。 */
export function probeFailHint(state: TestConnectionState): string {
  switch (state) {
    case "auth":
      return "检查上方 Key 输入框——密钥无效或已过期，换有效的再试";
    case "no-key":
      return "先在上方 Key 输入框填入该服务的密钥，再点「测试连接」";
    case "no-endpoint":
      return "先填好端点（baseUrl）再测试";
    case "network":
      return "检查网络与端点地址是否可达；本地服务请确认已启动";
    case "model":
      return "在下方模型行改成该服务实际提供的模型名后再试";
    default:
      return "检查端点地址与协议是否匹配，稍后重试";
  }
}

/** One model row's editable draft (ctx stays a string — the input's shape;
 * the int conversion happens at save time). */
export interface RowDraft {
  readonly name: string;
  readonly ctx: string;
}

/** The save payload's models array: trimmed, unnamed rows dropped, ctx parsed
 * to a positive int (anything unparsable/empty = inherit → the field is
 * simply absent, exactly the registry's "omit to inherit" rule). */
export function modelsPayload(rows: readonly RowDraft[]): { name: string; contextLength?: number }[] {
  return rows
    .map((r) => ({ name: r.name.trim(), ctx: r.ctx.trim() }))
    .filter((r) => r.name !== "")
    .map((r) => {
      const n = Number.parseInt(r.ctx, 10);
      return r.ctx !== "" && Number.isInteger(n) && n > 0 ? { name: r.name, contextLength: n } : { name: r.name };
    });
}

/** The add-form's reasoningFormat options — the mirror of providers/src
 *  config.ts REASONING_FORMATS (the web package never imports the providers
 *  package; protocol.ts is its only server knowledge). Pinned by the
 *  provider-tab suite's create-flow test. (Lived in ProviderTab until iter5
 *  moved the add form into the detail column.) */
export const REASONING_FORMATS: readonly string[] = [
  "none",
  "deepseek",
  "zai",
  "qwen",
  "qwen-chat-template",
  "openrouter",
  "together",
  "baseten",
];

/** 推理档三级配置 S5: the effort binding selector's levels + two sentinel
 *  option values — never a legal level (levels are lowercase words, the
 *  sentinels are ""/"::none"). */
export const EFFORT_LEVELS = ["low", "medium", "high", "max", "none"] as const;
export const EFFORT_FOLLOW_GLOBAL = "";
export const EFFORT_FORCED_NONE = "::none";

/** The binding selector's two sentinel option values — never a legal persona
 *  id (PERSONA_ID_RE is lowercase kebab), so the registry's three states live
 *  in ONE <select> value space: "" = follow the global default (the payload
 *  omits the key entirely — absence is a CHOICE), "::none" = forced none
 *  (explicit null; the global default never applies), anything else = that
 *  persona id (bound). */
export const PERSONA_FOLLOW_GLOBAL = "";
export const PERSONA_FORCED_NONE = "::none";

/** 0.3.13 (task 215): the protocol (wire) selector's option table. "" is the
 *  ABSENCE sentinel — a wire-less registry row stays wire-less after a save
 *  (the openai-chat default materializes at dispatch, never in the file);
 *  every other value is a ProtocolId the registry validator accepts. */
export const WIRE_OPTIONS: readonly { readonly value: string; readonly label: string }[] = [
  { value: "", label: "OpenAI 兼容（默认）" },
  { value: "anthropic", label: "Anthropic 协议" },
  { value: "responses", label: "OpenAI Responses" },
];

/** The wire selector's display label (the builtin rows' fixed text reuses it). */
export const wireLabel = (wire: string | undefined): string =>
  WIRE_OPTIONS.find((o) => o.value === (wire ?? ""))?.label ?? `OpenAI 兼容（默认）`;

export interface DetailDraft {
  readonly label: string;
  readonly baseUrl: string;
  readonly rows: readonly RowDraft[];
  /** 0.3.13 (task 215): the protocol draft (customs only) — "" is the absence
   *  sentinel (a wire-less row stays wire-less); seeded from the card's
   *  wire column. Builtins never read it (their 协议 row is fixed by the
   *  profile and echoed verbatim at save). */
  readonly wire: string;
  /** The binding row's draft — the registry's three states verbatim:
   *  undefined = follow the global default (the key is absent), a string =
   *  bound persona id, null = forced none. Seeded from the wire card; the
   *  selector maps it to/from its sentinel value space. */
  readonly persona: string | null | undefined;
  // Iteration 2 T2: a bound string may carry the `id:layers` qualifier — it
  // round-trips through the draft UNTOUCHED (the F1 echo), the binding select
  // shows only the id part, and the layer select composes/decomposes the
  // qualifier.
  /** 推理档三级配置 S5: the effort binding's draft — the registry's three
   *  states verbatim (undefined = follow the global model.defaultEffort,
   *  a string = bound level, null = explicit don't-send). Seeded from the
   *  wire card; echoed in BOTH save payloads (wholesale replace). */
  readonly effort: string | null | undefined;
}

export const draftOf = (card: ProviderCard): DetailDraft => ({
  label: card.label,
  // 0.3.28 ②: customs seed the registered base (the row IS the provider —
  // card.baseUrl is its defaultBaseUrl). Builtins seed the RAW overlay only
  // (registeredBaseUrl): empty = no overlay = the compiled default stays in
  // force. Seeding an un-overlaid builtin with the compiled URL would pin
  // it into the registry as an overlay on the next save.
  baseUrl: card.custom ? (card.baseUrl ?? "") : (card.registeredBaseUrl ?? ""),
  rows: card.models.map((m) => ({ name: m.name, ctx: m.contextLength != null ? String(m.contextLength) : "" })),
  wire: card.wire ?? "",
  persona: card.persona,
  effort: card.effort,
});
