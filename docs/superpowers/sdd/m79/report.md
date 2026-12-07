# M79 — 多模态输入地基 · 实施报告

**Spec:** `docs/superpowers/specs/2026-08-21-m79-multimodal-foundation.md`
**Branch:** `feat/m79-multimodal`（worktree `m79-multimodal`）
**Research:** `docs/research/40-r5-dsh-multimodal-bundles-codex.md` §1-§3（dsh 0.1.0-rc.8 范式）

---

## 1. 按规格章节交付

### §1 Attachment 域（packages/core）— `src/attachments.ts`（新）

- `ImageAttachmentRef = {kind:'image', attachmentId, mediaType, byteLength}` 与 `ImageBlock = {kind:'image', ref}` —— 持久层与 wire 层的唯一图片形态；`UserMessage`/`ToolResultMessage` 增可选 `images?: readonly ImageBlock[]`（core `types.ts`）。
- `AttachmentStore` 端口 + `createFileAttachmentStore(workspaceRoot)`：落盘 `.wudao/attachments/<uuid>.<ext>`；读取双重防护（uuid 严格形状 + 复用 `resolveWorkspacePath` path-guard）；`saveImages/getBytes/getBase64/resolveDataUrl`。
- 准入 fail-closed、副作用之前：`TOO_MANY_IMAGES`（默认 maxImages=9）/ `IMAGES_TOO_LARGE`（默认累计 base64 ≤ 20MiB，可覆写）、mediaType 白名单（png/jpeg/webp/gif）、base64 结构校验、空数据拒绝 —— 任一失败时**零文件落盘**（测试断言 attachments 目录不存在）。
- `offloadRequestImages(blocks, budget)`：纯函数、最老先行替换为 `[image omitted: <attachmentId>]`、同输入同输出；`base64EncodedLength` 与真实编码长度逐点一致。
- 类型化错误：`AttachmentAdmissionError`（code 稳定）、`UnsupportedContentError`（UNSUPPORTED_CONTENT + reason）。
- session 校验（`session/validate.ts`）：`images` 字段结构校验，畸形 → 整行无效（沿 skip-on-load 纪律）。

### §2 序列化与能力门（providers）

- **模型描述子**：`models.ts`（新）`modelInputModalities(model)` —— 精确目录（GLM-4V 系 + Qwen-VL/omni/QVQ 系）+ 未编目默认 `['text']`；`ProviderConfig.inputModalities` 显式 pin 优先（能力是**精确模型元数据**，绝不分 provider 级）。
- **请求构建**（`openai-compatible.ts`）：含 ImageBlock 的 user 轮 → OpenAI 兼容 content parts（`image_url` 携带**瞬态** data URL，经注入的 `AttachmentResolver` 在构建期解析）；纯文本 user 轮**保持紧凑 string 形式**（无图片路径即旧构造逐字节不变，generate 与 stream 两路同构）。
- **tool wire**：`tool` role 保持 string-only（空文本 → `(see attached image)`）；工具结果图片缓冲进**紧随的一条合成 user 消息**，前缀 `Attached image(s) from tool result:`（连续 tool 块聚合为一条；尾随 tool 结果在末尾冲刷）。
- **预 I/O 门**（`assertImagesSupported`，任何网络调用与图片字节读取之前）：(a) 图片发给未声明 `image` 能力的模型 → `model-no-image-modality`；(b) assistant 历史含 ImageBlock → `image-in-unsupported-role`；(c) 未装配 resolver → `no-attachment-store`。全部类型化 `UnsupportedContentError`、不入 retry ladder（`isRetryableProviderError` 显式排除）、fallback 链仅对 model-capability 形态放行。
- **offload**：累计 base64 超预算 → `offloadRequestImages` 最老先行占位；被省略 ref **永不 resolve**（测试以 resolver 调用记录断言）。
- **canonical serializer**（`serializePrompt`）：图片轮 pin **durable refs**（data URL 结构性不可能出现）；纯文本会话字节与 M79 前完全一致（新增显式逐字节金钉子 + 既有 providers 套件全绿）。
- 悟道/DeepSeek/GLM/Qwen 同一 OpenAI 兼容引擎 → wire 支持自动一致。

