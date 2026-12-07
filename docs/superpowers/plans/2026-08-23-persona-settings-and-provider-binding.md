# Persona 设置页 + per-provider 绑定 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 persona 从 readline-REPL-only 下沉到 driver（TUI/Web `/persona` 全通），加 per-provider 绑定链（三态卡片字段 + 解析链 + provider 切换自动跟随），并在 settings 页交付 Persona 管理 tab（全局默认 + 自定义 persona CRUD 结构化表单）+ ProviderDetail 绑定行。

**Architecture:** 解析链 `手动 > env(进程级) > provider 绑定 > 全局默认 > 无` 以纯函数落在 `commands/persona.ts`；`PersonaRuntime`/注册表从 `runRepl` 下沉到 TUI/session-engine 构造缝并统一 `withPersona(createProvider(...), runtime)` 包裹（cache tracker 之内）；driver `/persona` 处理器替换 unavailable notice；卡片三态字段走 T4b reasoningFormat round-trip 先例；web 侧新增 PersonaPanel tab + 四个 server op。

**Tech Stack:** TS/ESM/strict、pnpm workspace、vitest；spec = `docs/superpowers/specs/2026-08-23-persona-settings-and-provider-binding-design.md`（main@d859aef，语义以此为准）。

## Global Constraints

- **无 persona/无绑定/无默认路径字节等价**（spec §7 红线）：`withPersona` 包裹后 `runtime.current === null` 时请求字节不变（field-omission pin 先例）；openai 兼容缺省路径由既有 ~2.6k cli 测试守护。
- **`withPersona` 必须在 cache tracker 之内**：包裹顺序 `wrapTracked(withPersona(createProvider(...), runtime), ...)`（repl.ts:609-623 不变量）。
- **persona_change JSONL additive**：新字段 `reason?: "manual"|"provider-switch"|"off"` 可选，旧条目无 reason 合法；store 仍 append-only。
- **解析时校验、fail-closed**：绑定/默认 id 失效 → 警告 + 按该层缺失处理（spec §2/§6）；保存时不卡。
- **卡片 `persona` 三态 JSON 语义**：键缺省 = 跟随全局；`"id"` = 绑定；显式 `null` = 强制无。round-trip 不丢态。
- **三个 persona 字段勿混**（spec §2 消歧）：`ProviderConfig.persona`（providers/config.ts:338，env 产物不落盘）/ providers.json 卡片 `persona`（绑定）/ settings.json `persona.id`（全局默认）。
- **env 层是进程级**：provider 切换**不清** env 层；只清手动层。`--off` 清手动层后回 `env > 绑定 > 默认`（今日 --off 回 env 行为的向后兼容）。
- **内置 persona（claude-code/codex/cursor/opencode/deepseek-harness）与工作区 personas 只读**；CRUD 只写 `~/.wudao/personas/<id>.json`；校验复用 `validatePersonaDefinition`（providers/src/persona/schema.ts:81）。
- key 永不进 provider 注册表（credentials.yaml only）——本特性不涉 key，但触 providers.json 的任务不得破坏该约束。
- 测试纪律：vitest 二进制在包内（`packages/cli/node_modules/.bin/vitest run --root packages/cli`）；cli 全量与 evals 不并行；行为 pin 缝变动必跑 `packages/evals`。
- 提交纪律：按文件名 stage（禁 `git add -A`）；`git -C <绝对路径>`。

---

### Task 1: 解析链纯函数 + reason/provenance 扩展（commands/persona.ts）

**Files:**
- Modify: `packages/cli/src/commands/persona.ts`（追加导出；既有导出零改动）
- Test: `packages/cli/tests/persona-commands.test.ts`（既有文件，追加 describe）

**Interfaces:**
- Consumes: `loadPersonaRegistry`/`lookupPersona`/`resolvePersona`（@wudao-org/providers，既有）；`recordPersonaChange`（同文件既有）。
- Produces（后续任务依赖的精确签名）:
  - `type PersonaProvenance = "manual" | "env" | "binding" | "default" | "none"`
  - `interface PersonaChainSources { envPersona: ResolvedPersona | null; bindingId: string | null | undefined; defaultId: string | undefined }`
  - `resolveActivePersona(registry: PersonaRegistry, sources: PersonaChainSources): { resolved: ResolvedPersona | null; provenance: PersonaProvenance; warning?: string }`（env > binding > default > none；invalid binding/default 落穿并带 warning）
  - `recordPersonaChange(args)` 增加 `readonly reason?: "manual" | "provider-switch" | "off"` → JSONL `data.reason`
  - `formatPersonaList(registry, currentId, provenance?)` — 第三参可选（缺省输出与今日逐字节相同），current 行 mark 变 ` ← current [manual|env|bound:<id>|default]`

