---
name: repo-survey
description: 迁移战役开工时对目标仓做一次结构盘点——包边界、入口、测试布局、构建命令——产出一份带 file:line 出处的结构清单，作为 mission_plan 的事实底座。当你要在陌生或半陌生的仓库上起迁移战役、写计划前缺地形图、或任务反复因"不知道代码在哪"而失败时使用。
---

# repo-survey — 目标仓结构盘点

迁移的第一步不是写代码，是把目标仓的地形摸清。本技能产出一份**结构清单**：
计划里的每个任务都必须能落回清单里的一个坐标（模块/文件）。清单是后面
code-map、diff-replay、acceptance-first 三个技能的共同前提。

## 何时跑

- 战役的第一个任务之前，跑一次，一次成型。
- 之后只在结构变动（新建包/搬迁目录/换 runner）时增量修订，不重跑全量。

## 步骤

1. **圈边界**：用 `read_file` 读根 package.json / tsconfig / go.mod / Cargo.toml
   等工作区清单，回答：这是 monorepo 吗？包列表是什么？包间依赖方向（谁引谁）？
   每个包一句话职责。跨包共享的目录（scripts/、docs/、fixtures/）单独列。

2. **找入口**：对每个包找它的执行入口——bin 字段、main 导出面、CLI 注册点、
   server 启动点。入口决定"从这里往下读"的顺序。用 `glob`（如 `packages/*/src/index.ts`）
   加 `grep`（如 `grep "registerTool|createServer|main("`）定位。

3. **摸测试布局**：测试 runner 是什么（vitest/jest/pytest/go test）？测试放哪
   （colocated 还是独立 tests/）？单文件怎么跑、全量怎么跑、大约多久？
   把"最小绿命令"（能最快确认仓库健康的一条命令）记下来。

4. **记构建/校验命令**：build、typecheck（tsc --noEmit）、lint、单测——每条都
   亲自跑过一次确认可用，注明在哪个目录下跑。跑不通的标红并注明原因。

5. **产出结构清单**：固定模板，落成一份文档（建议 docs/ 下或战役工作区），每个
   条目带 file:line 出处：

   ```
   # <仓库名> 结构清单（survey 日期）
   ## 包边界     <包名> — 职责 — 入口 file:line — 依赖谁
   ## 测试布局   runner / 目录约定 / 单文件跑法 / 全量跑法 / 耗时
   ## 构建命令   build / typecheck / lint（每条注明 cwd 与已验证标记）
   ## 最小绿命令 <一条>
   ```

6. **喂给 mission_plan**：写计划时每个任务标题里带上坐标（包名/文件名），
   例如「cli 包 tools.ts：为 X 增加门」。没有坐标的任务先回清单补坐标。

## 纪律

- 盘点全程**只读**（read_file/glob/grep），不修任何代码。
- 清单里每个事实都要有 file:line 出处；没查到的写 `TODO(未确认)`，不猜。
- 盘点有预算：以"够写出计划"为限，不做全量逐文件走读。
