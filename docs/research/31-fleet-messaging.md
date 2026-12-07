# CC《cross-session-messaging》《agent-teams》差分 — M64 fleet 素材(只取高价值)

> Date:2026-08-18。来源:code.claude.com/docs 两页(自主拉取)。→ **M64 = fleet 包**(agent-memory + 对等消息 + 最小团队)。

## A. 对等消息(独立会话互发)→ M64 核心

| # | 语义 | wudao 落点 |
| --- | --- | --- |
| 1 | **模型工具 `list_agents` + `send_message`**(发现与投递都由模型驱动;人也可以让发) | 同款二工具 |
| 2 | **每会话 UDS 收件箱**:磁盘注册文件+按 OS 用户隔离的 socket;env 暴露给 hooks(`WUDAO_MSG_SOCKET/TOKEN`);自身子进程回投经 token 首帧或进程证据认证;沙箱 unix-socket 开关可禁 | 同款——本地优先,零服务端 |
| 3 | **投递时机**:turn 中工具调用之间读(绝不打断运行中工具);空闲即新开 turn | ≡ 我们 steering 队列语义,天然对齐 |
| 4 | **入站三态** `accept/hold/refuse`(settings `peerInbound`);默认按权限档分类裁决:**bypass 发送方→收方 hold 待批准;bypass 收方仅收 bypass 发方**;hold 上限 100;对话过期默认 5min(`dialogExpiry`,可 never);-p 会话同样持有期限;拒收无声,hold 后的 delivered/denied/expired 回报发送方 | 同款语义(与我们 bypass 免疫教义同构) |
| 5 | **不可信消息语义**(入站消息):不能批准任何东西、不能改配置、命令以纯文本到达、权限提示照常触发;auto 档把"转述的批准"视为不可信输入,sidecar 在投递前审查消息 | 同款——写进收方系统提示与 sidecar 面 |
| 6 | **节流**:每发送方限速;短窗内相同消息丢弃;待读上限 50 | 同款(防消息环) |
| 7 | 命名:/rename 或 --name;缺省 cwd 目录名+后缀;冲突变体名;同名加短标识寻址;`@` 补全列活会话 | 同款(M55 已有 /rename) |
| 8 | `isolatePeerMachines`(跨机需批准;项目文件可开不可关) | ❌ 我们无跨机中继;不做(记接口位) |

## B. 最小团队(teammates)→ M64 批 C(裁剪版)

| # | 语义 | wudao 落点 | 裁决 |
| --- | --- | --- | --- |
| 9 | lead+teammates 各自独立实例;**共享任务表**(文件锁抢占 claim、依赖自动解锁) | M23 板扩展为多进程共享文件 | ✅ |
| 10 | **邮箱 = 每代理一个 JSON 文件**(写入成功才算发送;条目校验,坏条目剔除不阻塞) | `.wudao/teams/{team}/inboxes/{agent}.json` | ✅ 简单可靠 |
| 11 | 命名子代理即 teammate(spawn with name);**subagent 定义可复用为 teammate 角色**(tools/model 生效,定义体追加系统提示;自动加 send_message+task 工具) | roster 角色复用 | ✅ |
| 12 | 权限:teammate 继承 lead 档位;权限提示冒泡到 lead;**计划审批流**(teammate 只读计划→审批请求→批准/驳回带反馈循环) | 权限冒泡 + plan 门 | ✅(与 M37 plan 门联动) |
| 13 | teammate 不继承 /model(有默认 teammate 模型设置);effort 继承 | provider 矩阵 | ✅ |
| 14 | 消息唤醒重试等待中的 teammate;API 错误的 idle 通知带错误文本 | 同款 | ✅ |
| 15 | 显示:in-process 面板(空闲行 30s 隐藏/超 3 折叠)/ tmux/iTerm2 分屏 | in-process 面板 | ✅ in-process;❌ tmux/iTerm2 分屏 |
| 16 | 限制:一队一会话、无嵌套、in-process teammate 无后台子代理、resume 不还原 teammates | 同款限制照抄 | ✅ |
| 17 | TeammateIdle 钩子 | M63 已排(❌ 表改回:补进 M63 或 M64 批 C) | ✅ M64 补 |

## C. agent-memory(M64 原有项,22 号 #6)
子代理持久记忆(memory: project|local|user;首页 200 行/25KB 注入)——与上面合成一个 fleet 包。

## 排期落位
**M64 = fleet 包**:批 A(UDS 对等消息+入站控制+不可信语义+节流+命名)、批 B(agent-memory)、批 C(最小团队:共享任务表+邮箱+teammate 生成+计划审批+in-process 面板+TeammateIdle 钩子)。
