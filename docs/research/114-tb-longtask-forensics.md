# 114 — TB 2.1 长程失败任务会话取证（2026-09-25）

> 输入=TB 2.1 全量 29/89=32.6% 的 61 个失败任务中选样 19+2 个会话逐案深读
> （agent=terminus-2，模型=glm-5.3[1m]，每会话读 trajectory.json 全部轮次分析/计划
> + terminus_2.pane 全部命令与输出）。目标不是修 TB，而是为两个**通用能力**设计供证：
> **A. 持久 Python kernel**（是否反复重建计算状态）；**B. Harness 调优层**（计划漂移/
> 中期验证缺失/长输出淹上下文/死循环重试/其他）。
> 结论先行：**A=中**（在探索型媒体/数据分析会话里是 10-30% 墙钟的真税，但对多数
> 头部超时败因无效）；**B=高**（四个假设模式里两个成立、一个被证伪并换成更准的变体，
> 另挖出四个更高频的缺失能力）；另有一个大副产品——**选样里 6/16 个"失败"会话实为
> 判分器自身网络崩溃的幽灵败**，agent 实际已完工且自验通过。

## 0. 一句话裁决

| 设计问题 | 定谳 | 一句话依据 |
| --- | --- | --- |
| **A 持久 Python kernel** | **中**（条件性高） | 21 会话里 5-6 个存在明确的"每次探测重建解释器状态"（同一段视频被重新解码 125 次、1.6MB G-code 被 ≥10 次全文重解析、957MB ISO 被反复重走、SAM 模型被反复重载），占所在会话墙钟 10-30%；但最大的几个超时败因（下载带宽、单轮模型延迟、容器无 Python）kernel 完全帮不上 |
| **B Harness 调优层** | **高** | 假设的 4 个模式实测：计划漂移 4/21（成立但非主因）、从不中期验证 3/21（多为环境所迫；真主因是其变体"验了错误的契约"4/4）、长输出淹上下文 6/21（成立且机制明确）、死循环同命令重试 ≈0/21（**证伪**）；另发现更高频的：轮询烧轮 7/21、单轮延迟灾难 3/21、编辑摩擦 6/21、截止盲视 4/7、模型输出畸形 4/21 |

## 1. 样本与取证路径

- 数据源：`wudao-bench/tb21-jobs-full/<task>/<ts>/<trial>/`，每 trial 的
  `agent/trajectory.json`（逐轮 analysis/plan，带时间戳）+ `agent/terminus_2.pane`
  （tmux 全程录屏，含每条命令与输出）+ `verifier/test-stdout.txt`（判分器真实执行记录）。
- 自制摘要器 `/tmp/tb-digest.py`：剥离 ANSI → 按 shell 提示符切出每条命令与输出尺寸/
  尾行 → 与逐轮推理对齐；重复命令、python 调用、重库 import、数据文件重复加载、
  逐轮间隔统计（模型延迟 vs 工具时间的分解靠轮间 gap）。
- **选样偏差修正（重要）**：计划中的 feal-linear-cryptanalysis、
  schemelike-metacircular-eval 全工作区无产物；gpt2-codegolf、compile-compcert、
  protein-assembly 只有 infra 早死残卷（RateLimit/RuntimeError，<3 分钟）。
  替补同批真实失败；另把每个 reward=0 会话的判分器日志逐一读尾，发现
  **"提前判负"类里近半是判分器幽灵败**（详见 §5-P0）。

最终 21 会话 = 超时类 8（torch-tensor/torch-pipeline/caffe-cifar-10/regex-chess/
fix-ocaml-gc/reshard-c4-data/train-fasttext/video-processing-qjiYCjz）
+ 提前判负意向 8（qemu-startup/build-pmars/protein-assembly/mteb-retrieve/
sam-cell-seg/gcode-to-text/extract-elf/dna-insert）
+ 补充真实提前判负 2（cancel-async-tasks/video-processing-8KmNJte）
+ 通过对照 3（pypi-server/regex-log/sqlite-db-truncate）。
其中：**真实行为失败 11**、**幽灵败 6**、**infra 早死残卷 1**、**通过 3**。

## 2. 行为模式频率总表（N=21；括号=仅计 11 个真实行为失败）

