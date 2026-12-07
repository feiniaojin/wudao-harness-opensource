# 真实连接组数据弧（M-Fly L2）——FlyWire + MaleCNS 引入设计

日期：2026-11-19 ｜ 状态：已拍板（用户令：数据源、工具与生态都要与时俱进引入；
边表不进 git 指不提交——运行时下载、工作区缓存完全可行，但**要提供下载链接，
打包时必须打进去**）

## 0. 宪法条款升级

原条款：「FlyWire 原始边表不进仓库。」
升级为：**「原始边表不进 git（不提交）；构建期下载 + 提取紧凑子回路产物；
产物打进安装包；下载链接与版本钉在 manifest 里随产品发布。」**

理由（用户令）：真实数据源必须与时俱进引入，尤其是雄果蝇全中枢神经系统
（2026-09 完成，Google+HHMI）——脑+腹神经索全连接组，「这么全面不能错过」。

## 1. 数据源清单（全部公开、CC-BY 类许可、可商用需署名）

### 1.1 FlyWire FAFB v783（成年雌果蝇全脑）

- **出处**：FlyWire consortium（Princeton）。Dorkenwald et al. 2024（连接组）、
  Buhmann et al. 2021（突触检测）、Eckstein/Bates et al. 2024（神经递质预测）。