- [ ] **Step 1: 红测**（追加到 persona.test.ts；registry 用内存构造——persona 定义最小合法体 `{ id, displayName: "T", source: { kind: "user" }, headers: {}, prompt: undefined }` 形态参考既有测试的 fixture）：

```ts
describe("resolveActivePersona (spec §1 chain)", () => {
  const reg = registryWith([{ id: "alpha" }, { id: "beta" }]);
  it("env wins over binding and default", () => {
    const r = resolveActivePersona(reg, { envPersona: resolved("alpha"), bindingId: "beta", defaultId: "beta" });
    expect(r.provenance).toBe("env"); expect(r.resolved?.definition.id).toBe("alpha");
  });
  it("binding beats default", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: "beta", defaultId: "alpha" });
    expect(r.provenance).toBe("binding"); expect(r.resolved?.definition.id).toBe("beta");
  });
  it("explicit null binding = forced none, overrides default", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: null, defaultId: "alpha" });
    expect(r.provenance).toBe("none"); expect(r.resolved).toBeNull();
  });
  it("undefined binding falls to default", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: undefined, defaultId: "alpha" });
    expect(r.provenance).toBe("default");
  });
  it("stale binding id falls through to default with warning (resolve-time, fail-closed)", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: "ghost", defaultId: "alpha" });
    expect(r.provenance).toBe("default"); expect(r.warning).toContain("ghost");
  });
  it("stale default id → none with warning", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: undefined, defaultId: "ghost" });
    expect(r.provenance).toBe("none"); expect(r.warning).toContain("ghost");
  });
  it("nothing set → none, no warning", () => {
    const r = resolveActivePersona(reg, { envPersona: null, bindingId: undefined, defaultId: undefined });
    expect(r.provenance).toBe("none"); expect(r.warning).toBeUndefined();
  });
});
it("recordPersonaChange writes optional reason (additive)", async () => {
  // 既有 recordPersonaChange 测试旁追加：reason 传入 → JSONL data.reason === "provider-switch"
  // 未传 → data 无 reason 键（旧读者零影响）。
});
it("formatPersonaList provenance marks current row; omitted provenance = byte-identical legacy", () => {
  const legacy = formatPersonaList(reg, "alpha");
  const marked = formatPersonaList(reg, "alpha", "bound:beta");
  expect(marked).toContain("← current [bound:beta]");
  expect(legacy).not.toContain("[bound:");
});
```

- [ ] **Step 2: 跑红** — `packages/cli/node_modules/.bin/vitest run --root packages/cli tests/persona-commands.test.ts` → 新用例 FAIL（导出不存在）。
- [ ] **Step 3: 实现** — persona.ts 追加（不改既有函数体，`recordPersonaChange` 只加可选字段展开 `...(args.reason !== undefined ? { reason: args.reason } : {})`；`formatPersonaList` 加可选第三参）：

```ts
export type PersonaProvenance = "manual" | "env" | "binding" | "default" | "none";
export interface PersonaChainSources {
  readonly envPersona: ResolvedPersona | null;
  readonly bindingId: string | null | undefined;
  readonly defaultId: string | undefined;
}
export function resolveActivePersona(
  registry: PersonaRegistry, sources: PersonaChainSources,
): { resolved: ResolvedPersona | null; provenance: PersonaProvenance; warning?: string } {
  if (sources.envPersona !== null) return { resolved: sources.envPersona, provenance: "env" };
  if (sources.bindingId === null) return { resolved: null, provenance: "none" };
  if (typeof sources.bindingId === "string") {
    const def = lookupPersona(registry, sources.bindingId);
    if (def !== undefined) return { resolved: resolvePersona(def), provenance: "binding" };
    const warn = `provider persona binding "${sources.bindingId}" is not in the registry — falling through`;
    if (sources.defaultId !== undefined) {
      const d = lookupPersona(registry, sources.defaultId);
      if (d !== undefined) return { resolved: resolvePersona(d), provenance: "default", warning: warn };
      return { resolved: null, provenance: "none", warning: `${warn}; global default "${sources.defaultId}" also missing` };
    }
    return { resolved: null, provenance: "none", warning: warn };
  }
  if (sources.defaultId !== undefined) {
    const d = lookupPersona(registry, sources.defaultId);
    if (d !== undefined) return { resolved: resolvePersona(d), provenance: "default" };
    return { resolved: null, provenance: "none", warning: `global default persona "${sources.defaultId}" is not in the registry — starting bare` };
  }
  return { resolved: null, provenance: "none" };
}
```

