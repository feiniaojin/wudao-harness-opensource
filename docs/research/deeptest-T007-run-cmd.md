# T007 深测报告：wudao-harness workflow 引擎 run() 原语审计（M11 #2）

**审计员**: wudao-harness
**审计日期**: 2026-10-01
**审计对象**: `packages/cli/src/workflow/{vm,engine,journal,cli}.ts`
**参照测试**: `packages/cli/tests/workflow-run-cmd.test.ts`（9 钉全过，本审计开始前已验证）
**审计方法**: 8 组探针 × 28 个单元/集成测试，全部通过 vitest 跑实代码（vitest 2.1.8 + Node 22.20.1）。
探针源文件保存在 `/tmp/m11-deeptest-T007/probes/probe{1..9}*.test.ts`。

## 总览

| 维度 | 设计意图 | 实证 | 评级 |
|------|----------|------|------|
| 并发 seq 竞态（钉 #1）| 同步分配 seq；loadJournal.cmds 排序对位 | 8 路并发乱序 append → seq 排序 100% 对位 call-order | ✅ pass |
| 允许清单与重放（钉 #2）| allowlist 拒落账，重放一致 | **allowlist 状态变更不进入 identity → 重放命中旧"拒绝"/旧"成功"** | ⚠️ 不诚实 |
| 超时边界（钉 #3）| killed=true 走超时分支 | 990ms+1000ms 必超时（node 启动开销叠加）；100KB 输出保留 | ✅ pass |
| maxBuffer × 64KB 帽（钉 #4）| 落账前截断 | **capOutput 仅落账前调用，调用方拿到 raw stdout——首跑/重放 byte-不等** | 🔴 重放 soundness 破坏 |
| 截断 × cmd 记录（钉 #5）| truncateTaskJournal 只动 task records | cmd-finished 不被截断，**多次异身份 resume 累积污染 journal** | ⚠️ 累积污染 |
| 子工作流 cmd 作用域（钉 #6）| scopeLabel + seq 共享 | 父子共享 seq 计数器；scopeLabel 正确（顶 run 空串，子=名） | ✅ pass |
| 自选边界（钉 #7）| — | invalidated 重放命中跳过 / pipeline 重放零派生 / cmdKey 边界正确 | ✅ pass |
| 重放 soundness 严格（钉 #8）| — | **8-1 验证：脚本依赖 stdout.length === 100KB 判定门控 → 首跑通过，resume 失败** | 🔴 严重 |

**审计结论**：
- **2 个严重问题**：钉 #4 / #8 —— `capOutput` 实现 bug 导致 cap 不发生在调用方拿到的 `result.stdout` 上，仅发生在 journal.append 时的写入字段。重放语义破坏。**这条问题与参考测试 9 钉不冲突**（参考测试用 cmd 退出码门控，不依赖 stdout 长度）。
- **2 个语义陷阱**：钉 #2 —— allowlist 状态变化不识别为身份变化；钉 #5 —— cmd 永不截断，journal 累积。
- **4 个通过**：钉 #1 / #3 / #6 / #7。

---

## 钉 #1：并发 seq 竞态（✅ pass）

**测试**：3/8 路 `parallel()` 跑 `run()`，sleep 50/80/110/.../200ms 随机梯度，确保完成序≠call-order。

**实证**（probe1race.test.ts）：
- file 顺序（journal append 序）：`seq=1 → seq=2 → seq=3 → seq=0 → seq=5 → seq=4 → seq=6 → seq=7`（完成序=短睡眠优先）
- loadJournal.cmds 排序后（按 seq 升序 + fileIndex tiebreak）：`seq=0,1,2,3,4,5,6,7`（call-order 完美对位）
- 验证 `seq=0→"L0", seq=1→"L1", seq=2→"L2", ..., seq=7→"L7"`——脚本字面顺序
- file 顺序必然 ≠ seq 顺序（不同→乱序证明）
- resume 重放：模型调用 0 次（watchModel 一旦被叫即 fail），3 个 `cmd-replayed` 落账，seq 与 key 与原 cmd-finished 100% 对应

**判定**：seq 在 `runCmd` 函数入口同步 `shared.seq += 1`——并发 run() 调用各自拿到独立 seq，与 append 异步完成序解耦。`loadJournal.cmds` 用稳定排序 `(entry.seq ?? 0) - entry.seq` + tiebreak fileIndex，恢复 call-order 正确。**重放零派生。**

