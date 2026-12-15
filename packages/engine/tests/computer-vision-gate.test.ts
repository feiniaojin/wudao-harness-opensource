// 调研 143 #4（Reasonix-computer-use `_guard_visual_result` + vision_route 同
// 形）—— 图片能力门控投递：模型自报参数永不解锁视觉投递，只信宿主 envelope
//（我方 ComputerVisionSeam 的装配态/宿主声明）。★红线：child_process 全 mock
//（注入 ExecSeam 假件），绝无真实键鼠/截屏/AX 读取；截屏文件用真 writeFile
// 落假字节（工具读的是真 fs——omega99-212 同款纪律）。
import { describe, expect, it } from "vitest";
import { unlink, writeFile } from "node:fs/promises";
import {
  guardVisualResult,
  hostVisionEnabled,
  imageRequestDenyReason,
  type VisionRequestArg,
} from "../src/computer/vision-gate.js";
import type { ComputerVisionSeam } from "../src/computer/tool-helpers.js";
import { createComputerTools } from "../src/computer/tools.js";
import type { ExecSeam, ExecResult } from "../src/computer/exec.js";
import type { ToolResult } from "@wudao-org/core";

const HELPER = "/fake/wudao-click";
const SHA_A = "a".repeat(64);

const obs = (lines: readonly string[] = ['[e1] AXWindow "备忘录"', '  [e2] AXButton "添加" @10,20']): string => [
  "WUDAO_OBSERVE app=Safari",
  "WUDAO_WINDOW 备忘录",
  ...lines,
  `WUDAO_END nodes=2 truncated=0 sha256=${SHA_A}`,
].join("\n");

const fakeStore = () => {
  const savedInputs: { data: string; mediaType: string }[] = [];
  return {
    savedInputs,
    saveImages: async (inputs: readonly { data: string; mediaType: string }[]) => {
      savedInputs.push(...inputs.map((i) => ({ data: i.data, mediaType: i.mediaType })));
      return inputs.map((_, i) => ({ kind: "image" as const, attachmentId: `att-${i + 1}`, mediaType: "image/png", byteLength: 50_000 }));
    },
  };
};

/** seam：observe 子命令按序回放脚本；screencapture 落真文件（假 PNG 字节）；
 *  sips 实测尺寸；其余成功空输出。 */
function seam(script: readonly string[] = []): ExecSeam & { calls: { file: string; args: string[] }[] } {
  const calls: { file: string; args: string[] }[] = [];
  let i = 0;
  const s: ExecSeam = async (file, args) => {
    calls.push({ file, args: [...args] });
    if (file === HELPER && args[0] === "observe") {
      const out = script[Math.min(i, script.length - 1)] ?? obs();
      i += 1;
      return { stdout: out, stderr: "", code: 0 } satisfies ExecResult;
    }
    if (file === "screencapture") {
      await writeFile(args[1]!, Buffer.alloc(50_000, 7)); // 够过空图门的假 PNG
      return { stdout: "", stderr: "", code: 0 } satisfies ExecResult;
    }
    if (file === "sips") {
      const w = args[0] === "-Z" ? 1280 : 2560;
      const h = args[0] === "-Z" ? 800 : 1600;
      return { stdout: `${args[args.length - 1]}\n  pixelWidth: ${w}\n  pixelHeight: ${h}\n`, stderr: "", code: 0 } satisfies ExecResult;
    }
    if (file === "osascript" && args[0] === "-l") return { stdout: "1440x900", stderr: "", code: 0 } satisfies ExecResult;
    return { stdout: "", stderr: "", code: 0 } satisfies ExecResult;
  };
  return Object.assign(s, { calls });
}

const makeTools = (s: ExecSeam, vision?: ComputerVisionSeam) => {
  const tools = createComputerTools({
    exec: s,
    platform: "darwin",
    env: { WUDAO_CLICK_HELPER: HELPER },
    helperExists: () => true,
    ...(vision !== undefined ? { vision } : {}),
  });
  return tools.find((t) => t.name === "screen_observe")!;
};

