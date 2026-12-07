// @vitest-environment jsdom
// pet-file-command v1 —— PetApp 级「拖入→弹开」钉（Task 5）。宠物窗自消费
// pet-file-drop：mountPetFileIngest 挂在 PetApp 的 effect 里（本弧新增接线），
// drop 到达 → 分类 → invoke 读/导入 → onBatch → setInputOpen(true) + chips
// 入账。harness 仿 pet-root：stub __TAURI_INTERNALS__（invoke 按命令路由 +
// transformCallback 捕获各车道的 adapter），直挂 <PetApp /> 后对捕获的全部
// adapter 广播 drop 载荷——其余车道对畸形载荷各有 parse 守卫（readFrame 同族，
// 静默忽略），ingest adapter 是唯一消费者。
// 接缝取舍（报告有述）：PetApp 不接受依赖注入——omega99-291 钉①要求 PetApp
// 对 ../tauri-invoke.js 零 import，故 invoke/listen 的生产默认值封在
// pet-drop.ts 里；测试靠 internals 桩驱动真接线（模块 mock 免）。
import { describe, expect, it, vi, beforeAll, afterAll } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PetApp } from "../src/pet/PetApp.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Handler = (p: unknown) => void;
const handlers: Handler[] = [];
const invoke = vi.fn(async (cmd: string, _args: unknown): Promise<unknown> =>
  cmd === "import_dropped_file" ? "attachments/inbox/1-a"
  : undefined);

let container: HTMLElement;
let root: Root;

beforeAll(() => {
  (window as typeof window & {
    __TAURI_INTERNALS__?: { invoke?: unknown; transformCallback?: unknown };
  }).__TAURI_INTERNALS__ = {
    invoke,
    transformCallback: (cb: Handler): number => {
      handlers.push(cb);
      return handlers.length;
    },
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<PetApp />);
  });
});

afterAll(() => {
  act(() => {
    root.unmount();
  });
  document.body.innerHTML = "";
  delete (window as typeof window & {
    __TAURI_INTERNALS__?: { invoke?: unknown; transformCallback?: unknown };
  }).__TAURI_INTERNALS__;
});

describe("pet-file-command PetApp 接线（拖入→弹开）", () => {
  it("drop（图片+文档）→ 输入框弹开（textarea 在档）+ chip 行在场 + invoke 走对命令", async () => {
    // 挂载前无输入面（inputOpen=false 的 compact 形态）。
    expect(container.querySelector("textarea[data-bubble-input]")).toBeNull();
    const drop = {
      paths: [
        { path: "/tmp/a.png", name: "a.png", bytes: 10 },
        { path: "/tmp/a.csv", name: "a.csv", bytes: 10 },
      ],
    };
    await act(async () => {
      for (const h of [...handlers]) {
        try {
          h(drop);
        } catch {
          // 其余车道 adapter 的畸形载荷防御——各自守卫外的兜底，忽略。
        }
      }
    });
    // v1.2：全轨 import（零 read、零 base64）。
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/a.png" });
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/a.csv" });
    expect(invoke).not.toHaveBeenCalledWith("read_dropped_file", expect.anything());
    // 弹开：input 形态的 textarea 在档。
    await vi.waitFor(() => {
      expect(container.querySelector("textarea[data-bubble-input]")).not.toBeNull();
    });
    // chip 行：两轨名字都在场。
    await vi.waitFor(() => {
      const row = container.querySelector<HTMLElement>("[data-bubble-chips]");
      expect(row).not.toBeNull();
      expect(row?.textContent).toContain("a.png");
      expect(row?.textContent).toContain("a.csv");
    });
  });

  it("第二批 drop 在既有 chips 上累加（chipsRef 防 stale-state）", async () => {
    const before = container.querySelector<HTMLElement>("[data-bubble-chips]")?.textContent ?? "";
    expect(before).toContain("a.png"); // 前置：第一批在场
    const drop = { paths: [{ path: "/tmp/c.md", name: "c.md", bytes: 4 }] };
    await act(async () => {
      for (const h of [...handlers]) {
        try {
          h(drop);
        } catch {
          /* 同上 */
        }
      }
    });
    await vi.waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/c.md" });
      expect(container.querySelector<HTMLElement>("[data-bubble-chips]")?.textContent).toContain("c.md");
    });
    const after = container.querySelector<HTMLElement>("[data-bubble-chips]")?.textContent ?? "";
    expect(after).toContain("a.png"); // 旧批未丢
    expect(after).toContain("a.csv");
  });

  it("拖入超限图片（>20MiB）→ 输入框开着且内联回执可见（修复环 I-1：拒绝文案不再被 input 形态遮蔽）；v1.2 大文档零门直进", async () => {
    const drop = { paths: [{ path: "/tmp/big.png", name: "big.png", bytes: 21 * 1024 * 1024 }, { path: "/tmp/huge.bin", name: "huge.bin", bytes: 100 * 1024 * 1024 }] };
    await act(async () => {
      for (const h of [...handlers]) {
        try {
          h(drop);
        } catch {
          /* 同上 */
        }
      }
    });
    // 输入框仍开着（onBatch 总弹）。
    expect(container.querySelector("textarea[data-bubble-input]")).not.toBeNull();
    // 内联回执：超限文案在输入面可见（同一事实源 rejectionNoticeText）。
    await vi.waitFor(() => {
      const note = container.querySelector<HTMLElement>("[data-bubble-reject-note]");
      expect(note).not.toBeNull();
      expect(note?.textContent).toBe("这张图太大啦（直接看图有单张上限；当文件处理就不限）");
    });
    // 超限图片零 invoke（预检拒）；大文档零门直进（v1.2 用户令）。
    expect(invoke).not.toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/big.png" });
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/huge.bin" });
  });
});