### §3 Provider 声明

`packages/providers/src/models.ts` + `config.ts` 的 `inputModalities` pin（见上）。未编目模型（含 `wudao-preview` 等自定义名）默认纯文本。

### §4 Server op（packages/server）

- `attachmentSave`（base64 批 → refs，限额走 driver 侧 Store）与 `attachmentGet`（ref → base64）两个可选 WS op：UiDriverPort 路由 + 形状校验（限额唯一策略在 Store，服务端不二次设策）；同 first-frame auth（未认证 op 永不到达 driver，测试断言）。
- `submit` op 增可选 `images` 字段（协议 v1 增量；逐块形状校验先于 driver；旧客户端不发送即无行为变化）。
- `PROTOCOL.md` 全量记录三个变化。

### §5 CLI（packages/cli）

- `--image <path>` 可重复（双形式 + 单横线容忍；`stripLogFlags` 剥离；`VALUE_FLAGS` 步进）；`runReal` 在**任何 session 写入之前**读文件 → `loadImageFiles` → Store 准入（失败即打印退出，零副作用），同一 Store 实例成为 provider 的 resolver；blocks 骑首个 user 轮。
- 驱动层：`submit(text, {images})` → `startRun` 把 blocks 挂上 user 轮；路由准入 fail-closed：junk 块 / busy 运行 / 任何命令行 → notice 拒绝（不静默、不搁浅附件）。
- `driver/attachment-ops.ts`：WS 两 op 的 cli 实现（`withSettingsOps` 挂载）。resolver 装配四处：one-shot（index.ts）、REPL（repl.ts，含 /provider 重建）、session-engine（ui.ts 与 slack/main.ts 的宿主）、TUI（app.tsx 自建 client，两处构造点；评审 R1 修正——session-engine 的消费者只有 ui.ts + slack，runTui 不经过它）。
- web 协议镜像：`packages/web/src/protocol.ts` 仅类型 + client 方法（无 UI，M79b 才用）。

### §6 命令图片信封

当前命令注册表无 `input` 声明位 → 按规格不扩张接口，仅在 `routedSubmit` 留 TODO 注释 + 研究引用（dsh `CommandDefinition.input.images`，research 40 §3），M80 跟进。

## 2. 测试证据

新增 5 个测试文件共 52 例（评审 R1 后），全部通过：

| 包 | 新增 | 覆盖 |
| --- | --- | --- |
| core `tests/attachments.test.ts` | 17 | 落盘/读取往返、限额前零副作用、路径逃逸拒绝、offload 确定性属性测试（40 张伪随机图两次构建相等 + kept 恒为最新后缀）、JSONL 零图片字节（无 `data:image`/无 base64、ref 在位）、错误码 |
| providers `tests/multimodal.test.ts` | 17 | wire parts 形态、门两分支 + 无 resolver 分支（均零 fetch）、未编目默认纯文本、pin 双向、工具图片缓冲消息形态（含尾随冲刷）、offload（占位字节、省略 ref 未被 resolve）、流式一致、**文本会话逐字节金钉子**、refs 序列化、确定性 |
| server `tests/attachment-ops.test.ts` | 8 | auth 门（未认证 op 不到达 driver）、形状校验先于 driver、typed 准入错误透传、缺席 handler、submit images 三态（透传/缺省/junk 拒绝） |
| cli `tests/images.test.ts` | 9 | flag 解析与 stripLogFlags、loadImageFiles 成/败（失败零落盘）、driver→provider 全链 `image_url` parts 断言（瞬态 data URL 由 Store 解析）、纯文本模型预 I/O 拒绝零网络调用、junk/busy/命令三类拒绝、`--image` 无 prompt 的入口拒绝（e2e，exit 1、零落盘） |
| cli `tests/images-tui.test.tsx` | 1 | TUI 自建 provider 装配 resolver：图片 resume 后首提交的 wire 首个 user 轮携 `image_url` 瞬态 data URL（评审 R1 F1） |

全链（`pnpm -r build` 通过；`pnpm -r test` 全绿，8 个包）：

