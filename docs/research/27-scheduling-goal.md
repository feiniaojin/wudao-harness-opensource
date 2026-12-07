# CC《scheduled-tasks》《goal》差分 — M61 素材筛选(只取高价值)

> Date: 2026-08-18。来源:code.claude.com/docs scheduled-tasks.md + goal.md(自主拉取;筛选标准沿用)。这两页语义密度极高,几乎整页可对照落地。

## 🎯 选取(→M61)

### 会话内调度器(scheduled-tasks.md)
| # | 语义 | wudao 落点 |
| --- | --- | --- |
| 1 | **模型可用的 Cron 工具**(CronCreate/CronList/CronDelete;5 字段 vixie-cron,不支持 L/W/?/别名;DOM/DOW 约束时 OR 语义;50 任务上限;8 字符 ID) | 模型工具三件套,同参数语义 |
| 2 | **只在空闲触发**:turn 之间入队(低优先),忙碌时到期不追赶(空闲后补一次,不按错过次数) | 复用 M18 steering 队列做低优先入队——现成机制 |
| 3 | **确定性抖动**:偏移由任务 ID 派生(同任务同偏移);循环任务迟至 min(30min, 间隔/2);:00/:30 单发早至 90s | 同款——避开整点齐射 |
| 4 | **7 天过期**:循环任务最后一次触发后自删,防遗忘循环 | 同款 |
| 5 | 存储:项目目录任务文件,**symlink 拒绝**;kill 开关 env | .wudao/cron.json 同款;WUDAO_DISABLE_CRON |
| 6 | resume 恢复未过期的循环任务 + 未到时的单发 | 会话恢复时重装 |
| 7 | **/loop 语法**:Ns/Nm/Nh/Nd 裸 token 或 "every X" 从句;秒进位到分;不整齐间隔(7m/90m)取整并告知 | 同款 |
| 8 | **动态间隔模式**:省略间隔→代理自选 1m-1h,轮末打印所选延迟+理由;ScheduleWakeup stop:true 即止;连续不续则 ~20min 兜底后结束 | 同款(自调度=模型工具) |
| 9 | **裸 /loop = 内置维护提示词**:先续未完成工作→照料分支健康(PR 评论/CI/冲突)→清理清扫;**不开新倡议;不可逆动作仅限延续转录已授权的工作** | 同款措辞(纪律语义直接继承) |
| 10 | **loop.md 覆盖**:.wudao/loop.md > ~/.wudao/loop.md;25KB 截断;编辑下轮生效 | 同款(两层,项目赢) |
| 11 | 技能作提示词:仅模型可调用技能执行,disable-model-invocation 的以纯文本到达 | 与 M58-B #4 可见性联动 |
| 12 | Esc 只清 /loop 的 pending 唤醒,不影响显式任务 | 同款 |

### /goal(goal.md)
| # | 语义 | wudao 落点 |
| --- | --- | --- |
| 13 | **条件驱动续跑**:每轮末由**小模型评估器**判转录(无工具)→ 三值裁决:not-yet(理由作下轮指引)/met(achieved 条目)/impossible(failed 条目+理由) | 叠在 M23 长任务引擎上;评估器=provider 矩阵最便宜模型,缺省当前模型 effort=low |
| 14 | 设置即开局(条件本身作为首 turn 指令);单会话单目标;替换语义 | 同款 |
| 15 | **停滞守卫**:连续数轮无工具使用→暂停循环、交还控制、目标保持;下个用户提示后恢复 | 同款(配 M48 环检测天然互补) |
| 16 | 条件 ≤4000 字符;状态视图(条件/时长/轮数/token 花费/最近理由);clear+别名;resume 恢复 active(计数器重置);headless -p 跑到底(stream 输出) | 同款 |
| 17 | 评估器本质 = prompt-based Stop hook(受工作区信任门与 disableAllHooks 约束) | 挂在我们的 run-stop 钩子位;同信任门 |

### 持久守护(跨会话触发)
| # | 语义 | wudao 落点 |
| 18 | 无开放会话也能触发(routines/desktop 语义) | **调度宿主 = `wudao ui` 常驻进程**;`.wudao/schedules.json` 持久;到点 headless one-shot 跑,结果落会话日志 + web 状态栏通知 |

## ❌ 不做
- 云 routines(Anthropic 云托管)——无云;GitHub Actions schedule 触发——M58-C 已有 action 封装,不重复。
- Desktop scheduled tasks 独立面板——`wudao ui` 即桌面面。
- 动态 /loop 的 Monitor 工具联动(Monitor 流式行事件)——记为 M63+ 候选(事件推入通道),不在 M61。
- CLAUDE_CODE_DISABLE_CRON 的 provider 分支差异说明——N/A。
