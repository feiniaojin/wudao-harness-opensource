// @vitest-environment jsdom
// pet-file-drop 接收面测试——pet-file-command v1 之后的单一叙事：宠物窗自
// 消费（主窗消费面已随 Task 7 退役，用户裁决①：pet-file-drop 唯一消费者是
// 小精灵）。纯层原语：parseDropPayload（事件载荷形状守卫）+
// droppedRejectionKind（投递预检：单文件/数量/批量 base64 预算——镜像
// attachments.ts 轨道语义）+ WUDAO_PET_DROP_EVENT（与 Rust 端
// PET_FILE_DROP_EVENT 同名，测试钉住）；消费半边 mountPetFileIngest：分类
// → 图片 read_dropped_file 读回 base64 / 文档 import_dropped_file 复制进
// inbox → chips 批回调（PetApp 弹输入框 + 说话泡）。传输全可注入；生产
// 接线走 tauri-invoke（command invoke + 事件 listen）。
import { describe, expect, it, vi } from "vitest";
import {
  WUDAO_PET_DROP_EVENT,
  MAX_DROP_FILE_BYTES,
  parseDropPayload,
  droppedRejectionKind,
  mountPetFileIngest,
} from "../src/pet-drop.js";
import type { PetFileChip, PetImageChip } from "../src/pet/pet-files.js";
import { MAX_FILE_BUDGET_BYTES, base64LengthOf } from "../src/attachments.js";

const MIB = 1024 * 1024;
const f = (path: string, bytes = 10): { path: string; name: string; bytes: number } => ({
  path,
  name: path.split("/").pop() ?? path,
  bytes,
});

// ---- parseDropPayload -------------------------------------------------------

describe("ω99-104 parseDropPayload（事件载荷形状守卫）", () => {
  it("合法载荷 → 按序原样返回", () => {
    expect(parseDropPayload({ paths: [f("/tmp/a.txt", 3), f("/tmp/b.md", 4)] })).toEqual([
      { path: "/tmp/a.txt", name: "a.txt", bytes: 3 },
      { path: "/tmp/b.md", name: "b.md", bytes: 4 },
    ]);
  });

  it("非对象 / 无 paths / paths 非数组 / 空数组 → null（事件被忽略）", () => {
    expect(parseDropPayload(null)).toBeNull();
    expect(parseDropPayload(undefined)).toBeNull();
    expect(parseDropPayload("paths")).toBeNull();
    expect(parseDropPayload({})).toBeNull();
    expect(parseDropPayload({ paths: {} })).toBeNull();
    expect(parseDropPayload({ paths: "x" })).toBeNull();
    expect(parseDropPayload({ paths: [] })).toBeNull();
  });

  it("坏条目只跳过自身，好条目照常通过", () => {
    expect(
      parseDropPayload({
        paths: [
          f("/ok.txt", 1),
          { path: 1, name: "x", bytes: 2 }, // path 非字符串
          { path: "/y", name: null, bytes: 2 }, // name 非字符串
          { path: "/z", name: "z", bytes: "2" }, // bytes 非数字
          null, // 非对象条目
        ],
      }),
    ).toEqual([{ path: "/ok.txt", name: "ok.txt", bytes: 1 }]);
  });
});

// ---- admission --------------------------------------------------------------

describe("droppedRejectionKind（v1.2 分轨预检：文档零门；图片单张/预算）", () => {
  it("文档轨零大小门：任意大（含超 20MiB）→ null（用户令 11-30 不限大小）", () => {
    expect(droppedRejectionKind({ kind: "document" }, 0)).toBeNull();
  });

  it("图片单张超 20MiB → oversize（恰 20MiB 不拒——严格大于；服务器准入同口径）", () => {
    expect(droppedRejectionKind({ kind: "image", bytes: MAX_DROP_FILE_BYTES }, 0)).toBeNull();
    expect(droppedRejectionKind({ kind: "image", bytes: MAX_DROP_FILE_BYTES + 1 }, 0)).toBe("oversize");
  });

  it("图片批量 base64 预算 → budget（只计已收**图片**字节——大文档不再误拒后续图片）", () => {
    // 20MiB 的 base64 ≈ 27.96MiB：第 1 个过，第 2 个把累计推过 50MiB
    const a = 20 * MIB;
    expect(droppedRejectionKind({ kind: "image", bytes: a }, 0)).toBeNull();
    expect(droppedRejectionKind({ kind: "image", bytes: a }, a)).toBe("budget");
    expect(base64LengthOf(a) * 2).toBeGreaterThan(MAX_FILE_BUDGET_BYTES); // 前提成立
    // 回归钉（v1.1 实测缺陷）：大文档的字节**不进**图片预算——预检的
    // imageBytesSoFar 只累计图片轨；文档污染预算误拒图片的旧病不再。
    expect(droppedRejectionKind({ kind: "image", bytes: 1024 }, 0)).toBeNull();
  });
});