- [ ] **Step 4: 跑绿**（新用例 + persona.test.ts 全量 + `packages/cli` 整包回归）。
- [ ] **Step 5: Commit** `feat(cli): persona resolution chain pure layer + reason/provenance extensions`

---

### Task 2: driver `/persona` 处理器（替换 unavailable notice）

**Files:**
- Modify: `packages/cli/src/driver/agent-driver.ts`（`AgentDriverOptions` ~281 加可选依赖；`case "persona"` ~2831 重写）
- Test: `packages/cli/tests/agent-driver-persona.test.ts`（新文件；driver 测试脚手架参考同目录既有 `agent-driver.*.test.ts` 的构造方式）

**Interfaces:**
- Consumes: Task 1 全部导出；既有 `parsePersonaArgument`/`resolvePersonaSwitch`/`personaSwitchBreaksCache`/`PERSONA_SWITCH_CACHE_NOTE`（commands/persona.ts）；`applyWirePersona`（@wudao-org/providers）。
- Produces:
  - `AgentDriverOptions` 新增 `readonly persona?: DriverPersonaContext`
  - `interface DriverPersonaContext { registry: PersonaRegistry; runtime: PersonaRuntime; chain: () => PersonaChainSources; wire: () => ProtocolId }`
  - 行为契约：`persona` 未注入 → notice 降级文案（保留兜底，测试注入即测）；`/persona`→列表（含 provenance 标注）；`/persona <id> [flag]`→ 切手动层（runtime.current、reason:"manual"、冷标注、mismatch note）；`/persona --off`→ 清手动层走链（reason:"off"）；record 失败不崩（notice 警告，REPL 同款）。

- [ ] **Step 1: 红测**（节选核心；fixture：scripted model + 最小 driver 构造，参考既有 driver 测试）：

```ts
it("/persona list works through the driver with provenance mark", async () => {
  const d = testDriver({ persona: ctx({ binding: "alpha" }) });
  await d.submit("/persona");
  expect(lastNotice(d)).toContain("personas (");
  expect(lastNotice(d)).toContain("← current [bound:alpha]");
});
it("/persona <id> switches manual layer, records reason:manual, cold note when prompt layer on", async () => {
  const d = testDriver({ persona: ctx({}) });
  await d.submit("/persona beta");
  expect(d.persona.runtime.current?.definition.id).toBe("beta");
  expect(lastNotice(d)).toContain("persona → beta");
  const entries = await readSessionEntries(d); // 既有 JSONL 读取 helper
  expect(entries.at(-1)?.data).toMatchObject({ type: "persona_change", reason: "manual", id: "beta" });
});
it("/persona --off clears manual and follows chain (env present → env persona)", async () => {
  const d = testDriver({ persona: ctx({ env: "alpha" }) });
  await d.submit("/persona beta"); await d.submit("/persona --off");
  expect(d.persona.runtime.current?.definition.id).toBe("alpha");
  expect(lastNotice(d)).toContain("persona → alpha");
});
it("unknown persona id is fail-closed (runtime untouched, error notice)", async () => {
  const d = testDriver({ persona: ctx({}) });
  await d.submit("/persona beta"); // 先设一个，确保 current 非空
  await d.submit("/persona ghost");
  expect(lastNotice(d)).toMatch(/unknown persona|not found/i);
  expect(d.persona.runtime.current?.definition.id).toBe("beta"); // 未被破坏
});
it("persona option absent → degraded notice (back-compat, e.g. scripted tests)", async () => {
  const d = testDriver({}); // 不注入 persona
  await d.submit("/persona");
  expect(lastNotice(d)).toContain("persona unavailable");
});
```

