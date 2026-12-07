# 拖文件给小精灵，跟它下命令——设计（pet-file-command v1）

> 用户反馈（2026-11-29）：「希望拖拽文件到主窗口或者小精灵，然后给小精灵命令，
> 让小精灵完成处理。」
> 状态：设计已与用户对齐（方案 C；两条 ⚠️ 裁决见 §5）。本文是实施前权威 spec。

## 1. 背景与现状（勘察定谳）

「拖文件」已有两段，但都不是用户要的语义：

| 既有 | 现状 | 与诉求的差距 |
|---|---|---|
| 拖到**主窗**输入框 | InputBox HTML5 拖放 → 文件/图片卡 → 主车道处理 | 主车道干活，不是小精灵 |
| 拖到**小精灵**身上（ω99-104/119） | Rust 收宠物窗原生 DragDrop → 30s TTL 白名单 → 广播 `pet-file-drop` → **主窗**消费：read_dropped_file 铸草稿 → 主窗输入框（文件卡+意图 chips） | 事件落主窗，活仍归主车道 |

关键架构事实（已核实）：
- **宠物车道有全套工作区工具**（read/write/edit/shell；只缺 terminal/lsp/MCP 进程单例）——「小精灵处理」执行侧现成。
- **宠物车道跑 `defaultPermissionMode: "auto"`**（「托付在入口处已给」——写/shell 可跑；deny 规则、凭据闸、bypass 免疫安全检查照管）。
- `petSubmit` 是 **text-only v1**（protocol-core.ts 明注「Bubble is a pure send face」）；主车道 submit 已带 `images?/files?` 字段可镜像。
- 宠物窗（pet.html，六态机）迷你聊天已有流式回答与本地 transcript（ω99-201/272）。

## 2. 目标 / 非目标

**目标**：拖文件到小精灵 → 拖入即弹开迷你聊天面、文件挂 chip → 用户打一句命令 →
**小精灵车道**自己处理（工具操作）→ 回答流进宠物窗。

**非目标（YAGNI）**：意图预置 chips（「总结/翻译」快捷条）；拖入文件的历史回显；
inbox 清理策略；pdf/office 解析特化；跨车道拖拽；宠物窗收到主车道拖放。

## 3. 设计

### 3.1 数据流（两条轨，一个入口）

```
拖文件到小精灵（Rust 原生 DragDrop——现状零改）
  → 白名单(30s TTL) + 广播 pet-file-drop {paths:[{path,name,bytes}]}   【现状】
  → 宠物窗消费（监听从主窗迁来）
      ├─ 图片（扩展名表 png/jpg/jpeg/webp/gif → mediaType 映射——宠物窗从
      │     Rust 拿不到 MIME，由扩展名推）：
      │     v1.2 同样 import_dropped_file 复制进 inbox → 挂图片 chip（只持路径）
      │     → submit 时走 petSubmit.imagePaths——服务器从盘读字节铸图块，
      │     客户端全程零 base64
      └─ 其他文件：import_dropped_file（Rust 新命令）
            复制进 <workspaceRoot>/.wudao/attachments/inbox/<UTCms>-<安全名>
            → 挂文件 chip（带工作区相对路径）
  → 拖入即 setInputOpen(true)，chip 行可逐个移除
  → 发送：petSubmit { text: 命令 + 文件锚行, imagePaths?: [...] }
      锚行格式（文档轨，附在用户文本尾部）：
      〔拖入文件〕attachments/inbox/1732886400000-report.csv
      （多个文件多行；小精灵用 read_file/edit/bash 直接操作工作区路径）
  → 小精灵车道处理 → 回答流进迷你聊天（ω99-201 现有流式）
```

**为什么文档走路径锚而不是把内容进上下文**：小精灵是要**操作**文件（改表格/转格式/
分析日志），给它路径它自己用工具读写——① 20MiB 帽不再卡大文件（只传引用）；
② 处理语义正（对原文件副本操作）③ 权限面天然合法（inbox 在工作区内，auto 模式
+ 安全管线照管）。

### 3.2 改动面

| 层 | 改动 |
|---|---|
| Rust（apps/desktop/src-tauri） | 新命令 `import_dropped_file(path) → { relPath }`：白名单校验（复用 ω99-104 的 TTL 名单）→ **复制**（原文件不动）→ 名字消毒（剥路径分隔符、保扩展名、`<UTCms>-` 前缀防覆盖）→ fs::copy → 返回相对路径 |
| 宠物窗（packages/web/src/pet/） | PetApp 挂 `pet-file-drop` 监听；新 chip 行状态（图片/文件两类、可移除、纯 reducer）；拖入即 `setInputOpen(true)`；提交时组装（图片→base64、文档→锚行拼接）。复用 pet-drop.ts 的 `parseDropPayload`/`droppedRejectionKind`（模块保持 PURE，双入口可 import） |
| 协议（protocol-core/wire） | `petSubmit` 加可选 `images?: readonly ImageBlockWire[]`——镜像主车道 submit 的 images 语义；**不开 files/plan**（文档走文本锚，够用） |
| server（packages/server） | petSubmit case 解析 images（与 submit 同款校验器）→ 透传 pet driver 的 AttachmentStore fail-closed 准入；slash 拒绝等车道不变量照旧 |
| 主窗（packages/web/App） | ⚠️ 裁决①：**退役 ω99-119 的主窗消费**——`pet-drop.ts` 的监听/staging/fileSeed/意图 chips 移除，事件唯一消费者改为宠物窗；主窗自己的 InputBox HTML5 拖放**照旧不动**（拖主窗=主车道，拖小精灵=小精灵） |

