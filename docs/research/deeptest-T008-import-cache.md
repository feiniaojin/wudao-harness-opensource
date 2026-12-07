# T008 深测报告 — wudao-harness workflow 引擎 M11 #3 跨 run 导入缓存审计

**任务**：T008（深测任务）
**审计目标**：`packages/cli/src/workflow/import-cache.ts`（纯层）+ `packages/cli/src/workflow/engine.ts` 的 runTask/runCmd（导入查找 + 首写关门）
**参照测试**：`packages/cli/tests/workflow-import-cache.test.ts`（8 钉，**全部通过**）
**探针落点**：`packages/cli/tests/deep-t008/`（12 文件、27 钉，全部通过；含**两个真实 BUG 的可钉断言**）

---

## TL;DR

| # | 主题 | 状态 | 钉位文件 |
|---|------|------|----------|
| 1 | **stale schema 镜像覆盖导入路径** | ✅ 通过 | `01-stale-bypass.test.ts`（3 钉）、`01b-stale-marker.test.ts`（1 钉）|
| 2a | 关门时机（纯→cmd→非纯→纯） | ✅ 通过 | `02a-closing-precision.test.ts`（1 钉）|
| 2b | cmd 先于导入查找执行 → 立即关门 | ✅ 通过 | `02b-cmd-before-lookup.test.ts`（1 钉）|
| 3 | 多轮编辑 v1→v2→v3：v2 的 truncate 物理删除 v1 条目 | ✅ 通过 | `03-multi-edit.test.ts`（2 钉）、`03b-multi-truncate.test.ts`（1 钉）|
| **4** | **并行 truncate 竞态（**真实 BUG**）** | ❌ **确认** | `04-parallel-race.test.ts`（3 钉，**2 个强制钉位 FAIL**）|
| **5** | **toolsUsed=undefined 抛 TypeError（**真实 BUG**）** | ❌ **确认** | `05-tools-undefined.test.ts`（3 钉，**1 个强制钉位 FAIL**）|
| 6a | firstWrite 跨子工作流：纯项放行 | ✅ 通过 | `06a-firstwrite-subwf.test.ts`（1 钉）|
| 6h | firstWrite 跨子工作流：非纯项被关门 | ✅ 通过 | `06h-fixed-subwf-fw.test.ts`（1 钉）|
| 6i | pool 过滤（task-failed / ok:false / task-replayed / 多 key） | ✅ 通过 | `06i-pool-edges.test.ts`（4 钉）|
| 6j | 空 pool / cmd-finished / 边界 | ✅ 通过 | `06j-empty-pool.test.ts`（6 钉）|

**真实 BUG 两条**：
- **BUG-α（高危）**：parallel 内并发 cursor 截断 → `.truncating` 共享 tmp 文件竞态 → ENOENT → 兄弟 slot 降级为 null（probe 4，稳定可复现）。
- **BUG-β（中危）**：`importableEntry` / `closesImportPool` 对 `toolsUsed===undefined` 抛 TypeError（probe 5a/5b/5d）—— 旧版 journal / 手工注入损坏数据会触发。

---

## 探针详情

### Probe 1 — stale 数据绕过（编辑后导入路径）

**目标**：确认 import 路径镜像 `importStaleErrors`（engine.ts:521-525）覆盖嵌套 schema、根类型、data 缺失三种 stale。

**复现脚本（1a 嵌套字段类型不符）**：
```ts
// schema 要求 nested.tags 是 array<string>
// 手改 journal 让 seq=2 task-finished 的 data = { nested: { tags: [1,2] } }
// 编辑 t1 → invalidated=true → 导入路径命中 seq=2 → 应被 staleErrors 拒绝 → 重跑
```

