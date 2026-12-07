# 拖文件给小精灵（pet-file-command v1）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 拖文件到小精灵 → 迷你聊天面弹开、文件挂 chip → 用户打一句命令 → 小精灵车道自己处理（图片随消息给模型看，文档走工作区路径锚）。

**Architecture:** 复用 ω99-104 的 Rust 拖放白名单与广播（`pet-file-drop`），消费者从主窗迁到宠物窗。图片轨：drop 时 `read_dropped_file` 取 base64 → chip → 发送事件带 base64 → 主窗 relay 先 `attachmentSave` 铸 ref 再 `petSubmit(text, images)`（协议镜像主车道 submit 的 images 语义——wire 上只有 ref，base64 只过 attachmentSave）。文档轨：新 Rust 命令 `import_dropped_file` 把文件**复制**进 `<workspace>/.wudao/attachments/inbox/` → chip 带相对路径 → 发送文本尾拼锚行，小精灵用全套工具操作。主窗 ω99-119 的消费退役。

**Tech Stack:** TypeScript/ESM strict（web/server 包，vitest，jsdom）+ Tauri 2 Rust（main.rs，`#[cfg(test)]` 范式）。

**Spec:** `docs/specs/2026-11-29-pet-file-command-design.md`（权威；两裁决：①主窗不消费 pet-file-drop ②协议只扩 images、文档走文本锚）。

## Global Constraints

- 措辞红线：模型面不出现机制词（锚行格式固定「〔拖入文件〕<relPath>」）。
- 复制不移动：原文件永不被宠物进程改动；名字消毒防路径穿越（剥分隔符/`..`，只前缀时间戳，不改写扩展名）。
- 上限：单文件 20MiB（Rust `MAX_DROP_FILE_BYTES` 现状）；单次拖入 ≤5 个（新常数 `PET_MAX_DROP_FILES = 5`）；图片 9 张/累计 20MiB base64 由 AttachmentStore fail-closed 准入（服务器侧）。
- inbox 不自动清理（never-delete 红线）。
- 协议向后兼容：`petSubmit.images` 可选，旧客户端不带 = 照旧 text-only。
- wire 纪律：ImageBlockWire 只带 ref（`{kind:"image",ref:{attachmentId,mediaType,byteLength}}`）；base64 只出现在 attachmentSave 输入/attachmentGet 回执与 Tauri 本地事件里。
- 测试跑法：web/server 包内 `npx vitest run tests/<file>`；Rust 在 `apps/desktop/src-tauri` 下 `cargo test sanitize_drop_name import` （按测试名过滤）。门环境坑：跑任何全量门用 `FORCE_COLOR=0 COLUMNS=120`。
- 提交用**限路径**形式 `git commit -q -F - -- <paths>`（并发会话共享索引）。

## File Structure（改动地图）

```
packages/web/src/pet/pet-files.ts          [新] 纯函数层：分类/锚行/chip 归约
packages/web/tests/pet-files.test.ts       [新] 表驱动测试
packages/web/src/protocol-core.ts          [改] petSubmit op 加 images
packages/web/src/protocol-wire.ts          [改] petSubmit wire 往返
packages/web/src/protocol.ts               [改] client.petSubmit(text, images?)
packages/web/tests/protocol-wire.test.ts   [改] petSubmit.images 往返 + 兼容钉
packages/server/src/index.ts               [改] petSubmit case 解析 images
packages/server/tests/omega99-235-pet-ops.test.ts [改] +images 校验例
apps/desktop/src-tauri/src/main.rs         [改] import_dropped_file + sanitize + tests
apps/desktop/src-tauri/capabilities/pet.json [改] allow-import-dropped-file
packages/web/src/pet/pet-drop.ts           [改] 退役主窗 mount；新增 mountPetFileIngest（PURE 常量保留）
packages/web/src/pet/pet-frame.ts          [改] readPetAskPayload（事件载荷解析）
packages/web/src/pet/Bubble.tsx            [改] chip 行 + send 组装
packages/web/src/pet/PetApp.tsx            [改] chips 状态 + ingest 挂载 + 拒绝气泡
packages/web/tests/pet-bubble.test.tsx     [改] chip 行/组装例
packages/web/src/pet/relay.ts              [改] ask 监听读 images → attachmentSave → petSubmit
packages/web/tests/m85-final-relay.test.ts [改] images 路例
packages/web/src/main.tsx                  [改] 退役 mountPetDropFiles
packages/web/src/components/App.tsx        [改] 退役 setPetDropStageSink 块
packages/web/src/components/app-panels.tsx [改] 同上
packages/web/src/components/app-consts.tsx [改] 同上
packages/web/tests/pet-drop.test.ts        [改] 迁移断言
packages/web/tests/omega99-119-pet-drop-stage.test.ts [删] 主窗 staging 语义退役
```

---

### Task 1: 纯函数层 pet-files.ts

**Files:**
- Create: `packages/web/src/pet/pet-files.ts`
- Test: `packages/web/tests/pet-files.test.ts`

