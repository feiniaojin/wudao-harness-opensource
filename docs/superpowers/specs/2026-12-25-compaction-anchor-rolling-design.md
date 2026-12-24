# 压缩锚点滚动 + 开头消息可压（goal-drift 弧）设计

日期：2026-12-25 · 状态：草案（用户口头方向已定：开头消息进压缩 + 末尾保留 + 锚点滚动）

## 1. 问题（用户调研裁定）

用户对压缩算法的调研结论：**开头的几条 user 消息永远不会被压缩，这不对**——目标
漂移后最初目标仍逐字在场且主导摘要聚焦。具体病灶：

1. **headKeep 保前段**（compaction-plan.ts，2026-11-06 KV 缓存弧）：开头一段
   （任务原话+最初探索）每次压缩进 `prior` 原样冻结——理由是前缀缓存头锚定
   （缓存 token 1/10 价）+ 任务原话最值钱。**副作用：开头永生**。
2. **链头冻结**（compactableSpan）：最后一条摘要标记之前的一切=prior 永久免压。
3. **emergency 头钉**：`messages[0]` 永不丢。
4. **摘要锚恒指最初目标**：`autoTaskFocus` 取 focusSource 第一条 user——链式
   压缩后原文已折叠，task line 冻结在摘要里**继续把旧目标带到每个新窗口**——
   目标已变时摘要在固化过时目标。

## 2. 用户裁定的方向

开头几条 user 消息**加入压缩**（不再永生）+ 保留消息列表**末尾** keepRecent 条
（既有语义）+ 锚点滚动（新目标接管）。

## 3. 设计

### 3.1 headKeep 退役

- `planCompaction` 的 headKeep 策略整体退役：`compactableSpan` 的 plan 分支
  （headKeep>0 的起点后移）删除——可压区间从链头之后**立即**开始（开头消息
  属于第一个 span，第一次压缩即折进摘要）。
- `HEAD_SHARE`/`HEAD_MAX_FRACTION`/`MIN_COMPACTABLE_FOR_HEAD` 常量随策略退役。
- **emergency 头钉放开**：`messages[0]` 不再 pinned（droppable region 从 [1,cutoff)
  改为 [0,cutoff)）——终极端截断也能丢首条（摘要 marker 仍 pinned，链纪律不变）。
- 链纪律不变：折过的摘要仍冻结（prior）——缓存纪律与既有窗口链语义零变化。

### 3.2 锚点滚动（task line 重 derive）

- `autoTaskFocus` 语义变更：不再取「第一条 user」，改取 **anchorCandidateOf(span)**
  ——span 内（本次将被折叠的内容）**最后一条实质性 user 指令**：
  - 实质性过滤（启发式，纯函数）：祈使句形状（含动词开头/任务词）/最小长度
    （≥8 字符）/非工具回执、非 [language:] 系统注入、非探索性提问（问号结尾
    且短于 24 字符的排除）。
  - 无实质性指令 → 回落既有行为（第一条 user）——探索型会话不误杀。
- **task line 每次压缩重写**：新窗口的摘要消息 task line = 新锚（近期指令），
  旧 task line 不再骑新摘要——旧目标随原文一起折叠退役。
- 显式 `/compact focus` 优先级不变（手动钉锚最高——既有 M58 §C#2 语义）。

### 3.3 缓存账（诚实声明）

- 开头折进首个摘要的那次压缩：改写点提前到系统提示词之后——**一次全冷轮**
  （整个消息前缀缓存失效，全价重算一次）。此后新摘要成为冻结 prior，缓存
  重新锚定——链式窗口的缓存纪律不变。
- 常驻成本：head 原文的 1/10 价缓存消失，换摘要内的浓缩转述（通常更小）。
- M24 声明义务：本弧是「改写历史的特性」——补偿=首个折叠窗口标注
  `cold turn expected` + 改写点归因（既有断言面零变化，只是改写点位置移动）。

## 4. 不变量（红线）

- 摘要 marker 仍 pinned（链头冻结不破——缓存与 resume 语义零变）。
- keepRecent 尾部保留不变（含 stub floor 的未读保护）。
- emergency 的配对安全（双侧）不变。
- `/compact focus` 显式锚最高优先不变。
- append-only 持久化不变（投影改写，主文件零触碰）。

## 5. 测试

1. 开头消息进 span：首压缩后 messages[0] 是 SUMMARY_MARKER 开头（原文折叠）。
2. emergency：droppable 含 index 0；marker 仍 pinned。
3. 锚点滚动：span 尾部有新指令（"改成做 X"）→ 新摘要 task line 含 X 不含旧
   目标 Y；无实质指令 → 回落第一条 user（探索型不误杀）。
4. `/compact focus` 显式锚仍胜出。
5. 既有压缩测试族全绿（headKeep 相关钉随源演进）。

## 6. 非目标

- 语义级漂移检测（embedding/LLM 判定）——启发式够用，检测弧另立
- 压缩阈值/管线结构调整（cheapest-first 不动）
- resume 窗口链/世界态 diff rider 语义