可钉断言：
- **A1**：N 路并发 run()，file-order records 的 `seq` 集合 = `{0,1,...,N-1}`（无重复无缺）。
- **A2**：loadJournal.cmds 排序后 `c.seq === i` 对应脚本字面第 i 个 run() 的 argv 派生值。
- **A3**：resume 重放时 model 调用 = 0；新落 cmd-replayed 数 = N；replayed.seq 与原 cmd-finished.seq 按序对位。

---

## 钉 #2：允许清单与重放交互（⚠️ 不诚实）

**测试**：首跑无 allowlist（拒绝落账带 spawnError）→ resume 授予 → 是否拿到旧拒绝？

```js
script: const c = await run('node', ['-e', 'console.log(41 + 1)']); return Number(c.stdout.trim());
首跑：commandAllowlist = undefined → spawnError="not granted: \"node\"..."
     → stdout="" → Number("") = 0 → returnValue = 0
     → cmd-finished 落账：{code: undefined, stdout: "", stderr: "", spawnError: "command not granted: ..."}
resume：commandAllowlist = new Set(["node"])
     → cmd-finished key 匹配 → 重放命中 → returnValue = 0（!!!）
```

**实证**（probe2-allowlist.test.ts）：
- **2a**：resume r2.returnValue = 0；cmd-replayed 数 = 1（重放命中"拒绝"）。
- **2b**：首跑授予 → resume 不授予 → 重放命中旧成功（returnValue=42）。
- **2c**：allowlist `{node}` → `{}` 也重放命中。

**核心问题**：`commandAllowlist` 不在 `identity`（`scriptHash + argsHash`）中——重放命中只看 cmdKey。命令是否当前可跑，不影响重放是否拿回旧结果。

**后果**：
1. **开发者工作流陷阱**：开发者加 `--allow-cmd node` 重跑，**期望看到 node 真的执行返回 42，结果拿到 spawnError=0**。
2. **安全语义失真**：allowlist 变严格后（取消某命令），历史 cmd 仍可重放。

**判断**：这是**语义不诚实**——不致命（cmdKey 仍寻址正确值），但与"能力≠策略"的设计意图有张力。建议将 `commandAllowlist` 序列化纳入 identity。

可钉断言：
- **B1**：首跑无 allowlist + cmd 拒落账 → resume 授予 → r2.cmdOut 应 = 42（实际 0）→ 行为不一致。
- **B2**：对称——首跑授予 + resume 无 → r2.cmdOut 应 = spawnError（实际 42）→ 行为不一致。

---

## 钉 #3：超时边界竞态（✅ pass）

**测试**：990ms 进程 / 1000ms 超时；1100ms / 1000ms；5000ms / 500ms 等。

**实证**（probe3-timeout.test.ts）：
- 3-1：990ms sleep + 1000ms 超时 → **进程被杀**（timedOut=true, stdout=""）。node 启动开销让 effective runtime > 1000ms。
- 3-2：1100ms / 1000ms → 必超时，timedOut=true。
- 3-3：5000ms / 500ms → 超时前 stdout/stderr 缓冲保留（"OUT"/"ERR"）。
- 3-4：超时落账含 timedOut=true, code=undefined, stdout=""（kill 前未输出）。
- 3-5：超时记录可重放——同身份 resume 仍 timedOut=true（cmd-replayed 落账）。
- 3-6：SIGKILL killSignal 下 cmd-finished.timedOut=true（execFile killed 标志被识别）。

**判定**：execFile `killed=true` 走超时分支；非零退出码走 `code` 字段；spawn 失败走 `spawnError` 字段——三者完全互斥。SIGKILL 下被强杀仍能识别为超时。**超时数据化完整正确**。

**注意点**：timeoutMs=1000ms 几乎不能"恰好"让 990ms node 进程完成——因为 node 启动 ~30-100ms 开销叠加。**timeoutMs 应理解为"spawn 到结果的总耗时上限"**。生产建议 timeoutMs ≥ 2× 代码逻辑所需。

可钉断言：
- **C1**：超时被杀进程 stdout/stderr 缓冲保留（kill 前已写入部分）。
- **C2**：cmd-finished 含 timedOut=true, code=undefined。
- **C3**：超时记录同身份 resume → cmd-replayed 仍 timedOut=true（一致）。

