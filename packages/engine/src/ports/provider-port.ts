// ProviderPort —— engine 对模型 providers adapters 层的唯一访问缝。
//
// 为什么存在（kernel-architecture spec §2 规则 3 + P4 T4.1）：engine 不得
// import adapters 的具体实现——depcruise 规则 engine-no-adapters 把
// providers/browser 的 import（含 import type）一律计违规。但 P4 迁包时
// driver/commands/services 共 40+ 文件已经在用 providers 的领域类型
// （ProviderConfig/PersonaRuntime/…）与工厂值（createProvider/…）——本端口
// 把这个存量面收口成单一注入缝：
//   - 类型：./provider-types.ts（结构镜像，装配点 tsc 结构检查兜底）；
//   - 值：./provider-port-shape.generated.ts（typeof 面）+ 本文件的运行时
//     holder（bind 一次，全 engine 经 providerPort() 取用）。
// 收窄路径（P5+）：providers 的领域类型上收 core/src/ports 后本镜像退役，
// 值面逐步改为构造期注入（spec §3 硬规则——engine 内不 new provider）。
//
// 已知债务（P4 裁决入册）：holder 是模块级单例（spec §0.5 C2 的例外，
// 多租户暂缓）；值面仍含工厂（createProvider 等）——构造仍在装配点之外，
// 待 T5+ 分批改注入。先收口、后收窄。
import type { ProviderPortShape } from "./provider-port-shape.generated.js";

/** providers 值面的端口形状（typeof 面，见上）。 */
export type ProviderPort = ProviderPortShape;

let bound: ProviderPort | undefined;

/** 装配点绑定（cli/src/kernel-bindings.ts 或 engine wiring createEngine）。幂等。 */
export function bindProviderPort(port: ProviderPort): void {
  bound = port;
}

/** 取用 providers 值面。未装配即抛错——fail-fast 优于静默降级。 */
export function providerPort(): ProviderPort {
  if (bound === undefined) {
    throw new Error(
      "@wudao-org/engine: ProviderPort 未装配——入口层须先 bindProviderPort(...)" +
        "（packages/cli/src/kernel-bindings.ts 或 createEngine(deps)）",
    );
  }
  return bound;
}

// 类型面 re-export：engine 内部与下游统一从本模块取镜像类型。
export type * from "./provider-types.js";