| # | 模式 | 频率 | 强度 |
| --- | --- | --- | --- |
| P0 | 判分器幽灵败（见 §5） | 6/21 | 计分噪声，非 agent 行为 |
| P1 | 计划漂移（方案反复换向/早期决定后期推翻） | 4/21（4/11） | 中 |
| P2a | 从不中期验证（含环境所迫） | 3/21（3/11） | 环境强制为主 |
| P2b | **验了错误的契约**（自验通过但测的不是验收量） | 4/21（4/11） | 高——真实提前判负的 100% |
| P3 | 长输出淹上下文/自身结果被滚出屏 | 6/21（4/11） | 高 |
| P4 | 同一命令原样死循环重试 | ≈0/21（1 轻微） | **证伪** |
| P5a | 轮询烧轮（被动等待各占一次完整模型调用） | 7/21（5/11） | 高 |
| P5b | 单轮延迟灾难（一轮 10-50 分钟） | 3/21（3/11） | 单点致灭 |
| P5c | 终端当内存（cat/sed 重读自己的中间文件） | 3/21（3/11） | 与 P3 同机制 |
| P5d | 编辑摩擦（无 python/sed-perl 改文件连败） | 6/21（4/11） | 中 |
| P5e | 截止盲视（最后 1/3 仍开长任务/无收尾） | 4/7 真实超时 | 高 |
| P5f | 模型输出畸形（乱码/非法 JSON/键名笔误） | 4/21（2/11） | 中 |

### P1 计划漂移 — 4/21

- **torch-tensor-parallelism** turn5→turn6（间隔 2 分钟）：turn5 决定保留
  `[out,in]` 布局只做精修，turn6 整个推翻——"the task's wording refers to columns of a
  mathematical `[in_features, out_features]` weight matrix… Replace the file with a
  concise implementation"，整文件重写第二遍，此前 6 分钟工作全弃。
- **video-processing(qjiYCjz)** turn48（0:31）：核心判定大反转——"The empty-scene color
  map suggests a distinctive yellow structure near x≈480… clearance occurs around frames
  59–60, meaning the likely airborne interval is **substantially earlier than the previous
  62–70 estimate**"，前 30 分钟锁定的跳跃区间 62-70 整体作废换成 55-63。
- **train-fasttext** turn41→43（3 分钟内三次换向）：测大小写不对称 → 决定双写混合语料
  → 又放弃改回纯原文重训；turn43 自己承认 "directly optimizing for the likely raw-text
  private evaluator is more efficient"。
- **video-processing(8KmNJte)** track→silhouette→fixedmask→motion_metrics→hough→
  color_scene 六种分割路数连环切换（命令 [008]-[045]）。

### P2a 从不中期验证 — 3/21，几乎全是"被迫"

- **torch-tensor-parallelism**：容器里根本没有 python（`find / -name python3` 为空），
  243 行分布式代码写完只能 "use shell-level syntax checks"，turn4 被迫宣布
  "runtime validation is unavailable… I will implement the modules directly"，盲写盲交。
- **torch-pipeline-parallelism**：900s 超时只产出 3 个 agent 轮，全部耗在确认
  `python: command not found` 上，`/app/pipeline_parallel.py` 一行未写。
- **regex-chess**：37 分钟 4 轮全在研读 python-chess 源码（en-passant 行为、
  castling legality），最后一轮 turn5 @0:37 才说 "begin writing an expandable generator"，
  解答文件从未诞生。

### P2b 验了错误的契约 — 4/11（真实提前判负的全覆盖）

- **dna-insert**：agent 自验极认真——枚举 15-36nt 臂长、oligotm 精确到
  61.23666/61.310775℃（差 0.074℃）、环形重构成 exact；**但验的是"退火臂"的 Tm**，
  判分器验的是**整条引物**（含 39nt 5' 突出端）的 Tm：`assert 6.531905 <= 5` 失败。
  它最后一次自查（命令[031]）明明跑了 oligotm，只是喂错对象。
- **gcode-to-text**：装 tesseract、4 张图×5 种 psm 交叉验证，18/20 次读作
  `gcOd3`（2 次读 `gc0d3`），按多数票提交 `flag{gcOd3_...}`——判分器期望另一位
  （pytest diff 指向同一字符位）。**验证做了、歧义也看见了，但没有歧义消解策略**。