**Interfaces:**
- Produces（后续任务消费）:
  - `PET_MAX_DROP_FILES = 5`
  - `classifyDroppedFile(name: string): { kind: "image"; mediaType: string } | { kind: "document" }`
  - `anchorLine(relPaths: readonly string[]): string`
  - `PetImageChip = { id: string; name: string; bytes: number; mediaType: string; data: string }`（data=base64）
  - `PetFileChip = { id: string; name: string; bytes: number; relPath: string }`
  - `PetChipState = { images: readonly PetImageChip[]; files: readonly PetFileChip[] }`
  - `appendChips(state, batch: readonly (PetImageChip | PetFileChip)[], max = PET_MAX_DROP_FILES): { state: PetChipState; rejected: number }`（总数帽 images+files；超出整批拒收计数）
  - `removeChip(state, id: string): PetChipState`

- [ ] **Step 1: 写失败测试**

```ts
// packages/web/tests/pet-files.test.ts
// pet-file-command v1 —— 纯函数层验收：分类（扩展名表）/锚行/chip 归约（帽/删）。
import { describe, it, expect } from "vitest";
import { PET_MAX_DROP_FILES, classifyDroppedFile, anchorLine, appendChips, removeChip, type PetChipState } from "../src/pet/pet-files.js";

describe("classifyDroppedFile（扩展名推 mediaType——宠物窗拿不到 MIME）", () => {
  it("图片四扩展名映射；大小写不敏感；无扩展名/表外=document", () => {
    expect(classifyDroppedFile("a.PNG")).toEqual({ kind: "image", mediaType: "image/png" });
    expect(classifyDroppedFile("b.jpg")).toEqual({ kind: "image", mediaType: "image/jpeg" });
    expect(classifyDroppedFile("c.jpeg")).toEqual({ kind: "image", mediaType: "image/jpeg" });
    expect(classifyDroppedFile("d.webp")).toEqual({ kind: "image", mediaType: "image/webp" });
    expect(classifyDroppedFile("e.gif")).toEqual({ kind: "image", mediaType: "image/gif" });
    expect(classifyDroppedFile("report.csv")).toEqual({ kind: "document" });
    expect(classifyDroppedFile("noext")).toEqual({ kind: "document" });
    expect(classifyDroppedFile("")).toEqual({ kind: "document" });
  });
});

describe("anchorLine（文档轨文本锚——附在用户文本尾部）", () => {
  it("每文件一行；路径内换行被剥（消毒）；空列表=空串", () => {
    expect(anchorLine(["attachments/inbox/1-a.csv"])).toBe("〔拖入文件〕attachments/inbox/1-a.csv");
    expect(anchorLine(["attachments/inbox/1-a.csv", "attachments/inbox/2-b.md"]))
      .toBe("〔拖入文件〕attachments/inbox/1-a.csv\n〔拖入文件〕attachments/inbox/2-b.md");
    expect(anchorLine(["bad\npath"])).toBe("〔拖入文件〕badpath");
    expect(anchorLine([])).toBe("");
  });
});

describe("appendChips / removeChip（chip 归约——总数帽）", () => {
  const img = (id: string): { id: string; name: string; bytes: number; mediaType: string; data: string } => ({ id, name: `${id}.png`, bytes: 10, mediaType: "image/png", data: "AAAA" });
  const doc = (id: string): { id: string; name: string; bytes: number; relPath: string } => ({ id, name: `${id}.csv`, bytes: 20, relPath: `attachments/inbox/${id}.csv` });
  it("增批入列；总数帽整批拒收计 rejected；混合批全或无", () => {
    const s0: PetChipState = { images: [], files: [] };
    const r1 = appendChips(s0, [img("i1"), doc("d1")]);
    expect(r1.rejected).toBe(0);
    expect(r1.state.images.map((c) => c.id)).toEqual(["i1"]);
    expect(r1.state.files.map((c) => c.id)).toEqual(["d1"]);
    // 帽=5：已有 2，再投 4 → 整批拒（rejected 4，state 不变）。
    const r2 = appendChips(r1.state, [img("a"), img("b"), doc("c"), img("e")]);
    expect(r2.rejected).toBe(4);
    expect(r2.state).toEqual(r1.state);
    // 恰满：已有 2，再投 3 → 过。
    const r3 = appendChips(r1.state, [img("a"), img("b"), doc("c")]);
    expect(r3.rejected).toBe(0);
    expect(r3.state.images.length + r3.state.files.length).toBe(PET_MAX_DROP_FILES);
  });
  it("removeChip 按 id 删（图片/文件两侧都查）", () => {
    const s = appendChips({ images: [], files: [] }, [img("i1"), doc("d1")]).state;
    const after = removeChip(s, "i1");
    expect(after.images).toHaveLength(0);
    expect(after.files.map((c) => c.id)).toEqual(["d1"]);
    expect(removeChip(after, "nope")).toEqual(after);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/pet-files.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 最小实现**

```ts
// packages/web/src/pet/pet-files.ts
// pet-file-command v1 —— 纯函数层：drop 文件分类（扩展名推 mediaType）、文档轨
// 文本锚行、迷你输入框 chip 归约。PURE TS：无 React/DOM/IPC——PetApp 与测试双消费。
export const PET_MAX_DROP_FILES = 5;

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
  /** drop 时 read_dropped_file 读回的 base64（提交时随事件给 relay 铸 ref）。 */
  readonly data: string;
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

/** 增批：总数帽（images+files ≤ max）整批全或无——超帽 rejected=batch 长度。 */
export function appendChips(
  state: PetChipState,
  batch: readonly (PetImageChip | PetFileChip)[],
  max: number = PET_MAX_DROP_FILES,
): { state: PetChipState; rejected: number } {
  const cur = state.images.length + state.files.length;
  if (cur + batch.length > max) return { state, rejected: batch.length };
  const images = [...state.images, ...batch.filter((c): c is PetImageChip => "mediaType" in c)];
  const files = [...state.files, ...batch.filter((c): c is PetFileChip => "relPath" in c)];
  return { state: { images, files }, rejected: 0 };
}