- [ ] **Step 2: 跑红**（新文件 FAIL：DriverPersonaContext 不存在）。
- [ ] **Step 3: 实现** — options 加字段 + 重写 case（语义逐行对齐 repl.ts:1668-1730 的处理器，stdout.write → appendHistory notice；mismatch note 用 `ctx.wire()` 的 live wire；switch/off 各调 `recordPersonaChange`（driver 已有 workspaceRoot/sessionId 上下文，传 `reason:"manual"|"off"`）；list 用 `formatPersonaList(registry, current, provenanceMark)`，provenanceMark 计算顺序：runtime 手动层标记 manual → 否则 `resolveActivePersona(registry, ctx.chain()).provenance` 映射（env/binding→`bound:<id>`/default→default/none→无标）。
- [ ] **Step 4: 跑绿**（新文件 + agent-driver 相关回归 + cli 整包）。
- [ ] **Step 5: Commit** `feat(cli): driver-level /persona handler — runtime-backed switching for TUI/Web`

---

### Task 3: runtime 下沉 — TUI 与 session-engine 构造缝 + 字节等价 pin

**Files:**
- Modify: `packages/cli/src/tui/app.tsx`（启动构造 ~589-623 同位区；模型 useMemo :627；`onProviderSwitch.build` :674-690）
- Modify: `packages/cli/src/driver/session-engine.ts`（createProvider 构造缝 ~606 及其 onProviderSwitch build）
- Modify: `packages/cli/src/index.ts`（TUI 入口给 app 传 persona 依赖——若构造在 app 内则此文件不动，以 grep 实勘为准）
- Test: `packages/cli/tests/persona-wiring.test.ts`（新）；`packages/providers/tests/ 内既有 persona pin 测试文件（追加；grep persona 定位）`（追加 null-current 字节 pin，若既有 pin 已覆盖则记到 report）

**Interfaces:**
- Consumes: Task 1 `resolveActivePersona`；Task 2 `DriverPersonaContext`；既有 `loadPersonaRegistry`/`createPersonaRuntime`/`withPersona`（@wudao-org/providers）；repl.ts:592-623 构造先例。
- Produces: TUI 与 session-engine 的生产构造点统一为 `wrapTracked(withPersona(createProvider(liveConfig, { keyPool, attachments, personaRuntime }), personaRuntime), ...)`；`onProviderSwitch.build` 在重建 client 前执行**链跟随**（清手动层 → `resolveActivePersona` → runtime.current = 结果 → notice + record reason:"provider-switch" + 冷标注）；REPL 行为零改动（其 handler 保留）。

- [ ] **Step 1: 红测**：
  - providers 侧：`withPersona` 包装的 client 在 `runtime.current === null` 时，scripted fetch 捕获的请求字节与裸 client 完全一致（headers/body 逐字节断言）。
  - cli 侧（tui wiring）：构造一个带 persona ctx 的 app harness（scripted model），断言 (a) 启动后 model client 是 withPersona 包装（symbol/行为探针：runtime.current 切换后下一次请求 headers 变化）；(b) `onProviderSwitch` 触发后 runtime.current 按目标 provider 绑定重解析（binding=alpha → current=alpha；undefined+default=beta → beta；null → null）、persona_change reason:"provider-switch"、env 层不被清（chain 带 env=gamma 且 binding=alpha → 切换后 current=alpha 切走再切回仍 gamma 优先于新 binding？——否：env 恒最优先，断言 current=gamma）。
- [ ] **Step 2: 跑红**。
- [ ] **Step 3: 实现**：
  - app.tsx 启动：`loadPersonaRegistry({ globalDir: join(resolveGlobalHome(), "personas"), workspaceDir: join(workspaceRoot, ".wudao", "personas") })`（repl.ts:592-594 同款）→ `resolveActivePersona` 求初始 current（env = `resolveBootstrapPersona(registry, liveConfig)` 的结果）→ `createPersonaRuntime`。registry errors 逐条 `a.notify` 警告（repl :596 同款）。
  - :627 与 :688 两处 createProvider 包 `withPersona(..., runtimeRef.current)`（tracker 之内，见 Global Constraints）。
  - build 缝 persona 跟随：目标 provider 卡片 `persona` 读取（经 Task 4 的卡片读取 helper；本任务先以注入的 `readBinding(targetProvider)` stub 缝合，Task 4 接真实现——**接口**：`(providerId: string) => string | null | undefined`）→ `runtime.current = resolveActivePersona(...).resolved`（手动层概念上即 runtime.current 被 /persona 设过——用 ref 里 `manualSet` 布尔跟踪，clear 后走链）→ notice `persona → X (provider binding|global default|env|off)` + 冷标注。
  - session-engine.ts 同样处理（web 路径 runtime 归 session）。
