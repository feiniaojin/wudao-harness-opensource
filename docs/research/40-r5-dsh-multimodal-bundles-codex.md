# R5 · deepseek-harness @ 0.1.0-rc.8（HEAD 141eb6fef8）— 多模态 / 命令图片信封 / @session 引用 / Profile Bundles / Codex

> 2026-08-21 拉取最新后挖掘。路径相对 `deepseek-harness/`。每项有 file:line 证据。

## 1. 直连 DeepSeek 适配器的多模态（原为纯文本，现为原生）

- **wire 格式**：`packages/llm/llm-deepseek/src/types.ts:45-51` — `WireImageContentPart { type:'image_url', image_url:{url} }`；`serialize.ts:101-121` 把持久 attachment 解析为 `data:<mediaType>;base64,...`。纯文本 user 消息保持紧凑 string 形式（`serialize.ts:149-157`）。
- **工具结果图片**：`tool` role 保持 string-only（文档兼容形态），每个工具结果发 `{role:'tool', content: text || '(see attached image)'}`，其图片缓冲进**紧随的一条 user 消息**，开头 `Attached image(s) from tool result:`（`serialize.ts:42,243-298`）。system/assistant 历史里的图片在任意 I/O 前 `UNSUPPORTED_CONTENT` 失败（`serialize.ts:89-99`）。
- **能力门**：图片请求要求模型声明 `inputModalities:['text','image']` **且**组装了 attachment 服务，否则 `UNSUPPORTED_CONTENT`（`adapter.ts:235-252`）。未编目模型保持纯文本 —— 能力是**精确模型元数据**，绝不分provider级。
- **载荷上限**：`DEFAULT_MAX_REQUEST_IMAGE_BYTES = 20 MiB`（`adapter.ts:103`）；`offloadRequestImages`（`packages/llm/llm/src/content.ts:74-100`）确定性地把**最老**图片替换为固定文本占位直到累计 base64 放得下；被省略的字节永不读取。
- **持久性不变量**：session 事件只存 `ImageAttachmentRef`；data URL 只在构建单次请求期间存在（`serialize.ts:353-360`）。

**采纳点**：durable-ref/transient-URL 分离是多模态的缝；"工具图片骑下一条 user 消息"适配任何 string-only 工具结果 wire 格式。

## 2. Chat UI 图片显示

- 草稿仅浏览器态（`crypto.randomUUID` + `URL.createObjectURL`；`packages/client/ui-conversation/src/client/service.ts:64-68`）；`sendSession`（137-162）序列化草稿并作为一个 host admission 提交 `[...images, ...text]`，成功才释放草稿。
- 历史图片：`resolveImage(sessionId, attachment)`（`service.ts:229-265`）经鉴权 `api.sessions.attachment` RPC 拉字节（`packages/client/runtime/src/client/sessions/session.ts:271-286`），包 Blob object URL，按 `sessionId:attachmentId` 缓存，用每会话**代数计数器**（`imageGenerations`, `service.ts:99`）拒绝落在已释放 scope 之后的加载；dispose 撤销所有已建 URL（`service.ts:117-121`）。
- Composer rail 拖放：`packages/client/ui-attachment/src/client/ComposerAttachments.tsx:17-50`；气泡经 `conversation.message.images` slot（`apply.ts:387` ← `chat/MessageItem.tsx:235`）。
- 图片发给非图片命令 → 本地化 toast 拒绝；草稿与图片原样保留。

**采纳点**：代数计数器 blob-URL 缓存可直接搬进 wudao web client。

## 3. 命令图片输入（/goal、/plan）

- **声明**：`CommandDefinition.input.images: boolean` 随 `commands/list` 描述子到客户端（`packages/interaction/commands/src/index.ts:193-198`；客户端 `ui-commands/src/client/service.ts:383`）。
- **执行器准入**（非 composer 侧）：非声明命令的图片、无 attachment store、超批量限制 → handler 运行**前**落为已记录的 `command/done` 错误（`index.ts:315-368`）；共享 `admitEncodedImages` → `AttachmentStore.saveImages` 带 `TOO_MANY_IMAGES`/`IMAGES_TOO_LARGE`（`packages/attachment/attachment/src/index.ts:58-64`）。Handler 收到冻结的有序 `ImageBlock[]` 作 `invocation.attachments`（`index.ts:42-48`）。
- **生产者决定模型可见性**：`/goal` 声明 `images:true`（`command-goal/src/index.ts:193`）；图片只随 create/edit（127-131）、以**一条** `agent.followup` user 消息提交 —— 图片块 + 固定文本 `Reference images for the goal objective.`（110-121）。`/plan` 声明 `images:true`（`plan-mode/src/index.ts:282`）；`/plan off` + 图片直接报错（285-287）。

**采纳点**：schema 声明 + 执行器强制 + 生产者可见性，在契约层消灭"搁浅附件"类缺陷；可原样移植 wudao 命令层。

## 4. @ 菜单：文件 + 会话统一

- 一个 `@` 触发源两类都管：`packages/client/ui-reference/src/client/index.ts:33-89` —— `ctx.remote.fileReferences.list` 与 `ctx.remote.sessionReferenceResolver.candidates` **并行**（可取消 Remote RPC）分两段渲染；带引号 `@"` 查询抑制会话候选。
- 选中插入结构化 chip（`insert:{source,ref,label,appearance,clipboardText}`）；输入机铸造 occurrence 使编辑/删除一致（`ui-conversation/src/client/input/machine.ts:239-322`），粘贴升级把粘贴的 mention 转 chip（`machine.ts:459-464`）。
- **会话引用语义**（`packages/context/session-reference/`；`src/uri.ts:45`, `src/index.ts:226`）：mention 语法 `@[label](dsh-session:<base64url(JSON(sessionId))>)`；候选同 cwd 优先、按 id/cwd/title 匹配；`prepare()` 在 `agent/pre-step` 用 `sessionQuery.readSurface()` 快照每个源，限 `maxReferences:3` / `maxReferenceBytes:65536` 每源；自引用拒绝；在引用消息**之后**立即注入一条聚合 context `UserMessage`，带 `## Referenced sessions` 不可信框架于 `<referenced-sessions>` 标签内，所有 `<` JSON 转义为 `<`。快照捕获后不可变；任何失败在模型可见历史之前杀死该轮。

