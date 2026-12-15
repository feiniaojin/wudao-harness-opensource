# 140 — 竞品增量挖掘（2026-12-15 午后窗，七仓 335 提交）

> 窗口校准为 139 消化点（12-15T01:35）起。分报告：/tmp/mine-1215-afternoon.md。
> 規模：pi 171 / codex 50 / opencode 44 / deepagents 25 / openwork 21 / qwen 15 /
> openworker 5 / nanobot 2 / penguin-harness 2。

## adopt-now（3 件，排进 0.5.86 批）

1. **symlink 别名绕过路径规则**（codex `97ba28085d`，S-M，**安全**）——deny/ask
   路径规则对 symlink 别名拼写失明：`normalizePath`（permission-rules.ts:251）纯
   词法匹配，`link/secret`（指向 protected/secret 的链接）绕过 `protected/**` 的
   deny。修法：规则层 realpath 双拼写匹配（词法拼写 + 解析后真实路径都过规则）。
2. **空 content system 消息省略**（deepagents `524faea91`，S）——OpenAI 兼容网关
   对空 content 的 system 消息 400；openai-wire.ts:318 无条件首发 system，空串时
   应省略。
3. **effort 档目录族前缀回退**（qwen `24aab3c1`，S）——dated snapshot/别名
   （`qwen4-max-2026-10-01`）应继承族阶梯；MODEL_EFFORT_PINS 只精确匹配。

## 已等价（防重报）

- deepagents 压缩摘要复用缓存前缀 ≈ M24 暖前缀重放（compaction-summarizer.ts:138）。
- qwen `0dafd425` parked-wait 六条加固规格 → 并入 139 #17 wait 弧验收注记。

## 下一步

0.5.86 批 = 本三件 + 137/139 决策点待办（park 协议设计记档等）。