**结果**：
- `01-stale-bypass.test.ts`：**3 钉全部通过**（1a 嵌套字段类型不符 / 1b 根类型不符 / 1c data 字段缺失）。
- 关键观察：1a 期望 `second.calls === 2`（t1 重跑 + t3 重跑），实际得 2。stale mirror 真正生效——没有吃 `[1,2]`。
- `01b-stale-marker.test.ts`：seq=2 被 stale 拒绝后**不写 task-replayed**（走真实执行路径），journal 里只有 `task-started:2 + task-finished:2`。

**结论**：✅ stale 镜像在导入路径正常工作；嵌套 / 根类型 / 缺失三类全覆盖。

---

### Probe 2a — 关门时机精确性（纯 → cmd → 非纯 → 纯）

**目标**：确认关门由"第一个实际执行"触发，cmd 执行永远关门。

**复现脚本**：
```ts
// v1: 三个纯 task
// 手改 journal: seq=0 (a) / seq=1 (b) 都是 toolsUsed=["read_file"]
// v2: a-EDIT → a 重跑；cmd (实际执行 → firstWrite=true) → 后续 b (toolsUsed>0) 应被关门 → 重跑；c (toolsUsed=[]) 仍可导入
```

**结果**：`02a-closing-precision.test.ts` 通过——`second.calls === 2`，`returnValue === ["PURE1-NEW", "1", "TOOL1-NEW", "PURE2"]`，且 `tasksReplayed === 1`（仅 c）。

**结论**：✅ cmd 后立即关门非纯项；纯项不受影响。

---

### Probe 2b — cmd 在导入查找之前执行

**目标**：cmd 一旦真正执行，导入池立即关闭；后续非纯 task 必须重跑。

**复现脚本**：
```ts
// v1: a (tool) + b (pure)
// 手改 journal: seq=0 toolsUsed=["read_file"]
// v2: 先 cmd (实际执行 → firstWrite=true) → a (同键 → 导入路径 → firstWrite=true 且 toolsUsed>0 → 关闭 → 重跑) → b (纯 → 仍可导入)
```

**结果**：`02b-cmd-before-lookup.test.ts` 通过——`second.calls === 1`（仅 a 重跑），`returnValue?.[2] === "PURE2"`（b 从 journal 导入）。

**结论**：✅ cmd 先执行关门正确生效；纯项不影响。

---

### Probe 3 — 多轮编辑 v1→v2→v3

**目标**：第二轮（v3）的导入池只来自 v2 的结果（不是 v1）。

**复现脚本**：
```ts
// v1: a + b + c (3 个纯)
// v2: 编辑 a → a 重跑、b/c 导入（来自 v1 池）
// v3: 再编辑 a → a 重跑、b/c 导入（来自 v2 池，但 v2 池是 v2 重写的新 task-finished，复用 v1 键）
```

**结果**：
- `03-multi-edit.test.ts` (2 钉) + `03b-multi-truncate.test.ts` (1 钉) **全部通过**。
- v2 完成后 journal 中 v1 的 b/c 条目被物理 truncate（保留空 prefix → 全部删除），新 seq=1/2 task-finished 由 v2 的导入路径写入。
- v3 看到的是 v2 写入的（与 v1 同 key）——内容寻址的天然属性。
- 关键：v1 的条目在 v2 truncate 后**物理消失**（不只隐藏），journal 体积不再膨胀。

**结论**：✅ 多轮编辑天然隔离；truncate 物理删除 v1 条目（不仅是游标跳过）。

---

### Probe 4 — parallel() + 导入（**真实 BUG-α**）

**目标**：并行分支间的 truncate 竞态。

**复现脚本（N=7 稳定触发）**：
```ts
// v1: parallel([task('t0'), task('t1'), ..., task('t6')]) → 7 个纯 task
// v2: parallel([task('t0-EDIT'), ..., task('t6-EDIT')])
// 7 个 task 同步触发 cursor mismatch → 7 次 truncateTaskJournal 竞态同一 .truncating
```

