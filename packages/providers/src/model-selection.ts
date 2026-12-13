// 调研 137 D1（2026-12-14；minimax-code 328e8f73 readRuntimeDefaultModelSelection
// 的我方架构落地——取范式不照抄）：模型选择的**单一读边界**。给定
// (provider, model, 伴随参数)，先解析退役模型别名（映射到替代模型并**丢弃
// 旧模型的陈旧参数**——升级与切换后不携带上一台模型的参数），再按活动模型
// 目录逐项校验伴随参数，目录拒绝的剥掉。纯折叠风格随 resolveReasoningWire
// Convention（config.ts）：无 IO、无 env 读、profiles/aliases 可注入（探针与
// 测试的方言表先例 = resolveReasoningContext 的 hostProfiles 参数）。
//
// 伴随参数的**类清单**（对齐 D1 的 variant/thinking/contextLimit 三类，按我方
// 真实携带面盘点）：
//   - reasoningEffort —— 真实携带（config.reasoningEffort / 会话 effort 叠加 /
//     供应商切换链重推导）。判定走 effort-catalog（registry efforts 覆盖列 >
//     MODEL_EFFORT_PINS 模型钉 > 家族折叠）；未知 provider/模型 = 目录未验证
//     → 放行（降级不阻塞，与 boot preflight 同律）。输入宽容 string（显示层
//     叠加是 string）——矩阵外垃圾按目录拒绝剥，输出只产矩阵成员。
//   - profile 变体类 / contextLimit 类 —— 我方**现无此携带参数**（变体由
//     reasoningFormat/thinkingLevelMap 从 profile 重推导，窗口由目录链
//     resolveContextWindowTokens 逐模型重解析，均非跨切换携带状态），不虚构
//     字段；类落到 ModelCompanionParams 时在此登记判定规则。
//
// 退役别名表：**provider 内映射**（退役名是端点事实——跨 provider 的替换是
// 一次供应商切换，不是别名）。盘点（2026-12-14）：我方目录史上九个模型名
// （glm-5.3/-flash、kimi-k3、kimi-k2.7-code(-highspeed)、kimi-k2.6、MiniMax-M3、
// k3-256k、deepseek-v4 线、glm-4.6、qwen3-max）从未删除；deepseek-chat/
// reasoner 是上游自服务的 legacy 别名、从未入我方目录（config.ts 注记）——
// 现无退役项，**表留空**；机制由注入表钉测（tests/r137-d1-model-selection）。
import { supportedEfforts } from "./effort-catalog.js";
import { REASONING_EFFORTS } from "./config.js";
import type { ReasoningEffort } from "./config.js";
import type { EffectiveProfile } from "./registry.js";

/** 退役模型别名表：provider → { 退役名 → 替代模型名 }。条目只落在「我方
 *  目录曾收录、后被移除」的真实退役名上（文档出处同 contextLength 的钉
 *  纪律——不虚构映射条目）。空表 = 机制在位、无退役项。 */
export type RetiredModelAliases = Readonly<Record<string, Readonly<Record<string, string>>>>;

/** 调研 137 D1：现无退役项（见文件头盘点）——建表留空。 */
export const RETIRED_MODEL_ALIASES: RetiredModelAliases = {};

/** A model selection's companion parameters — the params that ride a model
 *  identity and can go STALE when the identity moves. Input-tolerant (the
 *  display overlay carries strings); junk reads as catalog-rejected. */
export interface ModelCompanionParams {
  readonly reasoningEffort?: string;
}

/** The boundary's output: the (possibly alias-replaced) identity plus ONLY the
 *  companions the active catalog accepts. `replaced` = a retired alias landed
 *  on its replacement (companions of the OLD model were dropped wholesale);
 *  `stripped` names each rejected companion (for the landing receipt). */
export interface SanitizedModelSelection {
  readonly provider: string | undefined;
  readonly model: string;
  readonly companions: { readonly reasoningEffort?: ReasoningEffort };
  readonly replaced: boolean;
  readonly stripped: readonly string[];
}

/** 调研 137 D1 —— the single read boundary for a model selection: retired-alias
 *  resolution first (replacement lands WITHOUT the old model's params), then
 *  item-by-item companion validation against the active catalog (registry
 *  efforts override > model pins > family fold; unknown catalog degrades to
 *  pass-through — 「未验证」never blocks). Pure. */
export function sanitizeModelSelection(
  provider: string | undefined,
  model: string,
  companions: ModelCompanionParams,
  profiles?: ReadonlyMap<string, EffectiveProfile>,
  /** Test/probe injection for the alias table (defaults to the compiled-in one). */
  aliases: RetiredModelAliases = RETIRED_MODEL_ALIASES,
): SanitizedModelSelection {
  const replacement = aliases[provider ?? ""]?.[model];
  if (replacement !== undefined && replacement !== model) {
    return {
      provider,
      model: replacement,
      companions: {},
      replaced: true,
      stripped: Object.keys(companions),
    };
  }
  const stripped: string[] = [];
  const kept: { reasoningEffort?: ReasoningEffort } = {};
  if (companions.reasoningEffort !== undefined) {
    const effort = companions.reasoningEffort;
    // Matrix membership first (junk input reads as rejected), then the catalog
    // set for the landed (provider, model).
    const supported = supportedEfforts(provider, model, profiles);
    if (
      (REASONING_EFFORTS as readonly string[]).includes(effort)
      && (supported === undefined || (supported as readonly string[]).includes(effort))
    ) {
      kept.reasoningEffort = effort as ReasoningEffort;
    } else {
      stripped.push("reasoningEffort");
    }
  }
  return { provider, model, companions: kept, replaced: false, stripped };
}