- **cancel-async-tasks**：自写测试 5 项全过（并发上限/异常传播/取消清理），漏掉
  `cancel_above_max_concurrent` 这一边界，判分器 6 测 1 挂。
- **video-processing(8KmNJte)**：analyzer 在示例视频上校准并"验证"，但判分器在
  example+test 两段视频上全挂——自验样本=训练样本，没测第二段。

### P3 长输出淹上下文 — 6/21（强 4：video-q、video-8K、gcode、caffe）

- **video-processing(qjiYCjz)** turn9 原文承认："its large ASCII output scrolled the
  useful numerical trajectory off-screen. We need retain concise metrics in files"——
  一条 124KB 的 ASCII 渲染（命令[016]）把数值轨迹冲出屏；此后会话自我流放：
  `sed -n '1,260p' /tmp/masks.txt` 类重读命令 ≥15 条，pane 累计 1.38MB。
- **gcode-to-text** turn15/17 连续同款："the long histogram scrolled chunks 4 and 5
  off the visible terminal"、"printing twelve components at once scrolled most glyphs
  out of view"，被迫逐 glyph 重渲染重打印。
- **caffe-cifar-10**：apt 装 600+ 包输出 858KB、curl/aria2 进度条刷屏 200KB+，
  pane 1.41MB；轮询期每轮模型都在重读进度条噪声。
- **train-fasttext**：fastText 训练进度条每 30-45s 全量重绘（pane 1.05MB）。

### P4 死循环同命令重试 — ≈0/21（证伪）

全部 21 会话中"同一条命令原样执行 ≥3 次且无改动"只有 torch-pipeline 的
`python3 - <<'PY'` ×3 全部 `command not found`（轻微）；其余重复命令
（`py_compile`×6、`ls -lh model`×3、`cat /tmp/prebg.txt`×3）都是有意义的重查/改后重跑。
**失败会话的形态是"串行假设链越走越偏"，不是"原地打转"。**

### P5a 轮询烧轮 — 7/21

- **caffe-cifar-10**：67 轮里 ≥30 轮是纯轮询（turn4-19 连续 16 轮盯 apt 下载百分比，
  每轮 55-70s 模型调用只为说"继续等"）；轮均 gap 53s ≈ 墙钟全部——**会话是被
  "模型延迟×轮次数"锁死的，不是被工具时间**。
- **fix-ocaml-gc**：57 轮里 turn22-51 共 30 轮盯 `make -j4` 编译（每 30s 一轮）。
- **train-fasttext**：两轮训练共 ~25 轮进度播报（"Training has reached 45.6%…"）。
- **qemu-startup**：10 轮盯 OpenRC 启动日志。

### P5b 单轮延迟灾难 — 3/21

- **reshard-c4-data**：turn3@0:04:51 → turn4@0:54:31，**一轮 50 分钟**（max gap
  2980s），内容=生成两个共 24KB 的脚本 heredoc+长推理；60 分钟预算被一轮吃掉 83%，
  全量压缩 0:59 才启动，差一步到终点。
- **regex-chess**：单轮 23 分钟（gap 1382s）纯研究 python-chess；全程 4 轮。
- **torch-pipeline**：单轮 350s 占全程 94%。

### P5c 终端当内存 — 3/21（与 P3 同根）

video-q / gcode / video-8K 都把中间结果写 `/tmp/*.txt` 再用 `sed -n`/`awk`/`grep`
反复回捞——因为上一次打印已被后续输出挤出 agent 可见区。**回捞本身又产生新输出、
再挤掉别的东西**，形成带宽税。

### P5d 编辑摩擦 — 6/21

- **fix-ocaml-gc**：改一行 C 代码三连败——python3 不存在 → perl 把 `/*` 当注释
  报语法错 → 最后 `sed -i '650s/.*/…/'` 才成（turn20-21 原文自述）。
- **cancel-async-tasks**：`sed` 插 import 产出字面量 `nimport asyncio`（turn5），
  整文件重写才修好。