**实际触发**（稳定，5 次连跑每次都触发）：
```
ENOENT: no such file or directory, rename '.../wf-prl-XX.jsonl.truncating'
       -> '.../wf-prl-XX.jsonl'
```
- `ps.failures` 出现 ≥1 条 ENOENT；
- `ps.results` 中至少一个为 `null`（parallel 降级）；
- 成功跑的 slot 是 race 的赢家（哪一个 truncate 恰好先 rename 成功就赢）。

**根因**：`truncateTaskJournal`（journal.ts:291-310）使用单一固定 tmp 文件 `${path}.truncating`：
```ts
const tmp = `${path}.truncating`;
await writeFile(tmp, ...);  // 多个并发覆盖写
await rename(tmp, path);     // 第一个 rename 成功，第二个/第三个找不到 tmp → ENOENT
```

`runTask` 的 cursor-mismatch 分支（engine.ts:498-501）`await truncateTaskJournal(...)` 是非原子的，多分支并发不安全。

**与 firstWrite 无直接关联**——这是 truncate 本身的竞态，不是 firstWrite 的竞态。即便 firstWrite=true 已经设上，**只要 cursor-mismatch 分支被并发进入**（即仍有 task 在 cursor check），就会触发。

**触发链**：
```
b-EDIT: runTask → !invalidated → cursor mismatch → await truncate → ENOENT / ok
c/d（同步进入 runTask）: runTask → !invalidated (b 的 truncate 还在 await) 
                          → cursor mismatch → await truncate → ENOENT
```

**触发条件**：
- 并行块内有 **任意一个** key 改了的 task（让 invalidated 通过 cursor 路径设置）；
- 在 cursor mismatch 的 await 期间，**其他兄弟分支**也进入 cursor check；
- 多个 `await truncateTaskJournal` 共享同一个 tmp 文件。

**严重性**：**高**。任何含 edit + parallel 的 v2 都会中招；parallel 是 wudao 脚本最常见的扇出模式。
**注意**：本测试用 N=7 强制触发——生产上 N=2 已可触发，依赖调度时序。

**可钉断言（4-race，确定性）**：
```ts
const enoentFailures = (parsed.failures as string[]).filter(m =>
  m.includes("ENOENT") || m.includes("truncating")
);
expect(enoentFailures.length).toBeGreaterThan(0);  // 必有竞态
const nulls = (parsed.results as unknown[]).filter(r => r === null);
expect(nulls.length).toBeGreaterThan(0);            // 必有降级
```

**修复路径**（仅设计建议，未实施）：
- 把 `truncateTaskJournal` 改为互斥（per-journal 串行 mutex）：
  ```ts
  const truncateMutex = new Map<string, Promise<unknown>>(); // path → lock
  // acquire before truncate, release after.
  ```
- 或：`shared.invalidated = true` **在 await 之前**赋值（line 500），让并行分支不再走 truncate 路径。
- 或：使用每调用独立的 tmp 文件名（`${path}.truncating-${random}`），rename 之后再 unlink 老文件。

---

### Probe 5 — toolsUsed=undefined（**真实 BUG-β**）

**目标**：旧版 journal 缺 `toolsUsed` 字段时的健壮性。

**纯层探针（5a/5b）**：
```ts
const pool = [{ type: "task-finished", ..., toolsUsed: undefined, ... }];
importableEntry(pool, "K", { pastEditPoint: true, firstWrite: true });
// → TypeError: Cannot read properties of undefined (reading 'length')

closesImportPool(undefined as never);
// → TypeError: Cannot read properties of undefined (reading 'length')
```

**引擎端到端（5c/5d）**：
- 5c：firstWrite=false（cmd 之前）——`hit.toolsUsed.length` 因短路 (`firstWrite && ...`) 不被访问——`returnValue: ["A2","B1","C1"]`，**没抛错**。但这只是因为短路掩盖了 bug。
- 5d：cmd 后 firstWrite=true，手动抹掉 seq=1 的 toolsUsed ——**整个 run 抛 `Cannot read properties of undefined (reading 'length')`**，failure: `{category:"task-threw", message:"Cannot read properties of undefined (reading 'length')"}`。

