// 调研 143 #4 拆分（ω99 拆分运动同律：computer 工具面的模块级 helper 族外提）
// —— darwin 规范截屏链 + 附图缝装配外提至本文件。screen_capture（darwin 分
// 支）与 screen_observe 的 image:true 附图（143 #4 图片能力门控投递）共用同一
// 条链：screencapture -x → sips -g 实测尺寸 → 长边超 CAPTURE_MAX_EDGE 才 -Z
// 原地缩 → 再实测 → 读字节（ω99-244 规范分辨率链——坐标系基准不可知的截图
// 不发给模型）。附图缝只信宿主 envelope（hostVisionEnabled——seam 装配态 ×
// 宿主模型声明，live 读），模型自报参数永不解锁。
import { truncateSafe } from "@wudao-org/core"; // 113-A4
import { readFile, unlink } from "node:fs/promises";
import {
  CAPTURE_MAX_EDGE,
  PERM_MARKER_SCREEN_RECORDING,
  SCREEN_RECORDING_GUIDE,
  captureTmpPath,
  fetchScreenPoints,
  isBlankScreenshot,
  readImageSize,
  type ExecSeam,
} from "./exec.js";
import type { ObserveImageAttach } from "./observe-tools.js";
import { hostVisionEnabled, imageRequestDenyReason } from "./vision-gate.js";
import type { ComputerVisionSeam } from "./tool-helpers.js";

/** capture 坐标系基准（tools.ts 的 lastCaptureBasis 整对——外提后经 setter 回写，
 *  单一可变绑定仍留在工具集闭包）。 */
export interface CaptureBasis {
  readonly outW: number;
  readonly outH: number;
  readonly screenW: number;
  readonly screenH: number;
}

/** 规范链结果：ok=字节+实测输出尺寸；error=裸文案（调用位补工具名前缀——
 *  screen_capture 的回执字节与外提前逐字同形）。 */
export type CaptureOutcome =
  | { readonly ok: true; readonly bytes: Buffer; readonly outW: number; readonly outH: number }
  | { readonly ok: false; readonly error: string };

/** 截屏链 + 附图缝工厂（闭包经 deps 注入——exec 子进程缝与基准 setter）。 */
export function createCaptureLayer(deps: {
  readonly exec: ExecSeam;
  readonly setBasis: (basis: CaptureBasis | undefined) => void;
}): {
  readonly captureNormalizedPng: (path: string) => Promise<CaptureOutcome>;
  readonly visionAttachFor: (seam: ComputerVisionSeam) => () => Promise<ObserveImageAttach>;
} {
  const { exec, setBasis } = deps;

  const captureNormalizedPng = async (path: string): Promise<CaptureOutcome> => {
    const r = await exec("screencapture", ["-x", path]);
    if (r.code !== 0) {
      await unlink(path).catch(() => {});
      return { ok: false, error: `截屏命令失败（exit ${r.code}）：${truncateSafe(r.stderr.trim(), 400)}` };
    }
    try {
      // ① sips -g 实测原始尺寸 → ② 长边 >CAPTURE_MAX_EDGE 才 sips -Z 原地缩
      //（sips -Z 语义=最大边重采样到目标值且会放大小图——小图零缩放调用，
      // 防糊防浪费）→ ③ 再 sips -g 实测输出尺寸。任一步失败 → typed 拒：坐
      // 标系基准不可知的截图不发给模型——发了就是「模型量准也点不准」的旧 bug。
      const raw = await readImageSize(exec, path);
      if (raw === undefined) {
        return { ok: false, error: "读取截屏尺寸失败（sips -g pixelWidth/pixelHeight）——无法确定坐标系基准，本张不发送" };
      }
      let outW = raw.w;
      let outH = raw.h;
      if (Math.max(raw.w, raw.h) > CAPTURE_MAX_EDGE) {
        const rz = await exec("sips", ["-Z", String(CAPTURE_MAX_EDGE), path]);
        if (rz.code !== 0) {
          return { ok: false, error: `缩放截屏失败（sips -Z ${CAPTURE_MAX_EDGE}，exit ${rz.code}）：${truncateSafe(rz.stderr.trim(), 400)}` };
        }
        const out = await readImageSize(exec, path);
        if (out === undefined) {
          return { ok: false, error: "读取缩放后截屏尺寸失败（sips -g）——无法确定坐标系基准，本张不发送" };
        }
        outW = out.w;
        outH = out.h;
      }
      const bytes = await readFile(path);
      return { ok: true, bytes, outW, outH };
    } catch (e) {
      return { ok: false, error: `读取截屏文件失败（${e instanceof Error ? e.message : String(e)}）` };
    } finally {
      await unlink(path).catch(() => {}); // 自落自清（os.tmpdir 内）
    }
  };

  /** screen_observe 的附图缝（宿主视觉通道开启才装配；通道开合每次调用 live
   *  读——会话中途切文本模型立即收口）。附图与 screen_capture 完全同链（含
   *  空图判据/坐标基准覆写：模型看图量坐标，基准必须随图更新，绝不残留上一
   *  张的过期比例）。 */
  const visionAttachFor = (seam: ComputerVisionSeam): (() => Promise<ObserveImageAttach>) => async () => {
    if (!hostVisionEnabled(seam)) {
      return { kind: "refused", reason: imageRequestDenyReason("screen_observe", { key: "image", value: true }, false)! };
    }
    const cap = await captureNormalizedPng(captureTmpPath());
    if (!cap.ok) return { kind: "failed", reason: cap.error };
    if (isBlankScreenshot(cap.bytes)) {
      return { kind: "failed", reason: `${PERM_MARKER_SCREEN_RECORDING} 截屏内容为空（${cap.bytes.byteLength} 字节）。${SCREEN_RECORDING_GUIDE}` };
    }
    let ref: { kind: "image"; attachmentId: string; mediaType: string; byteLength: number } | undefined;
    try {
      [ref] = await seam.store.saveImages([{ data: cap.bytes.toString("base64"), mediaType: "image/png" }]);
    } catch (e) {
      return { kind: "failed", reason: `保存截图附件失败（${e instanceof Error ? e.message : String(e)}）` };
    }
    if (ref === undefined) return { kind: "failed", reason: "附件库未受理本次截图（返回为空）" };
    // 主屏点尺寸（换算比例的分子，JXA NSScreen）。查询失败 → 基准缺席（后续
    // 动作坐标直通），附图照常成功：截图本身是有效产物，诚实降级不阻断；基
    // 准整对覆写——绝不残留上一张图的过期比例。
    const pts = await fetchScreenPoints(exec);
    setBasis(pts === undefined ? undefined : { outW: cap.outW, outH: cap.outH, screenW: pts.w, screenH: pts.h });
    const kb = (cap.bytes.byteLength / 1024).toFixed(0);
    return {
      kind: "attached",
      images: [{ kind: "image" as const, ref }],
      note: `截图已附——当前全屏（约 ${kb} KB），尺寸 ${cap.outW}×${cap.outH}（后续坐标动作以这张图的像素为准）`,
    };
  };

  return { captureNormalizedPng, visionAttachFor };
}