describe("调研 143 #4 — 图片能力门控（纯层）", () => {
  it("hostVisionEnabled：只信宿主 envelope——seam 缺席或宿主声明不吃图 = 关", () => {
    expect(hostVisionEnabled(undefined)).toBe(false);
    expect(hostVisionEnabled({ store: fakeStore(), modelAcceptsImages: () => false })).toBe(false);
    expect(hostVisionEnabled({ store: fakeStore(), modelAcceptsImages: () => true })).toBe(true);
  });

  it("imageRequestDenyReason：模型自报图请求 + 宿主关 → 拒因带「宿主未开视觉通道」与出路；宿主开/无请求 → undefined", () => {
    const req: VisionRequestArg = { key: "image", value: true };
    const deny = imageRequestDenyReason("screen_observe", req, false);
    expect(deny).toBeDefined();
    expect(deny).toContain("宿主未开视觉通道");
    expect(deny).toContain("模型自报");
    expect(deny).toContain("元素表"); // 出路指引
    expect(imageRequestDenyReason("screen_observe", req, true)).toBeUndefined();
    expect(imageRequestDenyReason("screen_observe", undefined, false)).toBeUndefined();
  });

  it("guardVisualResult：宿主关时结果附图 → 剥图 + 诚实文字面注记；宿主开 → 原样", () => {
    const withImage: ToolResult = {
      content: "已观察…",
      images: [{ kind: "image", ref: { kind: "image", attachmentId: "a1", mediaType: "image/png", byteLength: 1 } }],
    };
    const blocked = guardVisualResult("screen_observe", withImage, false);
    expect(blocked.images).toBeUndefined();
    expect(blocked.content).toContain("宿主未开视觉通道");
    expect(guardVisualResult("screen_observe", withImage, true)).toBe(withImage);
    const textOnly: ToolResult = { content: "纯文字" };
    expect(guardVisualResult("screen_observe", textOnly, false)).toBe(textOnly); // 无图零打扰
  });
});

describe("调研 143 #4 — observe 面投递门控（装配面）", () => {
  it("seam 关视觉：observe 无图请求 → 照常文字面零附图；请求图（image:true）→ 拒并告知宿主未开视觉通道", async () => {
    const s = seam();
    const observe = makeTools(s, { store: fakeStore(), modelAcceptsImages: () => false });
    const plain = await observe.execute({});
    expect(plain.isError).toBeFalsy();
    expect(plain.images).toBeUndefined(); // 文字面
    expect(plain.content).toContain("可操作元素如下");
    const denied = await observe.execute({ image: true });
    expect(denied.isError).toBe(true);
    expect(denied.content).toContain("宿主未开视觉通道");
    expect(denied.content).toContain("模型自报"); // 永不自报解锁
    expect(s.calls.filter((c) => c.file === "screencapture")).toHaveLength(0); // 零截屏派生
  });

  it("seam 缺席：请求图同样拒（缝不在=宿主未开通道）；不带 image 参数照常", async () => {
    const s = seam();
    const observe = makeTools(s, undefined);
    const ok = await observe.execute({});
    expect(ok.isError).toBeFalsy();
    const denied = await observe.execute({ image: true });
    expect(denied.isError).toBe(true);
    expect(denied.content).toContain("宿主未开视觉通道");
  });

  it("seam 开视觉：observe 照常无图；image:true → 元素表 + 附图（同一张全屏截图链），坐标基准更新", async () => {
    const s = seam();
    const store = fakeStore();
    const observe = makeTools(s, { store, modelAcceptsImages: () => true });
    const plain = await observe.execute({});
    expect(plain.isError).toBeFalsy();
    expect(plain.images).toBeUndefined();
    const withImage = await observe.execute({ image: true });
    expect(withImage.isError).toBeFalsy();
    expect(withImage.images).toHaveLength(1);
    expect(withImage.content).toContain("可操作元素如下"); // 表仍在
    expect(withImage.content).toContain("截图已附");
    expect(store.savedInputs).toHaveLength(1);
    expect(store.savedInputs[0]!.mediaType).toBe("image/png");
    // 截图 tmp 自清（omega99-212 同款纪律）
    const capCall = s.calls.find((c) => c.file === "screencapture");
    expect(capCall).toBeDefined();
    await expect(unlink(capCall!.args[1]!)).rejects.toThrow(); // 已被工具自清
  });

  it("image 参数 typed 校验：非 boolean 拒；与 offset 续读不同用拒", async () => {
    const s = seam();
    const observe = makeTools(s, { store: fakeStore(), modelAcceptsImages: () => true });
    const bad = await observe.execute({ image: "yes" });
    expect(bad.isError).toBe(true);
    expect(bad.content).toContain('"image" must be a boolean');
    await observe.execute({}); // 先造一次观察
    const mixed = await observe.execute({ image: true, offset: 1 });
    expect(mixed.isError).toBe(true);
    expect(mixed.content).toContain("offset");
  });

  it("schema：screen_observe 声明 image 参数（宿主门控语义写进描述）", () => {
    const s = seam();
    const observe = makeTools(s, undefined);
    const props = (observe.parameters.properties ?? {}) as Record<string, unknown>;
    expect(props["image"]).toBeDefined();
  });
});
