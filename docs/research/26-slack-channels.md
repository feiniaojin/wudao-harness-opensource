# CC《Slack》《Channels》差分 — M60 素材筛选(只取高价值)

> Date: 2026-08-18。来源:code.claude.com/docs slack.md + channels.md(自主拉取,用户睡眠授权推进;筛选标准沿用"只取高价值")。

## 关键判断
CC 的 Slack 集成 = **云执行的瘦路由器**(@mention → claude.ai/code 云会话 → GitHub 仓库)——执行模型与我们**不兼容**(我们本地优先,无云)。**可搬的是交互语义,不是架构**:线程↔会话绑定、审批中继、发送者白名单。

## 🎯 选取(→M60)

| # | 语义 | 出处 | wudao 落点 |
| --- | --- | --- | --- |
| 1 | **线程↔会话绑定**:线程内 @mention 汇集线程上下文;进度更新与完成摘要回投线程;View Session 按钮 | slack.md | thread_ts→sessionId 持久映射;摘要回投;"查看会话"= deep-link 到 wudao ui |
| 2 | **权限审批中继**:远端 approve/deny(Channels 的 permission relay capability 同概念) | channels.md | 我们的 ask 门 → Block Kit 按钮(允许一次/本会话总是/拒绝),**5 分钟超时=拒绝(fail-closed)**;bypass 免疫硬步骤同样中继 |
| 3 | **发送者白名单**:非白名单静默丢弃;显式 opt-in | channels.md | settings `slack.allowedUsers/allowedChannels`;v1 配置式(免 pairing 流程),不在白名单静默丢弃 |
| 4 | **非交互会话不卡死**:-p 模式禁用交互专用工具(多选/plan 审批),会话永不等待终端 | slack.md/channels.md | Slack 驱动的会话禁用 ask_user 类交互工具(降级为拒绝+提示),等待类一律走按钮中继 |
| 5 | **入站通道抽象**:channel = 推事件进运行中会话 + reply 工具 | channels.md | 定义 `InboundChannel` 接口(onMessage→steering/submit + reply 路径),Slack 是第一个实现——Telegram/Discord/webhook 后续变便宜( steer 队列 M18 就是现成的入站缓冲) |

## ❌ 不做(裁决)
- 路由模式(Code only / Code+Chat)、"Retry as Code"、Change Repo——我们是单用途本地 harness,无聊天分流。
- Create PR 按钮、GitHub-only 限制——PR 创建走我们自己的工具链,不做 Slack 专属捷径。
- 企业控制(channelsEnabled/allowedChannelPlugins managed 层)——企业层已裁。
- Bun 插件分发/marketplace 安装流——配置式启用即可。
- pairing 配对码流程——v1 白名单直接配置(单操作者场景);多操作者再议。
- iMessage/Telegram/Discord 实现——接口泛化,只做 Slack。

## 架构裁决(写进 M60 spec)
新包 `packages/slack`(Bolt **Socket Mode**——无需公网入站,本地优先兼容);会话执行走 @wudao-org/server 引擎(线程会话=普通 JSONL 会话,/resume 可续);凭据走环境变量引用,永不进 settings。