export function removeChip(state: PetChipState, id: string): PetChipState {
  return {
    images: state.images.filter((c) => c.id !== id),
    files: state.files.filter((c) => c.id !== id),
  };
}
```

- [ ] **Step 4: 跑测试确认过**

Run: `cd packages/web && npx vitest run tests/pet-files.test.ts`
Expected: PASS 全绿

- [ ] **Step 5: 提交**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && git add packages/web/src/pet/pet-files.ts packages/web/tests/pet-files.test.ts && git commit -q -F - -- packages/web/src/pet/pet-files.ts packages/web/tests/pet-files.test.ts <<'MSG'
feat(web): pet-file-command 纯函数层——分类/锚行/chip 归约（表驱动测试）
MSG
```

---

### Task 2: 协议扩展 petSubmit.images（web 侧）

**Files:**
- Modify: `packages/web/src/protocol-core.ts:452`（op 定义）
- Modify: `packages/web/src/protocol-wire.ts:683`（case "petSubmit"）
- Modify: `packages/web/src/protocol.ts:600-602`（client 方法）
- Test: `packages/web/tests/protocol-wire.test.ts`（找现有 petSubmit 往返例处追加）

**Interfaces:**
- Consumes: `ImageBlockWire`（protocol-wire.ts:61，`{kind:"image",ref:{attachmentId,mediaType,byteLength}}`——已存在）
- Produces: `WudaoClient.petSubmit(text: string, images?: readonly ImageBlockWire[]): Promise<SubmitOutcome>`；op 形状 `{ op: "petSubmit"; text: string; images?: readonly ImageBlockWire[] }`

- [ ] **Step 1: 写失败测试**（在 protocol-wire.test.ts 现有 petSubmit describe 内追加；若无则新建 describe）

```ts
it("petSubmit.images 往返：带 ref 块逐字节保留；不带 images 字段照旧（向后兼容钉）", () => {
  const blocks = [{ kind: "image" as const, ref: { kind: "image" as const, attachmentId: "sha256:" + "a".repeat(64), mediaType: "image/png", byteLength: 3 } }];
  const withImg = serializeClientOp({ op: "petSubmit", text: "看看这张", images: blocks });
  const back = parseClientOp(withImg);
  expect(back).toEqual({ op: "petSubmit", text: "看看这张", images: blocks });
  const legacy = parseClientOp(serializeClientOp({ op: "petSubmit", text: "老客户端" }));
  expect(legacy).toEqual({ op: "petSubmit", text: "老客户端" });
  expect("images" in (legacy as { images?: unknown })).toBe(false);
});
```

（按该测试文件实际的序列化/解析函数名替换 `serializeClientOp`/`parseClientOp`——先 grep 现有 submit images 例照抄其调用形。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/protocol-wire.test.ts -t petSubmit`
Expected: FAIL（images 字段被丢/类型不认）

- [ ] **Step 3: 最小实现**（三处各一行级改动）

protocol-core.ts:452：
```ts
  | { op: "petSubmit"; text: string; images?: readonly ImageBlockWire[] }
```
（行上方注释补一句：`pet-file-command v1：镜像 submit 的 images 语义（ref-only；base64 只过 attachmentSave）。`）

protocol-wire.ts case "petSubmit"：照抄同文件 case "submit" 对 images 的处理（透传 + 形状守卫同款；无则纯透传 `images: o.images`）。

protocol.ts:600：
```ts
  petSubmit(text: string, images?: readonly ImageBlockWire[]): Promise<SubmitOutcome> {
    return this.sendOp<SubmitOutcome>({ op: "petSubmit", text, ...(images !== undefined && images.length > 0 ? { images } : {}) });
  }
```

- [ ] **Step 4: 跑测试确认过 + 全文件回归**

Run: `cd packages/web && npx vitest run tests/protocol-wire.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/web/src/protocol-core.ts packages/web/src/protocol-wire.ts packages/web/src/protocol.ts packages/web/tests/protocol-wire.test.ts && git commit -q -F - -- packages/web/src/protocol-core.ts packages/web/src/protocol-wire.ts packages/web/src/protocol.ts packages/web/tests/protocol-wire.test.ts <<'MSG'
feat(web): petSubmit 协议加可选 images（ref-only，镜像 submit 语义）+ 兼容钉
MSG
```

---

### Task 3: server petSubmit images 校验

**Files:**
- Modify: `packages/server/src/index.ts:626-650`（case "petSubmit"）
- Test: `packages/server/tests/omega99-235-pet-ops.test.ts`（现有 petSubmit 用例处追加）

**Interfaces:**
- Consumes: `isImageBlockShape`（server 现有校验器，submit case 在用——grep 定位导入）
- Produces: petSubmit 透传 `images` 给 pet driver 的 submit（与主车道 submit 同一透传形状）

- [ ] **Step 1: 写失败测试**（omega99-235-pet-ops.test.ts 现有形状照抄——该文件已有 petSubmit 的 happy/slash 拒例）

```ts
it("petSubmit.images：合法 ref 块透传 petDriver.submit；非数组/坏形状拒（镜像 submit）", async () => {
  const blocks = [{ kind: "image", ref: { kind: "image", attachmentId: "sha256:" + "a".repeat(64), mediaType: "image/png", byteLength: 3 } }];
  await client.op({ op: "petSubmit", text: "看图", images: blocks });
  expect(petDriver.submitCalls.at(-1)?.images).toEqual(blocks);
  const r1 = await client.op({ op: "petSubmit", text: "x", images: "nope" as never });
  expect(r1.error).toContain("petSubmit images must be an array");
  const r2 = await client.op({ op: "petSubmit", text: "x", images: [{ kind: "image" }] as never });
  expect(r2.error).toContain("petSubmit images entries must be");
});
```

（按该文件实际的 client/driver harness 名替换——先读现有用例的 submit 断言形。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/server && npx vitest run tests/omega99-235-pet-ops.test.ts -t images`
Expected: FAIL