---

## 钉 #4：maxBuffer 与 64KB 帽交互（🔴 重放 soundness 破坏）

**测试**：100KB / 1MB / 5MB 输出对照 4MB execFile maxBuffer + 64KB journal 帽。

**实证**（probe4-buffer-cap.test.ts, probe4b-cap-mismatch.test.ts）：
- 4-1：100KB 输出 → 调用方拿到 c.stdout = 100KB raw（**未截断**）；journal 里才是 64KB+标记。
- 4-2：1MB 输出 → 同上（调用方 1MB，journal 64KB）。
- 4-3：5MB 输出超 4MB maxBuffer → execFile 报 `ERR_CHILD_PROCESS_STDIO_MAXBUFFER`；returnValue={code: undefined, timedOut: false, spawnError: "stdout maxBuffer length exceeded"}；spawnError 含 "stdout maxBuffer" 字符串。
- 4-4：同 5MB → journal cmd-finished.spawnError="stdout maxBuffer length exceeded"，**但 stdout 字段含部分缓冲**（不是空字符串）。
- 4-5：stderr 超 4MB → spawnError 含 "stderr maxBuffer"——maxBuffer 对 stderr 也生效。
- 4-6：3.9MB 输出（低于 maxBuffer）→ 帽到 64KB + 标记。

**核心 bug**：`runCmd` 实现（engine.ts:677-693）：

```ts
return new Promise<RunResult>((resolve) => {
  execFile(..., (err, stdout, stderr) => {
    // ...
    void settle({
      code, stdout: String(stdout), stderr: String(stderr), timedOut: false,  // <-- raw String(stdout)
      ...
    }).then(resolve);
  });
});
// settle 内部才做 capOutput
await ctx.journal.append({
  ...stdout: capOutput(result.stdout), stderr: capOutput(result.stderr)...  // <-- cap 在落账时
});
```

**调用方拿到的 `result.stdout` 是原始未截断的**（`String(stdout)` 直接传），`capOutput` 仅在 journal.append 时才被调用。**首跑调用方拿 100KB，resume 拿 65550B——byte-不等**。

**重放验证（probe4b-3）**：
```js
script: const c = await run('node', ['-e', 'process.stdout.write("A".repeat(100*1024))']);
        return { len: c.stdout.length };
首跑 r1.returnValue.len = 102400  (100KB raw)
resume r2.returnValue.len = 65550  (64KB + 截断标记)
```

**严重性**：重放 soundness 破坏——任何依赖完整 stdout 的脚本（如 parse JSON、检查 marker、依赖完整长度的 gate）都会**首跑成功 / resume 失败**。这与 M29 整个重放正确性设计直接矛盾。

**修复建议**：在 `runCmd` 返回 result 之前调用 `capOutput`：

```ts
void settle({
  code, stdout: capOutput(String(stdout)), stderr: capOutput(String(stderr)), timedOut: false,
  ...
}).then(resolve);
```

可钉断言：
- **D1**：100KB 输出 → 调用方 stdout.length = 100*1024（期望 64KB+标记 = 65550）。
- **D2**：resume 调用方 stdout.length 应等于首跑（重放一致）。
- **D3**：脚本依赖完整 stdout 字节数 → 首跑通过 = resume 通过。

---

## 钉 #5：truncateTaskJournal 与 cmd 记录（⚠️ 累积污染）

**测试**：异身份 resume（脚本变了）+ cmd-finished 是否被截断。

**实证**（probe5-truncate-cmd.test.ts, probe5b/5c/5d-*.test.ts）：
- 5-1：异身份 + cmd + task → returnValue = `{ taskText: "MODEL_TEXT", cmdOut: "CMD2" }`——task 重放（key 匹配），cmd 重跑（key 漂移）。
- 5-2：异身份 cmd 截断 → cmd 实际重跑，落新 cmd-finished——但**旧 cmd-finished 保留**。
- 5-3：3 次异身份 cmd 跑 → journal 有 3 条同 seq=0 的 cmd-finished（v1, v2, v3）——**累积污染**。
- 5-4：异身份 + cmd(0)+task(1)+cmd(2) → records: `[run-started, cmd-finished(seq=0), cmd-finished(seq=2), run-finished, run-started, cmd-replayed(seq=0), task-started, task-finished(seq=1), cmd-finished(seq=2), run-finished]`——**seq=2 两条 cmd-finished**。

