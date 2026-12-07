# M79b — web 图片界面(multimodal 展示层)

> 分支 `feat/m79b-web`(自 main `f0abfbe`)。M79 交付了后端与协议类型;本里程碑补上 web 的图片表面:composer 拖放/选择、附件上传换 ref、历史气泡缩略图。范式来自 `docs/research/40-r5-dsh-multimodal-bundles-codex.md` §2(dsh Chat UI:image display)。

## 0. 交付范围与决策

| 项 | 决策 |
| --- | --- |
| composer 图片轨 | 📎 chip 激活(此前是禁用占位)+ 隐藏 `input[type=file] accept="image/*" multiple`;缩略图轨渲染在 textarea 上方;每张 × 移除(IconClose);OS 拖放到 composer 卡片整体生效(深度计数高亮,跨子边界不闪烁) |
| 预检(客户端) | 镜像 store 数字:`MAX_COMPOSER_IMAGES = 9`、累计 base64 ≤ 20MiB(与 core `DEFAULT_MAX_IMAGES`/`DEFAULT_MAX_REQUEST_IMAGE_BYTES` 同数;预算按 base64 计,与 store 一致);非 `image/*` 拒收。超限 → composer 下 transient 提示行,什么都不加、什么都不发 |
| blob URL 生命周期 | 仅浏览器态:`createDraft` 铸 `URL.createObjectURL`,移除/提交成功/卸载时 `revokeObjectURL`(StrictMode 双调用下 mint 全部在 state updater 之外) |
| 提交契约 | `onSubmit(text, images?)` 拓宽为 **draft 租约**(src/attachments.ts `SubmitWithImages`):纯文本路径保持历史同步 void 语义;带图路径 await App,`false`/reject → 轨+文本原样保留(重试),成功才 revoke+清空(dsh: drafts released on success only) |
| App 侧流程 | `client.attachmentSave(inputs)`(一次批量,匹配 store 的累计准入)→ refs → `client.submit(text, { images: refs.map(...) })`;成功 = `started | steered`;`notice`/`noop` 保留轨(driver 自己的 notice 已解释);save 失败 → `⚠️ 图片发送失败` notice。前端命令(/clear 等)带图 → 上传前拒绝。**不预检模型 inputModalities**(客户端无从廉价得知)——带图提交后由服务端 typed `UNSUPPORTED_CONTENT` 错误 surfaced 成 notice |
| 简洁模式 | 排队 lane 是纯文本 park,带图拒绝(notice + 轨保留);注入当前轮走 App 同一路径 |
| 历史气泡 | user entry 可选 `images` 字段(protocol mirror);HistoryItem 的 user case 渲染 `<AttachmentImages>`(message slot)——HistoryList 与 SimpleMode 两个壳共用同一 HistoryItem,一处接入两壳生效;LiveArea 未动 |
| ref → 缩略图解析 | `client.attachmentGet(ref)` → atob → Blob → blob URL,过 **代数计数器缓存**(模块级单例,key = attachmentId):session id 变化 → 整体 dispose(revoke 全部 + gen+1);落在旧 gen 之后的 load 自弃(mint 的 URL 立即 revoke);in-flight 去重;**LRU cap 50**(逐出最旧并 revoke) |
| client 传递 | `AttachmentSource` context(App 提供 `{client, sessionId}`,useMemo 稳定身份)——深树 memo 的 HistoryItem 不穿 props,context 变化恰好只在 session 切换时穿透 memo。无 provider(独立渲染)→ 安静占位符降级 |
| 停靠(ui-review-r2 I1 对等) | 图片轨同文本 buffer 一样有 park/seed 缝:`onImagesChange` 镜像到 App ref;ask/modal 接管输入区时 composer 卸载**不 revoke**(停靠),恢复时经 `imageSeed` 重新领回(同一 blob URL,不重铸);停靠中切 session → revoke 释放(r2 MINOR 对等:不跨 session)。两壳(advanced/simple/buddy)都接线 |

## 1. 代码落点

**web(主体)**
- `packages/web/src/attachments.ts`(新)— 草稿 + 预检 + 读 base64(FileReader)+ `AttachmentImageCache`(gen/LRU/in-flight)。无 React 依赖。
- `packages/web/src/components/AttachmentImages.tsx`(新)— `AttachmentSource` context、`useAttachmentThumb`(loading/ready/error 三态)、`AttachmentImages` 轨。
- `packages/web/src/protocol.ts` — HistoryEntry user 变体加可选 `images`(镜像,见 §2 的协议补注)。
- `packages/web/src/components/InputBox.tsx` — 轨 + 拖放 + 租约提交;发送键在 `sending` 期间禁用;图片在手时空文本也可发(空串 + images)。
- `packages/web/src/components/App.tsx` — onSubmit 拓宽(attachmentSave → submit images)、前端命令拒图、`AttachmentSource.Provider` 包裹(useMemo 在 early-return **之前**声明 —— hook 数不得依赖连接态)、图片轨 park/seed 缝(I1 效应同时播种 text 与 images)。
- `packages/web/src/components/SimpleMode.tsx` / `SimpleComposer.tsx` — submit 转发拓宽 + 排队拒图。
- `packages/web/src/components/HistoryList.tsx` — user case 加轨;空文本纯图轮只渲染轨。
- `packages/web/src/styles.css` — tokens-only:`.img-rail`/`.img-thumb`/`.rm`/`.img-bub{,.pending,.err}`/`.composer.dragover`/`.chip.attach .n`/`.img-notice`。