- [ ] **Step 3: 最小实现**（index.ts petSubmit case，slash 拒之后、petDriver.submit 之前插入——镜像 submit case 488-507 的形状逐字）

```ts
          // pet-file-command v1：镜像 submit 的 images 字段（ref-only；形状校验
          // 同款，AttachmentStore 的 fail-closed 准入在 driver 侧不变）。
          let images: readonly unknown[] | undefined;
          if (o.images !== undefined) {
            if (!Array.isArray(o.images)) {
              reply(undefined, "petSubmit images must be an array when present");
              return;
            }
            for (const img of o.images) {
              if (!isImageBlockShape(img)) {
                reply(undefined, "petSubmit images entries must be {kind:'image', ref:{attachmentId, mediaType, byteLength}}");
                return;
              }
            }
            images = o.images;
          }
```
并把 `images` 并入 petDriver 的 submit 调用参数（照主车道 submit 的传法）。

- [ ] **Step 4: 跑测试确认过 + 全文件回归**

Run: `cd packages/server && npx vitest run tests/omega99-235-pet-ops.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/server/src/index.ts packages/server/tests/omega99-235-pet-ops.test.ts && git commit -q -F - -- packages/server/src/index.ts packages/server/tests/omega99-235-pet-ops.test.ts <<'MSG'
feat(server): petSubmit 解析可选 images（镜像 submit 校验，透传 pet driver）
MSG
```

---

### Task 4: Rust import_dropped_file

**Files:**
- Modify: `apps/desktop/src-tauri/src/main.rs`（read_dropped_file 旁，~1671 附近；invoke_handler 列表 ~327）
- Modify: `apps/desktop/src-tauri/capabilities/pet.json`（permissions 数组加一行）

**Interfaces:**
- Consumes: `admit_drop(&mut list, &path, now_ms())`、`DropAllowlist` state、`MAX_DROP_FILE_BYTES`、`workspace_dir()`（main.rs 已有）
- Produces: tauri 命令 `import_dropped_file(path: String, app: AppHandle) -> Result<String, String>`——Ok(工作区相对路径，正斜杠)；纯函数 `sanitize_drop_name(name: &str, now_ms: u64) -> String`

- [ ] **Step 1: 写失败测试**（main.rs 尾部 tests 模块追加；若 `#[cfg(test)] mod tests` 已存在则并入）

```rust
#[cfg(test)]
mod import_dropped_tests {
    use super::sanitize_drop_name;

    #[test]
    fn sanitize_strips_separators_and_prefixes_ts() {
        // 路径穿越/分隔符剥除；扩展名保留；时间戳前缀防覆盖。
        assert_eq!(sanitize_drop_name("../evil.sh", 1000), "1000-evil.sh");
        assert_eq!(sanitize_drop_name("a/b/c.txt", 1000), "1000-abc.txt");
        assert_eq!(sanitize_drop_name("weird\\name.md", 1000), "1000-weirdname.md");
    }

    #[test]
    fn sanitize_empty_fallback_and_length_cap() {
        assert_eq!(sanitize_drop_name("", 1000), "1000-dropped");
        assert_eq!(sanitize_drop_name("   ", 1000), "1000-dropped");
        let long = "x".repeat(200);
        let out = sanitize_drop_name(&long, 1000);
        assert_eq!(out.chars().count(), 80); // 前缀+截断合计 ≤80
        assert!(out.starts_with("1000-"));
    }

    #[test]
    fn sanitize_keeps_extension_verbatim() {
        // 不改写用户扩展名（spec §3.4）。
        assert_eq!(sanitize_drop_name("报告.WeirdExT", 1000), "1000-报告.WeirdExT");
    }
}
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/desktop/src-tauri && cargo test sanitize`
Expected: 编译失败（函数未定义）

- [ ] **Step 3: 实现**