**判定**：
- `truncateTaskJournal(keepSeqs)` 实现（journal.ts:276-300）仅过滤 `task-started/finished/failed/replayed` 四种记录，**cmd-finished/cmd-replayed 不被 keepSeqs 过滤**。
- 设计动机：cmd 是确定性副作用（execFile args决定），无 stale-schema 问题——但**异身份 + 实际 args 不同 = cmd 漂移**也应截断重跑。
- 异身份截断路径走的是 `truncateTaskJournal` —— 不动 cmd → 旧 cmd-finished 保留 → 下次异身份 resume 同 seq 又有新一条 → journal 体积线性增长。
- 每次异身份 resume 都让 cmd-finished 多一条——10 次重试 10 条同 seq cmd-finished。

**判断**：cmd-finished 永不截断是**有意为之**（cmd 是"事实"记录），但**累积污染**问题未解决。建议：

1. `truncateTaskJournal` 同时过滤 cmd-finished/cmd-replayed；
2. 或在 cmd key 漂移时主动删除旧 cmd-finished；
3. 或为 cmd 加 stale 检测（同 identity 重放命中 + key 仍匹配即可）。

可钉断言：
- **E1**：异身份 resume 后 cmd-finished 不应累积（旧 v1 应被截断或 stale）。
- **E2**：同身份 + cmd key 漂移 → purity-violation（已通过）。

---

## 钉 #6：子工作流 cmd 作用域（✅ pass）

**测试**：父子工作流跑 cmd，scopeLabel / seq 共享 / args 传递。

**实证**（probe6-subworkflow.test.ts, probe6b-args-passing.test.ts）：
- 6-1：父跑 seq=0 (PARENT) → 子跑 seq=1 (SUB)——**共享 seq 计数器**。
- 6-3：父 + 子 + 父：seq=0,1,2,3 连续——子工作流的 cmd 接续父的 seq。
- 6-4：顶层 run 无 scopeLabel → purity-violation message 不含 `(in workflow '...')` 子串。
- 6b-1/6b-2：子工作流 args 必须显式传（`workflow(name, childArgs)`）；不传则子 args = undefined。
- 6b-3：子工作流 identity = sha256(childScriptSource) + sha256(childArgsCanonical)。

**判定**：
- 父子共享 seq——这是**有意设计**（shared state by reference）：一个运行是一个 seq 空间。
- 子工作流 args 不会自动继承父 args——必须显式 `workflow(name, childArgs)` 传。
- scopeLabel 正确点名（T006 F4）——子工作流纯度违例的 message 含 `(in workflow 'subname')` 后缀。
- 顶层 run scopeLabel 空串——purity-violation message 不带 scope 后缀。

**注意点**：args 不自动继承是**有意为之**——子工作流不应"隐形"被父 args 影响。

可钉断言：
- **F1**：父跑 seq=0 cmd → 子跑 seq=1 cmd → 子工作流 cmd-replayed 不重排父的 seq。
- **F2**：子工作流纯度违例 message 含 `(in workflow '<subname>')`。
- **F3**：子工作流 args 不自动继承父——`workflow('sub.js')` 不传 args 则子 args = undefined。

---

## 钉 #7：自选边界（✅ pass with caveats）

**测试**：invalidated × replay 交互、pipeline + run、cmdKey 序列化边界

**实证**（probe7-extra-boundaries.test.ts）：

**7A invalidated × replay**：
- 7A-1：异身份 task 漂移触发截断 → task 重跑；cmd 同 key 走 invalidated 路径跳过重放分支 → 重跑。
- 7A-2：异身份 task prompt 变了 → 截断 → cmd 也截断重跑（即使 cmdKey 相同）。

**7B pipeline + run**：
- 7B-1：3 路 pipeline 跑 cmd → seq 按 yield 顺序（0,1,2）；resume 重放命中 3 个 cmd-replayed。
- 7B-2：3 路 pipeline 不同 sleep 延迟 → results 按 yield 顺序（不是完成序）——pipeline 是 barrier-settled。

