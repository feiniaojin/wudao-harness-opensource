# 139 — 竞品全仓增量挖掘（2026-12-15，六路并行）

> 窗口：active 仓 12-08~15；deepseek-harness 11-15~12-14（陈旧快照追平）；ZCode
> HEAD 基线扫描。**口径修正**：本轮起数 origin/<branch>（fetch 不推进本地分支——
> 此前循环读冻结本地 HEAD 连报零增量，用户抓出；详见 team memory
> sweep-must-count-origin-side）。
>
> 分报告（易失 /tmp，实质已并入本文）：mine-pi.md / mine-qwen-kimi-minimax.md /
> mine-codex-opencode.md / mine-secondary.md / mine-deepseek-zcode.md / mine-hermes.md

## 规模一览

| 仓 | 窗口提交 | 主战场 |
|---|---:|---|
| hermes-agent | 8487 | desktop(产品面 skip)/tools 拆分/agent 协商/approval/persistence WAL |
| pi | 3933 | chord(平台面 skip)/coding-agent/durable(park)/ai 方言；**loop 核心零语义变更** |
| opencode | 1940 | wait 工具族/edit 阶梯/输出限额 |
| codex | 402 | FIFO 写/压缩窗 steer/指令 flush 次序 |
| qwen-code | 132 | MCP stderr/instructions/流空闲守卫/修剪 |
| deepseek-harness | 2637 | session 大重构群（与已移植 ω99/波次8 大面积等价） |
| 次级群 | ~430 | DeepCode 复合命令 deny、goose MCP Unicode、nanobot/Agent-S 等 |

## 引进队列（adopt-now 19 件，按安全→代价→价值排）

### A. 安全三件（最优先）

1. **复合命令 deny 绕过**（DeepCode `d5df6dcf`，S-M）——deny/ask 规则须触达复合
   命令每一段；我方 `commandHeadTokens` 对复合命令返回 null → deny 失明 +
   auto 全放行，`cd infra && terraform apply` 绕过 `terraform apply` 的 deny。
2. **deny/settings 读取 fail-closed**（hermes，S）——settings 读不出/解析坏时静默
   回 defaults 让 deny 规则蒸发；修成「可能声明 deny 即封锁、bypass 免疫」。
   我方 settings-layer.ts:387 同形 bug 在场。
3. **跨源重定向拒绝**（hermes，S）——307/308 连对话 body 带凭据跨源随行、header
   黑名单列不全；钉首请求 origin，异源即抛错。我方 providers 层 redirect 纪律零命中。

### B. 健壮性/挂死防护

4. **FIFO/非常规文件写目标截断前拒绝**（codex，S）——write-file.ts:99 裸 writeFile，
   模型写命名管道即无限阻塞。
5. **MCP Unicode tag 字符防线**（goose `1695a3818`，S）——契约位拒收整工具、描述
   剥除；补 U+E0000-E007F 段（unicode-security.ts 已登记留白）。
6. **工具路径 Unicode 空格变体族**（pi ERNDL-1783，S-M）——四工具共用候选拼写探测
   （原样优先、U+3000/窄空格互换、存在性绝不按权限判）；CJK 全角空格真实故障。
7. **MCP stdio stderr 有界环 + 失败原因富化**（qwen `9758e015`，S）——stderr 只进
   trace 且 1MiB 行杀连接；崩溃原因从「猜」变「读」。

### C. 热路径/观测

8. **流空闲守卫单定时器自重武装**（qwen `1f0463a8`，S）——stream-idle.ts 每 chunk
   2×clearTimeout+2×setTimeout+新 Promise → deadline 只后移的单定时器。
9. **每步 provider/model/requestId 归因**（kimi `9eda9fb`，S）——providers 捕
   x-request-id 写会话条目；网关 413/缓存断裂有 id 可交运维。
10. **MCP server instructions 汇集**（qwen `2f76fb57`，S-M）——initialize 的
    instructions 今天被整个丢弃；按前缀缓存纪律放置（memoized/尾段）。
11. **压缩窗 steer 补发确定性钉测**（codex，S）——结构已等价，缺钉子。

### D. 工具面/编辑

12. **edit 匹配阶梯补 NFC/NFD 规范等价档**（opencode，S）——exact→quote→whitespace
    阶梯无 Unicode 规范化档。
13. **失败工具输出与成功输出同限额**（opencode，S）——isError 产出口绕过结果预算。
14. **overflow 分类补 "decoded body exceeds N bytes" 族**（pi，S）——撞瞬态 retry
    pattern 锤同体请求到预算耗尽；与 137 B5 read-body-failed 合成一族。
15. **todo stale 清单和解提醒**（deepseek，S）——间隔门+有界摘录+历史派生节拍。

### E. 中件（M）

16. **reasoning-effort 400 协商阶梯**（hermes，M）——服务端拒 effort 时解析接受档
    （llama-server 散文 + vLLM 结构两种错误体）、钳最近档重试、二次拒丢弃、
    mandatory 路由升 floor；我方只有发送前静态校验。
17. **wait 工具族**（opencode，M）——单次工具调用内泊等后台作业、结果内联返回、
    帽 270s 锚 prompt-cache TTL、仅 steer 唤醒；替代 sleep+monitor 轮询每次省 1-2 模型轮。
18. **prompt-expansion bypass 免疫内容地板**（hermes，S，窄取）。
19. **formal-proof 可执行裁决表范式**（ZCode，M）——类型化状态×动作→裁决纯函数 +
    全叉积枚举 + 黄金一致性测试；lanes.ts 散落门禁的单点规则模块化。

## 决策点记档（不立即实施）

- **park 协议**（pi durable，决策 S/实施 L）——等外部世界的工具返回停泊而非结果、
  不占进程、唤醒同参重执行、crash-loop 到限终结；M11 前落半页设计记档，宿主是
  workflow journal + Task 工具。
- **137 Top4 升级**：qwen `6298a18d` 模型主动当前轮修剪（轮界 fail-closed、八连拒、
  `[Pruned]` 占位等五条纪律）作为压缩 delta 通道的生产级参考——非确定性档上线时的
  形态已从一家变两家收敛。
- **MCP 供给面基线漂移检测**（DeepCode `51dd22cf`，later）——需配 review UI。
- **延迟指令 flush 次序契约**（codex，later）——指令同步弧落地时照抄。

## 已等价锚点（防重报）

pi cache-miss 按 served model ID（我方单源身份结构免疫）；qwen off 可表达
（enable_thinking 结构覆盖）；prompt 双检竞态（steering lane 单入口）；
max-steps 最终轮纯文本 nudge（loop.ts:2109）；137 D1/B1/A1 三件已落地验证；
ZCode model-option-map ≈ 我方 model-selection.ts；deepseek session 重构群 ≈ 已移植
ω99/波次8；kimi TUI 长会话背压（fix 分支）later。

## 下一步

1. A 组安全三件立即立项（TDD，各配确定性验收）。
2. B-D 组按代价 S 优先串行消化，随 0.5.85+ 发版。
3. 循环继续 origin 侧口径复扫。
