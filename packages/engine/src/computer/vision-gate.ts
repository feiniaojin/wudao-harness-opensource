// 调研 143 #4（Reasonix-computer-use `mcp_server.py::_guard_visual_result` +
// vision_route 同形）—— 图片能力门控投递。核心纪律（Reasonix 原注直取）：
// 「Tool arguments are model-controlled and must never be allowed to
// self-declare image capability」——模型自报参数（system prompt 里自称能看图、
// 工具参数里带 image/vision 类开关）**永不解锁**视觉投递；唯一解锁源是宿主
// envelope：我方 ComputerVisionSeam 的装配态（seam 在场）与宿主声明
//（modelAcceptsImages 每次调用时读——live 配置，非会话期快照）。文本模型绝不
// 收到它无法解释的图片；通道未开时图请求被拒并给文字面出路。
import type { ToolResult } from "@wudao-org/core";
import type { ComputerVisionSeam } from "./tool-helpers.js";

/** 宿主视觉通道是否开启（唯一解锁源——seam 装配态 × 宿主模型声明）。
 *  modelAcceptsImages 是 live 读：会话中途宿主切到文本模型，下一次调用立即
 *  收口（不拿会话期快照顶）。 */
export function hostVisionEnabled(seam: ComputerVisionSeam | undefined): boolean {
  return seam !== undefined && seam.modelAcceptsImages();
}

/** 模型可控的「要图」参数形状族（模型侧自报面）。命名宽松收集：已知形状
 *  （screen_observe 的 image）之外，任何 image/vision/screenshot 类 truthy
 *  参数在通道关闭时都拿到同一条诚实拒因——不给「换个参数名就能骗到图」的缝。 */
export const IMAGE_REQUEST_ARG_KEYS: readonly string[] = [
  "image",
  "vision",
  "withImage",
  "includeImage",
  "screenshot",
  "attachScreenshot",
];

/** 检出的图请求形（key=命中的参数名，value=模型给的值）。 */
export interface VisionRequestArg {
  readonly key: string;
  readonly value: unknown;
}

/** 检出 args 里的图请求（truthy 才算请求——false/缺省=无请求）。 */
export function imageRequestArg(args: Record<string, unknown>): VisionRequestArg | undefined {
  for (const key of IMAGE_REQUEST_ARG_KEYS) {
    const value = args[key];
    if (value === undefined || value === null || value === false || value === "") continue;
    return { key, value };
  }
  return undefined;
}

/** 图请求 + 宿主通道关 → 拒因（带文字面出路）；宿主开或无请求 → undefined。
 *  拒因必须同时说清三件事：①通道未开（宿主面）②自报不解锁（纪律面）③当下
 *  能走什么路（出路面——元素表文字面/ref）。 */
export function imageRequestDenyReason(
  toolName: string,
  request: { readonly key: string; readonly value: unknown } | undefined,
  hostEnabled: boolean,
): string | undefined {
  if (request === undefined || hostEnabled) return undefined;
  return `${toolName}: 宿主未开视觉通道——「${request.key}」图片请求被拒。模型自报的图片能力参数永不解锁图片投递（视觉能力只信宿主装配/宿主模型声明）；请重新调用本工具（不带 ${request.key} 参数）拿元素表文字面，并用 [eN] ref 直达操作；或由宿主接入视觉附件链/切换到支持视觉的模型后再请求图。`;
}

/** 投递边界守卫（Reasonix `_guard_visual_result` 同形——「最终边界是唯一知道
 *  图片会离开本进程的地方，也是换成诚实文字交接的合适地方」）：宿主通道关时
 *  任何带图结果剥图 + 注记，通道开/无图原样透传。防御纵深：源头门
 * （screen_capture/observe 的 typed 拒）之外的第二道，盖未来新增附图面。 */
export function guardVisualResult(toolName: string, result: ToolResult, hostEnabled: boolean): ToolResult {
  if (hostEnabled || result.images === undefined || result.images.length === 0) return result;
  return {
    ...result,
    images: undefined,
    content: `${result.content}\n[${toolName}: 宿主未开视觉通道——本应附带的 ${result.images.length} 张图片未投递（模型自报能力不解锁视觉投递）；请用回执文字面继续，或由宿主开启视觉通道]`,
  };
}