```rust
/// pet-file-command v1 —— 名字消毒（纯）：剥路径分隔符与 `..`、保留扩展名、
/// `<UTCms>-` 前缀防覆盖、空名兜底 "dropped"、超长截 80 字符。
fn sanitize_drop_name(name: &str, now_ms: u64) -> String {
    let cleaned: String = name
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | '\n' | '\r' | '\0'))
        .collect::<String>()
        .replace("..", "");
    let mut out = cleaned.trim().to_string();
    if out.is_empty() {
        out = "dropped".to_string();
    }
    let prefix = format!("{now_ms}-");
    let budget = 80usize.saturating_sub(prefix.chars().count());
    if out.chars().count() > budget {
        out = out.chars().take(budget).collect();
    }
    format!("{prefix}{out}")
}

/// 拖入文件复制进工作区 inbox（复制不移动——原文件永不被宠物进程改动）。
/// 白名单校验同 read_dropped_file（drop 即授权）；返回工作区相对路径（正斜杠）。
#[tauri::command]
fn import_dropped_file(path: String, app: AppHandle) -> Result<String, String> {
    let requested = PathBuf::from(&path);
    {
        let state = app.state::<DropAllowlist>();
        let mut list = state.entries.lock().unwrap();
        if !admit_drop(&mut list, &requested, now_ms()) {
            return Err("path not admitted: drop the file on the pet again".to_string());
        }
    }
    let meta = std::fs::metadata(&requested)
        .map_err(|e| format!("cannot stat {}: {e}", requested.display()))?;
    if meta.len() > MAX_DROP_FILE_BYTES {
        return Err(format!("{} exceeds the 20MiB drop limit", requested.display()));
    }
    let name = requested.file_name().and_then(|n| n.to_str()).unwrap_or("dropped");
    let ws = workspace_dir()?;
    let inbox = ws.join(".wudao").join("attachments").join("inbox");
    std::fs::create_dir_all(&inbox).map_err(|e| format!("cannot create inbox: {e}"))?;
    let dest = inbox.join(sanitize_drop_name(name, now_ms()));
    std::fs::copy(&requested, &dest).map_err(|e| format!("cannot copy to inbox: {e}"))?;
    let rel = dest.strip_prefix(&ws).map_err(|e| format!("inbox outside workspace: {e}"))?;
    Ok(rel.to_string_lossy().replace('\\', "/"))
}
```

追加 happy-path 测试（tempdir + 直接调 fs 段抽出的纯化辅助或整命令的文件侧）+ 白名单拒测试（空名单 → admit false）。注册：invoke_handler 列表加 `import_dropped_file`；pet.json permissions 加 `"allow-import-dropped-file"`。

- [ ] **Step 4: 跑测试确认过 + 手动冒烟**

Run: `cd apps/desktop/src-tauri && cargo test import`
Expected: PASS
冒烟（可选，装机后）: 拖一个 txt 到小精灵 → `ls ~/.wudao-desktop/workspace/.wudao/attachments/inbox/` 见 `<ts>-xxx.txt`。

- [ ] **Step 5: 提交**

```bash
git add apps/desktop/src-tauri/src/main.rs apps/desktop/src-tauri/capabilities/pet.json && git commit -q -F - -- apps/desktop/src-tauri/src/main.rs apps/desktop/src-tauri/capabilities/pet.json <<'MSG'
feat(desktop): import_dropped_file——拖入文件复制进工作区 inbox（白名单+消毒+复制不移动）
MSG
```

---

### Task 5: 宠物窗消费（pet-drop.ts 迁移 + PetApp/Bubble chip 面）

**Files:**
- Modify: `packages/web/src/pet/pet-drop.ts`（新增 `mountPetFileIngest`；主窗 mount 本任务先保留——Task 7 退役）
- Modify: `packages/web/src/pet/PetApp.tsx`
- Modify: `packages/web/src/pet/Bubble.tsx`
- Test: `packages/web/tests/pet-bubble.test.tsx`（chip 行/组装例）

**Interfaces:**
- Consumes: Task 1 全部；`parseDropPayload`/`droppedRejectionKind`/`DroppedFileWire`/`MAX_DROP_FILE_BYTES`（pet-drop.ts 已有）；Rust `read_dropped_file`/`import_dropped_file` IPC（`tauriInvokeCommand`）
- Produces:
  - `mountPetFileIngest(deps: { invoke; listen; onBatch: (chips: readonly (PetImageChip | PetFileChip)[], rejected: readonly { kind: "oversize" | "count" | "budget" | "failed"; name: string }[]) => void }): () => void`（pet-drop.ts）
  - Bubble 新 props：`fileChips?: { images: readonly PetImageChip[]; files: readonly PetFileChip[] }`、`onRemoveChip?: (id: string) => void`、`onChipsCleared?: () => void`

- [ ] **Step 1: 写失败测试**（pet-bubble.test.tsx 追加；另在 pet-drop.test.ts 追加 mountPetFileIngest 用例——mock invoke/listen 照该文件既有 mock 形）

```ts
it("mountPetFileIngest：图片走 read_dropped_file、文档走 import_dropped_file、超 20MiB 拒", async () => {
  const events: Array<(p: unknown) => void> = [];
  const invoke = vi.fn(async (cmd: string, args: Record<string, unknown>) =>
    cmd === "read_dropped_file" ? "AAAA" : cmd === "import_dropped_file" ? "attachments/inbox/1-a.csv" : Promise.reject(new Error("no cmd")));
  const un = mountPetFileIngest({
    invoke, listen: async (_e, h) => { events.push(h); return () => {}; },
    onBatch: (chips, rejected) => { gotChips = chips; gotRejected = rejected; },
  });
  events[0]!({ paths: [{ path: "/tmp/a.png", name: "a.png", bytes: 10 }, { path: "/tmp/a.csv", name: "a.csv", bytes: 10 }, { path: "/tmp/big.bin", name: "big.bin", bytes: 21 * 1024 * 1024 }] });
  await vi.waitFor(() => expect(gotChips).toHaveLength(2));
  expect(gotChips[0]).toMatchObject({ kind: undefined, name: "a.png", mediaType: "image/png", data: "AAAA" });
  expect(gotChips[1]).toMatchObject({ name: "a.csv", relPath: "attachments/inbox/1-a.csv" });
  expect(gotRejected).toEqual([{ kind: "oversize", name: "big.bin" }]);
  un();
});
```
（`gotChips/gotRejected` 为测试内 let；断言按实现微调——图片 chip 无 `kind` 字段，用 mediaType 判。）

