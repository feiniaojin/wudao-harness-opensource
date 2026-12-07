# M-Memory — 长期/短期记忆系统（小精灵自进化基础）

日期：2026-10-24 ｜ 状态：实施中 ｜ 调研基线：60 参考仓 2026-09-25 以来无记忆系统级创新（行业空白 = 超越点，非 parity）

## 问题定义

用户的桌面助手交互跨数周，但每个新会话从零开始：偏好、项目背景、历史教训全部重复交代。"越用越聪明"要求三个闭环：**会话终了自动沉淀 → 新会话自动召回 → 模型可自主存取**。

## 架构（映射四层 context，不建平行系统）

- **短期记忆** = 会话内工作集。已有 AgentState/autocompact 承载非结构化部分；本弧新增 `workingNotes`（结构化便签：fact/decision/pending），压缩时整块保留（不进 cheapest-first 牺牲队列）。
- **长期记忆** = 新 `MemoryStore`（core 纯库）：per-workspace append-only JSONL。
  - 条目：`{ id, kind: fact|preference|lesson|skill, text, tags[], sourceSession?, createdAt, useCount }`
  - id = 内容哈希（去重天然成立：同内容 save = useCount+1）

## 三条管线

1. **工具面**（模型自进化的机制基础）：`memory_save` / `memory_search` / `memory_forget`，走 buildTool fail-closed + 权限管线，写域限 workspace 记忆文件。
2. **自动沉淀**（会话 dispose）：确定性提炼器（无 key 路径）：用户纠正（notice 模式匹配）、/memory save 显式标记、todo 残留转 pending。模型提炼为可选开关（默认关——确定性优先）。
3. **召回注入**：boot 一次，top-k（相关性 = tag/词面重合 + 新近度 + useCount）注入 **system prompt 尾部**（前缀缓存不变量：尾部追加，前缀字节不动）。会话中靠 memory_search 按需检索——**不逐轮重注入**（每轮变尾部 = 每轮断缓存，代价不可接受）。

## 不变量（M24 兄弟条款）

- 记忆 JSONL append-only；forget = 逻辑删除行（tombstone），不改写历史字节
- 注入块走 canonical serializer；块内排序确定性（createdAt+id），字节稳定
- 注入只发生在 boot 与显式 /memory refresh（轮界 + 声明 cache 代价）

## CLI / 桌面面

- CLI：`/memory [list|search <q>|save <text>|forget <id>|refresh|on|off]`；`wudao --resume <id> --ask "..."`（恢复即追问）
- 桌面（小精灵）：MemoryPanel（条目管理 + 开关）；SessionSidebar 每条会话"追问"按钮 = fork + 开场提问；EmptyHero"从历史会话继续"

## 超越点（对标参考项目）

参考项目普遍只有 session 持久化（重放），无一做到"沉淀-召回-模型自存取"三闭环。我们的差异：确定性沉淀（无 key 可用）、字节稳定注入（缓存不受伤）、内容哈希去重（越用越强的 useCount 排序信号）。

## 实施裁决（2026-10-24，接线弧发现）

cli 已有一套 M49 记忆系统（人审 pending 队列 + dream 固化 + refine，14 文件）。两库**物理分离**：新库 `<ws>/.wudao/memory/memory.jsonl`（子目录），M49 原位 `.wudao/memory.jsonl` 不动——M49 的 rewriteAll 记账会整文件重写，共享物理文件 = 例行数据丢失。模型工具面统一换轨到新三件套（M49 的 memory_write/search 不再挂载，模块与 web 面板继续工作，装配点留有一行回滚）。后续收敛弧：M49 人审门可作为新库的 confidence 路径合流。

## 收敛落地（2026-10-29，记忆两库收敛弧）

上一段预判的收敛弧已实施——M49 人审门成为新库的 confidence 路径：

- **core**：`MemoryEntry.confidence: "confirmed" | "pending"`（缺省 confirmed；pre-confidence 存量行读回归一）。pending **不参与注入与检索**（`renderInjection()`/`search()`/`list()` 缺省面只取 confirmed）；`listPending()` 人审队列 + `list({includePending})` 全量面。pending→confirmed 是**单向门**：append 同 id 的 confirmed 行（后行胜），useCount 不动；confirmed 内容再以 pending 存只 bump 强度不回审。tombstone 对两种 confidence 通用。
- **自动沉淀**：`captureAtSessionEnd` 产出 pending（保守教训先入人审队列——「下次会话开始时浮出、用户一次性确认」），确认转 confirmed 才参与回忆。
- **审核面 retarget**：driver `memoryList`/`memoryDecide`/`memoryEdit` 三 op 改读写新库（pending→M49 wire 形 status:"pending"；ok=append confirmed 行、del=tombstone、edit=旧 id tombstone+新 id 重存〔confidence 沿原态〕）；surfaced 语义经新库侧 sidecar（`.wudao/memory/review-surfaced.json`，首次 list 标记）保留。web 两面零改动（op 形状兼容；「长期记忆」段=confirmed 简表、「管理记忆」段=审核+全量）。TUI `/memory ok|del` 与 boot 待审提醒同库。
- **guard 接线**：凭据值/指令覆盖块档门接到新库全部 save 路径（captureAtSessionEnd / memory_save 工具 / /memory save / memoryEdit 改写）；拦截台账锚保持 `.wudao/memory-blocked.jsonl`（web 文案的既定契约），`memoryList.blocked` 计数同源。
- **存量迁移**：`migrateLegacyMemory`（一次性、marker `.wudao/memory/migrated` 幂等）——active→confirmed、pending→pending、kind 映射 fact/preference/skill_note→skill/harness→lesson；凭据值形状硬拦落台账不迁移；装配点=每个 `createLongtermMemoryRuntime`（失能时尊重开关零动作）。
- **M49 调度停用**：dream / auto-refine 自动调度经 `legacyMemorySchedulingEnabled` 门默认关（`WUDAO_M49_LEGACY=1` 回滚态原样可跑；模块文件零删——冻结回滚线）。M49 逐轮召回 lane 在迁移落定后恒空池（单一召回源=新库 boot 注入+memory_search）。旧库文件保留为只读历史。