- [ ] **Step 4: 跑绿**（新测试 + tui 回归 + cli 整包 + providers 整包）。
- [ ] **Step 5: Commit** `feat(cli): persona runtime sink — TUI/session-engine construction seams + provider-switch chain follow`

---

### Task 4: 卡片三态字段 + settings persona.id + bootstrap 接链 + evals pin

**Files:**
- Modify: `packages/cli/src/driver/provider-registry-ops.ts`（卡片读写带 `persona` 三态；builtin overlay 合并不丢显式 null——以 grep 实勘合并点为准）
- Modify: `packages/cli/src/driver/settings-ops.ts`（读侧：全局默认 persona id 暴露给 chain；写侧见 Task 5 白名单）
- Modify: `packages/cli/src/tui/app.tsx` + `packages/cli/src/driver/session-engine.ts` + `packages/cli/src/repl.ts`（bootstrap 从 `resolveBootstrapPersona(config)` 改为 `resolveActivePersona(registry, { envPersona: <resolveBootstrapPersona 结果>, bindingId: <卡片>, defaultId: <settings> })`——REPL 无绑定/默认时行为字节不变）
- Test: `packages/cli/tests/provider-registry-ops.test.ts`（追加三态 round-trip）；`packages/evals/src/suites/det-55-persona.ts`（扩展）+ `deterministic.ts` 注册若套件数变
**Interfaces:**
- Consumes: Task 1 `resolveActivePersona`；Task 3 `readBinding(providerId)` 缝。
- Produces: `readProviderPersonaBinding(providerId: string): string | null | undefined`（provider-registry-ops 导出；读 `~/.wudao/providers.json` 卡片）；`readGlobalDefaultPersonaId(): string | undefined`（settings-ops 导出，读 global tier `persona.id`）；卡片保存 round-trip 三态保真。
- [ ] **Step 1: 红测**：
```ts
// provider-registry-ops.test.ts 追加（照该文件既有卡片 round-trip 测试形态）
it("card persona field round-trips all three states", () => {
  saveCard(t.dir, { ...baseCard });                    // 未设
  expect(readCard(t.dir, id).persona).toBeUndefined();
  expect(JSON.parse(readFileSync(cardPath)).persona).toBeUndefined(); // 不写键
  saveCard(t.dir, { ...baseCard, persona: "alpha" });
  expect(readCard(t.dir, id).persona).toBe("alpha");
  saveCard(t.dir, { ...baseCard, persona: null });     // 显式 null 不丢
  expect(readCard(t.dir, id).persona).toBeNull();
});
// 三缝 bootstrap 接链（app/session-engine/repl 各以构造注入断言）——spec §7 四例：
// 绑定生效（binding=alpha → runtime.current=alpha）、env 压绑定（env=gamma + binding=alpha → gamma）、
// 默认兜底（无 env 无 binding + default=beta → beta）、全无 → current=null 且无警告。
```
evals det-55 扩展：绑定 provider 的 anthropic wire 请求头捕获 pin（绑定 persona 的 header 出现；切走 provider 后 header 消失、persona_change reason:"provider-switch" 断言）。
- [ ] **Step 2: 跑红**（cli + evals：`pnpm --filter @wudao-org/evals build && node packages/evals/dist/index.js --suite det-55`，evals 与 cli 不并行）。
- [ ] **Step 3: 实现**（卡片字段全链 = T4b reasoningFormat 先例同文件集：providers.json schema/读写、卡片映射；settings 读取 helper；三缝 bootstrap 接链）。
- [ ] **Step 4: 跑绿**（cli 整包 + evals det-55 + providers 回归）。
- [ ] **Step 5: Commit** `feat(cli,evals): per-provider persona binding — card three-state + chain bootstrap + det pin`

---

### Task 5: server ops — persona CRUD + 白名单 + provider 保存带 persona + 协议同步

