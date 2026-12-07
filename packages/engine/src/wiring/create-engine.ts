// createEngine(deps) —— engine 的装配根（spec §4.5 wiring/、§5.5 "." 出口）。
//
// 职责（P4 T4.2 落地面）：把 adapters 的端口实现绑进 engine 的端口 holder
// （ProviderPort/BrowserPort/CompanionPort——spec 缝 6 的注入位），并给出
// 引擎的门面。入口（cli/slack/未来的 desktop-sidecar）在构造期调用一次；
// cli 侧的 import 副作用形态见 packages/cli/src/kernel-bindings.ts（同一
// 装配根的 shim 链版本，tests 与 REPL 共用）。
//
// deps 按 T2.4 的 ports 现状裁剪（brief T4.2）：
//   - provider/browser/companion：adapters 值面（本文绑定）；
//   - store/provider(ModelClient)/clock/eventSink：core 已有端口或由 driver
//     装配（createJsonlSessionStore 在 core；ModelClient 经 ProviderConfig
//     由 provider 端口工厂构造）——TODO(P5 端口弧)：逐一上收为显式 deps，
//     届时 engine 内 createProvider 直连调用清零（spec §3 硬规则）。
import { bindProviderPort, providerPort, type ProviderPort } from "../ports/provider-port.js";
import { bindBrowserPort, browserPort, type BrowserPort } from "../ports/browser-port.js";
import { bindCompanionPort, companionPort, type CompanionPort } from "../ports/companion-port.js";
import type { DriverSession, DriverSessionOptions } from "../driver/session.js";

/** 装配依赖（全部可选：缺席即降级——provider/browser 缺席时对应功能在
 * 首次使用处 fail-fast；companion 缺席 = 无伴侣功能优雅降级，spec 缝 6）。 */
export interface EngineDeps {
  readonly provider?: ProviderPort;
  readonly browser?: BrowserPort;
  readonly companion?: CompanionPort;
}

/** 引擎门面：端口访问器 + 会话工厂。单实例语义由调用方保证（多租户暂缓，
 * spec §0.5 裁决 2026-12-05）。 */
export interface Engine {
  readonly provider: () => ProviderPort;
  readonly browser: () => BrowserPort;
  readonly companion: () => CompanionPort;
  /** 会话工厂（driver/session.ts 的 createDriverSession 直通——入口装配
   * 单一面；cli 的 ui/index 经此或经包深径皆可，P5 收窄到只走此面）。 */
  createDriverSession(options: DriverSessionOptions): Promise<DriverSession>;
}

let engine: Engine | undefined;

/** 构造期装配（幂等：重复调用重绑端口、返回同一门面）。 */
export function createEngine(deps: EngineDeps = {}): Engine {
  if (deps.provider !== undefined) bindProviderPort(deps.provider);
  if (deps.browser !== undefined) bindBrowserPort(deps.browser);
  if (deps.companion !== undefined) bindCompanionPort(deps.companion);
  engine = {
    provider: providerPort,
    browser: browserPort,
    companion: companionPort,
    // 惰性动态 import：wiring 不得在模块初始化序里拉起 driver 全家——
    // 装配点（kernel-bindings）import 本模块时，session 链上任何模块级
    // 端口取用都要求装配已完成，eager import 会铸成初始化序死锁（实测
    // --version 首撞）。lazy 边 = 装配永远先行。
    createDriverSession: async (options) => {
      const { createDriverSession } = await import("../driver/session.js");
      return createDriverSession(options);
    },
  };
  return engine;
}

/** 取当前引擎门面（未装配即抛错——与 providerPort 同 fail-fast 语义）。 */
export function engineInstance(): Engine {
  if (engine === undefined) {
    throw new Error("@wudao-org/engine: 尚未 createEngine(deps)——入口层构造期须先装配");
  }
  return engine;
}
