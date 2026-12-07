// pet-file-command v1 — pet-file-drop 的接收面（Task 7 后的单一消费者是
// 宠物窗，用户裁决①；主窗消费面已退役）。拖文件给小精灵 = 把任务交给
// agent：Rust 收到宠物窗的原生 DragDrop，把路径放进 30s TTL 白名单并广播
// pet-file-drop。本模块提供接收侧的纯层原语——载荷形状守卫（parseDropPayload）
// 与投递预检（droppedRejectionKind，镜像 attachments.ts 文件轨道的限额语义）
// ——以及挂上宠物窗的消费半边 mountPetFileIngest（分类 → 图片
// read_dropped_file 读回 base64 / 文档 import_dropped_file 复制进 inbox →
// chips 批回调）。任一步失败：静默跳过/拒绝随行（回执口径归 PetApp 说话泡）。
// PURE TS — no React, no CSS import: 宠物窗入口（pet/main.tsx 经 PetApp）把
// 本模块拉进 chunk，保持轻（type-only imports of pet-files）。
import { tauriInvokeCommand, tauriListenEvent } from "./tauri-invoke.js";
import { MAX_FILE_BUDGET_BYTES, base64LengthOf } from "./attachments.js";
import { classifyDroppedFile } from "./pet/pet-files.js";
import type { PetFileChip, PetImageChip } from "./pet/pet-files.js";

/** 与 Rust 端 PET_FILE_DROP_EVENT 同名（有测试钉住）。 */
export const WUDAO_PET_DROP_EVENT = "pet-file-drop";

/** 单文件门 20MiB——镜像 Rust 端 MAX_DROP_FILE_BYTES（严格大于，恰等不拒）。
 *  在 invoke 前预检，省掉注定失败的 IPC 往返。 */
export const MAX_DROP_FILE_BYTES = 20 * 1024 * 1024;

/** Rust 广播的一条拖入文件（path 绝对路径 + 显示名 + 字节数元数据——JS
 *  自己 stat 不了盘，bytes 由 Rust 端 fs::metadata 填好）。 */
export interface DroppedFileWire {
  readonly path: string;
  readonly name: string;
  readonly bytes: number;
}

/** 事件载荷形状守卫：{paths:[{path,name,bytes},…]}。非对象 / 无 paths /
 *  非数组 / 空数组 → null（事件被忽略）；坏条目只跳过自身，好条目照常
 *  通过——一个畸形条目不该毁掉整批拖入。 */
export function parseDropPayload(p: unknown): readonly DroppedFileWire[] | null {
  if (typeof p !== "object" || p === null) return null;
  const raw = (p as { paths?: unknown }).paths;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: DroppedFileWire[] = [];
  for (const e of raw) {
    if (typeof e !== "object" || e === null) continue;
    const { path, name, bytes } = e as { path?: unknown; name?: unknown; bytes?: unknown };
    if (typeof path !== "string" || typeof name !== "string" || typeof bytes !== "number") continue;
    out.push({ path, name, bytes });
  }
  return out.length > 0 ? out : null;
}

/** 投递准入的拒绝种类：图片超限 / 数量超限 / 批量 base64 预算超限。 */
export type DroppedRejectionKind = "oversize" | "count" | "budget";

/** 客户端预检（v1.2 分轨）：文档轨**零门**（复制+路径锚不进上下文——用户令
 *  11-30「不应该有大小和格式限制」）；图片轨保留 oversize/budget 估计（要
 *  直接看图就必须把字节送进模型，20MiB 单张/批量 base64 预算是服务器
 *  AttachmentStore 的同一口径——预检只是省一次注定失败的提交，服务器才是
 *  权威）。数量门不在预检（appendChips 部分接纳是唯一数量权威）。返回
 *  null = 可入列；纯函数，通知面归调用方。 */
export function droppedRejectionKind(
  cls: { kind: "image"; bytes: number } | { kind: "document" },
  imageBytesSoFar: number,
): DroppedRejectionKind | null {
  if (cls.kind === "document") return null;
  if (cls.bytes > MAX_DROP_FILE_BYTES) return "oversize";
  if (base64LengthOf(imageBytesSoFar) + base64LengthOf(cls.bytes) > MAX_FILE_BUDGET_BYTES) return "budget";
  return null;
}