- **dna-insert**：perl `$a/$b` 遮蔽 sort 特殊变量，两轮修不出来（turn9-10）。
- 容器无 python3：torch×2、dna-insert、fix-ocaml、regex-log（靠 perl 过关）。

### P5e 截止盲视 — 4/7 真实超时

- **train-fasttext** 0:41（剩 18 分钟）开 ETA 23 分钟的二轮训练；0:58（剩 1 分钟）
  还在启动 autotune 试验。
- **caffe** 0:58 才启动 500 轮 CPU 训练（131s/100 轮，注定跑不完）。
- **reshard** 0:59 才启动 817MB 全量压缩。
- **video-q** 0:48 才写第一版检测器，0:59 还在调打印格式。

### P5f 模型输出畸形 — 4/21

- **train-fasttext** turn16：响应体泄漏内部管线 JSON + 无关日文碎片
  （"つありません自从只要 Pip still running…"），夹杂半截协议对象。
- **caffe** turn29：整轮以原始 JSON 面目出现且命令键拼成 `"keystures"`，等待命令被静默丢弃。
- **qemu-startup** turn3、**gcode** turn8：非法 JSON，命令批未执行，agent 下一轮自认
  "The previous response was not valid JSON, so its commands did not execute"。

## 3. 设计问题 A：持久 Python kernel 的价值 —— **中**（条件性高）

### 3.1 反复重建计算状态的实测证据

| 会话 | 重建了什么 | 频次 | 估算代价 |
| --- | --- | --- | --- |
| video-q | `cv2.VideoCapture` 重开同一段 539KB mp4、重解码 120 帧、重算光流/中值背景/KNN | **125 次** VideoCapture（python 调用 132 次，`python3 - <<'PY'` 原样 ×60） | 每次重解码+重算中间量 3-10s，合计 ≈10-20 分钟 / 60 分钟墙钟（**20-30%**） |
| video-8K | 同上（但学会了写 /tmp 脚本复用） | 21 次 | ≈2-4 分钟 / 23 分钟 |
| gcode | 每个 /tmp 脚本重新解析 1.6MB G-code + 重跑 3D-PCA（`exec(open('/tmp/raster.py')…)` 级联） | ≥10 次，其中两次慢到被 C-c | ≈2-5 分钟 / 13 分钟（**20%**），其中 image4/5 渲染纯浪费 |
| qemu-startup | 每版 ISO9660 解析器重走 957MB 镜像目录 | 8 次，一次卡死被中断 | ≈1-2 分钟 / 10 分钟 |
| sam-cell-seg | 每个 heredoc 重付 `import torch`+SAM 模型加载+图像编码 | python 调用 41 次，完整 convert 重跑 5 次 | ≈5-8 分钟 / 50 分钟（**10-15%**） |
| mteb-retrieve | SentenceTransformer 重载（缓存命中） | 4 次 | ≈30s / 13 分钟（轻） |

反面（kernel 无关的超时败因）：caffe（下载带宽 40/60 分钟）、reshard/regex-chess/
torch-pipeline（单轮模型延迟）、torch×2（容器无 Python，kernel 无从谈起）、
train-fasttext（重训是换语料换超参的假设检验，不是状态重建）。

### 3.2 定谳

**价值=中。** 依据三句：
1. 状态重建税真实存在且可量化（5-6/21 会话、所在会话 10-30% 墙钟；video-q 是极致样本：
   125 次重解码），且"heredoc-per-probe 每次重付 import"是 12/21 个用 Python 会话的
   普遍底税——kernel 对探索型数据分析是**条件性高价值**。
2. 但对头部超时败因（带宽/单轮延迟/缺环境）完全无效，翻转不了大多数失败——它省时间，
   不改命运；单独上 kernel 的预期收益封顶在"多争取 10-30% 预算"。
3. 其最大杠杆其实与 B 交叉：kernel 让"中间结果留驻"成为可能（masks/flow 常驻 RAM、
   增量调参），直接消解 P5c"终端当内存"——建议与结果驻留层一起设计，而不是孤立的
   REPL 附着。

## 4. 设计问题 B：Harness 调优层的价值 —— **高**

### 4.1 四个假设模式的实测裁决