// ---- wire contract ----------------------------------------------------------

describe("ω99-104 事件名常量", () => {
  it("WUDAO_PET_DROP_EVENT = Rust 端 PET_FILE_DROP_EVENT", () => {
    expect(WUDAO_PET_DROP_EVENT).toBe("pet-file-drop");
  });
});

// ---- pet-file-command v1: mountPetFileIngest（宠物窗自消费半边） -------------
// drop 事件直达宠物窗自己——分类（扩展名推 mediaType）→ 图片 read_dropped_file
// 读回 base64 / 文档 import_dropped_file 复制进 inbox → chips 批回调，拒绝随行
// （说话泡口径的数据源）。拒绝种类四分：oversize/count/budget（预检）+ failed
// （读/导入落空——「没接住，重新拖一次」与 oversize 分开）。

describe("pet-file-command mountPetFileIngest（drop→分类→全部 import 复制→chips 批回调）", () => {
  type IngestChip = PetImageChip | PetFileChip;
  type IngestRejected = { kind: "oversize" | "count" | "budget" | "failed"; name: string };

  const mount = (invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>) => {
    const events: Array<(p: unknown) => void> = [];
    const got = { chips: undefined as readonly IngestChip[] | undefined, rejected: undefined as readonly IngestRejected[] | undefined };
    const un = mountPetFileIngest({
      invoke,
      listen: async (_e, h) => {
        events.push(h);
        return () => {};
      },
      onBatch: (chips, rejected) => {
        got.chips = chips;
        got.rejected = rejected;
      },
    });
    return { events, got, un };
  };

  it("v1.2 全轨 import：图片/文档都只 import_dropped_file（零 read、零 base64）；图片超 20MiB 预检拒", async () => {
    const invoke = vi.fn(async (cmd: string) =>
      cmd === "import_dropped_file" ? "attachments/inbox/1-x"
      : Promise.reject(new Error(`unexpected cmd ${cmd}`)));
    const { events, got, un } = mount(invoke);
    events[0]!({ paths: [f("/tmp/a.png"), f("/tmp/a.csv"), f("/tmp/big.png", 21 * MIB)] });
    await vi.waitFor(() => expect(got.chips).toHaveLength(2));
    expect(got.chips![0]).toMatchObject({ name: "a.png", bytes: 10, mediaType: "image/png", relPath: "attachments/inbox/1-x" });
    expect(got.chips![1]).toMatchObject({ name: "a.csv", bytes: 10, relPath: "attachments/inbox/1-x" });
    expect("mediaType" in got.chips![1]!).toBe(false); // 文档 chip 无 mediaType（判轨键）
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/a.png" });
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/a.csv" });
    expect(invoke).toHaveBeenCalledTimes(2); // read_dropped_file 全链退役
    expect(got.rejected).toEqual([{ kind: "oversize", name: "big.png" }]);
    un();
  });

  it("v1.2 大文档零门：100MiB 的 .bin 直接 import（用户令「不应该有大小限制」）", async () => {
    const invoke = vi.fn(async () => "attachments/inbox/1-huge.bin");
    const { events, got, un } = mount(invoke);
    events[0]!({ paths: [f("/tmp/huge.bin", 100 * MIB)] });
    await vi.waitFor(() => expect(got.chips).toHaveLength(1));
    expect(invoke).toHaveBeenCalledWith("import_dropped_file", { path: "/tmp/huge.bin" });
    expect(got.rejected).toEqual([]);
    un();
  });

  it("invoke 抛出/回非字符串 → rejected kind=failed（「没接住」口径与 oversize 分开）", async () => {
    const invoke = vi.fn(async () => null); // import → null（桥降级/拒绝同形）
    const { events, got, un } = mount(invoke);
    events[0]!({ paths: [f("/x.png"), f("/y.csv")] });
    await vi.waitFor(() => expect(got.rejected).toHaveLength(2));
    expect(got.chips).toHaveLength(0);
    expect(got.rejected).toEqual([{ kind: "failed", name: "x.png" }, { kind: "failed", name: "y.csv" }]);
    un();
  });

  it("坏载荷 → 事件被忽略（onBatch 零触）", async () => {
    const invoke = vi.fn(async () => "QUJD");
    const { events, got, un } = mount(invoke);
    events[0]!("garbage");
    events[0]!(null);
    events[0]!({ paths: [] });
    await new Promise((r) => setTimeout(r, 0));
    expect(got.chips).toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
    un();
  });

  it("unmount → unlisten；晚到的 listen 落定也被收回", async () => {
    const unlisten = vi.fn();
    const un = mountPetFileIngest({
      invoke: vi.fn(async () => "QUJD"),
      listen: async () => unlisten,
      onBatch: vi.fn(),
    });
    un();
    await new Promise((r) => setTimeout(r, 0));
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
