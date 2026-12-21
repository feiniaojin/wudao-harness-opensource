# 全仓 App 级状态审计（隔离加固弧 T1，2026-12-21）

裁定：**只有设置是全局的，其余全是会话组装态**（memory: only-settings-global-all-session-scoped）。
分类：L=合法全局（设置/连接/跨会话 UI） · V=已 view 源派生 · K=已 sessionId 分键 · **病灶**=无隔离。

## App.tsx 19 处 useState/useRef

| 声明 | 类 | 备注 |
|---|---|---|
| commands | L | 斜杠命令注册表（连接面） |
| resumeRows / resumeIntent / clearPending / settingsOpen / shortcutsOpen / dashboardOpen / newChatPending / changesOpen / computerOpen | L | 弹层/面板可见性 chrome |
| wizardGate / gateStatus / uiMode / themeTouched / accentTouched / composerTip | L | 设置/首跑面 |
| inputHistory | L | **doc-138 产品特性**（项目级 prompt 历史跨会话注入）——曾按裁定分键打翻测试，已回滚标注 |
| editDraft | **K（本次修）** | 按会话盖 key 印，只喂同 key 视图（A「改这段」草稿不串 B） |

## hooks（27 文件 / 75 声明）分类结论

- V 已视图化：use-lane-view（view 源本体）、use-workspace-roots（viewAgentRoot/viewSid）、use-app-actions（view.sid）
- K 已分键：useSessionViews 族（localNotes/armedEdit/forkBadges/forkEcho）、use-composer-drafts（sessionId 分键）、use-branch-face（views 槽）、use-side-lane（op 带 sessionId）
- **病灶修**：ChatColumn ask/mode/live（上轮）、SimpleMode 8 处直读（本轮：view?.X ?? status?.X 回落收敛 + view prop）
- 灰区（P2，记录未修）：use-panel-layout tabs（按根 resetTabs，未按会话）；use-agent-modified（按根重置）；queued/planBoard/pendingAskUser（主车道独有概念，车道视图不渲染——设计内）

## 机器守卫（T2 落地）

`packages/web/tests/state-isolation-guard.test.ts`：扫 src 全部代码行，
`status(.?)(model|mode|live|agentRoot|pendingPermission)` 直读只允许白名单
（view 源本体/设置面/进程观测面/pet 帧/SimpleMode 回落），白名单外出现即红
——**复发家族从 review 责任变成机器责任**。新增面走 view 源或进白名单带理由。

## 复发史对照（三案同源 → 守卫覆盖）
12-19 chip 停旧值 · 12-20 ChatColumn 直读 · 12-20 rootCard 满屏（rootCard 本身是 K 修：归属 sid）