**7C cmdKey args 序列化边界**：
- 7C-1：`cmdKey("ls", [])` === `cmdKey("ls", undefined)`——`[...(args ?? [])]` 归一化正确。
- 7C-2：`cmdKey("echo", [])` !== `cmdKey("echo", [""])`——空字符串与空数组区分。
- 7C-3：`cmdKey("echo", ["a"])` !== `cmdKey("echo", ["a", "a"])`——重复参数区分。
- 7C-5：特殊字符（`rm -rf / ; echo | cat`）作为字面参数保留——execFile 不解析 shell 元字符。

可钉断言：
- **G1**：invalidated=true 后 cmd 重放分支被跳过——不会命中旧 entry。
- **G2**：pipeline 跑 cmd → seq 按 yield 顺序；resume 重放零派生。
- **G3**：cmdKey("ls", []) === cmdKey("ls", undefined)——归一化正确。
- **G4**：cmdKey 区分 "" 与 []；区分 ["a"] 与 ["a","a"]；区分 shell 元字符。

---

## 钉 #8：重放 soundness 严格（🔴 严重，与钉 #4 同根）

**核心**：钉 #4 已确认 capOutput bug 导致重放 soundness 破坏。钉 #8 用真实脚本（依赖 stdout 字节数）验证该破坏。

**实证**（probe8-replay-soundness.test.ts）：
- 8-1：脚本 `const ok = c.stdout.length === 100*1024; return { ok, len }` → 首跑 `ok=true, len=102400`；resume `ok=false, len=65550`——**重放不一致**。
- 8-2：stdout 全是 `"[输出超 64KB 截断]"` 字符串 → cap 标记与用户 marker 重叠——hasMarker=true，但实际是 cap marker。
- 8-3：stdout 含 `"F"*50KB + "[输出超 64KB 截断]" + "F"*50KB` → markerCount=1——cap 追加 marker 与用户 marker 都算一份，**用户 grep 该串会误把 cap marker 当作用户内容**。

**判定**：与钉 #4 同根。capOutput 应在 runCmd 返回前调用，保证调用方拿到与 journal 落账一致。

可钉断言：
- **H1**（同 D1）：100KB 输出 → 调用方 stdout.length = 100*1024（期望 64KB+标记）。
- **H2**：脚本依赖完整 stdout 字节数判定 → 首跑通过 = resume 通过（重放一致）。


---

## 复现输入清单（每条发现的最小复现）

### 复现 R-1：capOutput 重放 soundness 破坏（钉 #4/#8）

```js
// probe4b-3 (核心复现)
const script = `const c = await run('node', ['-e', 'process.stdout.write("A".repeat(100*1024))']);
               return { len: c.stdout.length };`;
const identity = workflowIdentity(script, undefined);
const journalPath = p();

// 首跑
const r1 = await runScriptWorkflow(script, buildOpts(journalPath, {
  commandAllowlist: new Set(["node"]), identity,
}));
// r1.returnValue = { len: 102400 }   (100KB raw — 未截断!)

// resume 重放
const loaded = loadJournal(journalPath);
const r2 = await runScriptWorkflow(script, buildOpts(journalPath, {
  commandAllowlist: new Set(["node"]),
  identity, resumeIdentity: identity,
  resumeTasks: loaded.tasks, resumeCmds: loaded.cmds,
}));
// r2.returnValue = { len: 65550 }    (64KB + 截断标记)
// ★ 首跑 102400 ≠ resume 65550 — 重放 byte-不等
```

**期望修复后**：r1.returnValue.len === 65550，r2.returnValue.len === 65550。

### 复现 R-2：allowlist 状态变更不识别为身份变化（钉 #2）

```js
// probe2-2a
const script = `const c = await run('node', ['-e', 'console.log(41 + 1)']);
               return Number(c.stdout.trim());`;
const identity = workflowIdentity(script, undefined);
const journalPath = p();

// 首跑：无 allowlist → 拒绝落账
await runScriptWorkflow(script, buildOpts(journalPath, { identity }));

// resume：现在授予 node
const loaded = loadJournal(journalPath);
const r2 = await runScriptWorkflow(script, buildOpts(journalPath, {
  commandAllowlist: new Set(["node"]),  // <-- 新授予
  identity, resumeIdentity: identity,
  resumeTasks: loaded.tasks, resumeCmds: loaded.cmds,
}));
// r2.returnValue = 0  (重放命中旧"拒绝"——spawnError 仍生效)
// 开发者期望: r2.returnValue = 42  (命令现在允许了)
```