**Files:**
- Create: `packages/providers/src/persona/files.ts`（spec §7：CRUD 文件帮助函数与 `loadPersonaRegistry` 同包落位）
- Modify: `packages/providers/src/persona/index.ts`（re-export 新帮助函数）
- Modify: `packages/cli/src/driver/settings-ops.ts`（新增 personaList/personaGet/personaSave/personaDelete 实现 + settingsSet 白名单加 `persona.id` + settingsSaveProvider 卡片映射透传 `persona` 三态）
- Modify: `packages/cli/src/driver/agent-driver.ts`（op 转发注册，参考 settingsSaveProvider 的转发形态）
- Modify: `packages/server/src/index.ts`（case 白名单 ~233-252 加四个 op）
- Modify: `packages/web/src/protocol.ts`（op 类型 + `PersonaSummary` 类型 + settingsSaveProvider 参数加 `persona?: string | null`）+ `packages/server/PROTOCOL.md`
- Test: `packages/providers/tests/persona-files.test.ts`（新）；`packages/cli/tests/settings-ops-persona.test.ts`（新）

**Interfaces:**
- Consumes: `validatePersonaDefinition`（schema.ts:81）；`BUILTIN_PERSONAS`（builtins.ts）；Task 4 卡片/默认读写（`readProviderPersonaBinding` / `readGlobalDefaultPersonaId`）。
- Produces（spec §7 要求与 loadPersonaRegistry 同包）:
  - `savePersonaDefinition(dir: string, definition: unknown): { ok: true; id: string } | { ok: false; errors: string[] }`（validatePersonaDefinition → 写 `dir/<id>.json`；`dir` 由调用方传 `~/.wudao/personas`）
  - `deletePersonaDefinition(dir: string, id: string): boolean`（文件存在且删除成功 true）
  - wire 契约（web 依赖）:
  - `personaList → { personas: Array<{ id: string; displayName?: string; source: "builtin"|"global"|"workspace"; layers: string; editable: boolean }> }`（editable = source==="global"）
  - `personaGet { id } → { definition: PersonaDefinition }`（404 语义：不存在的 id → error）
  - `personaSave { definition } → { ok: true } | { ok: false, errors: string[] }`（validatePersonaDefinition 逐条错误；id 撞 builtin/workspace 拒绝；文件名 `<id>.json` 写 `~/.wudao/personas/`）
  - `personaDelete { id, unbind?: boolean } → { ok } | { ok: false, references: { providers: string[]; isGlobalDefault: boolean } }`（有引用且未 unbind → 返回引用清单；unbind=true → 卡片 persona 置回缺省（删键）、global persona.id 清空、再删文件）
  - `settingsSet` 新键 `persona.id`（值校验：字符串且注册表存在，或 `""` 清空）

- [ ] **Step 1: 红测**：
  - providers/files.test.ts：`savePersonaDefinition` 合法写入并 round-trip 读回；非法定义返回 `errors[]`（含字段路径）不写盘；`deletePersonaDefinition` 删存在/不存在文件。
  - cli/settings-ops.persona.test.ts：五组 op 契约各至少一例（save 校验错误路径、撞内置拒绝、delete 引用清单与 unbind 流、persona.id 白名单值校验/越权键拒绝、settingsSaveProvider payload 带 `persona: "alpha" | null` 时卡片 round-trip 三态保真）。
- [ ] **Step 2: 跑红**（providers 与 cli 可分别跑，勿与 evals 并行）。
- [ ] **Step 3: 实现**（providers files.ts 纯 fs 帮助函数；settings-ops 模式照抄 buddy/defaultMode 白名单分支形态；settingsSaveProvider 映射处透传 `persona`（undefined 不写键、null 写显式 null、string 写值）；server case 转发照抄 settingsSaveProvider；PROTOCOL.md 增四节 + persona.id 行 + settingsSaveProvider persona 字段说明）。
- [ ] **Step 4: 跑绿**（cli 整包；server 包若有测试一并）。
- [ ] **Step 5: Commit** `feat(cli,server,web): persona management ops + settings allowlist + protocol`

---

### Task 6: PersonaPanel — settings 第 6 tab（全局默认 + master-detail + 结构化表单）

