# M79 — 多模态输入地基（durable refs + 能力门 + 工具图片信封）

**Status:** approved (standing perpetual-loop authorization)
**Source research:** `docs/research/40-r5-dsh-multimodal-bundles-codex.md` §1-§3（dsh 0.1.0-rc.8 证据）
**Scope:** `packages/core` + `packages/providers` + `packages/server` + `packages/cli`。**web 展示层不在本里程碑**（M79b 跟在 UI R2 修复后）。

## 动机

目标国产推理模型中视觉变体（GLM-4V 系、Qwen-VL 系、悟道多模态）要求图片输入；当前 wudao ModelInput 只有文本。dsh 已验证的多模态形态直接继承：**字节永不进 session 日志**（只存 `ImageAttachmentRef`），请求构建期才解析为瞬态 data URL——这与 M24 缓存不变量天然一致（历史 append-only、序列化确定、前缀字节稳定）。

## 设计（继承 dsh 范式，wudao 化）

### 1. Attachment 域（packages/core）

- `ImageAttachmentRef = { kind:'image', attachmentId: string, mediaType: string, byteLength: number }`——持久层与 wire 层的唯一图片形态。
- `ImageBlock = { kind:'image', ref: ImageAttachmentRef }` 作为 user 内容块（与文本块并列）。
- `AttachmentStore` 端口：`saveImages(inputs: {data: string /*base64*/, mediaType: string}[], limits) → Promise<ImageAttachmentRef[]>`、`getBytes(ref) → Promise<Uint8Array>`、`resolveDataUrl(ref) → Promise<string>`。实现落盘 `.wudao/attachments/<uuid>.<ext>`（workspace 相对，路径安全校验复用现有 path-guard）。
- 准入错误：`TOO_MANY_IMAGES` / `IMAGES_TOO_LARGE`（默认 maxImages=9、maxRequestImageBytes=20MiB，配置可覆写）——在校验层 fail-closed，**副作用之前**（遵循 Tool 接口纪律）。

### 2. 序列化与能力门（packages/core serializer + providers）

- 模型描述子新增 `inputModalities: ('text'|'image')[]`（默认 `['text']`）。
- 请求构建：含 ImageBlock 的 user 轮 → OpenAI 兼容 `image_url` parts（`{type:'image_url', image_url:{url: dataUrl}}`）；纯文本 user 轮**保持紧凑 string 形式**（不破坏现有字节稳定序列化）。
- `tool` role 保持 string-only：工具结果图片缓冲进**紧随的一条合成 user 消息**（前缀 `Attached image(s) from tool result:`）——适配任何 string-only 工具 wire 格式。
- 预 I/O 失败（`UNSUPPORTED_CONTENT`）：(a) 图片发给未声明 `image` 能力的模型；(b) system/assistant 历史含 ImageBlock。两者都在任何网络调用之前抛出。
- **offload**：`offloadRequestImages(blocks, budget)`——累计 base64 超预算时从**最老**图片起替换为固定文本占位 `[image omitted: <attachmentId>]`，确定性（同输入同输出）；被省略字节永不读取。

### 3. Provider 声明（packages/providers）

- OpenAI 兼容适配器 wire 支持（上）；模型注册表给已知视觉模型标 `inputModalities:['text','image']`（GLM-4V/Qwen-VL 条目；未编目模型默认纯文本——能力是**精确模型元数据**，绝不分 provider 级）。
- 悟道/DeepSeek 适配器同 wire 格式（皆 OpenAI 兼容）。

### 4. Server op（packages/server）

- `attachmentSave`（base64 入 → ref 出，走 AdmissionStore 限额）与 `attachmentGet`（ref → base64，鉴权同会话）两个 WS op；注册进 UiDriverPort 路由与 web protocol 镜像（类型先行，web UI M79b 才用）。

### 5. CLI（packages/cli）

- 一次性 submit 支持 `--image <path>`（可多次）：读文件 → attachmentSave 语义（进程内直连 Store）→ ImageBlock 追加进该 user 轮内容块。
- REPL/驱动层：`images` 字段并入 submit envelope（WS 协议 v1 增量字段，向后兼容——旧客户端不发送即无行为变化）。

### 6. 命令图片信封（ packages/cli 命令层，若命令注册表已存在该形态则对齐，否则记为 M80 跟进项）

- 命令描述子可选 `input.images: boolean`；执行器在 handler 前强制准入（非声明命令收到图片 → 记录错误而非静默丢）；生产者决定模型可见性（图片以一条 followup user 消息提交，固定说明文本）。
- 若当前命令注册表无 `input` 声明位，本里程碑只留 TODO 注释 + 研究引用，不扩张接口。

## 不变量（验收即断言）

1. **JSONL 零图片字节**：任何流经 session 持久化的消息序列化结果不含 `data:image`（测试：保存含 ImageBlock 的轮 → 读回 JSONL → 断言无 data URL、ref 字段在）。
2. **前缀缓存稳定**：纯文本会话的序列化字节与本里程碑之前**完全一致**（快照测试：既有 canonical serializer 金钉子不变；新增图片路径不触碰旧字节布局）。
3. **确定性**：offload 同输入同输出（属性测试：随机顺序图片列表 → 两次构建字节相等）。
4. **fail-closed**：越限/能力不符均在副作用前抛类型化错误（单测逐一断言错误码）。

## 测试

- core：AttachmentStore 落盘/读取/限额/路径逃逸拒绝；序列化 dataUrl 瞬态性；offload 确定性；UNSUPPORTED_CONTENT 两分支；tool 图片缓冲消息形态。
- providers：wire parts 形态；inputModalities 门；未编目模型默认纯文本。
- server：两 op 的鉴权与限额（复用现有 op 测试基建）。
- cli：--image e2e（deterministic fake model 断言收到的 parts）。
- evals：既有快照回放不受影响（金钉子断言不变）。

## 边界

- 不做：web composer/展示（M79b）、图片生成输出、非图片模态、@session 引用（M80）、Profile Bundles（M81 评估）。
- 现 prompt-cache 补偿协议不适用（图片只出现在新增 user 轮，append-only 天然安全）。