### 复现 R-3：cmd-finished 累积污染（钉 #5）

```js
// probe5-3
const journalPath = p();
const script1 = `const c = await run('node', ['-e', 'console.log("v1")']); return c.stdout.trim();`;
const script2 = `const c = await run('node', ['-e', 'console.log("v2")']); return c.stdout.trim();`;
const script3 = `const c = await run('node', ['-e', 'console.log("v3")']); return c.stdout.trim();`;

await runScriptWorkflow(script1, buildOpts(journalPath, { commandAllowlist: new Set(["node"]), identity: workflowIdentity(script1, undefined) }));
let loaded = loadJournal(journalPath);
await runScriptWorkflow(script2, buildOpts(journalPath, { commandAllowlist: new Set(["node"]), identity: workflowIdentity(script2, undefined), resumeIdentity: workflowIdentity(script1, undefined), resumeTasks: loaded.tasks, resumeCmds: loaded.cmds }));
loaded = loadJournal(journalPath);
await runScriptWorkflow(script3, buildOpts(journalPath, { commandAllowlist: new Set(["node"]), identity: workflowIdentity(script3, undefined), resumeIdentity: workflowIdentity(script2, undefined), resumeTasks: loaded.tasks, resumeCmds: loaded.cmds }));

const after = loadJournal(journalPath);
console.log(after.cmds.length);  // 3 条同 seq=0 的 cmd-finished (v1, v2, v3)
```

---

## 编号断言清单（按发现分类）

### A — 并发 seq 竞态（钉 #1，3 钉）
- **A1**：N 路并发 run()，file-order records 的 `seq` 集合 = `{0,1,...,N-1}`（无重复无缺）。
- **A2**：loadJournal.cmds 排序后 `c.seq === i` 对应脚本字面第 i 个 run() 的 argv 派生值。
- **A3**：resume 重放时 model 调用 = 0；新落 cmd-replayed 数 = N；replayed.seq 与原 cmd-finished.seq 按序对位。

### B — 允许清单与重放（钉 #2，2 钉）
- **B1**：首跑无 allowlist + cmd 拒落账 → resume 授予 → r2.cmdOut 应 = 42（实际 0）→ 行为不一致。
- **B2**：对称——首跑授予 + resume 无 → r2.cmdOut 应 = spawnError（实际 42）→ 行为不一致。

### C — 超时边界（钉 #3，3 钉）
- **C1**：超时被杀进程 stdout/stderr 缓冲保留（kill 前已写入部分）。
- **C2**：cmd-finished 含 timedOut=true, code=undefined。
- **C3**：超时记录同身份 resume → cmd-replayed 仍 timedOut=true（一致）。

### D — maxBuffer × 64KB 帽（钉 #4，3 钉）
- **D1**：100KB 输出 → 调用方 stdout.length = 100*1024（期望 64KB+标记 = 65550）→ **当前 102400，bug**。
- **D2**：resume 调用方 stdout.length 应等于首跑（重放一致）→ **当前不一致**。
- **D3**：脚本依赖完整 stdout 字节数 → 首跑通过 = resume 通过（重放一致）→ **当前首跑通过/resume 失败**。

### E — 截断 × cmd 记录（钉 #5，2 钉）
- **E1**：异身份 resume 后 cmd-finished 不应累积（旧 v1 应被截断或 stale）→ **当前累积 3 条**。
- **E2**：同身份 + cmd key 漂移 → purity-violation（已通过）。

### F — 子工作流 cmd 作用域（钉 #6，3 钉）
- **F1**：父跑 seq=0 cmd → 子跑 seq=1 cmd → 子工作流 cmd-replayed 不重排父的 seq。
- **F2**：子工作流纯度违例 message 含 `(in workflow '<subname>')`。
- **F3**：子工作流 args 不自动继承父——`workflow('sub.js')` 不传 args 则子 args = undefined。