- **规模**：~138K 神经元、~50M 突触（校对子集）、~130M 突触点（全量）。
- **许可**：CC-BY 4.0。
- **下载**（Zenodo record [10676866](https://zenodo.org/records/10676866)，版本 783.0）：

| 文件 | 大小 | 用途 | 引入 |
| --- | --- | --- | --- |
| `proofread_connections_783.feather` | 812 MB | 校对过的神经元对级连接（syn_count + 六种神经递质概率/neuropil） | ✅ 构建期下载 |
| `proofread_root_ids_783.npy` | 1 MB | 校对神经元 ID 表 | ✅ 构建期下载 |
| `per_neuron_neuropil_count_pre/post_783.feather` | 16/223 MB | 每神经元每 neuropil 突触计数 | ✅ 构建期下载 |
| `flywire_synapses_783.feather` | 9.0 GB | 全量突触点（含坐标） | ❌ 不引（坐标对接线仿真无用途；连接表已含全部拓扑信息） |

### 1.2 MaleCNS v1.0（成年雄果蝇全中枢神经系统，2026-09）

- **出处**：FlyEM（HHMI Janelia）+ Cambridge + MRC LMB + Google Research。
  <http://male-cns.janelia.org>
- **规模**：~166K 神经元、~125M 突触、**脑 + 腹神经索（VNC，含运动侧）**。
- **许可**：CC-BY。
- **下载**（Google Storage `gs://flyem-male-cns/v1.0/connectome-data/flat-connectome/`，
  HTTPS 直达 `https://storage.googleapis.com/flyem-male-cns/v1.0/connectome-data/flat-connectome/<file>`）：

| 文件 | 大小 | 用途 | 引入 |
| --- | --- | --- | --- |
| `body-annotations-…-minconf-0.5.feather` | 14 MB | 神经元注释（type/superclass/somaSide——MBON 97/PPL1 16/PAM 316/KC 4064） | ✅ 已下载 |
| `body-neurotransmitters-…feather` | 43 MB | 每神经元神经递质预测汇总 | ✅ 已下载 |
| `connectome-weights-…-minconf-0.5.feather` | 1.1 GB | 全连接图（segment 对 + 权重） | ✅ 构建期下载 |
| `syn-points/syn-partners/tbar-neurotransmitters` | 6.8–12.7 GB | 突触点坐标/对级原始 | ❌ 不引（同上） |
| EM/分割体积（neuroglancer 格式） | 数百 GB | 图像体数据 | ❌ 不引 |

### 1.3 生态（选读参考，不进产品）

- awesome-fruit-fly-connectome（GitHub 策展清单）——选型地图。
- Fruit Fly Brain Observatory（fruitflybrain.org）——功能逻辑探索生态。
- neuprint-python / navis——查询与形态学工具（提取脚本的参考实现来源）。

## 2. 提取策略——紧凑子回路产物（构建期一次，产物进包）

原始表 GB 级、安装包 88 MB——**打进包里的必须是按回路族提取的紧凑产物**：

```
scripts/connectome/extract.py          # 构建期提取器（Python + pyarrow 流式读）
  ├─ FlyWire: neuropil 前缀 "MB_*" 切蘑菇体子回路
  │    （KC→MBON/DAN→compartment 连接 + syn_count + da/glut/… 概率）
  ├─ MaleCNS: type 注释切 MB 子回路 + VNC 运动侧 motif（DN→运动神经元）
  └─ 产物: packages/companion/data/<name>.json（版本化+来源元数据内嵌）
```

产物形状（每族一个 JSON，目标单个 < 2 MB、总量 < 8 MB）：

```jsonc
{
  "schema": 1,
  "source": {                       // 来源四件套——永不丢
    "dataset": "flywire-fafb",
    "version": "783.0",
    "url": "https://zenodo.org/records/10676866",
    "license": "CC-BY-4.0",
    "extractedAt": "2026-11-19T…",
    "sha256Inputs": { "proofread_connections_783.feather": "…" }
  },
  "compartments": [ … ],            // 真实 compartment 拓扑（替代/校准 literature 表）
  "connections": [ … ],             // 神经元对级：pre/post/synCount/neurotransmitter 概率/neuropil
  "neurons": { … }                  // 涉及神经元的类型注释（KC/MBON/DAN/…）
}
```

**与现架构的接缝**：companion 的 `wiring/literature.ts` 已把「结构表」与「动力学
代码」分开（换表不改码）。本弧新增 `wiring/real.ts`：同一 CompartmentSpec 接口、
数据从提取产物加载；`defaulted` 的条目（α2/α'1 归属等）由真实数据钉死或推翻。
运行时无产物/产物损坏 → 回落 literature 表（fail-safe，与 settings 读档同纪律）。

## 3. 打包与下载链接（用户令的两面）

1. **打进包里**：提取产物 JSON 随 `build-sea.mjs` 进 sidecar-resources
   （`connectome/` 目录），离线开箱即用真实拓扑。
2. **提供下载链接**：产品「关于」页列出数据源+版本+许可+URL（CC-BY 署名义务
   的落地）；manifest 内嵌 sha256 供校验。
3. **运行时升级**（后续弧）：检查 manifest 版本 → 提示可重新提取（不在 v1 做
   自动下载——88 MB 包 + GB 级源的自动更新是产品决定，不擅自做）。

## 4. 署名义务（CC-BY 的落地）

设置 → 关于页新增「大脑数据来源」块：
- FlyWire consortium（CC-BY 4.0）+ Zenodo 链接
- FlyEM/HHMI Janelia + Cambridge + MRC LMB + Google Research（CC-BY）+ 项目链接

## 5. 验收

- 提取器确定性：同输入 → 逐字节相同产物（sha256 钉）。
- 产物完整性：MB compartment 覆盖 ≥ literature 表的 15 compartment；每
  compartment 的 DAN/MBON 计数与 Aso 2014 普查对账（差异如实记录——真实数据
  与普查的出入正是本弧的科学产出）。
- 接线不回归：companion 全量测试绿；产物缺席时回落 literature 表（新增断言）。
- 安装包体积增量 < 10 MB。

## 终拍（2026-11-19 晚）——FlyWire 产物落地

- 下载收口：852MB proofread_connections_783.feather（8 段并行 + seg7 定点续传）。
- 提取器 v2（FlyWire 路径补 MaleCNS 244MB 教训）：同对聚合 + 紧凑三元组 +
  ≥3 突触阈；代表分区=最大单行所在 neuropil；修后脚本字节确定性验证过。
- 产物：flywire-mb-v783.json 4.4MB——106,668 边（129,690 原始行聚合）、
  10,794 神经元、8 MB 分区（左右对称 17973/17983，生物学自检 ✓）。
- 双数据集随包：malecns 4.1MB + flywire 4.4MB ≈ 8.5MB（连接组底座全量）。


## 接线终拍（2026-11-20）——census 进运行时

用户报障「打包的时候没把果蝇大脑打进去」：查实**数据在包里**（dmg 挂载逐
字节验证：Resources/sidecar-resources/node_modules/@wudao-org/companion/
data/ 双 json 在场，装机布局 require.resolve 桩包解析腿实测通过）——真缺口
是**运行时零消费**（loadRealConnectome 只有测试在调）。

接线（census 层——诚实分层）：
- runtime 懒加载 loadRealConnectomes → census 闭包缓存（缺席/损坏 → null，
  回落 literature 表不变）
- 快照 brain 面：datasets/neurons/edges/DAN 多巴胺 100% 交叉验证——
  /pulse 卡渲染一行「果蝇大脑：malecns+flywire · 15,286 神经元 ·
  325,856 连接 · 多巴胺神经元 100% 交叉验证」（用户可见判定面）
- 好奇心轮盘加大脑方向（census 在场才出）：「你脑子里有一份真实的果蝇
  连接组（…4,492 神经元 219,188 连接）——挑个角度看看它」

诚实边界：census 是读出面，不改回路动力学——**用真实边表替换 motif 级
仿真是下一弧的研究题**（compartment 级 ODE ↔ 神经元级图的桥接是真研究，
不假装接上）。回路的符号/结构真源仍是 Aso 文献表（已由 MaleCNS 对账钉死）。