Bubble 组装例（pet-bubble.test.tsx）：
```ts
it("带 chips 发送：文本尾拼锚行、事件载荷带 images、发后清 chips", async () => {
  const emit = vi.fn();
  render(<Bubble ...fileChips={{ images: [{ id: "i", name: "a.png", bytes: 1, mediaType: "image/png", data: "AAAA" }], files: [{ id: "f", name: "a.csv", bytes: 2, relPath: "attachments/inbox/1-a.csv" }] }} onChipsCleared={clearSpy} ... />);
  await userEvent.type(textarea, "处理一下");
  // 触发 send（Enter 或发送钮——按现有测试的触发方式）
  expect(emit).toHaveBeenCalledWith("wudao-pet-ask", {
    text: "处理一下\n〔拖入文件〕attachments/inbox/1-a.csv",
    images: [{ data: "AAAA", mediaType: "image/png" }],
  });
  expect(clearSpy).toHaveBeenCalled();
});
```
（`...` = 该文件既有 Bubble 挂载的必填 props——从现有用例抄。emit mock 经 deps 注入或模块 mock，照现有 send 用例的做法。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/pet-drop.test.ts tests/pet-bubble.test.tsx -t "Ingest|chips"`
Expected: FAIL

- [ ] **Step 3: 实现**

pet-drop.ts 追加：
```ts
/** pet-file-command v1 —— 宠物窗自消费：drop → 分类 → 图片读字节 / 文档复制进
 *  inbox → chips 回调（拒绝随行）。监听方是 pet.html 入口（主窗 mount 已退役）。 */
export function mountPetFileIngest(deps: {
  readonly invoke: (cmd: string, args: Record<string, unknown>) => Promise<unknown>;
  readonly listen: (event: string, handler: (payload: unknown) => void) => Promise<() => void>;
  readonly onBatch: (chips: readonly (import("./pet-files.js").PetImageChip | import("./pet-files.js").PetFileChip)[], rejected: readonly { kind: DroppedRejectionKind | "failed"; name: string }[]) => void;
}): () => void {
  let stop: (() => void) | null = null;
  void deps.listen(WUDAO_PET_DROP_EVENT, (payload) => {
    const files = parseDropPayload(payload);
    if (files === null) return;
    void (async () => {
      const chips: Array<import("./pet-files.js").PetImageChip | import("./pet-files.js").PetFileChip> = [];
      const rejected: { kind: DroppedRejectionKind | "failed"; name: string }[] = [];
      let seq = 0;
      for (const f of files) {
        if (droppedRejectionKind(f, chips) !== null) { rejected.push({ kind: droppedRejectionKind(f, chips)!, name: f.name }); continue; }
        const cls = classifyDroppedFile(f.name);
        try {
          if (cls.kind === "image") {
            const data = String(await deps.invoke("read_dropped_file", { path: f.path }));
            chips.push({ id: `drop-${Date.now()}-${seq++}`, name: f.name, bytes: f.bytes, mediaType: cls.mediaType, data });
          } else {
            const relPath = String(await deps.invoke("import_dropped_file", { path: f.path }));
            chips.push({ id: `drop-${Date.now()}-${seq++}`, name: f.name, bytes: f.bytes, relPath });
          }
        } catch { rejected.push({ kind: "failed", name: f.name }); } // TTL 过期/读失败——「没接住，重新拖一次」口径（与 oversize 分开）
      }
      deps.onBatch(chips, rejected);
    })();
  }).then((un) => { stop = un; }).catch(() => {});
  return () => stop?.();
}
```
（`classifyDroppedFile` 从 pet-files.js import；`droppedRejectionKind` 返回类型非空断言处改为一次调用存局部变量。）

PetApp.tsx：`const [chips, setChips] = useState<PetChipState>({ images: [], files: [] });`；useEffect 挂 `mountPetFileIngest({ invoke: tauriInvokeCommand, listen: tauriListenEvent, onBatch: (batch, rejected) => { setInputOpen(true); const r = appendChips(chipsRef.current, batch); setChips(r.state); if (rejected.length > 0 || r.rejected > 0) setSpoken({ text: rejected[0]?.kind === "oversize" ? "这个文件太大啦（单个不能超过 20MiB）" : rejected[0]?.kind === "failed" ? "没接住——再拖一次试试" : "一次最多带 5 个文件" }); } })`（chipsRef 同步 ref；`setSpoken` 复用现有说话泡 30s TTL 通道——拒绝回执=表情气泡一条）。**PetApp 级「拖入→弹开」钉**：仿 `omega99-201-pet-chat-window.test.tsx` 的挂载 harness 加一例——mock ingest 依赖触发 onBatch 后断言 inputOpen 形态出现（textarea 在档）。Bubble 挂 `fileChips={chips}`、`onRemoveChip={(id) => setChips((s) => removeChip(s, id))}`、`onChipsCleared={() => setChips({ images: [], files: [] })}`。

Bubble.tsx：textarea 上方 chip 行（图片 🖼 name、文件 📄 name，各带 ✕）；`send()` 改：
```ts
  const send = (): void => {
    const t = text.trim();
    const docs = fileChips?.files ?? [];
    const imgs = fileChips?.images ?? [];
    if (t === "" && docs.length === 0 && imgs.length === 0) return; // 全空 no-op（有图/文件即可发）
    setText("");
    const anchor = anchorLine(docs.map((c) => c.relPath));
    const composed = anchor === "" ? t : t === "" ? anchor : `${t}\n${anchor}`;
    props.onPetTurn(digest(composed));
    props.onChipsCleared?.();
    void tauriEmitEvent(WUDAO_PET_ASK_EVENT, {
      text: composed,
      ...(imgs.length > 0 ? { images: imgs.map((c) => ({ data: c.data, mediaType: c.mediaType })) } : {}),
    });
  };
