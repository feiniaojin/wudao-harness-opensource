# R4 深挖:deepseek-harness 未采子系统

> Date:2026-08-20。委托 Explore 代理,证据 file:line。前三轮已挖:web UI 视觉/交互、KV 稳定、基础架构;本轮:Agent Notes/插件/审批/重试/压缩计费/会话后端/遥测/evals。

## 核心发现

### 1. Agent Notes(RFC 级决策语料+密码学冻结)
- 路径双轴:`.agents/notes/{lifecycle}/{class}/日期-主题.md`;lifecycle=proposed/implemented/rejected(+archived);class 封闭集(feature/bug-fix/simplification/architecture/process/testing),目录树脚本强制。
- **每个非平凡 PR 必须加/更一条 Note**;每条触发**取代审计**(同决策的 active 笔记全/部分取代,不得推迟)。
- 格式门禁:精确头 3 行+生命周期骨架;implemented 禁 proposal 期标题;`## Alternatives considered` 全类型必填("无败者的决策邀请翻案")。
- **冻结档案三元组+清单**:仅 implemented 可归档;英文+.zh.md+.i18n.yaml 三件整体移动,只许插一行 Archived 日期;sha256 进 append-only manifest(--write 先证旧封仍在再添新);封后永不改。
- 策展技能按**未来决策价值**裁剪(非字数/年龄/配额),校准示例钉住标准。

### 2. 插件架构(vendored Cordis,"一切皆插件")
- 双层:静态(cordis.yml,pnpm 包)/可安装(bundle 声明,profile 分层合成);`dsh plugin add`=pnpm 转发+按安装状态协调层表(版本升级获得 bundle 声明即自动激活)。
- **动态(模型写)插件五工具**:cordis_inspect/define/run/stop/undefine;会话作用域,重启即失,不能自动转正;每包用户授权可覆盖未来版本。
- **node:vm 沙箱=诚实转向而非围堵**:禁用 API 变成教学性 trap(抛错并指向合法替代:require→cordis 服务、fetch→ctx.web);compile-only 预检;报错带行号+自修提示("沙箱跑纯 JS,删掉 as const");文档明言"非围堵,当 bash 权限对待"。
- 生成的模型目录:api/client catalog 与文档同一 AST 走查,"模型读的数据与渲染文档不可能分叉"。

### 3. 审批=确定性 fail-closed 缝(无 LLM 分类器!)
- 封闭判决词表:['allowed-once','rejected','cancelled','unavailable']; rogue 返回规范化为 unavailable(问者失败→问题关闭,非工具打开)。
- 'never' 在派发前决定(prepend 监听器无法破坏);政策=日志事件纯折叠(重放即重建)。
- **审计对**:每次 ask 落 approval/asked+approval/decided 轮 enclosed("轮间裸事件与崩溃尾巴不可区分,重载即丢")。
- **KV 感知注入**:政策句以 order:115 注入"保留历史之后,切政策不重写稳定前缀";活切换另走 plugin 源用户消息。

### 4. 重试/超时
- 重试策略按 provider 路由注册时捕获:maxRetries 2/initialDelay 500ms/maxDelay 10s/jitter 0.1;可重试码冻结(空响应/限流/服务器/超时/传输);严格校验(空/重复/未知键即抛)。
- **重试=同一持久历史上开新编号轮**(不在 stream 外包 try):重建相同 provider 请求→KV 复用;Retry-After≤cap 时取代本地退避;每 retry 落非表面事件(共享 retryId);./invariant 机械校验事件轮属与编号连续。
- 工具超时:协作 deadline,过期映射结构化 TOOL_TIMEOUT;调用方 signal 换回,后监听不见 aborted。

### 5. 压缩+token 计量
- thresholdRatio 0.8/retainRatio 0.16(逐字尾)/maxTokens 8192/重试 1;**摘要调用重放会话自身 system+tools+shadowed 消息逐字,指令作末尾 user 追加→复用暖前缀**;`purpose:'compaction'` 走自定义头不碰模型可见体;**摘要不缩小源即拒绝重试**;溢出恢复走 provider 确认的独立路径。
- token-meter:重放感知折叠,4 字符/token 启发;provider usage 仅在规范请求封套匹配时复用;projectedTokens=锚定样本+表面移动增量——**明示为参考值,"不做计费记录不做门控输入"**。

### 6. 会话后端+崩溃修复
- 事件溯源(SessionEvent 即持久单元,无平行消息类型);JSONL/SQLite 双后端共享 PersistenceCoordinator(有界写批,后台失败记一次保留有序批暂停自试)。
- **崩溃修复=合成闭合器而非截断**:崩溃的开轮保留真实事件,补 tool/result+step/end?+turn/end{interrupted} 合成——重载后仍是合法 provider 转录;仅撕碎片段丢弃。
- SQLite 单调 schema 版本,不匹配硬拒;readFrom(seq) SQLite 可寻址(JSONL 全解析)。

### 7. 遥测(反馈门控+瀑布脱敏)
- record 瀑布**零内建规则**("导出数据恰等于部署挂载的规则干净度");抛错监听器扣留该条 fail-closed。
- 交付模式必选披露:full/feedback-only(feedback/record 事件释放前不交)/disabled;**块省略**:每(turn,step)仅首 assistant/chunk 上送(保 TTFT 可算)。

### 8. Evals:无 key 快照回放
- 录一次(带 key)→ 永远无 key 回放:真实子进程路径启动,diff 组装请求/规范化输出/持久日志;**负向提示注入断言**(挂一段"此文本必须不达模型",断言请求头无它);并发 min(5,并行度);政策:每个非平凡变更同 PR 加无 key 快照。

## Top 8 采纳(排序)
1. 冻结档案 Agent Notes(取代审计+sha256 清单+价值策展)→ 升级 M49 记忆
2. 无 key 快照回放 evals+负注入断言 → 升级 evals 包
3. 重试=新轮次保 KV+Retry-After 内吸 → 升级 M58-A 反应层
4. 确定性审批缝(封闭词表+审计对+KV 感知政策注入)→ 与 sidecar 对照精化
5. 遥测反馈门控+零规则瀑布+首块省略 → M11 OTel 排期素材
6. vm 沙箱教学 trap+编译预检 → M69 sandbox-v2 素材
7. 崩溃修复合成闭合器 → 会话恢复精化
8. 单源生成的模型目录 → 扩展面文档化

## 排期落位建议
- **M70 = Agent Notes + 无 key 快照 evals**(1+2,记忆与评估双升级)
- M58--followup:重试新轮次语义(3)
- M64+ 对照:审批缝语义(4)
- 归档:M69(6)、OTel(5)、崩溃修复(7)入各对应里程碑素材