| 假设 | 裁决 | 修正 |
| --- | --- | --- |
| (1) 计划漂移 | 成立（4/21）但非主导 | 多数漂移是有据反转（video-q 的 x≈480 证据链是对的），伤害在于**反转后不回收已弃产物**（torch-tensor 整文件重写） |
| (2) 从不中期验证 | 名义成立 3/21，实质**换壳** | 真实模式是"验了错误的契约"（4/4 真实提前判负）：自验仪式都在做，缺的是**对齐验收语义**（dna-insert 验臂不验全引物；gcode 见到 18:2 的读数分裂仍多数票硬交） |
| (3) 长输出淹上下文 | 成立（6/21）且机制清楚 | terminus 的上下文≈屏幕尾窗，大输出把自己的中间结论挤出可见区 → 触发 cat/sed 回捞 → 回捞再产出输出，形成带宽税（P3+P5c 一体两面） |
| (4) 死循环同命令重试 | **证伪**（≈0/21） | 失败形态是"串行假设链越走越偏"，重试导向的调优（如同命令 N 次告警）瞄准了不存在的病 |

### 4.2 调优层真正该做的（按频率×伤害排序，全部为通用能力）

1. **后台作业编排替代轮询**（P5a，7/21）：长命令挂后台+完成/失败事件唤醒，
   而不是每 30-60s 一轮完整模型调用盯进度条。仅 caffe 一例就能省 ~30 轮 ≈ 25 分钟。
2. **输出卫生与结果驻留**（P3+P5c，7/21）：命令输出默认落盘给"路径+尾摘要"，
   大渲染/日志类输出永不整幅进上下文；命名结果可随取随用不靠屏幕滚回。
3. **预算感知与收尾守护**（P5e，4/7 超时）：剩余时间常驻上下文，50%/80% 里程碑
   主动提醒"产出优先于再探索"；堵 train-fasttext 式"剩 1 分钟还开新试验"。
4. **验收契约对齐辅助**（P2b，4/4 真实提前判负）：任务陈述里的可检条件
   （"Tm within 5℃"、"两段视频"）应被结构化成 agent 可执行的自检清单，
   在提交前逐条对照——不是替 agent 验证，是把"验什么"钉死。
5. **环境无关的结构化编辑原语**（P5d，6/21）：sed/perl 改文件的脆弱性在最小容器里
   是实打实的时间税与错误源；编辑应走 harness 层结构化 diff，不依赖容器内脚本语言。
6. **模型输出 schema 校验+自动修复重试**（P5f，4/21）：畸形轮目前要么静默丢命令
   （caffe `"keystures"`）要么整批作废（qemu/gcode 非法 JSON）；校验失败应触发
   带错误回显的单次重试。
7. **单轮时长护栏**（P5b，3/21）：单轮 >5 分钟未产出首个命令即中断提醒，
   把"50 分钟一轮"拆成"先交骨架再分步填"。

### 4.3 定谳

**价值=高。** 依据三句：
1. 假设的四模式两真一伪一换壳，换壳后的"错误契约验证"对真实提前判负 4/4 全覆盖，
   说明调优层有明确靶子且靶子比预想的更准。
2. 新增四个更高频模式（轮询 7/21、输出淹没 6/21、编辑摩擦 6/21、截止盲视 4/7 超时）
   全部是 harness 侧可观测、可介入的结构性浪费，合计吃掉失败会话 30-60% 的有效预算。
3. 对照组（3 个通过会话，2-10 分钟完赛）反向印证：它们的共性恰是短反馈环+穷尽自测
   （regex-log 自建 40+ 用例 perl 测试矩阵、sqlite 逐字段断言）——调优层要放大的是
   这类行为，而不是替 agent 思考。

## 5. 副产品：P0 幽灵败（判分器侧网络崩溃）— 6/21 选样内