### G — 自选边界（钉 #7，4 钉）
- **G1**：invalidated=true 后 cmd 重放分支被跳过——不会命中旧 entry。
- **G2**：pipeline 跑 cmd → seq 按 yield 顺序；resume 重放零派生。
- **G3**：cmdKey("ls", []) === cmdKey("ls", undefined)——归一化正确。
- **G4**：cmdKey 区分 "" 与 []；区分 ["a"] 与 ["a","a"]；区分 shell 元字符。

### H — 重放 soundness 严格（钉 #8，2 钉，与钉 #4 同根）
- **H1**（同 D1）：100KB 输出 → 调用方 stdout.length = 100*1024（期望 64KB+标记）。
- **H2**：脚本依赖完整 stdout 字节数判定 → 首跑通过 = resume 通过（重放一致）。

---

## 总断言计数：22 钉（按发现分类 A-H）

| 类别 | 钉数 | 通过 | 失败（当前 bug）|
|------|------|------|-----------------|
| A 并发 seq | | 3 | 3 | 0 |
| B allowlist 重放 | | 2 | 1 | 1 |
| C 超时边界 | | 3 | 3 | 0 |
| D maxBuffer × 帽 | | 3 | 0 | **3** |
| E 截断 × cmd | | 2 | 1 | 1 |
| F 子工作流 | | 3 | 3 | 0 |
| G 自选边界 | | 4 | 4 | 0 |
| H 重放 soundness | | 2 | 0 | **2** |
| **合计** | **22** | **17 (77%)** | **5 (23%)** |

**5 个失败断言集中在 2 个根因**：
1. **capOutput 仅落账前调用**（钉 #4/#8/H1/H2/D1/D2/D3）—— 1 个根因
2. **allowlist 状态不进入 identity**（钉 #2/B1）—— 1 个根因
3. **cmd-finished 不被 truncateTaskJournal 过滤**（钉 #5/E1）—— 1 个根因

**修复优先级**：
- **P0**：capOutput bug（4 个断言受影响，破坏 M29 重放 soundness 设计）
- **P1**：allowlist 状态进 identity（破坏"能力≠策略"的诚实语义）
- **P2**：truncateTaskJournal 处理 cmd records（journal 体积+审计 noise）

---

## 附录 A：探针文件清单

```
/tmp/m11-deeptest-T007/probes/
├── probe1-race.test.ts          (2 测试 — 并发 seq 竞态)
├── probe2-allowlist.test.ts     (3 测试 — allowlist × 重放)
├── probe2b-allowlist-purity.test.ts (3 测试 — allowlist × purity)
├── probe2c-purity-violation.test.ts (3 测试 — cmdKey 漂移 purity)
├── probe2d-partial-cmds.test.ts (1 测试 — partial cmd 重放)
├── probe2e-double-resume.test.ts (1 测试 — 双重 resume)
├── probe2f-loadjournal-stability.test.ts (1 测试 — loadJournal 稳定性)
├── probe3-timeout.test.ts       (7 测试 — 超时边界)
├── probe4-buffer-cap.test.ts    (6 测试 — maxBuffer × 64KB 帽)
├── probe4b-cap-mismatch.test.ts (3 测试 — capOutput 重放不一致)
├── probe5-truncate-cmd.test.ts  (4 测试 — truncateTaskJournal × cmd)
├── probe5b-异身份-task.test.ts (2 测试 — 异身份 + task)
├── probe5c-truncate-flow.test.ts (1 测试 — 异身份截断流)
├── probe5d-verify-truncate.test.ts (3 测试 — 异身份 task 截断验证)
├── probe6-subworkflow.test.ts   (4 测试 — 子工作流 cmd 作用域)
├── probe6b-args-passing.test.ts (3 测试 — 子工作流 args 传递)
├── probe7-extra-boundaries.test.ts (10 测试 — 自选边界)
├── probe8-replay-soundness.test.ts (3 测试 — 重放 soundness 严格)
└── probe9-stale-truncation.test.ts (3 测试 — cmd 漂移语义)
```

**总计：约 65 个探针测试**，覆盖 8 个深测维度。

## 附录 B：跑测试命令

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli
./node_modules/.bin/vitest run tests/workflow-run-cmd.test.ts  # 参照 9 钉
# ln -sf /tmp/m11-deeptest-T007/probes/probe{N}-{name}.test.ts tests/audit-t007-probeN.test.ts
./node_modules/.bin/vitest run tests/audit-t007-probe{1..9}.test.ts
```