// --- pet-file-command v1 —— 宠物窗自消费半边（Task 5） ------------------------
// 拖文件给小精灵：drop 事件直达宠物窗自己——分类（扩展名推 mediaType，纯层
// pet-files.ts）→ 全部 import_dropped_file 复制进 inbox（v1.2：图片也走复
// 制+路径——零 base64 过 IPC/WS，字节由服务器从盘读）→ chips 批回调
// （PetApp 接 inputOpen + chip 行）。拒绝随行四分：oversize/budget（图片
// 预检估计——文档轨零门）+ failed（导入落空——TTL 过期、桥降级回 null）。
// 主窗消费面已由 Task 7 退役（裁决①），本函数是 pet-file-drop 的唯一消费
// 线。接缝纪律（omega99-291 钉①：PetApp 对本文件上游 ../tauri-invoke.js
// 零 import）——invoke/listen 的生产默认值封在这里，PetApp 只传 onBatch。

/** mount 依赖：invoke/listen 可注入（测试假件），缺省走 tauri-invoke。 */
export interface PetFileIngestDeps {
  readonly invoke?: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  readonly listen?: (event: string, handler: (payload: unknown) => void) => Promise<(() => void) | null> | null;
  /** 一批处理落定后的回调：幸存 chips + 拒绝清单（PetApp 弹输入框 + 说话泡）。 */
  readonly onBatch: (
    chips: readonly (PetImageChip | PetFileChip)[],
    rejected: readonly { kind: DroppedRejectionKind | "failed"; name: string }[],
  ) => void;
}

/** 挂上宠物窗：listen pet-file-drop → 解析 → 逐文件分类+分轨预检（v1.2：
 *  文档零门；图片对**已收图片**的累计字节估预算——文档不再计入图片预算，
 *  大文档不再误拒后续图片）→ 全部 import_dropped_file 复制进 inbox（图片
 *  也不再读字节回窗——零 base64 过 IPC）→ onBatch 一批。回值非字符串
 *  （桥降级 null/拒绝）按 failed 拒。浏览器（listen → null）静默无跨窗。
 *  返回 unmount（unlisten；晚到的 listen 落定也被收回）。 */
export function mountPetFileIngest(deps: PetFileIngestDeps): () => void {
  const invoke =
    deps.invoke ??
    ((cmd: string, args: Record<string, unknown>) => tauriInvokeCommand(cmd, args));
  const listen = deps.listen ?? ((e: string, h: (payload: unknown) => void) => tauriListenEvent(e, h));
  let stop: (() => void) | null = null;
  let dead = false;
  void Promise.resolve(
    listen(WUDAO_PET_DROP_EVENT, (payload) => {
      const files = parseDropPayload(payload);
      if (files === null) return;
      void (async () => {
        const chips: (PetImageChip | PetFileChip)[] = [];
        const rejected: { kind: DroppedRejectionKind | "failed"; name: string }[] = [];
        let seq = 0;
        for (const fw of files) {
          const cls = classifyDroppedFile(fw.name);
          const imageBytesSoFar = chips.reduce((sum, c) => sum + ("mediaType" in c ? c.bytes : 0), 0);
          const kind = droppedRejectionKind(cls.kind === "image" ? { kind: "image", bytes: fw.bytes } : { kind: "document" }, imageBytesSoFar);
          if (kind !== null) {
            rejected.push({ kind, name: fw.name });
            continue;
          }
          try {
            const relPath = await invoke("import_dropped_file", { path: fw.path });
            if (typeof relPath !== "string") throw new Error(`import_dropped_file refused ${fw.path}`);
            chips.push(cls.kind === "image"
              ? { id: `drop-${Date.now()}-${seq++}`, name: fw.name, bytes: fw.bytes, mediaType: cls.mediaType, relPath }
              : { id: `drop-${Date.now()}-${seq++}`, name: fw.name, bytes: fw.bytes, relPath });
          } catch {
            rejected.push({ kind: "failed", name: fw.name });
          }
        }
        deps.onBatch(chips, rejected);
      })();
    }),
  )
    .then((off) => {
      if (dead) off?.();
      else stop = off ?? null;
    })
    .catch(() => {});
  return () => {
    dead = true;
    stop?.();
  };
}
