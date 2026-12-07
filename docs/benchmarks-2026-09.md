# wudao-harness 基准测试成绩单（2026-09 马拉松）

> 2026-09-21 → 09-25，八基准全量马拉松。模型：**glm-5.3**（智谱 Coding Plan，anthropic wire）
> 经 wudao-harness 自研线（CLI agent 全工具面 / OpenAI shim 8790）。
> 过程台账：`docs/research/101-industry-benchmarks.md`（完整弧史）；取证报告：110/111/112。

## 一、总表

| # | 基准 | 测什么 | 成绩 | 口径 | 2026 前沿对照 |
|---|---|---|---|---|---|
| 1 | HumanEval | 代码生成基线 | **100%**（164/164 四 provider 矩阵） | 官方判分 | 满分线 |
| 2 | BFCL v4 | 工具/函数调用 | **400/400 = 100%** | 单轮面（AST/parallel/多语言） | 单轮前沿 88.5%；综合榜首 ~75% |
| 3 | Aider polyglot | 多语言代码编辑 | **225/225 = 100%**（JS 49/Python 34/Go 39/Rust 30/Cpp 26/Java 47） | 官方测试通过率 | 榜单头部 60-80%+ |
| 4 | τ²-bench telecom | 多轮客服·可变状态 | **Pass@1 98.7%**（225/228 sims）/ best-of-2 **100%**（114/114） | 官方 evaluator，228 sims | Telecom 最高 99.3%（差 0.6pt，best-2 反超） |
| 5 | SWE-bench Lite | 仓库级 bug 修复 | **260/300 = 86.7%** | 官方 Docker 判定·全分母（no-patch 计入） | 已饱和（前沿 92-97%）；经典强手 60-70% |
| 6 | GAIA validation | 通用助手·多步推理+工具 | **Pass@1 83.5%**（106/127，冻结配置净测）/ 合并 89.8% | text-only 子集 127/165，官方归一判分 | L1 82/L2 73/L3 65；Sonnet 4.5 74.6% |
| 7 | τ-bench retail v1 | 多轮客服（旧代） | Pass@1 **82.6%** / best-of-2 88.7% | 115 全量 | GPT-4o 69.4%（Sierra 论文基线） |
| 8 | Terminal-Bench 2.1 | 终端任务·CLI | **29/89 = 32.6%** | harbor+terminus-2，单次尝试（3 基建幽灵补跑后 89/89 全真实判定） | 前沿 81-84%（Claude/GPT+定制 harness） |


**一句话**：五强一弱——通用助手 / 工具调用 / 代码修复 / 客服对话 / 多语言编码五个面全部第一梯队或满分；terminal 长时重计算段是 glm-5.3 的纯模型纵深缺口。

## 二、各基准细节

### 1. HumanEval — 100%
四 provider 矩阵（glm/kimi/minimax/deepseek）全满分。两阶段通用回退（推理耗尽降级重试+失败全新重试）修复 116 号题。

### 2. BFCL v4 — 400/400
四层通用杠杆：wire 类型规范化（float/tuple/dict→JSON Schema，修 glm 线 71×400 错）→ 生成纪律提示词 → **propose-verify 两阶段**（6 条审计规则：VERBATIM/单位/ITEMS/可选布尔/缺省/格式胜于示例）→ 官方语义近似评分。进程 316→400。

### 3. polyglot 六语言 — 225/225
原 222/225（98.7%）曾定谳"三天花板=模型纵深"——**取证推翻**：三败题（Python paasio/Go robot-simulator/Rust doubly-linked-list）同根因 = harness 4096 默认帽下推理耗尽（见四、关键修复）。修复后重跑三题全绿。

### 4. τ²-bench telecom — 98.7% / 100%
首日接入（tau2-bench v1.0.1 + 429 退避代理 + wudao shim）。仅有的 3 败全在 mms_issue 家族的用户设备终态引导（enable_roaming 3/82），且 trial-1 全过=方差非盲区。分层：mobile_data 100% / service 100% / mms 96.9%。

### 5. SWE-bench Lite — 86.7%
两阶段标准协议：agent 修 bug → git diff → predictions.jsonl → swebench 官方 Docker 评估。300 全量马拉松 30+ 小时，历经三次磁盘事故、一次配额死亡窗、Docker 三崩——全部由收官三件套（补跑 40 牺牲批 + 94 题修复评估 + 终局聚合）追回。有补丁口径 92.2%（260/282）。

