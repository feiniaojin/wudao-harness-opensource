# 隔离加固弧——状态档（进行中）

裁定：只有设置是全局的，其余全是会话组装态（memory: only-settings-global-all-session-scoped）。

## T1 审计方法（下一步执行）
1. 扫 `packages/web/src/App.tsx` + 全 hooks 的 `useState|useRef`（grep 清单落 `docs/audit-app-state.md`）
2. 每项三问：换会话该跟换吗？→ 该换：从 view 源派生了吗 / 按 sessionId 分键了吗（useSessionViews 同型）？→ 否=病灶
3. 已知病灶史（对照）：rootCard（已修 12-20）、ChatColumn ask/mode/live（已修 12-20）、chip（已修 12-19）——审计要找**还没炸的**
4. 重点嫌疑（上轮观察）：resumeRows/resumeIntent、editDraft、armedEdit 分键情况、steer/queue UI 态、composer draft（有 useComposerDrafts——查其键）、hero/sched 面态、unread/recents store（跨会话合法？侧栏面=合法）

## T2 结构收口方向
- 合法 App 级白名单：设置态、连接态、跨会话 UI（侧栏/列表/recents）
- 会话态两唯一入口：view 源派生 / sessionId 分键
- lint 型守卫测试：扫声明模式，新增非分键会话态即红（机器责任替代 review 责任）

## 已修三案（证据链）
12-19 chip 七层 / 12-20 ChatColumn 直读主 status / 12-20 rootCard 满屏——同源：App 级单份状态多视图共享。

## Bug2 调查档（/provider 不生效，2026-12-21 进行中）
事实：报错轮 primary=workbuddy/deepseek-v4.1-flash；会话文件 provider_change
glm-5.3 落在报错前（4096 行）。→ 失败 driver 的 modelLive 没吃到重放。
主嫌：**resume 的会话级运行时重放竞态**——某采纳路径 preloadedEntries=undefined
→ freshSessionRuntime（boot=workbuddy/deepseek）+ 异步 replaySessionRuntimeFromFile
自读盘；crash-recovery 的「继续之前的任务」立即续跑在重放落地前发出（且双发
——4168/4169 重复）。resumeFn 本体传 entries 同步重放 ✓；嫌疑面：车道
laneManager.open 的 resumeHistory 路径 / loadHistoryFn 356 行调用面。
下一步：①grep persistence.ts:356 调用面找 preloaded=undefined 的采纳路
②复现钉：采纳后立即 submit → 请求 model 应为重放值非 boot ③修法方向：
采纳缝同步重放（entries 已在手）或 recovery 续跑等 replay 落地。

## Bug2 根因确认（2026-12-21 第二轮）
**车道 driver 构造期从不重放会话运行时**：laneManager.open(sessionId, resumeHistory)
→ createDriverSession 直接以 sessionId=X 构造（无 setSessionId 轮换）→
persistence:356 的采纳重放缝永不触发 → 运行时=base config（boot 默认
workbuddy/deepseek-v4.1-flash）+ sideLanePreset。/provider 落在别的 driver
（或落条目但 lane 后开）时，lane 上的下一轮=boot 模型 → 用户报障形状。
双发「继续之前的任务」= 双 driver 同持 X 各跑一次 recovery 续跑（同会话双
driver 分歧——open-lane 与 main 各自采纳）。
**修法（下一轮实施）**：①laneManager.open 已读 entries——新增
DriverSessionOptions.resumeRuntimeEntries 透传，构造尾同步
swapSessionRuntime(adoptedSessionRuntime(entries, messages))（零竞态）；
②红测：open 有 provider_change 的会话 → 立即请求 → model=重放值非 boot；
③查请求 client 解析是否随 modelLive.provider 换端点（replay 只换 id 不换
client 的话还要补 client 重建）④recovery 续跑双发=同会话双 driver 的结构
病，open-lane 前查 main/lane 已持有性（pickLaneRoute 已做 web 侧；引擎侧
laneFactory 对已持 id 的防御）。

## 收口状态（2026-12-21 第五轮）
五修全推：①孤儿 tool（fd99e517）②车道重放+boot 兜底 ③主权剥链 ④400 双判据
短路 ⑤server 同会话防御（1813fc1f）。四修已装机（⑤随下包）。全 review 落
docs/architecture-review-2026-12-21.md（五根因/防线/待建）。
待办：cli 两红定位（b2uz59buu 跑着）；采纳缝行为契约测试族；R5 反方向裁决。
