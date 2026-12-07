# Task C fix round 2 — getTeam 闭包 vs run-start 工具快照

## 审查发现（review finding）

批 C 终审指出：`getTeam` 用 `useState` 的 `team` 做闭包判断（`if (team !== null) return team`），而 **run 在启动时快照它的工具集**——同一次 run 内，第二次 teammate spawn 走的还是 run-start 快照里的旧 `getTeam`（闭包捕获 `team === null`）→ 创建第二个 runtime → `setTeam(R2)` 把面板指向新 runtime，第一个 teammate 的 runtime 被孤儿化（面板读 state，跟着最新 runtime 走，早先的 teammate 从面板消失）。

审查建议两条修法：
- (a) 把 `getTeam` 加进 tools useMemo 的 deps —— 只能保证**下一个 run** 拿到新 seam，救不了**正在跑的 run**；
- (b) runtime 的身份走 ref，调用时读取 —— stale 快照与 fresh render 都解析到唯一活 runtime。

## 采用的修法（b）

`packages/cli/src/tui/app.tsx`：

```tsx
const [team, setTeam] = useState<TeamRuntime | null>(null);
// m64c-fix-2: IDENTITY lives in a ref, not in the closure. …
const teamRef = useRef<TeamRuntime | null>(null);
const getTeam = useCallback((): TeamRuntime => {
  const existing = teamRef.current;
  if (existing !== null) return existing;
  const created = createTeamRuntime({ … });
  teamRef.current = created;
  setTeam(created); // 面板下一个 tick 挂载
  return created;
}, [workspaceRoot, teamName, sessionId, model, subagentGate, resolveModel, config.reasoningEffort, hooks]);
```

- `getTeam` 的 deps **移除 `team`**：身份恒定，跨 spawn 稳定。
- `setTeam(created)` 保留：面板挂载/`[team !== null]` 的 tick effect 依赖 state 翻转（m64c-fix-1 的语义不变）。
- tools useMemo deps 补上 `getTeam`（completeness；ref 化后它极少变身份，变了也仍解析到唯一活 runtime）。

`team` state 仍归 `useState`（不是 ref 化 state）：fix-1 的 panel-tick effect 依赖 `[team !== null]` 从 false 翻 true 的语义原样保留。

## 回归测试

`packages/cli/tests/app.test.tsx` 新 describe `m64c-fix-2: team runtime identity across spawns in one run`：

- 全渲染 `WudaoApp`，**不传 `tools` prop**（buildToolSet 接线 teams seam + task 工具）。
- 路由型 model：`systemPrompt` 以 `TEAMMATE_PREAMBLE` 开头 → teammate 一次性应答；主循环按输入里 tool result 计数脚本化：0 → spawn alice（task `teammate:"alice"`），1 → spawn bob，≥2 → 终答 `SPAWNED-BOTH-DONE`。两次 spawn 在**同一次 run** 内。
- mode ask 下逐个批准 task 权限：等 `allow task?` 出现 → yield 一个 tick（M45：prompt 的输入处理器在 started-event hop 后才挂上）→ 写单键 `y`（**不按回车**——`key.return` 在 PermissionPrompt 里是 deny 分支，会击中竞态中刚挂载的下一个 ask）→ 等 ask 从 frame 消失再找下一个。
- 断言锚定**面板行格式** `alice (` / `bob (`（`⚙ name (role)`）：被拒/回显的调用也会含裸名 "alice"，只有活 teammate 才渲染出行。

## 红绿验证

- `git stash` 撤掉 app.tsx 修复（HEAD = 9aa7716，闭包版 getTeam）：**RED**（面板只剩 bob，alice 孤儿化）。
- 恢复修复：**GREEN**（447ms；app.test.tsx 全 18 绿）。

## 顺带发现（测试基建）

- PermissionPrompt 的 `key.return` = deny：交互测试里批准用单键 `y`，不要 `y\r`——回车若落在下一个刚挂载的 ask 上会把那次调用拒掉（本测试第一版就因此 alice 被拒、bob 成功）。
- 看到 `allow task?` frame 后必须 yield 一个 tick 再写键：frame 渲染早于 useInput 挂接（与 app.test.tsx 既有 M45 注释一致）。