### 6. GAIA — 83.5%（净测）/ 89.8%（合并）
- **五波通用优化**：600→900→1500s 超时（三次提额各救回一批满预算题）、curl-first 搜索纪律+3 步支路限制、超时误判 bug 修复（4 题纯误判）、答案格式保真（拼写/顺序/数字形式/全精度）、4096 帽修复交叉收益（4 题空答案复活）
- **冻结配置净测**：61.4% → 83.5%（+22.1pt，全程零判题重试：144 尝试=127 首发+17 基建重试）
- 分级：L1 41/42（97.6%）/ L2 53/66（80.3%）/ L3 12/19（63.2%）
- 取证彩蛋：idx 77 的 agent 识破 GAIA 基准本身转入元搜索；idx 68 为 GT 错拼缺陷（"Ploybius"）判负保留

### 7. τ-bench retail v1 — 82.6% / 88.7%
max_turns 15→40 修复 9 题（+7.8pt）；ensemble 双跑再收 7 题。**四道真败题 transcript 级取证定谳**：3/4 为基准自身缺陷（wiki 与 GT 矛盾 / cancel_reason 枚举掷币 / 模拟器指代误读——75% 通过率的"稳定失败"题实为方差），1 个软性缺口。有效区间 88.7%~91.1%，已贴线。

### 8. Terminal-Bench 2.1 — 32.6%
60 败分解：**26 超时类**（agent 打满 900-3600s：torch 并行×2、compcert、qemu、regex-chess、ocaml-gc 等 1-3 小时重题）+ **34 提前判负**（方案错/半途废；3 基建幽灵经 trial.log 验尸甄别后补跑，补跑后 +1 过）。
败因结构：① glm-5.3 在长时重计算任务的推理/执行速度跟不上（主因，纯模型面）；② terminus-2 为 stock harness——榜单头部全部用定制优化 agent（多轮规划/自检循环），这一层估有 10-20pt 未挖的 harness 调优空间；③ 单次尝试口径下方差题落败。

## 三、口径诚实声明

1. **GAIA**：净测 Pass@1（冻结配置·单发）为头条；89.8% 为跨五波取 max 的过程指标。text-only 子集（127/165，排除 38 题多为图像类）。
2. **BFCL**：100% 为单轮面口径；官方综合榜含 multi_turn 类（前沿才 40-60%），未跑。
3. **τ v1**：双口径并报（Pass@1 82.6% / best-of-2 88.7%）。
4. **τ²**：用户模拟器同为 glm-5.3（官方推荐 gpt-5.2），属可比性 caveat。
5. **SWE**：全分母口径（no-patch 18 题计入 300）；有补丁口径 92.2% 并报。帽修复落在马拉松中途，前段实例跑在修复前 dist。
6. **反 hack 红线**：全程零单题干预、判分器零改动（GAIA 官方归一逻辑逐字核对）；多波重试全部披露口径。

## 四、关键 harness 修复（跨基准复利）

| 修复 | 根因 | 复利 |
|---|---|---|
| **4096 默认帽 → registry 双档 16384/32768 + escalateTo 主驱动接线**（`e5537dc8`） | glm-5.3 anthropic 线 adapter 缺省 max_tokens=4096，模型首个工具调用前烧满纯推理被 stop:length 切断；恢复梯 escalateTo 在 core 完整实现但主驱动从未传 | polyglot +3（→100%）/ GAIA +4 / SWE 批比例 16-17/20→19-20/20——一次修复三线兑现 |
| τ shim 瞬时错重试 | 上游网关 502/断连污染判分 | τ v1 +7 题 |
| 超时提额阶梯 600→900→1500s | 满预算题被强杀 | GAIA 累计 +6 以上 |
| 超时误判 bug | TimeoutExpired 直接判空，答案已在盘 | GAIA +4 |
| SWE 管线（增量跳过/单批评估/Phase 1.5 即清 repo/10GB 守卫/Docker.raw 稀疏回收） | 磁盘×并发包络三次击穿 | 300 马拉松跑通 |

## 五、资产清单

- 跑分器全家：`scripts/bench/`（humaneval/bfcl/polyglot-multi/tau/tau-ensemble/gaia/swe-docker/swe-pipeline/wudao-openai-shim）+ wudao-bench 工具（tb21-driver/tb21-direct-proxy/tau2 全套）
- RL 训练轨迹导出器：`scripts/dev/export-trajectory.mjs`（旁路读 session ledger → episode 轨迹 + reward 对齐）
- 取证报告：`docs/research/110-*.md`（CC 上游增量）、`111-tau-failure-forensics.md`、`112-polyglot-failure-forensics.md`
- 完整过程台账：`docs/research/101-industry-benchmarks.md`