### 3.3 边界与错误

- **文档轨零大小门**（v1.2 用户令：copy 是本地盘 IO、路径锚不进上下文；v1 误带了图片轨的 20MiB 门）。总数 ≤9 个 chips（v1.1：5→9，部分接纳）。图片：单张 20MiB 估计 + 9 张/累计 20MiB base64（服务器 AttachmentStore 权威准入——供应商真实上限）。
- 拒绝回执：宠物**表情气泡一条**（「这个文件太大啦」式文案）——不弹系统窗、
  不 console-only。
- 白名单 30s TTL 过期（import/read 失败的一种）→ 气泡提示重新拖一次。
- 复制失败（磁盘/权限）→ 气泡报失败，chip 不挂。
- inbox **不自动清理**（never-delete 红线适用于用户文件；体积列为 §6 观察项）。

### 3.4 权限与安全

- 宠物车道 auto 模式现状不动：托付在入口处已给；deny 规则 / 凭据闸（读真实凭据
  仍问）/ bypass 免疫安全检查照管——「托付不等于敞开凭据」。
- 名字消毒防路径穿越（`..`/分隔符剥除；只留 basename + 白名单扩展名之外的
  原样扩展名——**不改写用户扩展名**，只前缀时间戳）。
- 复制不移动：原文件永不被宠物进程改动。

## 4. 测试

- **纯函数**：kind 分类（扩展名表）、锚行格式（多文件多行、换行消毒）、chip 归约
  （增/删/上限）——表驱动单测。
- **PetApp（jsdom）**：drop 事件 → chip 挂上 + inputOpen 弹开；超限/超数拒绝 →
  气泡；移除 chip；提交组装（文本锚 + images 数组形状）。
- **协议**：petSubmit.images 往返（wire parse/serialize）；旧客户端不带 images →
  照旧 text-only（向后兼容钉）。
- **server**：petSubmit images 校验镜像 submit 的测试形状（坏 base64/超帽 → 拒）；
  slash 拒绝不变量复测。
- **Rust**：`import_dropped_file` 带 `#[cfg(test)]` 单测（selection.rs/
  screenshot.rs/pet_layered.rs 既有范式）——白名单拒/名字消毒/复制成功三例；
  外加手动真机探针（拖入 → 路径落 inbox → 相对路径返回）。

## 5. 用户裁决（2026-11-29，已确认）

1. ⚠️① 主窗不再消费 pet-file-drop——拖到小精灵只进小精灵。
2. ⚠️② 协议只扩 images，文档走文本锚。

**v1.1 裁决（2026-11-29 晚，0.5.59 装机试用反馈「拖错了要有地方消除、重新
拖拽、要支持多文件」）**：

3. 撤除面：chip 行尾常驻**「清空」**钮（整组撤、回执随灭、不发不收窗）；逐
   chip ✕ 命中区放大到 20×20px。撤的是「这次要带的文件」，inbox 里的副本
   不回滚（never-delete 红线；副本无害）。
4. 多文件：总数帽 5→**9**（文档轨只是路径锚近乎零成本；图片轨本就有 9 张
   附件预算）；**整批全或无改部分接纳**——装得下的进（保序）、装不下的拒并
   随行回执计数。v1 的全或无是「多文件坏」体感的根因：超帽一个不进，用户
   被迫先手清再拖。
5. v1.1b 长名让位（试用反馈「文件名太长看不到 ✕」）：名字区是 chip 内唯一
   可收缩项（min-width:0 + 省略号），✕ flex:none 恒占位——省略号挂容器上
   时 flex 子项不参与 ellipsis，长名把 ✕ 挤出面板被裁。CSS 契约有源钉。
6. v1.2 文档轨零大小/零格式门（试用反馈「提示文件太大，按理说不应该有大小
   和格式限制」）：实现错误致 20MiB 门误入复制轨（spec §3.1 本就声明路径
   委托不受 20MiB 卡），文档轨撤门。附修：预检的 base64 预算此前把文档字
   节也计入——大文档会误拒后续图片；预算改为只计图片。
7. v1.2 图片走路径（用户问「有必要都转成 base64 吗」——没有必要）：图片也
   复制进 inbox、提交只传路径，服务器经 attachmentSavePaths 从盘读字节并过
   同一 AttachmentStore 准入铸图块（--image 旗标同管线）。宠物链路零
   base64（IPC/WS/内存三处全退役）；协议 petSubmit.images(ref) 退役为
   imagePaths（同包发版，无版本斜窗），服务器守形状 + inbox 前缀两道
   （pet 拖入是此 op 路径的唯一合法来源）。附修：inbox 同名避让（-2/-3
   后缀保扩展名）、消毒截茎保扩展名。

方案选型记录：C（路径委托 + 图片视觉）胜出；A（纯路径）弃——图片场景降级；
B（纯附件字节轨）弃——「处理文件」语义弱（要模型全量重写）、20MiB 帽卡大文件。

## 6. 观察项（装机后）

- inbox 体积增长速率（不清理的代价是否可接受；若失控，后续弧做「归档提醒」
  而非自动删）。
- 小精灵处理拖入文件的经历是否自然进 companion 事件面（practice/beat 原有
  机制应能记录「今天处理了几个文件」——不新做，观察）。
- 文本锚行的措辞是否需要迭代（模型对锚行的 read_file 命中率）。