**采纳点**：URI-mention + pre-step 快照 + 不可信注入，是跨会话上下文的完整配方；"注入而非链接"天然避免递归快照传播。

## 5. 子代理 Profile Bundles

- **打包**：npm manifest 字段 `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`（`packages/bundle/README.md:5-8`；契约 `packages/boot/app-boot/src/profile.ts:41-81`）。bundle 实体是 patch 行列表，只挂载**休眠** provider —— 绑定工具调用前无子进程。
- **安装**：`dsh plugin --profile <name> add <pkg>` 是 pnpm 转发器 —— 在 profile 目录跑 `pnpm add`，然后按已安装状态**调和** `dsh.profile.bundles`：解析到声明 `dsh.bundle` 的包加入层栈；移除/无 bundle 依赖离开；`update` 激活新声明版本也行（`apps/cli/src/plugin.ts:1-13,33-80`）。依赖构建脚本被阻止，待显式 `allowBuilds` 白名单（`plugin.ts:148-153`）。双锚解析：安装锚先、profile 目录后（`profile.ts:15-20`）。
- **运行时**：profile = 空 entry 列上的有序 bundle patch 层 → 用户 `cordis.patch.yml` → launcher patches（`profile.ts:7-13`）；`dsh-base` 是每个 profile 的第一层。生产 `dsh` 闭包**故意不含**两个产品 provider —— 装 bundle 才把 pin 住的产品运行时拉进该 profile。

**采纳点**："可选重依赖 = 可安装组合层" —— wudao 可把浏览器工具链/重 SDK 作为 manifest 声明的 patch bundle 而非永远链接的依赖。

## 6. Codex 增强

- **非交互权限模式**（`packages/subagent/subagent-codex/README.md`）：`permissionMode` 映射原生 `thread/start` 字段 —— `never`（默认；`approvalPolicy:never`+省略 sandbox）、`approve-for-me`（`on-request`+`approvalsReviewer:auto_review`+`sandbox:workspace-write`）、`dangerously-bypass-approvals-and-sandbox`（`never`+`danger-full-access`，仅显式选择）。无人值守运行时选非审批决定（偏好 `cancel`，回退 `decline`），权限请求以空 turn-scoped 集回答，拒绝 MCP elicitation，**无可法无人值守答案的请求使整轮失败**。早期 `never` 拒绝/`sandboxError` 从有界结构化 stderr 尾部匹配。
- **命名实例**：每挂载行拥有 `providerName`（默认 `codex`），行加载时固定；不同名 + 独立 `permissionMode`/`env`/`disposeGraceMs` 的行共存；每个 `dsh-tool-subagent` 行绑 `provider:<name>` + 自己的 `toolName` —— 模型看到**静态**工具、永远无法经输入选择部署权威；重复经 `DUPLICATE_PROVIDER` 失败。Claude Code 孪生用 Agent SDK 0.3.220，`permissionMode` 默认 `dontAsk`，故意省略 `settingSources` 让原生 settings 权威。

**采纳点**：权限模式属配置（绝非工具输入）+ 无可答提示即快速失败，是 wudao 子代理委派的正确安全形态。

## 7. 其他新项

- **SQLite chunk 行打包**（`93b4b98ef3`；schema 17）：流式 text/reasoning/tool-call chunk —— 每 ≤1024 事件 / ≤1 MiB 一物理行；≥4 KiB 值 Zstd-3 当更小时压缩；`source_event_seqs` 首无符号 varint + ZigZag delta；精确字段白名单使未知形状保持标量。逻辑流与 API 不变。
- **web_search 多查询**：必填 `queries: string[]` 受 `searchMaxQueries`（默认 4）约束；并发扇出、每查询标注答案、rank 交错 URL 去重、全成全败。
- **reasoning_content 每个有推理轮回传**（`583894f7ae`；`serialize.ts:174-193`）：每个含推理 assistant 轮都发（不限 tool-call 轮）以便网关重编码恢复 thinking 签名；无文本轮发 `""` 非 `null`。

## 采纳排序（Top 8）

1. **durable attachment refs + 瞬态请求期 data URL**（F1）—— 字节永不进 session 日志；按模型 `inputModalities` 门控；oldest-first 有界 offload。多模态地基。
2. **命令图片信封**（F3）—— `input.images` 声明 + 执行器准入 + 生产者可见性；消灭静默搁浅附件。
3. **`@[label](dsh-session:...)` 会话引用**（F4）—— 有界不可变快照、不可信框架、`<` 转义；注入而非链接。
4. **Profile Bundles**（F5）—— manifest 声明 patch 层、包管理器转发安装、按安装态调和；重集成变可选组合单元。
5. **子代理非交互权限模式**（F6）—— 配置持有的模式映射原生 approval/sandbox 字段，无可答即快速失败。
6. **命名 provider 实例**（F6）—— 每行一 `providerName`、每行一静态模型可见工具；部署权威永不可被模型选择。
7. **SQLite chunk 打包**（F7）—— Zstd + varint/ZigZag 物理布局；白名单回退防数据丢失。
8. **web_search 多查询**（F7）—— 一个 schema 改动除 MCP 搜索摩擦；有界扇出 + rank 交错去重是可复用合并工具。
