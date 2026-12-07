// packages/web/src/pet/pet-files.ts
// pet-file-command v1 —— 纯函数层：drop 文件分类（扩展名推 mediaType）、文档轨
// 文本锚行、迷你输入框 chip 归约。PURE TS：无 React/DOM/IPC——PetApp 与测试双消费。
export const PET_MAX_DROP_FILES = 9;

/** 图片扩展名 → mediaType（宠物窗从 Rust 只拿 path/name/bytes，无 MIME——由扩展名推）。 */
const IMAGE_MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function classifyDroppedFile(name: string): { kind: "image"; mediaType: string } | { kind: "document" } {
  const dot = name.lastIndexOf(".");
  if (dot < 0 || dot === name.length - 1) return { kind: "document" };
  const mediaType = IMAGE_MEDIA_TYPES[name.slice(dot + 1).toLowerCase()];
  return mediaType === undefined ? { kind: "document" } : { kind: "image", mediaType };
}

/** 文档轨锚行：每文件一行「〔拖入文件〕<relPath>」；路径消毒（剥换行）；空列表空串。 */
export function anchorLine(relPaths: readonly string[]): string {
  const lines = relPaths.map((p) => `〔拖入文件〕${p.replace(/[\r\n]+/g, "")}`);
  return lines.length === 0 ? "" : lines.join("\n");
}

export interface PetImageChip {
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
  readonly mediaType: string;
  /** v1.2：import_dropped_file 返回的工作区相对路径——图片不再读字节回
   *  宠物窗（零 base64 过 IPC/WS），提交只传路径，服务器从盘读铸图块。 */
  readonly relPath: string;
}
export interface PetFileChip {
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
  /** import_dropped_file 返回的工作区相对路径。 */
  readonly relPath: string;
}
export interface PetChipState {
  readonly images: readonly PetImageChip[];
  readonly files: readonly PetFileChip[];
}

/** 增批：部分接纳——装得下的进（保序），装不下的拒并计数（rejected=溢出数）。
 *  v1.1（真机反馈「要支持多文件」）：v1 的整批全或无让补拖/多拖体感全坏——
 *  超帽时一个不进、只弹一句帽文案，用户被迫先手清再拖。部分接纳后补拖
 *  自然溢出：能进的进，进不了的随行拒绝回执计数。
 *  v1.2：图片轨也走 relPath（零 base64），分轨判据从「有无 relPath」改为
 *  「有无 mediaType」——两类 chip 现在都有 relPath。 */
export function appendChips(
  state: PetChipState,
  batch: readonly (PetImageChip | PetFileChip)[],
  max: number = PET_MAX_DROP_FILES,
): { state: PetChipState; rejected: number } {
  const room = Math.max(0, max - state.images.length - state.files.length);
  const admitted = batch.slice(0, room);
  const images = [...state.images, ...admitted.filter((c): c is PetImageChip => "mediaType" in c)];
  const files = [...state.files, ...admitted.filter((c): c is PetFileChip => !("mediaType" in c))];
  return { state: { images, files }, rejected: batch.length - admitted.length };
}

export function removeChip(state: PetChipState, id: string): PetChipState {
  return {
    images: state.images.filter((c) => c.id !== id),
    files: state.files.filter((c) => c.id !== id),
  };
}

/** 拒绝回执文案（修复环 I-2：kind→文案的单一事实源——PetApp 说话泡与
 *  Bubble 内联回执（I-1）同源消费，表驱动钉在 pet-files.test.ts）。
 *  undefined = appendChips 超帽分支（无随行 rejected 可判）。budget 归并
 *  「一次最多带 5 个文件」档：批量体积超限的行动指向与数量超限同族（都
 *  是「这批带太多，少带点」），oversize 括号明言「单个」不可复用；且保持
 *  v1 现状行为，零文案漂移。 */
export function rejectionNoticeText(kind: "oversize" | "count" | "budget" | "failed" | undefined): string {
  switch (kind) {
    case "oversize":
      // v1.2：文档轨零大小门后 oversize 只来自图片（预检估计或服务器准入）。
      return "这张图太大啦（直接看图有单张上限；当文件处理就不限）";
    case "failed":
      return "没接住——再拖一次试试";
    default:
      return "一次最多带 9 个文件"; // count / budget / undefined（appendChips 溢出）
  }
}
