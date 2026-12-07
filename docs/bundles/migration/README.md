# migration — 迁移工作法技能包（v1）

wudao-harness 的第一个 **campaign-scoped 技能包**（mission bundle）实例。
它把一套迁移战役的作战纪律产品化为四个可挂载技能：随战役声明挂载、随战役
结束卸载——不永久占用会话的技能预算。

## 适用场景

在一个（半）陌生的仓库上跑**迁移类战役**：把某个参考项目的机制/提交搬过来、
或对目标仓做一次有验收纪律的结构性改造。典型信号：任务描述里出现
「从 X 迁移到 Y」「把参考项目的 Z 搬过来」「对齐某某机制」。

## 技能清单

| 技能 | 一句话 |
| --- | --- |
| `repo-survey` | 开工先盘地形：包边界/入口/测试布局/构建命令 → 结构清单喂 mission_plan |
| `code-map` | 特性关键词 → 实现+测试+调用三面清单（file:line）+ 波及评估 |
| `diff-replay` | 参考 diff 拆块 → 逐块适配重放，每块红→绿才算过 |
| `acceptance-first` | 任务先写确定性验收命令，红→绿取证，绿命令进棘轮 |

四个技能有依赖顺序：`repo-survey` → `code-map` → `diff-replay`（+ `acceptance-first`
贯穿每块验证）。

## 安装（一行配方）

bundle 的发现根是 `<工作区>/.wudao/mission-bundles/migration/skills/`。本包在仓内
版本化，安装就是拷贝——在你的**目标工作区**根目录下跑：

```sh
mkdir -p .wudao/mission-bundles/migration/skills && \
  cp -R <本仓路径>/docs/bundles/migration/skills/. .wudao/mission-bundles/migration/skills/
```

包内只有 `skills/<name>/SKILL.md`，**没有 bundle.json**——纯技能包，不声明任何
MCP 面（有 mcp 键的 bundle.json 会被 declare 拒绝，本包从结构上就不会触线）。

## 声明挂载 / 卸载

战役内声明（幂等，可重复执行）：

```
/mission bundle migration
```

或经 `mission_bundle` 工具调用（name 必须满足 `^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$`）。
声明后技能进入当轮 `<available_skills>` manifest 尾部；重名时层级为
**project > bundle > global**（project 同名技能赢）。

卸载随战役生命周期自动发生：战役 abandon / 最终完成即卸载；不想等就开新战役。

## 内容是被钉住的

`packages/cli/tests/m81-migration-bundle-content.test.ts` 用真实 loader
（`loadSkillsUnderDir`）加载本目录：四个技能、name 集合逐字钉死、frontmatter
仅 name/description、每件 ≤120 行。改内容（改名/加技能/动 frontmatter）会先红
这根钉——这是有意的，改完同步更新钉测试即可。