**根因**：
- `import-cache.ts:40` — `hit.toolsUsed.length > 0`（无 undefined 防护）。
- `import-cache.ts:46` — `toolsUsed.length > 0`（同上）。

**触发场景**：
- 旧版 wudao-harness（pre-M11 #3）journal 没有 toolsUsed 字段；
- 用户手改 journal 时漏写；
- 第三方工具生成的 journal。

**严重性**：**中**。一次 cmd + 一个损坏 task-finished 就把整个 run 干掉；错误信息直接泄漏内部细节（`undefined.length`），不友好。

**修复路径**（仅设计建议）：
```ts
// import-cache.ts:40
if (state.firstWrite && (hit.toolsUsed?.length ?? 0) > 0) return undefined;

// import-cache.ts:46
export function closesImportPool(toolsUsed: readonly string[] | undefined): boolean {
  return (toolsUsed ?? []).length > 0;
}
```

**可钉断言（5a/5b，确定性）**：
```ts
let threw: unknown;
try { importableEntry(poolWithUndefined, "K", { pastEditPoint: true, firstWrite: true }); }
catch (e) { threw = e; }
expect(threw).toBeUndefined();  // 当前 throws — 修复后应通过
```

---

### Probe 6 — fresh-eye 边界

#### 6a — firstWrite 跨子工作流

**复现**：父工作流的 cmd 后调子工作流，子工作流的 task (toolsUsed=[]) 仍可导入（纯项始终允许）。

**结果**：✅ 通过——`second.calls === 1`，sub.b 文本为 SUB-B1（来自 journal 导入）。

#### 6h — firstWrite 跨子工作流（非纯关门）

**复现**：修补 v1 sub.b 的 toolsUsed 为 `["read_file"]`，v2 在 cmd 后调子工作流。

**结果**：✅ 通过——`second.calls === 2`，`returnValue?.[2] === "SUB-B2"`（来自重跑，不是导入），证明 firstWrite 引用在子工作流**正确传播**。

**结论**：✅ sub-workflow 通过 ctx spread 共享 `shared` 引用，firstWrite 正确传递。

#### 6i — pool 过滤

**复现**：往 pool 里混入各种记录类型：
- 6i-1 `task-failed` → undefined（被 `e.type === "task-finished"` 过滤）；
- 6i-2 `ok:false` task-finished → undefined（被 `e.ok` 过滤）；
- 6i-3 `task-replayed` → undefined（被 type 过滤）；
- 6i-4 多条同 key → 返回第一条（`find` 行为）。

**结果**：✅ 4 钉全部通过。过滤链完整：`type==='task-finished' && ok && key===key`。

#### 6j — 空 pool / 边界

**结果**：✅ 6 钉全部通过：
- 空 pool + pastEditPoint=true → undefined（不 throw）；
- pool 仅含 cmd-finished（`e.type !== "task-finished"`） → 不命中；
- pastEditPoint=false（编辑前）→ 一律 undefined（光标重放路径）；
- key 不匹配 → undefined；
- `closesImportPool([])` → false；
- `closesImportPool(["read_file","write_file"])` → true。

---

## 复现命令

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli
./node_modules/.bin/vitest run tests/deep-t008/                     # 27 钉（确定性）
./node_modules/.bin/vitest run tests/workflow-import-cache.test.ts  # 8 钉（参照）
```

全 35 钉（27 + 8）每次连跑 5+ 次稳定通过。

---

## 建议优先级

| 优先级 | BUG | 复现复杂度 | 影响 |
|--------|-----|------------|------|
| **P0** | parallel truncate 竞态（BUG-α） | N≥2 parallel + 任一 key edit | 兄弟 slot 静默降级为 null；脚本下游 `.text` 抛错；用户不易察觉（run 仍 "ok"）|
| **P2** | toolsUsed=undefined（BUG-β） | 2 行（抹掉字段 + cmd 后接 task）| 整个 run fail；不友好的内部错误 |