```
apps/desktop   21   packages/cli     1841 (122 files)
packages/core  712 (57 files)        packages/evals    86 (9 files)
packages/providers 246 (18 files)    packages/server   33 (3 files)
packages/web   393 (28 files)        packages/slack    68 (7 files)
```

四条验收不变量全部有断言：① JSONL 零图片字节 ② 文本字节金钉子不变（新增显式金钉子 + 既有套件全绿，evals 快照回放不受影响）③ offload 确定性（属性测试）④ fail-closed 错误码逐一断言。

## 3. 与规格的偏差（附原因）

1. **serializer 位置**：规格 §2 标题写 "packages/core serializer"，但仓库唯一 canonical serializer（M24 `serializePrompt`）实际在 `packages/providers/openai-compatible.ts`（core 只有 ModelClient 端口）。图片 wire/门/offload 组装随之落在 providers；纯域类型 + Store + offload 规划器在 core。遵守 "core 零 provider 依赖" 与 "不改既有序列化路径，只增新路径” 两条绑定约束，未搬迁 serializer。
2. **assistant 图片检查为运行时防御**：TS 类型上 AssistantMessage 无 `images` 字段（不可构造），`image-in-unsupported-role` 分支针对 JSONL/无类型来源做 duck-check（测试以 cast 构造触发）。
3. **subagent/sidecar/evaluator 未装配 resolver**：子代理与预算侧调用仍是纯文本 provider —— 继承图片历史时按 `no-attachment-store` fail-closed（dsh 同款姿态），接线留 M80。

## 4. 评审 R1（round 1）处置

1. **[MEDIUM] TUI 未装配 resolver** — 已修：`tui/app.tsx` 两处 `createOpenAICompatibleProvider`（初始 memo + /provider 重建）均挂 `attachmentsRef`（workspace Store，与 session store 同构初始化）；新增 `tests/images-tui.test.tsx`（真 provider + stub fetch + SSE，图片 resume 后断言 wire `image_url` parts）。报告 §5 的 "session-engine 覆盖 TUI" 表述已更正（其消费者仅 ui.ts + slack/main.ts）。
2. **[LOW-MED] `--image` 无 prompt 静默丢弃** — 已修：入口在进入交互分支之前拒绝（stderr 明确提示、`process.exit(1)`、交互面未启动、图片未加载落盘）；e2e 断言 exit 1 + 提示 + attachments 目录不存在。
3. **[MINOR] attachmentGet 鉴权语义** — 已记入 `PROTOCOL.md`：连接级鉴权（同 first-frame token），非 per-session ACL；缓解 = loopback-only 绑定、单客户端关闭、32B 不可猜 token、uuid v4 id、严格 id 形状 + mediaType 白名单 + workspace path-guard。
4. **接受不改（记录）**：(a) Store 的 `writeFile` 非原子——文件名为全新 uuid，不存在覆盖既有 ref 的路径，最坏是残留半写文件（读取侧由白名单/形状校验挡住畸形内容）；M79b web 写入落地时改 tmp+rename。(b) glm 家族正则 `/^glm-[\d.]+v/` 可能未来误收某个 text-only 的 "glm-4x" 命名——方向是 fail-open（多给了 image 能力）；当前目录无此型号，且精确条目可随时覆盖前缀，维持现状。

## 5. M79b / M80 跟进

- **M79b（web 展示层）**：composer 拖放/粘贴 → `attachmentSave` → submit envelope `images`；历史图片 `attachmentGet` 渲染 + `sessionId:attachmentId` blob-URL 缓存与代数计数器（dsh research 40 §2 可直接搬）；协议类型已就位（`protocol.ts`）；Store 写入改原子（tmp+rename）；多会话共享 server 出现时再评估 per-session ACL。
- **M80**：命令 `input.images` 声明位 + 执行器准入 + 生产者可见性（/goal、/plan）；自定义兼容端点的 env 级 modality pin（如 `WUDAO_INPUT_MODALITIES`）；subagent 任务链路的附件继承；`@session` 引用与 Profile Bundles 评估（research 40 §4/§5）。