| 会话 | agent 实际结局 | 判分器死因 |
| --- | --- | --- |
| fix-ocaml-gc | 修好 GC bug，全量 bootstrap 通过，40/40 测试过，0:27 完工 | 判分器 git clone HTTP2 断流 + uv 下载隧道错，testsuite 拷贝失败 |
| qemu-startup | Alpine 起机、login prompt 在 6665 端口确认，0:10 完工 | 判分器 apt 404、`curl: command not found`、`uvx: command not found` |
| build-pmars | 源码构建+ncurses 兼容补丁+PTY 调试器全过，`Results: 12 30 8`，0:09 完工 | 判分器 uv 下载 SSL 断流，test.sh 死在第 19 行 |
| mteb-retrieve | 正确模型+revision 排序写出 result.txt，0:12 完工 | 同上 uvx 未装 |
| sam-cell-seg | 48 行全转+独立校验零重叠，0:50 完工 | 判分器 venv `import cv2` 崩 `libGL.so.1` 缺失，收集阶段即挂 |
| extract-elf | （未深读，12 步） | uv 下载隧道错 |

对 61 败池外推：全部 reward=0 会话里判分器日志带 uv/curl 网络死签名的 ≥8 个
（上述+mteb-leaderboard、custom-memory-heap-crash、multi-source-data-merger、
sparql-university、qemu-alpine-ssh）。**这批"提前判负"不是 agent 行为失败**，
且值得注意：其中 agent 侧自验信号（全部自测通过）是准确的——若 harness 把
"自验结论+证据"作为收尾产物上报，这类幽灵败在报告层即可识别。

## 6. 通用能力缺口清单（排序；每条=缺口/证据/通用收益，零 TB 特化）

1. **后台长任务事件化（杀轮询）** — 证据：caffe 30+ 轮盯 apt（turn4-19）、fix-ocaml
   30 轮盯 make、train-ft 25 轮盯训练条。收益：任何长构建/训练/下载用户把
   "等待期模型调用"降为 0，长任务的会话轮数预算解放给实际工作。
2. **输出截流+命名结果驻留** — 证据：video-q 124KB ASCII 挤掉数值轨迹（turn9 自述）、
   gcode 连环 scrolled-out-of-view（turn15/17）。收益：日志/渲染/数据密集用户的
   上下文不再自我蒸发，中间结果按名取用，消除回捞带宽税。
3. **预算感知收尾** — 证据：train-ft 剩 1 分钟开 autotune、caffe 0:58 开训、
   reshard 0:59 开全量压缩。收益：所有限时任务在 50%/80% 线自动切换"保产出"策略。
4. **验收契约自检清单** — 证据：dna-insert 验臂 Tm 不验全引物（判分器 assert 6.53>5）、
   gcode 18:2 读数分裂仍硬交、video-8K 只在训练样本上自验。收益：把任务陈述里的
   可检条件变成提交前逐项核对的机器可读清单，普遍提高"自验=真验"的比例。
5. **持久计算会话（kernel）+ 状态驻留** — 证据：video-q 125 次重解码、gcode ≥10 次
   全文重解析、sam 41 次 python 调用反复 import torch/重载权重。收益：数据分析/
   媒体处理/逆向类会话省 10-30% 墙钟，且与缺口 2 联动（状态在 RAM 不在屏幕）。
6. **结构化编辑原语** — 证据：fix-ocaml 一行 C 三连败、cancel-async `nimport asyncio`、
   dna-insert perl 变量遮蔽。收益：最小环境里文件修改不再依赖容器脚本语言的健康度。
7. **模型输出校验+一次修复重试** — 证据：caffe `"keystures"` 静默丢命令、qemu/gcode
   非法 JSON 整批作废、train-ft turn16 乱码泄漏。收益：畸形输出不再变成静默丢步。
8. **单轮时长护栏** — 证据：reshard 单轮 50 分钟、regex-chess 单轮 23 分钟。
   收益：超长推理轮被拆解，预算不被单点吞没。

## 7. 方法学备注

- 轮间 gap 含"模型延迟+工具时间"之和，无法完全分解；但结合命令自身输出时长
  （如 apt 600 包 858KB 日志、fastText ETA）可判断多数失败会话的 pacing floor
  是模型逐轮延迟而非工具。
- 通过对照仅 3 个且均为短任务（2-10 分钟），不能证明"穷尽自测⇒通过"的因果，
  只作方向性对照。
- 幽灵败的判分器死因（uv/github 下载经 broken proxy）属跑分环境基建，
  已知在修；本报告只把它从"agent 行为失败"池中剥离，不计入能力缺口。