**Files:**
- Create: `packages/web/src/components/PersonaPanel.tsx`（tab 本体：提示行 + 全局默认选择器 + master 列表 + detail 表单）
- Create: `packages/web/src/persona-schema.ts`（客户端镜像常量：FORBIDDEN_HEADER_KEYS、BODY_WHITELIST、SLOT 提示——注释指向 providers/src/persona/schema.ts 为唯一真源；服务端二次校验为防线）
- Modify: `packages/web/src/components/SettingsPage.tsx`（TABS 数组 :27-31 的 `preferences` 与 `plugins` 之间插 `{ id: "persona", label: "Persona" }`；lazy 面板注册同款）
- Test: `packages/web/tests/persona-panel.test.tsx`（新）

**Interfaces:**
- Consumes: Task 5 wire 契约；`settingsSet` op；web 既有 op client 调用形态（参考 ProviderTab/PreferencesTab）。
- Produces: `<PersonaPanel />`（SettingsPage lazy 注册名 `persona`）。
- 表单字段（自定义 persona 编辑态）：`id`（仅创建，kebab `/^[a-z0-9]+(-[a-z0-9]+)*$/`）、`displayName`、prompt system 前缀 textarea、headers 层 wire 三分页（openai-chat/anthropic/responses）键值行（增删行；禁用键即时拒绝红字）、body 层同三分页（键下拉 = 该 wire BODY_WHITELIST，值输入按 JSON 解析非法即提示）；保存 → `personaSave` → `errors[]` 回显（`headers.anthropic.user-agent: ...` 前缀匹配到对应字段红字）；删除 → 确认框（引用清单来自 `personaDelete` 首次调用的 references）→「解绑并删除」二次调用 `{ id, unbind: true }`。
- 只读展示：内置/工作区 persona 同布局禁用态；prompt mode 非 prefix 原样展示。

- [ ] **Step 1: 红测**（组件测试节选；`renderPanel()` helper 统一构造 mock op client——`personaList` 返回内置 deepseek-harness + 自定义 alpha 两条，`personaGet` 回 fixture）：
```tsx
it("renders builtin personas with source badges and read-only form", async () => {
  renderPanel();
  await screen.findByText("deepseek-harness");
  expect(screen.getByText(/内置|builtin/i)).toBeTruthy();
  userEvent.click(screen.getByText("deepseek-harness"));
  expect(screen.getByLabelText("prompt")).toBeDisabled(); // 只读展示同布局
  expect(screen.queryByText("保存")).toBeNull();          // 内置无保存钮
});
it("rejects forbidden header key client-side (authorization)", async () => {
  renderPanel(); await openCreateForm();
  await userEvent.type(screen.getByLabelText("headers.openai-chat.key"), "authorization");
  expect(screen.getByText(/禁用键|forbidden/i)).toBeTruthy();
  expect(savePayload()).toBeNull(); // 客户端拦截，不发出 personaSave
});
it("body key dropdown is per-wire whitelist (anthropic tab shows thinking, not reasoning_effort)", async () => {
  renderPanel(); await openCreateForm();
  userEvent.click(screen.getByRole("tab", { name: "anthropic" }));
  const opts = within(screen.getByLabelText("body.anthropic.key")).getAllByRole("option").map(o => o.textContent);
  expect(opts).toContain("thinking");
  expect(opts).not.toContain("reasoning_effort");
});
it("save surfaces server field errors to matching rows", async () => {
  renderPanel(); await openCreateForm(); fillMinimalValid();
  personaSaveMock.mockResolvedValue({ ok: false, errors: ["headers.anthropic.user-agent: unknown template slot {{foo}}"] });
  userEvent.click(screen.getByText("保存"));
  expect(await screen.findByText(/unknown template slot/)).toBeTruthy();
  expect(screen.getByLabelText("headers.anthropic.key").closest(".row")).toHaveClass("error");
});
it("delete with references shows the reference list, unbind+delete clears", async () => {
  renderPanel(); await select("alpha");
  personaDeleteMock.mockResolvedValueOnce({ ok: false, references: { providers: ["deepseek"], isGlobalDefault: true } });
  userEvent.click(screen.getByText("删除"));
  expect(await screen.findByText(/deepseek/)).toBeTruthy();       // 引用清单可见
  personaDeleteMock.mockResolvedValueOnce({ ok: true });
  userEvent.click(screen.getByText("解绑并删除"));
  await waitFor(() => expect(personaDeleteMock).toHaveBeenLastCalledWith({ id: "alpha", unbind: true }));
});
it("global default picker writes settingsSet persona.id", async () => {
  renderPanel();
  userEvent.selectOptions(screen.getByLabelText(/全局默认/), "alpha");
  await waitFor(() => expect(settingsSetMock).toHaveBeenCalledWith({ key: "persona.id", value: "alpha" }));
});
```
- [ ] **Step 2: 跑红**（web vitest：`packages/web/node_modules/.bin/vitest run --root packages/web` 形态，以包内既有测试命令为准）。
- [ ] **Step 3: 实现**（组件拆分遵循 web 既有组件风格；三分页用本地 state 切换，禁用键检查用 persona-schema.ts 镜像）。
- [ ] **Step 4: 跑绿**（web 整包）。
- [ ] **Step 5: Commit** `feat(web): PersonaPanel — settings tab with structured persona CRUD`

