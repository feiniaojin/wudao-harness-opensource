// Qwen Code round 8（docs/research/42-qwen-code.md B1，adopt-now）— reasoning
// profile × host 矩阵。取证源：qwen reasoning-overrides.ts:33-76 +
// deepseek-reasoning.ts:141-163 —— **同一模型在不同 host 上推理语义不同**：
// 官方端点与 MaaS/转售网关可能接受不同的 effort 档名、映射到不同内部强
// 度；且内置规范化器在用户显式声明的组合上**让位**（established host 概
// 念，:82-99 —— 内置规则不吞用户显式声明）。
//
// 本模块是 host 维度的数据层 + 纯折叠律：
//   · base（effort-catalog / profile 钉）→ 被命中的 host profile 覆盖；
//   · stands-down 律：用户显式钉了 reasoningEffort 时，host 的 effortMapping
//     **不作用于 effort 值**（只作用于 wire convention）——用户声明高于内
//     置规范化器；
//   · 保守种子：只钉有出处的线约（api.deepseek.com 与 f6376721 的 profile
//     钉一致）；MaaS/转售网关的 effort 档名差异是**已知缺口**——实际值需真
//     实端点探测定档后才能钉，绝不预设未验证值。
// 缺席/未命中 = 字节零变更：现有配置行为不变（向后兼容红线）。
import type { ReasoningWireConvention } from "./config.js";

/** One host-scoped override: matched against the request's baseURL host. */
export interface HostReasoningProfile {
  /** Host 匹配模式：精确 host（"api.deepseek.com"）或 glob（"*.maas.*"、
   *  "*.deepseek.com"——`*` 匹配任意字符含点，全 host 锚定，大小写不敏感）。 */
  readonly hostPattern: string;
  /** 我们的 effort 档 → 该 host 的 wire 档名（Qwen Code 10 方言矩阵的对应
   *  物）。仅未钉 effort 时折叠（stands-down 律）；值域与
   *  thinkingLevelMap 同构（null = 不支持）。种子不携带——未验证不钉。 */
  readonly effortMapping?: Readonly<Record<string, string | null>>;
  /** 该 host 的 reasoning_content 字段在场契约（见 ReasoningWireConvention）。
   *  命中即覆盖 base（目录条目/profile 钉）——线约是端点事实。 */
  readonly wireConvention?: ReasoningWireConvention;
}

/** 种子矩阵（全局——host 是端点事实，与 provider 拼写无关：custom 档指向
 *  官方端点同样命中）。有意保守：只钉官方端点的已知线约；MaaS 档名差异
 *  记为缺口，探针核实前不落值。 */
export const HOST_REASONING_OVERRIDES: readonly HostReasoningProfile[] = [
  // 官方端点：与 f6376721 的 deepseek profile 钉一致（host 维度落地格）。
  { hostPattern: "api.deepseek.com", wireConvention: "always" },
  // MaaS/转售网关（代理 DeepSeek 线）：线约同官方（deepseek-reasoning.ts
  // 官方/MaaS 共用在场契约）；effort 档名差异是已知缺口——Qwen Code 观测
  // 到官方与 MaaS 映射不同（xhigh→high vs →max），但我们的五档名在两类
  // host 上的实际映射需真实端点探测定档，未验证不钉。
  { hostPattern: "*.maas.*", wireConvention: "always" },
];

/** Glob 匹配：`*` 匹配任意字符（含点），全 host 锚定，大小写不敏感。
 *  边界重试：对 `.<host>.`（隐式段边界）再试一次——让 "*.maas.*" 这类
 *  中缀模式也命中 "maas.reseller.cn"（maas 是首段时字面前缀点不存在）。
 *  纯函数，不抛。 */
export function hostMatchesPattern(hostname: string, pattern: string): boolean {
  const h = hostname.toLowerCase();
  const p = pattern.toLowerCase();
  if (h === p) return true;
  // 无通配符：精确匹配（上面的快路径）。
  if (!p.includes("*")) return false;
  const re = new RegExp(
    `^${p.split("*").map((seg) => seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`,
  );
  return re.test(h) || re.test(`.${h}.`);
}

/** 从 baseURL 提取小写 hostname；无协议先补 https://，垃圾输入返回
 *  undefined（不抛——匹配缺席即让位，永不阻塞解析）。 */
function hostnameOf(baseURL: string | undefined): string | undefined {
  if (baseURL === undefined || baseURL === "") return undefined;
  for (const candidate of [baseURL, `https://${baseURL}`]) {
    try {
      return new URL(candidate).hostname.toLowerCase();
    } catch {
      // 试下一个拼法
    }
  }
  return undefined;
}

/** 命中的第一个 host profile（列表序即优先序）；无命中/无 baseURL →
 *  undefined。profiles 缺省 = 种子注册表。纯函数。 */
export function matchHostReasoningProfile(
  baseURL: string | undefined,
  profiles: readonly HostReasoningProfile[] = HOST_REASONING_OVERRIDES,
): HostReasoningProfile | undefined {
  const host = hostnameOf(baseURL);
  if (host === undefined) return undefined;
  return profiles.find((p) => hostMatchesPattern(host, p.hostPattern));
}

/** stands-down 律的 effort 面：host effortMapping 覆盖 base map 的同名档；
 *  用户显式钉了 effort（userPinnedEffort）→ host 让位，base 原样返回。
 *  无 host / host 未携带 effortMapping → base 原样（含 undefined）。纯。 */
export function foldHostEffortMapping(
  baseMap: Readonly<Record<string, string | null>> | undefined,
  host: HostReasoningProfile | undefined,
  userPinnedEffort: boolean,
): Readonly<Record<string, string | null>> | undefined {
  if (host === undefined || host.effortMapping === undefined || userPinnedEffort) return baseMap;
  return { ...baseMap, ...host.effortMapping };
}

/** 线约面：host 钉覆盖 base（线约是端点事实，用户钉 effort 不豁免——
 *  stands-down 只作用于 effort 值）。host 未钉/无 host → base 原样。纯。 */
export function foldHostWireConvention(
  base: ReasoningWireConvention | undefined,
  host: HostReasoningProfile | undefined,
): ReasoningWireConvention | undefined {
  return host?.wireConvention ?? base;
}