**cli/server(最小投影补全,见 §3 越界说明)**
- `packages/cli/src/driver/agent-driver.ts` — `HistoryEntry` user 变体 + `appendHistory` 带上 refs。
- `packages/cli/src/tui/resume.ts` — resume 投影保留 user turn 的 images。
- `packages/server/PROTOCOL.md` — history 通道 user entry 可选 `images` 字段补注。

## 2. 协议增量(v1 兼容)

- history 的 user entry 增加可选 `images: [{kind:"image", ref:{attachmentId, mediaType, byteLength}}]`(durable refs,永远不含字节;与 submit envelope 同形)。旧 server/旧会话不带该字段 → 渲染退化为纯文本,完全向后兼容。
- 不新增 op:复用 M79 的 `attachmentSave`/`attachmentGet`/submit `images`。

## 3. 越界说明(记录)

任务书说 "web-only changes"。实际发现:**M79 的后端并未把 image refs 投影到 history 通道**(`appendHistory({kind:"user", text})` 丢弃了 images,resume 投影同样)。若不动它,M79b 的历史缩略图在生产里是不可达的死代码。故补了最小投影(上述 3 处,共 ~10 行,全部加性、可选字段),并有确定性测试钉住(`tests/images.test.ts`、`tests/resume.test.ts`)。server 是 transport-only 无需改动;PROTOCOL.md 补一行。

## 4. 测试(jsdom;mock `URL.createObjectURL/revokeObjectURL`)

`packages/web/tests/m79b-images.test.tsx`(20 个,全绿):
- §1 轨:picker 添加/计数徽标/× 移除(revoke 断言);9 张上限(第 10 张拒 + 提示);累计 20MiB(两张 12MiB,第二张拒);非图片拒;拖放(深度高亮不闪烁、drop 添加、无 drop 的 leave 清除);卸载 revoke 全部。
- §2 租约:成功(App 收到 text+base64 `AQID`、轨/文本清空、drafts revoke);`false` 与 reject 两种失败都保留轨+文本;空文本纯图轮以 `""` 提交且发送键可用;握手 in-flight 期间第二次 Enter 不重复发。
- §3 App 接线(fake ws):attachmentSave 先出(双图 base64)→ reply refs → submit 才出(text + images 顺序=输入序)→ reply `started` → 轨清空;**op 顺序断言**(save 严格先于 submit);save err → `图片发送失败` notice + 轨/文本保留 + 无 submit。
- §4 代数缓存:同 session 两条消息同 id 只 fetch 一次共享 URL;session 切换不复用旧 URL(旧 URL revoke、refetch、新 URL 不同);旧 gen 的 load 返回 null 且其 minted URL 被 revoke;LRU 50 逐出最旧(revoke + 再取 refetch)。
- §5 简洁模式:busy+排队 → notice、轨保留、不 submit。
- §3+ 停靠:ask 接管时轨停靠(不 revoke、不重铸),ask 解除同 session 恢复同一 URL;停靠中切 session → revoke 释放、不跨 session。

更新:`composer-visual.test.tsx`(📎 从禁用占位改为激活)、`flow-visual.test.tsx`(红色纪律清单加入 `.img-thumb .rm:hover` —— 与 parked-chip drop 同族的小型破坏性操作)。cli:`images.test.ts`(+1:user history entry 带 refs / 纯文本轮无该键)、`resume.test.ts`(+1:投影保留 refs)。

## 5. 验证

- `pnpm --filter @wudao-org/web test`:**457 passed / 31 files**(437 基线 + 20 新)。
- `pnpm --filter @wudao-org/web build`:clean(tsc + vite)。
- cli 定向:`tests/images.test.ts`(10)、`tests/resume.test.ts`(9)、`tests/driver.test.ts` 全绿。
- 全链 `pnpm -r build && pnpm -r test`:通过 —— web 457 / cli 1843 / core 712 / providers 246 / server 33 / evals 86 / slack 68 / desktop 21,全绿;`m79b` 期间另修复一个既有 flake(buddy-mode 活动行点击,默认 mtime 跨毫秒边界会翻转排序)。

## 6. M80 跟进候选

- 命令图片信封(dsh research 40 §3):`CommandDefinition.input.images` 声明 + 执行器准入 —— 目前 driver 对命令带图一律 notice 拒绝(正确但粗)。
- Store 写入改原子(tmp+rename,M79 报告遗留项)。
- LiveArea 流式渲染带图(本里程碑按任务书未动 LiveArea)。
- `attachmentGet` 批量化:一条历史多图的会话恢复会串行发 N 个 op;协议加 `attachmentGetMany` 可选。