---

### Task 7: ProviderDetail 三态绑定行 + README + 收尾

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`（新增「Persona 绑定」行：三态选择器 跟随全局（缺省）/ 指定（下拉 personaList）/ 强制无（null）；自定义卡片保存 echo `persona` 字段——T4b echo 先例同位）
- Modify: `README.md`（配置参考三行：providers.json 卡片 `persona` 三态、settings `persona.id`、`~/.wudao/personas/` 目录 + `/persona` 命令面补 TUI/Web 可用说明）
- Test: `packages/web/tests/provider-detail.test.tsx`（追加）

**Interfaces:**
- Consumes: Task 5 `personaList`；既有 ProviderDetail 保存链路（settingsSaveProvider 带上 persona 字段——Task 5 已通服务端，本任务补 UI）。
- Produces: 交付完整特性（P1-P5 收口）。
- [ ] **Step 1: 红测**（追加到 ProviderDetail.test.tsx；三态往返 + overlay 不丢字段）：
```tsx
it.each([
  ["follow-global", undefined],
  ["bound", "alpha"],
  ["forced-none", null],
] as const)("binding selector round-trips persona=%p", async (choice, expected) => {
  renderDetail({ card: builtinCard });
  userEvent.selectOptions(screen.getByLabelText(/Persona 绑定/), choice === "follow-global" ? FOLLOW_GLOBAL : choice === "bound" ? "alpha" : FORCED_NONE);
  userEvent.click(screen.getByText("保存"));
  const payload = saveProviderMock.mock.calls.at(-1)[0];
  if (expected === undefined) expect("persona" in payload && payload.persona !== undefined).toBe(false);
  else expect(payload.persona).toBe(expected);
});
it("saving the binding on a builtin card keeps the rest of the overlay intact", async () => {
  renderDetail({ card: builtinCard }); // 卡片已有 reasoningFormat overlay 字段
  userEvent.selectOptions(screen.getByLabelText(/Persona 绑定/), FORCED_NONE);
  userEvent.click(screen.getByText("保存"));
  const payload = saveProviderMock.mock.calls.at(-1)[0];
  expect(payload.persona).toBeNull();
  expect(payload.reasoningFormat).toBe(builtinCard.reasoningFormat); // 不丢其他字段
});
```
> 注：`settingsSet`（Task 6 全局默认 picker）与 `settingsSaveProvider` 的实际调用形态以 web 既有调用点为准（grep `settingsSet`/`settingsSaveProvider` 在 ProviderTab/PreferencesTab 的用法）；上例断言语义不变，签名照既有形态对齐。
- [ ] **Step 2: 跑红**。
- [ ] **Step 3: 实现** + README 三行。
- [ ] **Step 4: 跑绿**（web 整包 + cli 回归）。
- [ ] **Step 5: Commit** `feat(web,docs): provider card persona binding row + README`

---

## 验收顺序与整链门禁

1. 每 Task TDD 内循环；Task 4 与 Task 6 后各跑一次 `packages/evals` det 全量（行为 pin 缝）。
2. 全部完成后整链：串行 `pnpm -r --workspace-concurrency=1 build && pnpm -r test`（GATE_EXIT:0）。
3. 手工冒烟（真机，记录到 SDD ledger）：`wudao`（TUI）输入 `/persona` 列表 + `/persona deepseek-harness` 切换；settings 页 Persona tab 建/改/删一个 persona；ProviderDetail 绑定后 `wudao ui` 会话中切 provider 观察跟随通知。