```

- [ ] **Step 4: 跑测试确认过 + pet 族回归**

Run: `cd packages/web && npx vitest run tests/pet-drop.test.ts tests/pet-bubble.test.tsx tests/pet-files.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/web/src/pet/pet-drop.ts packages/web/src/pet/PetApp.tsx packages/web/src/pet/Bubble.tsx packages/web/tests/pet-drop.test.ts packages/web/tests/pet-bubble.test.tsx && git commit -q -F - -- packages/web/src/pet/pet-drop.ts packages/web/src/pet/PetApp.tsx packages/web/src/pet/Bubble.tsx packages/web/tests/pet-drop.test.ts packages/web/tests/pet-bubble.test.tsx <<'MSG'
feat(web): 宠物窗消费 pet-file-drop——拖入即弹输入框、图片/文件 chip、拒绝走说话泡
MSG
```

---

### Task 6: relay 扩展（attachmentSave → petSubmit.images）

**Files:**
- Modify: `packages/web/src/pet/pet-frame.ts`（`readPetAskPayload`）
- Modify: `packages/web/src/pet/relay.ts`（ask 监听 ~150）
- Test: `packages/web/tests/m85-final-relay.test.ts`

**Interfaces:**
- Consumes: `client.attachmentSave(inputs: readonly { data: string; mediaType: string }[]) => Promise<AttachmentSaveResult>`（协议已有）；Task 2 的 `petSubmit(text, images?)`
- Produces: `readPetAskPayload(p: unknown): { text: string; images?: readonly { data: string; mediaType: string }[] } | null`（pet-frame.ts；坏载荷整丢——该文件既有纪律）

- [ ] **Step 1: 写失败测试**

pet-frame 用例（加进 pet-frame.test.ts 或 m85-final-relay.test.ts 里就近的纯函数 describe）：
```ts
it("readPetAskPayload：text+images 直通；无 images 兼容；坏形状整丢", () => {
  expect(readPetAskPayload({ text: "hi", images: [{ data: "AAAA", mediaType: "image/png" }] }))
    .toEqual({ text: "hi", images: [{ data: "AAAA", mediaType: "image/png" }] });
  expect(readPetAskPayload({ text: "hi" })).toEqual({ text: "hi" });
  expect(readPetAskPayload("nope")).toBeNull();
  expect(readPetAskPayload({ text: "hi", images: "nope" })).toBeNull();
  expect(readPetAskPayload({ text: "hi", images: [{ data: 1, mediaType: "x" }] })).toBeNull();
});
```
relay 集成例（m85-final-relay.test.ts，照现有 ask 用例 harness）：
```ts
it("pet ask 带 images：先 attachmentSave 铸 ref 再 petSubmit(text, blocks)；铸 ref 失败 toast 不提交", async () => {
  const refs = [{ kind: "image", attachmentId: "sha256:" + "a".repeat(64), mediaType: "image/png", byteLength: 3 }];
  const attachmentSave = vi.fn(async () => refs);
  // 触发 ask 事件载荷 { text: "看图", images: [{ data: "AAAA", mediaType: "image/png" }] }
  await vi.waitFor(() => expect(attachmentSave).toHaveBeenCalled());
  expect(petSubmitSpy).toHaveBeenCalledWith("看图", [{ kind: "image", ref: refs[0] }]);
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/m85-final-relay.test.ts -t images`
Expected: FAIL

- [ ] **Step 3: 实现**

pet-frame.ts（readPetAnswer 同款纪律）：
```ts
export interface PetAskImagesInput { readonly data: string; readonly mediaType: string; }
/** pet-file-command v1 —— ask 事件载荷：{text, images?}（base64 只在本地事件里）。 */
export function readPetAskPayload(p: unknown): { text: string; images?: readonly PetAskImagesInput[] } | null {
  if (typeof p !== "object" || p === null) return null;
  const { text, images } = p as { text?: unknown; images?: unknown };
  if (typeof text !== "string" || text.trim() === "") return null;
  if (images === undefined) return { text };
  if (!Array.isArray(images)) return null;
  const out: PetAskImagesInput[] = [];
  for (const e of images) {
    if (typeof e !== "object" || e === null) return null;
    const { data, mediaType } = e as { data?: unknown; mediaType?: unknown };
    if (typeof data !== "string" || typeof mediaType !== "string") return null;
    out.push({ data, mediaType });
  }
  return { text, images: out };
}
```
relay.ts ask 监听处（~150 `void client.petSubmit(text).catch(() => {})` 改）；同时 `mountPetRelay` 的 client `Pick<...>` 类型**加 `"attachmentSave"`**（现列表没有它）：
```ts
    const ask = readPetAskPayload(payload);
    if (ask === null) return;
    // 斜杠早拦原样（text 侧）……（现有 gate 逻辑不动，作用于 ask.text）
    if (ask.images === undefined || ask.images.length === 0) {
      void client.petSubmit(ask.text).catch(() => {});
      return;
    }
    void client.attachmentSave(ask.images)
      .then((refs) => client.petSubmit(ask.text, refs.map((r) => ({ kind: "image", ref: r }))))
      .catch(() => { /* attachmentSave 准入拒/WS 断——toast 回宠物窗（现有 toast 事件通道） */ void d.emit(WUDAO_PET_TOAST_EVENT, { text: "图片没送出去（超限或断线）——重试一次" }); });
```
（`WUDAO_PET_TOAST_EVENT` 从 pet-frame.js import——现有 toast 通道；斜杠 gate 的现有代码路径按实文件对齐，不重写。）

- [ ] **Step 4: 跑测试确认过 + 全文件回归**

Run: `cd packages/web && npx vitest run tests/m85-final-relay.test.ts tests/pet-frame.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/web/src/pet/pet-frame.ts packages/web/src/pet/relay.ts packages/web/tests/m85-final-relay.test.ts packages/web/tests/pet-frame.test.ts && git commit -q -F - -- packages/web/src/pet/pet-frame.ts packages/web/src/pet/relay.ts packages/web/tests/m85-final-relay.test.ts packages/web/tests/pet-frame.test.ts <<'MSG'
feat(web): pet ask 事件带图——relay 先 attachmentSave 铸 ref 再 petSubmit.images（失败 toast 回宠物窗）
MSG
```

---

### Task 7: 主窗消费退役

**Files:**
- Modify: `packages/web/src/main.tsx:10,97`
- Modify: `packages/web/src/components/App.tsx:115,604-625`
- Modify: `packages/web/src/components/app-panels.tsx:106`
- Modify: `packages/web/src/components/app-consts.tsx:106`
- Modify: `packages/web/src/pet/pet-drop.ts`（删 mountPetDropFiles/setPetDropStageSink/staging 代码）
- Modify: `packages/web/tests/pet-drop.test.ts`（迁移走的断言删除/改指 mountPetFileIngest）
- Delete: `packages/web/tests/omega99-119-pet-drop-stage.test.ts`

**Interfaces:**
- Consumes: Task 5 的 `mountPetFileIngest`（宠物窗已在消费）
- Produces: pet-drop.ts 公开面收敛为 `WUDAO_PET_DROP_EVENT`/`parseDropPayload`/`droppedRejectionKind`/`DroppedFileWire`/`MAX_DROP_FILE_BYTES`/`mountPetFileIngest`

- [ ] **Step 1: 先改测试（红）**——pet-drop.test.ts 删掉 mountPetDropFiles/setPetDropStageSink 相关 describe；`git rm packages/web/tests/omega99-119-pet-drop-stage.test.ts`；grep 确认无残余引用：
```bash
grep -rn "mountPetDropFiles\|setPetDropStageSink" packages/web/src packages/web/tests | grep -v "pet-drop.ts"
```

- [ ] **Step 2: 跑 web 相关面确认红→绿边界**

Run: `cd packages/web && npx vitest run tests/pet-drop.test.ts`
Expected: 引用失效红（源还在时先绿亦可——顺序以删除后编译过为准）

- [ ] **Step 3: 删源**——main.tsx 去 import+调用；App.tsx/app-panels.tsx/app-consts.tsx 去 import 与 sink 块（App.tsx 604-625 的 useEffect 清理一并删）；pet-drop.ts 删 `mountPetDropFiles`/`setPetDropStageSink`/`readDropFile` staging 段（保留 Task 5 用到的常量与函数；文件头注释改为宠物窗自消费叙事）。

- [ ] **Step 4: 类型与回归**

Run: `cd packages/web && npx tsc -p tsconfig.json --noEmit && npx vitest run tests/pet-drop.test.ts tests/pet-files.test.ts tests/pet-bubble.test.tsx`
Expected: 全绿零引用

- [ ] **Step 5: 提交**

```bash
git add -A -- packages/web/src/main.tsx packages/web/src/components/App.tsx packages/web/src/components/app-panels.tsx packages/web/src/components/app-consts.tsx packages/web/src/pet/pet-drop.ts packages/web/tests/pet-drop.test.ts packages/web/tests/omega99-119-pet-drop-stage.test.ts && git commit -q -F - -- packages/web/src/main.tsx packages/web/src/components/App.tsx packages/web/src/components/app-panels.tsx packages/web/src/components/app-consts.tsx packages/web/src/pet/pet-drop.ts packages/web/tests/pet-drop.test.ts packages/web/tests/omega99-119-pet-drop-stage.test.ts <<'MSG'
refactor(web): 退役 ω99-119 主窗消费——pet-file-drop 唯一消费者是小精灵（裁决①）
MSG
```

---

## 收尾（执行完七任务后）

1. `cd packages/web && npx vitest run`（web 全量）+ `cd packages/server && npx vitest run`（server 全量）+ `pnpm check`。
2. 真机验证清单（装机后）：拖 txt 到小精灵 → 输入框弹开+文件 chip → 打「读一下第一行」→ 小精灵答且 inbox 有副本；拖 png → 发送后模型看到图；拖 >20MiB → 气泡拒绝；拖 6 个 → 气泡提示一次最多 5 个。
3. 观察 inbox 体积（spec §6）。
