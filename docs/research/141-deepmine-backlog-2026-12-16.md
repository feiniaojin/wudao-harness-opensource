# 141 — 存量深挖（2026-12-16：静默期的正确姿势——挖从未深读的积压）

> 增量窗口静默（12-15 10:00 后上游零提交），本轮转深挖从未深读的仓。
> 分报告：/tmp/deepmine-openhands-goose.md、/tmp/deepmine-secondary2.md。

## 规模与重要情报

- OpenHands：窗口 0（快照冻结 10-27，fetch 断）——改审未覆盖积压 398 条。
  **旗舰情报：OpenHands 已变身 Agent Canvas（自托管多 agent 控制中心），agent
  核心迁去 software-agent-sdk 仓——后续挖掘换仓。**
- goose：11-15→12-14 共 205 提交。
- MiMo-Code 30 / reef 491（harness/ 目录零变更）/ langroid 26 / hive 17 /
  deepseek-harness 23（12-14 后）。HarnessX、OpenResearch 零提交。

## adopt-now（4 件，排 0.5.87 批）

1. **request_secret 会话内凭据请求工具**（OpenHands，S-M，**安全向**）——值永不
   入 transcript、ack 后继消息回结果、以 env var 暴露给工具。我方 ask_user 今天
   把「缺凭据」引向把密钥贴进对话 = 主动泄漏向量。缝位：ask-user.ts seam +
   shell.ts env overlay。
2. **技能目录 live 化**（MiMo `128adcb7`，S-M）——目录从 system 尾段搬进持久化
   user-turn 提醒（首帧全量+delta）+ stat 键缓存 + 票根单飞，拆掉
   agent-driver.ts:4763 M63-C「live reload 断前缀缓存所以重启才生效」死结。
3. **压缩终档可执行寻回锚**（MiMo `a2ad358a`，S）——摘要调用自身 overflow 时
   持久化最小兜底摘要（内嵌 history-around + message_id + 确定性文件清单）继续
   轮次，替代 tier-3 emergencyDrop 的裸丢弃终档。
4. **output-limit 的 reasoning-consumed 子分类告知**（goose，S）——机械面已覆盖，
   缺对用户的分类文案（「reasoning 烧尽输出预算未产答案，重发或 /compact」）。

## 决策点记档

- **hive 记忆索引模式**（`ef4779ef`）——LongMemEval-S「索引提醒+agent 自取」
  101/108 vs 注入 96；与 MiMo 技能目录同窗收敛同一模式。记忆弧带评测再选。

## 已等价/负知识

- goose 压缩欠载升级序 ≈ warm-prefix-guard（我方更强）。
- goose 压缩 prompt `<analysis>` scratchpad 踩坑（Claude 系产伪思考标签致失败）
  ——我方单 JSON 契约免疫，**负知识红线**：压缩 prompt 永不加 scratchpad 标签。
- OpenHands 换仓软件 agent-sdk 待网络恢复补真窗口。
