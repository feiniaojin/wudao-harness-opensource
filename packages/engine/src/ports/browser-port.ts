// BrowserPort —— engine 对浏览器 adapters 层的访问缝。
// 同 ProviderPort 的动机（spec §2 规则 3 / depcruise engine-no-adapters）：
// tools.ts 的 browserToolsFor（六工具注册面）与 session-engine 的
// createBrowserRuntime 是仅有的两个 browser 值引用，收口在此。
// 类型镜像：./browser-types.ts；typeof 面：./browser-port-shape.generated.ts。
import type { BrowserPortShape } from "./browser-port-shape.generated.js";

export type BrowserPort = BrowserPortShape;

let bound: BrowserPort | undefined;

export function bindBrowserPort(port: BrowserPort): void {
  bound = port;
}

export function browserPort(): BrowserPort {
  if (bound === undefined) {
    throw new Error(
      "@wudao-org/engine: BrowserPort 未装配——入口层须先 bindBrowserPort(...)",
    );
  }
  return bound;
}

export type * from "./browser-types.js";
