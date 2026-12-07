# 供应商页重建 + 本地服务多实例 + Key 删除立即生效 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把供应商页收敛成「一个列表 + 一个表单弹窗」，内置 Ollama/vLLM 多实例预设，并把「删了 Key 还能继续发请求」这个安全缺陷从解析链根本上修掉。

**Architecture:** 三层改动。①解析层（`@wudao-org/providers` + cli driver）：`ProviderConfig.apiKey` 放宽可空、`KeyPool` 支持 `allowEmpty`、`select()` 返回 `string | null`，Key 改为每次请求实时解析（env → 凭据文件 → 借用池）。②数据层：注册表新增 `keyless` / `preset` 两列，状态矩阵加 keyless 分支。③UI 层：卡片堆改成定高行列表，`ProviderDetail` + `ModelConfigModal` + `NewProviderDetail` 三合一成单一表单弹窗。

**Tech Stack:** TypeScript/ESM strict、pnpm workspaces、vitest（jsdom for web）、React 18。

**Spec:** `docs/superpowers/specs/2026-12-01-provider-page-rebuild-design.md`（权威；三轮 review 定稿，§3.5 的 Key 解析链是唯一权威描述）

## Global Constraints

- **`ProviderConfig.apiKey` 类型放宽后，所有消费点必须显式处理 `undefined`** —— 编译器会强制（返回类型从 `string` 变 `string | null`，漏改即 tsc 报错）。
- **非 keyless 路径字节不变**：无 Key 仍返回 `{ok:false, reason: NO_KEY_REASON}`；有 Key 时的请求头/请求体与改动前逐字节相等。
- **env 池的 provider 门控不可去掉**：`WUDAO_API_KEY` 只算给当前选中的 provider（`provider === selected`）。去掉会让十张内置卡全变 `ready`。
- **`allowEmpty` 缺省为 `false`**：静态池非空时的行为、`select()` 的调用行为保持不变。
- **借用池存在 `KeyPool` 自己的独立槽，不是 `liveConfig`** —— 且必须按 **Key 值**与凭据文件比对失效。
- **测试跑法**：包内 `npx vitest run tests/<file>`；全量 `pnpm test`。jsdom 不计算布局——CSS 断言走 `decl()` 读 CSSOM 声明值，**不用 `getBoundingClientRect`**。
- **提交用限路径形式** `git commit -q -F - -- <paths>`（并发会话共享索引）。
- **UI 文案不进验收测试**（不是可验证契约），测试只钉结构和状态值。

---

## File Structure（改动地图）

```
packages/providers/src/key-pool.ts              [改] allowEmpty + select(): string|null
packages/providers/src/config.ts                [改] apiKey 可空 + keyless 分支 resolve
packages/providers/src/registry.ts              [改] keyless/preset 两列 + 校验 + 合并
packages/providers/src/openai-engine.ts         [改] select() 可空（2 处）
packages/providers/src/openai-compatible.ts     [改] 池构造传 allowEmpty
packages/providers/src/anthropic.ts             [改] select() 可空（2 处）+ 池构造
packages/providers/src/responses.ts             [改] select() 可空（1 处）+ 池构造
packages/providers/src/index.ts                 [改] 导出新类型

packages/cli/src/credentials.ts                 [改] deleteProviderKey
packages/cli/src/driver/settings-ops.ts         [改] settingsDeleteKey + keyless 状态判定
packages/cli/src/driver/provider-registry-ops.ts[改] 探针 keyless + preset 落账
packages/cli/src/driver/session-engine.ts       [改] getter 实时解析 + 借用池
packages/cli/src/driver/session-engine-switch.ts[改] 借用池设置/清空
packages/cli/src/commands/provider.ts           [改] 删 keyRefreshPending，留借用池逻辑
packages/cli/src/protocol.ts (web)              [改] settingsDeleteKey op
packages/server/src/index.ts                    [改] dispatch case

packages/web/src/protocol-core.ts               [改] op + ProviderCard.keyless/preset
packages/web/src/protocol.ts                    [改] client.settingsDeleteKey
packages/web/src/components/ProviderTab.tsx     [改] 行列表重写 + 预设行
packages/web/src/components/ProviderDetail.tsx  [改] 单一表单（吸收两个组件）
packages/web/src/components/NewProviderDetail.tsx[删] 并入 ProviderDetail
packages/web/src/components/ModelConfigModal.tsx [删] 模型行内嵌进表单
packages/web/src/styles/40-settings.css         [改] .provider-row 替换 .provider-card
packages/web/src/styles/80-provider.css         [改] 行列表 + 弹窗表单样式
packages/web/src/styles/90-provider-rounds.css  [改] 删 .mcm-* 规则
```

---

### Task 1: KeyPool 允许空池（`allowEmpty` + 可空 `select()`）

纯 providers 包内的改动，不碰 cli、不碰 UI。它是后面所有 keyless 与实时解析工作的地基。

**Files:**
- Modify: `packages/providers/src/key-pool.ts:60-190`
- Test: `packages/providers/tests/key-pool.test.ts`

**Interfaces:**
- Produces（后续任务消费）:
  - `KeyPoolOptions.allowEmpty?: boolean`（缺省 `false`）
  - `KeyPool.select(): string | null`（`allowEmpty` 且池空时返回 `null`，否则抛错/返回 key）
  - `createKeyPool(rawKeys: readonly string[], options?: KeyPoolOptions): KeyPool`
  - `createLiveKeyPool(getKeys: () => readonly string[], options?: KeyPoolOptions): KeyPool`

**关键语义**：`allowEmpty:false`（缺省）时，空池构造 throw、`select()` 在池被清空后 throw —— **与改动前逐字节相同**。`allowEmpty:true` 时，空池构造不 throw，`select()` 返回 `null`。

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/providers/tests/key-pool.test.ts 末尾
describe("allowEmpty — keyless 端点的空池是一条合法状态", () => {
  it("缺省 allowEmpty:false：空池构造 throw（现状不变）", () => {
    expect(() => createKeyPool([])).toThrow("key pool needs at least one API key");
  });

  it("allowEmpty:true：空池可构造，select() 返回 null", () => {
    const pool = createKeyPool([], { allowEmpty: true });
    expect(pool.size).toBe(0);
    expect(pool.select()).toBeNull();
    expect(pool.snapshot()).toEqual({ total: 0, available: 0, cooling: 0 });
  });

  it("allowEmpty:true 但池非空：select() 照常返回 key（不是 null）", () => {
    const pool = createKeyPool(["sk-a"], { allowEmpty: true });
    expect(pool.select()).toBe("sk-a");
  });

  it("live 池：getter 从有 key 变空，allowEmpty:true 时 select() 转 null", () => {
    let keys: string[] = ["sk-a"];
    const pool = createLiveKeyPool(() => keys, { allowEmpty: true });
    expect(pool.select()).toBe("sk-a");
    keys = [];
    expect(pool.select()).toBeNull();
    expect(pool.snapshot().total).toBe(0);
  });

  it("live 池：缺省 allowEmpty:false 时，清空后 select() 仍 throw（现状不变）", () => {
    let keys: string[] = ["sk-a"];
    const pool = createLiveKeyPool(() => keys);
    keys = [];
    expect(() => pool.select()).toThrow("key pool needs at least one API key");
  });

  it("markCooldown 在空池上是 no-op，不抛", () => {
    const pool = createKeyPool([], { allowEmpty: true });
    expect(() => pool.markCooldown("sk-x")).not.toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && npx vitest run tests/key-pool.test.ts -t "allowEmpty"`
Expected: FAIL —— `createKeyPool` 不接受 `allowEmpty`，`select()` 返回类型不是可空（测试里 `toBeNull()` 失败）。

- [ ] **Step 3: 改接口与实现**

```ts
// packages/providers/src/key-pool.ts

export interface KeyPool {
  /** The key for the next request (round-robin, cooldown-aware).
   *  Returns null ONLY when the pool was built with allowEmpty and is empty
   *  — the keyless-endpoint state. Every other path returns a string or
   *  throws exactly as before. */
  select(): string | null;
  markCooldown(key: string, cls?: CooldownClass): void;
  snapshot(): KeyPoolSnapshot;
  readonly size: number;
}

export interface KeyPoolOptions {
  readonly cooldownMs?: number;
  readonly authCooldownMs?: number;
  readonly now?: () => number;
  /** Allow an EMPTY pool (keyless endpoints — Ollama/vLLM without --api-key).
   *  false (default) keeps the historical contract: an empty pool is a
   *  configuration error, not a runtime state. */
  readonly allowEmpty?: boolean;
}
```

静态池（`createKeyPool`）改动：

```ts
export function createKeyPool(rawKeys: readonly string[], options: KeyPoolOptions = {}): KeyPool {
  const keys = canonicalKeys(rawKeys);
  const allowEmpty = options.allowEmpty === true;
  if (keys.length === 0 && !allowEmpty) throw new Error("key pool needs at least one API key");
  // …cooldownMs / authCooldownMs / now 不变…

  return {
    get size(): number { return keys.length; },          // 静态池用捕获的 keys，不是重新 canonicalize
    select(): string | null {
      if (keys.length === 0) {                            // 只在 allowEmpty 下可能为空
        if (allowEmpty) return null;
        throw new Error("key pool needs at least one API key");   // 不可达（构造已拦），保留作防御
      }
      // …其余选择逻辑逐字不变，只是返回类型从 string 放宽为 string | null…
    },
    // markCooldown / snapshot 不变
  };
}
```

> 注意：静态池在构造时就把 `rawKeys` canonicalize 成了闭包里的 `keys`，`size`/`select` 直接读它。**不要**在 `select()` 里重新 canonicalize `rawKeys`——那会改变现有语义。（live 池才每次重读 getter。）

live 池（`createLiveKeyPool`）同理：构造处的 throw 加 `!allowEmpty` 条件，`select()` 的两处 `keys.length === 0` 分支加 `if (allowEmpty) return null;`。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && npx vitest run tests/key-pool.test.ts`
Expected: PASS —— 含新增 6 条 + 原有全部用例。

- [ ] **Step 5: 跑 providers 全量，确认没有别的 call site 被打破**

Run: `cd packages/providers && npx vitest run`
Expected: 有 tsc 层面的类型错误会在这里暴露（`select()` 返回可能为 null）。此时引擎尚未改，预期**失败**——记下报错的文件清单，Task 2 逐个处理。若失败，本步不提交，直接进 Task 2 一起改。

- [ ] **Step 6: 提交**

```bash
git add packages/providers/src/key-pool.ts packages/providers/tests/key-pool.test.ts
git commit -q -F - -- packages/providers/src/key-pool.ts packages/providers/tests/key-pool.test.ts <<'MSG'
feat(providers): KeyPool allowEmpty — keyless 端点的空池合法

select() 返回 string | null；allowEmpty 缺省 false 保持历史契约。
静态池与 live 池同步。引擎消费点在下一提交收敛。
MSG
```

---

### Task 2: 三个适配器的可空 Key 消费点

Task 1 把 `select()` 改成可空后，三个适配器（openai / anthropic / responses）共 5 处调用会 tsc 报错。本任务把它们改成条件式发头。

**Files:**
- Modify: `packages/providers/src/openai-engine.ts:65,209`
- Modify: `packages/providers/src/anthropic.ts:236,400,47-52`
- Modify: `packages/providers/src/responses.ts:143`
- Modify: `packages/providers/src/openai-compatible.ts:160`
- Modify: `packages/providers/src/anthropic.ts:562`
- Modify: `packages/providers/src/responses.ts:249`
- Test: `packages/providers/tests/openai-compatible.test.ts`
- Test: `packages/providers/tests/anthropic-generate.test.ts`

**Interfaces:**
- Consumes: `KeyPool.select(): string | null`，`KeyPoolOptions.allowEmpty`
- Produces: 三个适配器在 `apiKey === null` 时省略 auth 头；池构造时传 `allowEmpty: config.apiKey === undefined`

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/providers/tests/openai-compatible.test.ts
describe("keyless 端点：无 Key 时省略 authorization 头", () => {
  const captureFetch = (sink: Array<Record<string, string>>) => (async (_url: string, init: RequestInit) => {
    sink.push(init.headers as Record<string, string>);
    return new Response(JSON.stringify({
      id: "x", object: "chat.completion", created: 0,
      model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;

  it("keyless 配置（apiKey undefined + allowEmpty 池）→ 头里没有 authorization", async () => {
    const seen: Array<Record<string, string>> = [];
    const provider = createOpenAICompatibleProvider(
      { apiKey: undefined, baseURL: "http://localhost:11434/v1", model: "qwen3:8b", provider: "ollama" } as never,
      { fetch: captureFetch(seen), keyPool: createKeyPool([], { allowEmpty: true }) },
    );
    await provider.generate({ messages: [{ role: "user", content: "hi" }] } as never);
    expect(seen[0]).not.toHaveProperty("authorization");
    expect(seen[0]["content-type"]).toBe("application/json");
  });

  it("有 Key 时 authorization 头照常（字节不变）", async () => {
    const seen: Array<Record<string, string>> = [];
    const provider = createOpenAICompatibleProvider(
      { apiKey: "sk-a", baseURL: "http://x/v1", model: "m" },
      { fetch: captureFetch(seen) },
    );
    await provider.generate({ messages: [{ role: "user", content: "hi" }] } as never);
    expect(seen[0]!.authorization).toBe("Bearer sk-a");
  });
});
```

```ts
// 追加到 packages/providers/tests/anthropic-generate.test.ts
describe("keyless 端点：anthropic 线的 x-api-key 也省略", () => {
  it("apiKey undefined + allowEmpty 池 → 头里既无 x-api-key 也无 authorization", async () => {
    const seen: Array<Record<string, string>> = [];
    const provider = createAnthropicProvider(
      { apiKey: undefined, baseURL: "http://localhost:8000", model: "m", provider: "vllm" } as never,
      {
        fetch: (async (_u: string, init: RequestInit) => {
          seen.push(init.headers as Record<string, string>);
          return new Response(JSON.stringify({
            id: "x", type: "message", role: "assistant", model: "m",
            content: [{ type: "text", text: "ok" }], stop_reason: "end_turn",
            usage: { input_tokens: 1, output_tokens: 1 },
          }), { status: 200, headers: { "content-type": "application/json" } });
        }) as unknown as typeof fetch,
        keyPool: createKeyPool([], { allowEmpty: true }),
      },
    );
    await provider.generate({ messages: [{ role: "user", content: "hi" }] } as never);
    expect(seen[0]).not.toHaveProperty("x-api-key");
    expect(seen[0]).not.toHaveProperty("authorization");
    expect(seen[0]!["anthropic-version"]).toBe("2023-06-01");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && npx vitest run tests/openai-compatible.test.ts tests/anthropic-generate.test.ts -t "keyless"`
Expected: FAIL —— 头里有 `authorization: Bearer undefined`（或 `Bearer null`）。

- [ ] **Step 3: 改五个调用点**

openai 引擎两处（`openai-engine.ts:65` 与 `:209`）的 headers 里：

```ts
      // 原: authorization: `Bearer ${apiKey}`,
      ...(apiKey !== null ? { authorization: `Bearer ${apiKey}` } : {}),
```

其余两处（`markCooldown(apiKey, …)`、错误分类）已经是 `if (cooldownClass !== null) keyPool.markCooldown(apiKey, …)` —— `markCooldown` 的签名是 `key: string`，需要加空判断：

```ts
    if (cooldownClass !== null && apiKey !== null) keyPool.markCooldown(apiKey, cooldownClass);
```

anthropic 的 `anthropicAuthHeaders` 改签名接受可空：

```ts
function anthropicAuthHeaders(config: ProviderConfig, apiKey: string | null): Record<string, string> {
  return {
    ...(apiKey !== null ? { "x-api-key": apiKey } : {}),
    "anthropic-version": "2023-06-01",
    ...(config.bearerAuth === true && apiKey !== null ? { authorization: `Bearer ${apiKey}` } : {}),
  };
}
```

responses 一处（`responses.ts:143`）同 openai 模式。

池构造三处改传 `allowEmpty`：

```ts
// openai-compatible.ts:160 / anthropic.ts:562 / responses.ts:249
const keyPool = options.keyPool ?? createKeyPool(config.apiKeys ?? (config.apiKey !== undefined ? [config.apiKey] : []), {
  allowEmpty: config.apiKey === undefined,
});
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && npx vitest run`
Expected: PASS 全部（含改动前已有的请求头字节断言——它们钉着有 Key 路径不变）。

- [ ] **Step 5: 提交**

```bash
git add packages/providers/src/openai-engine.ts packages/providers/src/anthropic.ts packages/providers/src/responses.ts packages/providers/src/openai-compatible.ts packages/providers/tests/openai-compatible.test.ts packages/providers/tests/anthropic-generate.test.ts
git commit -q -F - -- packages/providers/src packages/providers/tests <<'MSG'
feat(providers): 适配器支持可空 Key — keyless 时省略 auth 头

openai/anthropic/responses 五处 select() 消费点改为可空；
有 Key 路径的请求头字节不变。
MSG
```

---

### Task 3: 注册表 `keyless` / `preset` 两列

纯数据层：`~/.wudao/providers.json` 条目新增两个字段，走与 `wire`/`headers` 相同的校验与合并路径。

**Files:**
- Modify: `packages/providers/src/registry.ts:37-130`（`UserProviderConfig`）、`:152-330`（校验）、`:494-570`（合并）
- Test: `packages/providers/tests/registry.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `UserProviderConfig.keyless?: boolean`
  - `UserProviderConfig.preset?: "ollama" | "vllm"`
  - `EffectiveProfile.keyless?: boolean`、`EffectiveProfile.preset?: "ollama" | "vllm"`
  - `PROVIDER_PRESETS` 常量（见下）

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/providers/tests/registry.test.ts
import { PROVIDER_PRESETS, validateUserProviderEntry, buildEffectiveProfiles } from "../src/registry.js";

describe("keyless / preset 两列", () => {
  it("keyless 必须 boolean", () => {
    const ok = validateUserProviderEntry("ollama", { baseUrl: "http://localhost:11434/v1", keyless: true });
    expect(ok.ok).toBe(true);
    expect(ok.ok && ok.value.keyless).toBe(true);

    const bad = validateUserProviderEntry("ollama", { baseUrl: "http://x/v1", keyless: "yes" });
    expect(bad.ok).toBe(false);
    expect(bad.ok === false && bad.reason).toContain("keyless");
  });

  it("preset 必须是枚举值之一", () => {
    for (const p of ["ollama", "vllm"] as const) {
      const r = validateUserProviderEntry("x-1", { baseUrl: "http://x/v1", preset: p });
      expect(r.ok).toBe(true);
      expect(r.ok && r.value.preset).toBe(p);
    }
    const bad = validateUserProviderEntry("x-1", { baseUrl: "http://x/v1", preset: "lmstudio" });
    expect(bad.ok).toBe(false);
    expect(bad.ok === false && bad.reason).toContain("preset");
  });

  it("两列缺省时不出现在 value 上（不写无谓的键）", () => {
    const r = validateUserProviderEntry("x-1", { baseUrl: "http://x/v1" });
    expect(r.ok).toBe(true);
    expect(r.ok && "keyless" in r.value).toBe(false);
    expect(r.ok && "preset" in r.value).toBe(false);
  });

  it("预设表：两条，id 基名与端点正确", () => {
    expect(PROVIDER_PRESETS).toEqual([
      { preset: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
      { preset: "vllm", label: "vLLM", baseUrl: "http://localhost:8000/v1" },
    ]);
  });

  it("合并：两列折叠进 EffectiveProfile", () => {
    const profiles = buildEffectiveProfiles({ version: 1, providers: {
      ollama: { baseUrl: "http://localhost:11434/v1", keyless: true, preset: "ollama" },
    } });
    const p = profiles.get("ollama");
    expect(p?.keyless).toBe(true);
    expect(p?.preset).toBe("ollama");
    expect(p?.custom).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && npx vitest run tests/registry.test.ts -t "keyless / preset"`
Expected: FAIL —— `PROVIDER_PRESETS` 未导出；校验忽略未知字段（不报错、也不保留）。

- [ ] **Step 3: 加类型、常量与校验**

`UserProviderConfig` 内加两列（放在 `wire` 附近）：

```ts
  /** 2026-12-01 provider-page rebuild — keyless endpoints (Ollama / vLLM
   *  without --api-key). true = a missing key is a LEGAL state: resolution
   *  succeeds with apiKey undefined and requests go out without an
   *  authorization header. A user-supplied key still wins (vLLM --api-key).
   *  Registry-only: never a compiled-in profile fact. */
  readonly keyless?: boolean;
  /** The preset that minted this row ("ollama" | "vllm"), used for the list
   *  badge and nothing else. Cleared when the user deletes and re-creates. */
  readonly preset?: "ollama" | "vllm";
```

`EffectiveProfile` 上同样加两个可选字段（跟随 `...base` 展开，但**自定义条目要显式折叠**）。

导出预设表：

```ts
/** The two local-service presets the provider list offers. Each click mints
 *  a registry row from this table (id base name + label + default endpoint);
 *  the id gets a numeric suffix when the base is taken. */
export const PROVIDER_PRESETS = [
  { preset: "ollama", label: "Ollama", baseUrl: "http://localhost:11434/v1" },
  { preset: "vllm", label: "vLLM", baseUrl: "http://localhost:8000/v1" },
] as const satisfies readonly { preset: "ollama" | "vllm"; label: string; baseUrl: string }[];
```

`validateUserProviderEntry` 里，照 `wire` 的形态加两段：

```ts
  if (cfg.keyless !== undefined) {
    if (typeof cfg.keyless !== "boolean") return { ok: false, reason: "keyless must be a boolean" };
    value.keyless = cfg.keyless;
  }
  if (cfg.preset !== undefined) {
    if (cfg.preset !== "ollama" && cfg.preset !== "vllm") {
      return { ok: false, reason: `preset "${String(cfg.preset)}" must be ollama | vllm` };
    }
    value.preset = cfg.preset;
  }
```

（`value` 的显式类型字面量里补 `keyless?: boolean; preset?: "ollama" | "vllm";`）

合并处（`:494` 的 overlay 分支与 `:543` 的 custom 分支）各加两行：

```ts
      ...(overlay.keyless !== undefined ? { keyless: overlay.keyless } : {}),
      ...(overlay.preset !== undefined ? { preset: overlay.preset } : {}),
```
```ts
      ...(cfg.keyless !== undefined ? { keyless: cfg.keyless } : {}),
      ...(cfg.preset !== undefined ? { preset: cfg.preset } : {}),
```

`packages/providers/src/index.ts` 导出 `PROVIDER_PRESETS` 与相关类型。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && npx vitest run tests/registry.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/providers/src/registry.ts packages/providers/src/index.ts packages/providers/tests/registry.test.ts
git commit -q -F - -- packages/providers/src packages/providers/tests <<'MSG'
feat(providers): 注册表 keyless / preset 两列 + PROVIDER_PRESETS

keyless 声明免 Key 端点；preset 记录来源预设（仅展示用）。
校验 fail-visible，合并走与 wire/headers 相同的 overlay 路径。
MSG
```

---

### Task 4: `resolveProviderConfigResult` 的 keyless 分支

Spec §3.5.0b —— 这是 keyless 能真正跑起来的前提。当前无 Key 直接 `{ok:false}`，导致产出的 `ProviderConfig` 永远带非空 `apiKey`。

**Files:**
- Modify: `packages/providers/src/config.ts:574-580`（`ProviderConfig.apiKey`）、`:755-780`（key 解析）、`:885-905`（返回体）
- Test: `packages/providers/tests/config.test.ts`

**Interfaces:**
- Consumes: `EffectiveProfile.keyless`（Task 3）
- Produces: keyless 条目无 Key 时返回 `{ ok: true, config: { apiKey: undefined, apiKeys: [] | undefined, … } }`；非 keyless 无 Key 仍 `{ ok:false, reason: NO_KEY_REASON }`

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/providers/tests/config.test.ts
describe("keyless 解析：无 Key 是合法状态", () => {
  const keylessProfiles = new Map([["ollama", {
    label: "Ollama", defaultBaseUrl: "http://localhost:11434/v1", defaultModel: "qwen3:8b",
    reasoningFormat: "none" as const, custom: true, models: [], keyless: true,
  }]]);

  it("keyless + 无 Key → ok:true，apiKey undefined", () => {
    const r = resolveProviderConfigResult({}, { provider: "ollama" }, {}, keylessProfiles);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.apiKey).toBeUndefined();
      expect(r.config.baseURL).toBe("http://localhost:11434/v1");
      expect(r.config.model).toBe("qwen3:8b");
    }
  });

  it("keyless + 有 env Key → apiKey 仍取到 env（用户显式给的 Key 照常用）", () => {
    const r = resolveProviderConfigResult({ WUDAO_API_KEY: "sk-a" }, { provider: "ollama" }, {}, keylessProfiles);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.apiKey).toBe("sk-a");
  });

  it("非 keyless + 无 Key → 仍是 ok:false / NO_KEY_REASON（回归红线）", () => {
    const r = resolveProviderConfigResult({}, { provider: "deepseek" }, {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe(NO_KEY_REASON);
  });

  it("keyless + 无端点 → 仍拒绝（keyless 不免除端点要求）", () => {
    const noEndpoint = new Map([["bare", {
      label: "Bare", defaultModel: "m", custom: true, models: [], keyless: true,
    }]]);
    const r = resolveProviderConfigResult({}, { provider: "bare" }, {}, noEndpoint as never);
    expect(r.ok).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && npx vitest run tests/config.test.ts -t "keyless 解析"`
Expected: FAIL —— `ok` 为 `false`（`NO_KEY_REASON`）。

- [ ] **Step 3: 改类型与解析**

`ProviderConfig.apiKey` 放宽：

```ts
export interface ProviderConfig {
  /** Absent ONLY for a keyless endpoint (Ollama/vLLM) with no key supplied —
   *  the request then goes out without an authorization header. Every other
   *  path (env key, credentials-file key, user paste) carries a string. */
  readonly apiKey?: string;
  readonly apiKeys?: readonly string[];
  // …
}
```

`resolveProviderConfigResult` 的 key 段落（`:755` 附近）：

```ts
  let apiKeys = parseApiKeyPool(env);
  if (apiKeys.length === 0 && credentials !== undefined) {
    const fileKey = (credentials[provider] ?? "").trim();
    if (fileKey !== "") apiKeys = [fileKey];
  }
  const apiKey = apiKeys[0];   // string | undefined

  // …profile 解析…

  // 位置约束：这段必须放在 `const registered = providers?.get(provider)` 之后
  // （现文件 :762）、顺序号在现有 `if (!apiKey) return …` 那一行（现文件 :773）
  // 的位置上——即"替换"那一行，不是新增在它前面或后面。
  const keyless = registered?.keyless === true;
  if (apiKey === undefined && !keyless) return { ok: false, reason: NO_KEY_REASON };
```

返回体里 `apiKey` 与 `apiKeys` 改为条件展开，避免 keyless 时写出 `apiKey: undefined` 的显式键（保持非 keyless 字节不变）：

```ts
  return {
    ok: true,
    config: {
      ...(apiKey !== undefined ? { apiKey } : {}),
      ...(apiKeys.length > 0 ? { apiKeys } : {}),
      baseURL: resolvedBase,
      // …其余字段逐字不变…
    },
  };
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && npx vitest run tests/config.test.ts`
Expected: PASS（含既有 10 条内置档案 `toEqual` 钉）。

- [ ] **Step 5: 收敛 `apiKey` 可空带来的类型冲击（跨包，可能要另开一提交）**

Run: `pnpm check`
Expected: 报错清单。已确认的已知点（实施时按编译器为准，这里是清单不是猜测）：

| 位置 | 现象 | 修法 |
| --- | --- | --- |
| `packages/cli/src/commands/provider.ts:308` `target.apiKey = next.apiKey` | `MutableProviderConfig` 自动跟随可空，赋值本身 OK | 无需改；但同文件里任何把 apiKey 当 `string` 用的地方会报错 |
| `packages/cli/src/repl.ts:2839` `apiKey: liveConfig.apiKey` | 传给 `fetchWalletBalance` 的 `apiKey: string` | `...(liveConfig.apiKey !== undefined ? { apiKey: liveConfig.apiKey } : {})` 或让函数接受可空 |
| `packages/cli/src/repl.ts:3306` `providerKey: liveConfig.apiKey` | `DoctorInput.providerKey?: string` | 同上，条件展开 |
| `packages/cli/src/driver/session-engine.ts:826` | `liveConfig.apiKey !== WIZARD_PLACEHOLDER_KEY` 在 undefined 下为 true | 显式写成 `liveConfig.apiKey !== undefined && liveConfig.apiKey !== WIZARD_PLACEHOLDER_KEY` |
| `packages/cli/src/commands/provider.ts:116` | `.filter((k) => k !== "" && k !== WIZARD_PLACEHOLDER_KEY)` 滤不掉 undefined | 补 `k !== undefined` |
| `packages/providers/src/balance.ts:89` | 已是 `config.apiKey !== undefined` 守卫 | 无需改 |

**这个 Step 的产出可能是多处小改，与 Task 4 一起提交是合理的**（它们由同一个类型放宽引起）。若改动超过 3 个文件，另开一个 `refactor: apiKey 可空的下游收敛` 提交，便于 review。

- [ ] **Step 6: 提交**

```bash
git add packages/providers/src/config.ts packages/providers/tests/config.test.ts
git commit -q -F - -- packages/providers/src packages/providers/tests <<'MSG'
feat(providers): resolve keyless 分支 — 无 Key 的免 Key 端点可解析

ProviderConfig.apiKey 放宽为可空；keyless 条目无 Key 返回 ok:true。
非 keyless 无 Key 仍是 NO_KEY_REASON（回归红线）。
MSG
```

---

### Task 5: `settingsDeleteKey` op（凭据文件删除 + 协议三触点）

安全缺陷的 UI 入口。走与 `settingsSaveKey` 完全对称的路径，只是从"写一个键"变成"删一个键"。

**Files:**
- Modify: `packages/cli/src/credentials.ts:137-160`（`saveProviderKey` 旁新增）
- Modify: `packages/cli/src/driver/settings-ops.ts:534-537`（端口）、`:901-912`（handler）、`:1600-1640`（withSettingsOps 装配）
- Modify: `packages/server/src/ports.ts:192`（可选方法）
- Modify: `packages/server/src/index.ts:1232-1250`（dispatch case）
- Modify: `packages/web/src/protocol-core.ts:541`（ClientOp）、`:936`（reply 类型）
- Modify: `packages/web/src/protocol.ts:823`（client 方法）
- Test: `packages/cli/tests/credentials.test.ts`
- Test: `packages/cli/tests/settings-ops.test.ts`

**Interfaces:**
- Consumes: 无
- Produces:
  - `deleteProviderKey(provider: string, env?): Promise<{ path: string; keyCount: number; deleted: boolean }>`
  - wire op `{ op: "settingsDeleteKey"; provider: string }` → `DeleteKeyResult`
  - `client.settingsDeleteKey(provider: string): Promise<DeleteKeyResult>`

- [ ] **Step 1: 写失败测试（凭据层）**

```ts
// 追加到 packages/cli/tests/credentials.test.ts
import { deleteProviderKey } from "../src/credentials.js";

describe("deleteProviderKey", () => {
  it("删掉指定 id，其他 id 原样保留", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-cred-"));
    const env = { WUDAO_GLOBAL_HOME: home };
    await saveProviderKey("deepseek", "sk-d", env);
    await saveProviderKey("kimi", "sk-k", env);

    const r = await deleteProviderKey("deepseek", env);
    expect(r.deleted).toBe(true);
    expect(r.keyCount).toBe(1);

    const after = await readCredentialsFile(env);
    expect(after).toEqual({ kimi: "sk-k" });
  });

  it("删不存在的 id → deleted:false，不抛错，文件不变", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-cred-"));
    const env = { WUDAO_GLOBAL_HOME: home };
    await saveProviderKey("deepseek", "sk-d", env);

    const r = await deleteProviderKey("nope", env);
    expect(r.deleted).toBe(false);
    expect(r.keyCount).toBe(1);
    expect(await readCredentialsFile(env)).toEqual({ deepseek: "sk-d" });
  });

  it("凭据文件不存在时 → deleted:false，不抛错", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-cred-"));
    const r = await deleteProviderKey("deepseek", { WUDAO_GLOBAL_HOME: home });
    expect(r.deleted).toBe(false);
    expect(r.keyCount).toBe(0);
  });

  it("非法 id 抛错（与 saveProviderKey 同一 ID_RE）", async () => {
    await expect(deleteProviderKey("1bad", { WUDAO_GLOBAL_HOME: mkdtempSync(join(tmpdir(), "w-")) }))
      .rejects.toThrow(/invalid credentials id/);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && npx vitest run tests/credentials.test.ts -t deleteProviderKey`
Expected: FAIL —— `deleteProviderKey` 未导出。

- [ ] **Step 3: 实现凭据层**

```ts
// packages/cli/src/credentials.ts —— 紧跟 saveProviderKey 之后
/** Remove ONE provider's key (read-modify-write; other keys untouched).
 *  Mirror of saveProviderKey: same ID validation, same atomic 0600 write.
 *  Deleting an absent id is the goal state, not an error — `deleted:false`
 *  reports that nothing changed. */
export async function deleteProviderKey(
  provider: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ readonly path: string; readonly keyCount: number; readonly deleted: boolean }> {
  const id = provider.trim();
  if (!ID_RE.test(id)) throw new Error(`invalid credentials id "${id}" (expected letter first, then [A-Za-z0-9_-])`);
  const current = await readCredentialsFile(env);
  if (!(id in current)) {
    const status = await credentialsFileStatus(env);
    return { path: status.path, keyCount: status.keyCount, deleted: false };
  }
  const { [id]: _removed, ...rest } = current;
  const w = await writeCredentialsFile(rest, env);
  return { path: w.path, keyCount: w.keyCount, deleted: true };
}
```

- [ ] **Step 4: 写失败测试（ops 层）**

```ts
// 追加到 packages/cli/tests/settings-ops.test.ts
describe("settingsDeleteKey", () => {
  it("删除成功后 settingsStatus 的凭据计数下降，且该卡变 missing-key", async () => {
    const ops = settingsOpsFor(/* 见本文件现有的构造 helper，沿用同款 */);
    await ops.settingsSaveKey("deepseek", "sk-d");
    const out = await ops.settingsDeleteKey("deepseek");
    expect(out.deleted).toBe(true);
    const st = await ops.settingsStatus();
    const card = st.providers.find((c) => c.provider === "deepseek");
    expect(card).toMatchObject({ status: "missing-key", keySource: null });
    expect(st.credentials.keyCount).toBe(0);
  });

  it("env Key 存在时删文件 Key：卡仍是 ready / keySource env（env 优先）", async () => {
    const ops = settingsOpsFor(envWith({ WUDAO_API_KEY: "sk-env", WUDAO_PROVIDER: "deepseek" }));
    await ops.settingsSaveKey("deepseek", "sk-file");
    await ops.settingsDeleteKey("deepseek");
    const st = await ops.settingsStatus();
    expect(st.providers.find((c) => c.provider === "deepseek"))
      .toMatchObject({ status: "ready", keySource: "env" });
  });
});
```

> 实现者注意：本文件已有一个构造 `settingsOps` 的 helper（搜 `withSettingsOps` 或 `createSettingsOps`），沿用它，不要新造。`envWith` 若不存在，用文件里现有的 `env({...})` helper。

- [ ] **Step 5: 跑 ops 测试确认失败**

Run: `cd packages/cli && npx vitest run tests/settings-ops.test.ts -t settingsDeleteKey`
Expected: FAIL —— `ops.settingsDeleteKey is not a function`。

- [ ] **Step 6: 实现 ops 层**

端口（`settings-ops.ts:534` 附近，紧跟 `settingsSaveKey` 之后）：

```ts
  settingsDeleteKey(provider: string): Promise<{ readonly provider: string; readonly deleted: boolean; readonly keyCount: number }>;
```

handler（紧跟 `settingsSaveKey` 的 handler 之后）：

```ts
    async settingsDeleteKey(provider) {
      const id = provider.trim();
      // The same widened gate as settingsSaveKey — builtins and registry ids
      // may both hold a key.
      if (!loadEffectiveProfiles().has(id)) {
        throw new Error(`unknown provider "${id}" (the matrix: ${[...loadEffectiveProfiles().keys()].join(", ")})`);
      }
      const r = await deleteProviderKey(id, env());
      return { provider: id, deleted: r.deleted, keyCount: r.keyCount };
    },
```

import 行补 `deleteProviderKey`（`:76`）。

`withSettingsOps` 装配（`:1606` 附近，`settingsSaveKey` 之后）：

```ts
    // 2026-12-01 provider-page rebuild: deletion must land in the RUNNING
    // session's resolver too. No refresh submit is needed — §4.1's chain
    // reads the credentials file per request, so the next prompt already
    // sees the absence. We only re-emit the status so the card flips.
    settingsDeleteKey: async (provider) => {
      const out = await ops.settingsDeleteKey(provider);
      if (out.deleted) driver.refreshStatus();
      return out;
    },
```

- [ ] **Step 7: 接协议三触点**

`packages/server/src/ports.ts`（`:192` 附近）：

```ts
  settingsDeleteKey?(provider: string): Promise<unknown>;
```

`packages/server/src/index.ts`（紧跟 `settingsSaveKey` 的 case 之后）：

```ts
        case "settingsDeleteKey": {
          if (opts.driver.settingsDeleteKey === undefined) {
            reply(undefined, "settings ops not supported by this driver");
            return;
          }
          if (typeof o.provider !== "string" || o.provider.trim() === "") {
            reply(undefined, "settingsDeleteKey needs a provider string");
            return;
          }
          void opts.driver.settingsDeleteKey(o.provider).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
```

`packages/web/src/protocol-core.ts` 的 ClientOp 联合（`:541` 附近）：

```ts
  | { op: "settingsDeleteKey"; provider: string }
```

reply 类型（`SaveKeyResult` 附近）：

```ts
/** settingsDeleteKey's reply: counts only — never key material. */
export interface DeleteKeyResult {
  readonly provider: string;
  readonly deleted: boolean;
  readonly keyCount: number;
}
```

`packages/web/src/protocol.ts`（`settingsSaveKey` 方法之后）：

```ts
  settingsDeleteKey(provider: string): Promise<DeleteKeyResult> {
    return this.sendOp<DeleteKeyResult>({ op: "settingsDeleteKey", provider });
  }
```

（`SaveKeyResult` 的 import 行补 `DeleteKeyResult`。）

- [ ] **Step 8: 跑测试确认通过**

Run: `cd packages/cli && npx vitest run tests/credentials.test.ts tests/settings-ops.test.ts`
Run: `cd packages/server && npx vitest run`
Run: `cd packages/web && npx tsc --noEmit`
Expected: 全 PASS / 无类型错误。

- [ ] **Step 9: 提交**

```bash
git add packages/cli/src/credentials.ts packages/cli/src/driver/settings-ops.ts packages/server/src/ports.ts packages/server/src/index.ts packages/web/src/protocol-core.ts packages/web/src/protocol.ts packages/cli/tests/credentials.test.ts packages/cli/tests/settings-ops.test.ts
git commit -q -F - -- packages/cli packages/server packages/web/src packages/cli/tests <<'MSG'
feat: settingsDeleteKey — 删除凭据 Key 的完整链路

credentials.deleteProviderKey + ops + 协议三触点（server/ports/web）。
删除后 driver 重发状态，卡片翻 missing-key。
MSG
```

---

### Task 6: Key 解析链改为实时读盘 + 借用池独立槽

Spec §4.1 / §4.1a —— 安全缺陷的根因修复。这是全计划风险最高的一步：它同时触及「删除生效」和「跨供应商借用兜底」两件事，后者有既有测试钉着。

**Files:**
- Modify: `packages/cli/src/driver/session-engine.ts:276-290`（pool 构造）
- Modify: `packages/cli/src/driver/session-engine-switch.ts:56-70`（switch seam）
- Modify: `packages/cli/src/commands/provider.ts:130-145`（借用池判定）、`:258-300`（`keyRefreshPending` 删除）
- Test: `packages/cli/tests/session-engine-keypool.test.ts`
- Test: `packages/cli/tests/m63-provider-switch.test.ts`（回归，不改）
- Test: `packages/cli/tests/effort-tiering.test.ts`（回归，不改）

**Interfaces:**
- Consumes: `createLiveKeyPool(getKeys, { allowEmpty })`（Task 1）
- Produces:
  - `createSessionKeyResolver(deps): () => readonly string[]`（新，见下）
  - `KeyPool` 独立借用槽：`setBorrowedKeys(keys: readonly string[]): void`

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/cli/tests/session-engine-keypool.test.ts
describe("Key 解析链 — 实时读盘 + 借用池", () => {
  /** 建一个会话，返回观察面。沿用本文件已有的 hermetic setup。 */
  async function bootSession(opts: { fileKeys?: Record<string, string>; env?: Record<string, string> }) {
    const ws = mkdtempSync(join(tmpdir(), "wudao-live-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-live-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    if (opts.fileKeys !== undefined) {
      writeFileSync(join(home, ".credentials.yaml"),
        Object.entries(opts.fileKeys).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n", "utf8");
    }
    process.env.WUDAO_GLOBAL_HOME = home;
    delete process.env.WUDAO_API_KEY;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;
    for (const [k, v] of Object.entries(opts.env ?? {})) process.env[k] = v;
    const session = await createDriverSession({
      config: { apiKey: "sk-boot", baseURL: "http://127.0.0.1:1/v1", model: "m" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    return { session, home };
  }

  it("删掉凭据文件里的 Key → 下一笔请求的池为空", async () => {
    const { session, home } = await bootSession({ fileKeys: { deepseek: "sk-file" } });
    session.driver.submit("/provider deepseek");
    await until(() => keysTotal(session) === 1, "profile key lands");

    writeFileSync(join(home, ".credentials.yaml"), "", "utf8"); // 用户删了 Key
    await until(() => keysTotal(session) === 0, "the deleted key must leave the pool");
  });

  it("借用池：切到无自有 Key 的供应商仍能取到借用 Key；删掉该 Key 后失效", async () => {
    const { session, home } = await bootSession({ fileKeys: { deepseek: "sk-file" } });
    // deepseek 有 Key；glm 没有 → 切到 glm 会借用。
    session.driver.submit("/provider deepseek");
    await until(() => keysTotal(session) === 1, "deepseek key lands");
    session.driver.submit("/provider glm");
    await until(() => keysTotal(session) === 1, "glm borrows the pool");

    // 现在把 deepseek 的 Key 从文件删掉 → 借用池按 Key 值比对失效。
    writeFileSync(join(home, ".credentials.yaml"), "", "utf8");
    await until(() => keysTotal(session) === 0, "the borrowed key must die with its source");
  });

  it("keyless 端点：无 Key 是合法状态，池为空但请求可发", async () => {
    const ws = mkdtempSync(join(tmpdir(), "wudao-keyless-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-keyless-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "providers.json"), JSON.stringify({
      version: 1,
      providers: { ollama: { baseUrl: "http://localhost:11434/v1", defaultModel: "qwen3:8b", keyless: true, preset: "ollama" } },
    }), "utf8");
    process.env.WUDAO_GLOBAL_HOME = home;
    delete process.env.WUDAO_API_KEY;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;

    const session = await createDriverSession({
      config: { apiKey: "sk-boot", baseURL: "http://127.0.0.1:1/v1", model: "m" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    session.driver.submit("/provider ollama");
    // 不该崩，池为空但会话可用。
    await until(() => keysTotal(session) === 0, "keyless pool is legitimately empty");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && npx vitest run tests/session-engine-keypool.test.ts -t "实时读盘"`
Expected: FAIL —— 删文件后 `keysTotal` 仍是 1（读的是内存副本）。

- [ ] **Step 3: 实现解析器（新建小模块）**

```ts
// packages/cli/src/driver/session-key-resolver.ts  [新]
// 2026-12-01 provider-page rebuild §4.1 — the session's key resolution chain.
// One authority, four consumers (engine / two probes / status matrix).
//
// The bug this replaces: the session copied credentials-file keys into
// liveConfig.apiKeys at boot and every request read THAT copy — deleting the
// key on disk left the copy intact and requests kept flowing (billing
// continued). The chain below reads the file per request instead.
import { parseApiKeyPool } from "@wudao-org/providers";
import { readCredentialsFileSync, WIZARD_PLACEHOLDER_KEY } from "../credentials.js";

export interface KeyResolverDeps {
  readonly env: NodeJS.ProcessEnv;
  /** The live provider id (mutated by /provider switches). */
  readonly provider: () => string | undefined;
  /** The env-selected provider — env keys count ONLY for it (§3.5.0 gating). */
  readonly selected: () => string;
  /** The borrowed pool slot (owned by the key pool, not liveConfig). */
  readonly borrowed: () => readonly string[];
}

/** The borrowed slot survives only while its keys still exist somewhere the
 *  user controls (env or the credentials file). A borrowed key the user
 *  deleted must not keep authenticating (§4.1a). */
function liveBorrowed(deps: KeyResolverDeps): readonly string[] {
  const borrowed = deps.borrowed();
  if (borrowed.length === 0) return [];
  const file = readCredentialsFileSync(deps.env);
  const fileValues = new Set(Object.values(file).map((v) => v.trim()).filter((v) => v !== ""));
  const envValues = new Set(parseApiKeyPool(deps.env));
  return borrowed.filter((k) => fileValues.has(k) || envValues.has(k));
}

export function resolveSessionKeys(deps: KeyResolverDeps): readonly string[] {
  const provider = deps.provider();
  const envKeys = provider !== undefined && provider === deps.selected() ? parseApiKeyPool(deps.env) : [];
  if (envKeys.length > 0) return envKeys;

  const fileKey = provider !== undefined
    ? (readCredentialsFileSync(deps.env)[provider] ?? "").trim()
    : "";
  if (fileKey !== "" && fileKey !== WIZARD_PLACEHOLDER_KEY) return [fileKey];

  return liveBorrowed(deps);
}
```

- [ ] **Step 4: 在 session-engine 接线**

`session-engine.ts:276-290` 替换为：

```ts
  // 2026-12-01 §4.1 — the key pool is a LIVE view over a RESOLVER, not over a
  // config copy. Every select() reads the credentials file (§4.1 chain), so a
  // key deleted on disk stops authenticating at the NEXT request.
  const borrowedKeys: string[] = [];
  const keyResolver = () => resolveSessionKeys({
    env: process.env,
    provider: () => liveConfig.provider,
    selected: () => envSelectedProvider(process.env),
    borrowed: () => borrowedKeys,
  });
  const keyPool = createLiveKeyPool(keyResolver, { allowEmpty: true });
```

同时导出 `borrowedKeys` 给 switch seam 用（通过 `session-engine-switch.ts` 的 ctx 传，见 Step 5）。`allowEmpty: true` 是无条件开的 —— 空池的"是否合法"由 resolver 决定（resolver 对非 keyless 无 Key 返回空，池子只是如实反映）。**请求是否真能发出去**由 `resolveProviderConfigResult`（Task 4）在 config 层把关。

- [ ] **Step 5: switch seam 设置/清空借用池**

`session-engine-switch.ts` 的 `applyProviderSwitch` 成功后：

```ts
      // §4.1a — a cross-provider switch with no own key borrows the pool the
      // session was ALREADY serving from. Read it from the PREVIOUS live
      // config (`liveConfig.apiKeys ?? [liveConfig.apiKey]`), not from
      // `next` — `next` is the resolve output for the TARGET, and the whole
      // point of borrowing is that the target resolved no own key.
      //
      // The slot lives on the resolver, NOT on liveConfig: liveConfig is
      // exactly the copy the old bug served from.
      const targetHasOwnKey =
        (readCredentialsFileSync()[next.provider ?? ""] ?? "").trim() !== ""
        || (envSelectedProvider(process.env) === next.provider && parseApiKeyPool(process.env).length > 0);
      borrowedKeys.length = 0;   // 每次切换先清空——只有"无自有 Key"的切换才重新填充
      if (next.provider !== undefined && !targetHasOwnKey) {
        const previous = liveConfig.apiKeys ?? (liveConfig.apiKey !== undefined ? [liveConfig.apiKey] : []);
        borrowedKeys.push(...previous.filter((k) => k !== "" && k !== WIZARD_PLACEHOLDER_KEY));
      }
```

（`borrowedKeys` 通过 `ProviderSwitchCtx` 传入。注意 `built` / `liveConfig` 在 seam 里指**切换前**的配置——它的 key 才是要借的那份。）

- [ ] **Step 6: 删 `keyRefreshPending`，保留借用池常量**

`packages/cli/src/commands/provider.ts`：

1. 删掉 `keyRefreshPending` 函数本体（`:265-273`）。
2. `resolveProviderSwitch` 里 `fileKeyPreferred` 的第二个条件改掉 —— 它原来调用 `keyRefreshPending`：

```ts
  // §4.6: the key-drift leg retired (the chain reads the file per request).
  // A cross-provider switch still prefers the TARGET's own file key.
  const fileKeyPreferred = fileKey !== "" && crossProvider;
```

3. **保留** `borrowedKeyPool` 的计算与 `borrowedKeyPoolNote`（`:140`、`:298`）—— 它们不属于 `keyRefreshPending` 的职责。

同步删除所有 `keyRefreshPending` 的调用点：`agent-driver.ts:5937`、`:6687`、`:6696`、`repl.ts:3071`、`tui/app-model.ts:284`、`driver/session-engine-switch.ts:67`。它们的语义已由 `isPlaceholderLive` + `configRefreshPending` 覆盖；`providerRefreshPending` 收敛为：

```ts
    providerRefreshPending(): boolean {
      const seam = o.onProviderSwitch;
      return seam?.isPlaceholderLive?.() === true || seam?.configRefreshPending?.() === true;
    },
```

`contract.ts:297` 与 `types.ts` 里的 `keyRefreshPending` 声明一并删除。

- [ ] **Step 7: 跑测试确认通过**

Run: `cd packages/cli && npx vitest run tests/session-engine-keypool.test.ts`
Run: `cd packages/cli && npx vitest run tests/m63-provider-switch.test.ts tests/effort-tiering.test.ts`
Expected: 全 PASS。**若 m63/effort-tiering 变红，是借用池逻辑被破坏 —— 回到 Step 5 检查，不要改测试。**

- [ ] **Step 8: 全量 + 类型**

Run: `cd packages/cli && npx tsc --noEmit && npx vitest run`
Expected: 无类型错误；测试全绿。

- [ ] **Step 9: 提交**

```bash
git add packages/cli/src/driver/session-key-resolver.ts packages/cli/src/driver/session-engine.ts packages/cli/src/driver/session-engine-switch.ts packages/cli/src/commands/provider.ts packages/cli/src/driver/agent-driver.ts packages/cli/src/driver/contract.ts packages/cli/src/driver/types.ts packages/cli/src/repl.ts packages/cli/src/tui/app-model.ts packages/cli/tests/session-engine-keypool.test.ts
git commit -q -F - -- packages/cli <<'MSG'
fix(cli): Key 改为每次请求实时解析 — 删除即失效

新 session-key-resolver：env(选中provider门控) → 凭据文件 → 借用池。
借用池存在 keyPool 独立槽并按 Key 值比对文件失效。
keyRefreshPending 整体退役（理由消失，职责并入 isPlaceholderLive）。
跨供应商借用兜底保留（m63/effort-tiering 全绿）。
MSG
```

---

### Task 7: 状态矩阵 keyless 分支 + 两个探针支持 keyless

Spec §3.4 + §3.5.2。做完这一层，Ollama 在列表上是绿的、点「测试连接」和「拉取 ▾」也不再报"请先保存 Key"。

**Files:**
- Modify: `packages/cli/src/driver/settings-ops.ts:120-232`（`ProviderCardStatus` + `buildProviderMatrix`）
- Modify: `packages/cli/src/driver/settings-ops.ts:914-960`（`settingsTestConnection`）
- Modify: `packages/cli/src/driver/provider-registry-ops.ts:324-340`（`settingsListModels`）
- Test: `packages/cli/tests/settings-ops.test.ts`
- Test: `packages/cli/tests/provider-registry-ops.test.ts`

**Interfaces:**
- Consumes: `EffectiveProfile.keyless`（Task 3）、`PROVIDER_PRESETS`（Task 3）
- Produces:
  - `ProviderCardStatus.keyless?: boolean`、`.preset?: "ollama" | "vllm"`
  - 状态判定新顺序（仅 keyless 端点优先）

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/cli/tests/settings-ops.test.ts
describe("keyless 条目的状态与徽标字段", () => {
  const withOllama = () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-mx-"));
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "providers.json"), JSON.stringify({
      version: 1,
      providers: { ollama: { baseUrl: "http://localhost:11434/v1", defaultModel: "qwen3:8b", keyless: true, preset: "ollama" } },
    }), "utf8");
    return { WUDAO_GLOBAL_HOME: home };
  };

  it("keyless + 有端点 + 无 Key → ready，keySource null，带 keyless/preset", () => {
    const m = buildProviderMatrix(withOllama(), {});
    const ollama = m.find((c) => c.provider === "ollama");
    expect(ollama).toMatchObject({ status: "ready", keySource: null, keyless: true, preset: "ollama" });
  });

  it("非 keyless + 无 Key → 仍 missing-key（回归红线）", () => {
    const m = buildProviderMatrix(env({}), {});
    expect(m.find((c) => c.provider === "deepseek")).toMatchObject({ status: "missing-key" });
    expect(m.find((c) => c.provider === "deepseek")?.keyless).toBeUndefined();
  });

  it("wudao 无 Key 无端点 → 仍是 missing-key（Key 优先，不被端点优先翻转）", () => {
    const m = buildProviderMatrix(env({}), {});
    expect(m.find((c) => c.provider === "wudao")).toMatchObject({ status: "missing-key", endpoint: null });
  });

  it("keyless + 无端点 → missing-endpoint（只有 keyless 端点优先）", () => {
    // 该分支只对「无编译端点」的 provider 可达 —— 即 wudao（requiresBaseUrl，
    // 无 defaultBaseUrl）。custom 走不到：validateUserProviderEntry 强制其
    // 必须带 baseUrl，无 baseUrl 的行直接是 invalid row。
    const home = mkdtempSync(join(tmpdir(), "wudao-mx2-"));
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "providers.json"), JSON.stringify({
      version: 1,
      providers: { wudao: { keyless: true } },   // 内置 overlay，只翻 keyless
    }), "utf8");
    const m = buildProviderMatrix({ WUDAO_GLOBAL_HOME: home }, {});
    expect(m.find((c) => c.provider === "wudao"))
      .toMatchObject({ status: "missing-endpoint", endpoint: null, keyless: true });
  });

  it("无 baseUrl 的 custom 是 invalid row（fail-visible），不参与状态判定", () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-mx3-"));
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "providers.json"), JSON.stringify({
      version: 1,
      providers: { bare: { keyless: true } },
    }), "utf8");
    const m = buildProviderMatrix({ WUDAO_GLOBAL_HOME: home }, {});
    expect(m.find((c) => c.provider === "bare")?.invalidReason).toBeTruthy();
  });

  it("env 门控：WUDAO_API_KEY 只算给选中的 provider", () => {
    const m = buildProviderMatrix(env({ WUDAO_API_KEY: "sk-x", WUDAO_PROVIDER: "deepseek" }), {});
    expect(m.find((c) => c.provider === "deepseek")).toMatchObject({ status: "ready", keySource: "env" });
    expect(m.find((c) => c.provider === "glm")).toMatchObject({ status: "missing-key", keySource: null });
    expect(m.find((c) => c.provider === "qwen")).toMatchObject({ status: "missing-key", keySource: null });
  });
});
```

```ts
// 追加到 packages/cli/tests/settings-ops.test.ts —— 探针
describe("settingsTestConnection 对 keyless 不报 no-key", () => {
  it("keyless + 无 Key → 不发 no-key（走到实际网络分类）", async () => {
    // 用未监听的端口，保证分类为 network 而不是 no-key。
    const ops = settingsOpsFor(withOllamaHome());   // 同款 helper
    const r = await ops.settingsTestConnection("ollama");
    expect(r.state).not.toBe("no-key");
    expect(r.state).toBe("network");
  });

  it("非 keyless + 无 Key → 仍是 no-key（回归）", async () => {
    const ops = settingsOpsFor(env({}));
    const r = await ops.settingsTestConnection("deepseek");
    expect(r.state).toBe("no-key");
  });
});
```

```ts
// 追加到 packages/cli/tests/provider-registry-ops.test.ts
describe("settingsListModels 对 keyless 不带 auth 头", () => {
  it("keyless + 无 Key → 请求发出且头里没有 authorization", async () => {
    const seen: Array<Record<string, string>> = [];
    const ops = registryOpsFor({ fetchImpl: capturingFetch(seen), home: withOllamaHome() });
    await ops.settingsListModels("ollama");
    expect(seen[0]).toBeDefined();
    expect(seen[0]).not.toHaveProperty("authorization");
  });

  it("非 keyless + 无 Key → 仍是 no-key，不发请求（回归）", async () => {
    const seen: Array<Record<string, string>> = [];
    const ops = registryOpsFor({ fetchImpl: capturingFetch(seen), home: env({}) });
    const r = await ops.settingsListModels("deepseek");
    expect(r.ok).toBe(false);
    expect(seen).toHaveLength(0);
  });
});
```

> 实现者注意：`settingsOpsFor` / `registryOpsFor` / `capturingFetch` 若文件里没有同名 helper，用本文件现有的构造方式（搜 `withSettingsOps` / `createProviderRegistryOps`），不要新造一套。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && npx vitest run tests/settings-ops.test.ts -t keyless`
Expected: FAIL —— `ollama` 不在矩阵里或状态为 `missing-key`；探针返回 `no-key`。

- [ ] **Step 3: 改状态矩阵**

`ProviderCardStatus` 加两列：

```ts
  /** 2026-12-01: the免 Key endpoint flag + the preset that minted the row.
   *  Both registry-only facts (never compiled-in). */
  readonly keyless?: boolean;
  readonly preset?: "ollama" | "vllm";
```

`buildProviderMatrix` 的判定（`:229`）：

```ts
    // Spec §3.4 — keyless is the ONLY case where a missing endpoint outranks
    // a missing key. Non-keyless rows keep Key-first: a wudao without a base
    // URL AND without a key should say "missing key" (the usual blocker).
    const keyless = profile.keyless === true;
    const status: ProviderCardStatus["status"] =
      keyless && endpoint === null
        ? "missing-endpoint"
        : keySource === null && !keyless
          ? "missing-key"
          : endpoint === null
            ? "missing-endpoint"
            : "ready";
```

返回体里补两列：

```ts
      ...(profile.keyless !== undefined ? { keyless: profile.keyless } : {}),
      ...(profile.preset !== undefined ? { preset: profile.preset } : {}),
```

**同时**给 `ProviderCardStatus` 的 `keySource` 计算保持原样 —— env 门控（`provider === selected`）不动。

- [ ] **Step 4: 改两个探针**

`settingsTestConnection`（`settings-ops.ts:929` 的 key 段落）：

```ts
      const key = pasted !== ""
        ? pasted
        : id === selected && envPool.length > 0
          ? (envPool[0] ?? "")
          : fileKey;
      // §3.5.2: a keyless endpoint with no key is a LEGAL state — probe it
      // without an auth header instead of reporting "save a key first".
      const keyless = profile.keyless === true;
      if (key === "" && !keyless) return bad("no-key");
```

headers 构造改为条件式：

```ts
        const headers = anthropicWire
          ? {
              "content-type": "application/json",
              ...(key !== "" ? { "x-api-key": key } : {}),
              "anthropic-version": "2023-06-01",
              ...(profile.bearerAuth === true && key !== "" ? { authorization: `Bearer ${key}` } : {}),
            }
          : {
              "content-type": "application/json",
              ...(key !== "" ? { authorization: `Bearer ${key}` } : {}),
            };
```

`settingsListModels`（`provider-registry-ops.ts:339`）同理：

```ts
      const keyless = profile.keyless === true;
      if (key === "" && !keyless) return { ok: false, state: "no-key", message: TEST_MESSAGES["no-key"] };
```

其 headers（`:356-362`）同样改成条件展开。

**endpoint 的门控保持原样不动**（`(id === selected ? envBase : undefined) ?? defaultBaseUrl`）—— §3.5.0c。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd packages/cli && npx vitest run tests/settings-ops.test.ts tests/provider-registry-ops.test.ts`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/cli/src/driver/settings-ops.ts packages/cli/src/driver/provider-registry-ops.ts packages/cli/tests/settings-ops.test.ts packages/cli/tests/provider-registry-ops.test.ts
git commit -q -F - -- packages/cli <<'MSG'
feat(cli): keyless 状态判定 + 两个探针放行

状态：仅 keyless 端点优先，非 keyless 保持 Key 优先（wudao 回归钉住）。
测试连接 / 拉取模型：keyless 无 Key 时照常发请求、不带 auth 头。
env 池的 provider 门控保持不变并加测试。
MSG'
```

---

### Task 8: 预设落账（建一条 ollama/vllm 实例）

点预设行 → 写一条注册表记录，id 自动去重。这一步只做数据侧，UI 在 Task 10。

**Files:**
- Modify: `packages/cli/src/driver/provider-registry-ops.ts`（新增 `settingsCreatePreset`）
- Modify: `packages/server/src/ports.ts`、`packages/server/src/index.ts`
- Modify: `packages/web/src/protocol-core.ts`、`packages/web/src/protocol.ts`
- Test: `packages/cli/tests/provider-registry-ops.test.ts`

**Interfaces:**
- Consumes: `PROVIDER_PRESETS`（Task 3）、`validateUserProviderEntry`
- Produces:
  - `settingsCreatePreset(preset: "ollama" | "vllm"): Promise<{ ok: true; id: string } | { ok: false; error: string }>`
  - wire op `{ op: "settingsCreatePreset"; preset: "ollama" | "vllm" }`

- [ ] **Step 1: 写失败测试**

```ts
// 追加到 packages/cli/tests/provider-registry-ops.test.ts
describe("settingsCreatePreset — 多实例", () => {
  it("第一次建 ollama；第二次建 ollama-2；第三次 ollama-3", async () => {
    const home = freshHome();
    const ops = registryOpsFor({ home });
    expect(await ops.settingsCreatePreset("ollama")).toEqual({ ok: true, id: "ollama" });
    expect(await ops.settingsCreatePreset("ollama")).toEqual({ ok: true, id: "ollama-2" });
    expect(await ops.settingsCreatePreset("ollama")).toEqual({ ok: true, id: "ollama-3" });

    const reg = JSON.parse(readFileSync(join(home, "providers.json"), "utf8"));
    expect(Object.keys(reg.providers)).toEqual(["ollama", "ollama-2", "ollama-3"]);
  });

  it("落地内容：keyless + preset + 正确 baseUrl + 不写 defaultModel", async () => {
    const home = freshHome();
    await registryOpsFor({ home }).settingsCreatePreset("vllm");
    const row = JSON.parse(readFileSync(join(home, "providers.json"), "utf8")).providers.vllm;
    expect(row).toMatchObject({
      label: "vLLM",
      baseUrl: "http://localhost:8000/v1",
      keyless: true,
      preset: "vllm",
      wire: "openai-chat",
      reasoningFormat: "none",
    });
    // validateUserProviderEntry 拒绝 defaultModel:""，所以该字段必须缺席。
    expect("defaultModel" in row).toBe(false);
    expect(row.models).toEqual([]);
  });

  it("两个预设互不干扰", async () => {
    const home = freshHome();
    const ops = registryOpsFor({ home });
    expect((await ops.settingsCreatePreset("ollama")).ok).toBe(true);
    expect((await ops.settingsCreatePreset("vllm")).ok).toBe(true);
    expect((await ops.settingsCreatePreset("ollama")).ok && (await ops.settingsCreatePreset("ollama")));
    const reg = JSON.parse(readFileSync(join(home, "providers.json"), "utf8"));
    expect(Object.keys(reg.providers).sort()).toEqual(["ollama", "ollama-2", "vllm"]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && npx vitest run tests/provider-registry-ops.test.ts -t settingsCreatePreset`
Expected: FAIL —— 方法不存在。

- [ ] **Step 3: 实现 ops**

`provider-registry-ops.ts` 的端口与工厂：

```ts
  settingsCreatePreset(preset: "ollama" | "vllm"): Promise<{ readonly ok: true; readonly id: string } | { readonly ok: false; readonly error: string }>;
```

```ts
    async settingsCreatePreset(preset) {
      const spec = PROVIDER_PRESETS.find((p) => p.preset === preset);
      if (spec === undefined) return { ok: false, error: `unknown preset "${preset}"` };
      const reg = loadProviderRegistry();
      // 去重：基名空闲就用基名，否则 -2 / -3 …
      let id = preset;
      for (let n = 2; Object.keys(reg.entries).includes(id) || reg.invalid.some((r) => r.id === id); n += 1) {
        id = `${preset}-${n}`;
      }
      const config = {
        label: spec.label,
        baseUrl: spec.baseUrl,
        keyless: true as const,
        preset: spec.preset,
        wire: "openai-chat" as const,
        reasoningFormat: "none" as const,
        models: [] as const,
        // defaultModel 刻意缺席：validateUserProviderEntry 拒绝空串，
        // 且本地服务本来就要先拉取/手填模型（spec §3.3）。
      };
      const valid = validateUserProviderEntry(id, config);
      if (!valid.ok) return { ok: false, error: valid.reason };
      const providers = { ...reg.entries, [id]: valid.value };
      writeProviderRegistrySync(defaultProviderRegistryPath(), { version: 1, providers });
      invalidateProviderRegistryCache();
      return { ok: true, id };
    },
```

- [ ] **Step 4: 接协议三触点**

同 Task 5 的形态：`ports.ts` 可选方法、`server/src/index.ts` dispatch case（校验 `preset` 是字符串）、`protocol-core.ts` 的 ClientOp 与 reply 类型、`protocol.ts` 的 client 方法。

```ts
  | { op: "settingsCreatePreset"; preset: "ollama" | "vllm" }
```
```ts
export type CreatePresetResult =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly error: string };
```
```ts
  settingsCreatePreset(preset: "ollama" | "vllm"): Promise<CreatePresetResult> {
    return this.sendOp<CreatePresetResult>({ op: "settingsCreatePreset", preset });
  }
```

- [ ] **Step 5: 跑测试确认通过**

Run: `cd packages/cli && npx vitest run tests/provider-registry-ops.test.ts`
Run: `cd packages/server && npx vitest run`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add packages/cli/src/driver/provider-registry-ops.ts packages/server/src packages/web/src/protocol-core.ts packages/web/src/protocol.ts packages/cli/tests/provider-registry-ops.test.ts
git commit -q -F - -- packages/cli packages/server packages/web/src <<'MSG'
feat: settingsCreatePreset — Ollama/vLLM 多实例一键落账

id 去重基名/-2/-3；落地 keyless+preset+端点，刻意不写 defaultModel。
MSG'
```

---

### Task 9: 列表重写为定高行（ProviderTab + CSS）

纯 UI 结构改动。不碰弹窗、不碰数据层。

**Files:**
- Modify: `packages/web/src/components/ProviderTab.tsx`（卡片 JSX → 行 JSX）
- Modify: `packages/web/src/styles/40-settings.css:363-395`（`.provider-card` → `.provider-row`）
- Modify: `packages/web/src/styles/80-provider.css:349-363`
- Test: `packages/web/tests/provider-tab.test.tsx`

**Interfaces:**
- Consumes: `ProviderCard.keyless` / `.preset`（Task 7）
- Produces: DOM 结构 `.provider-row`（5 列 grid）；`.provider-presets` 容器（Task 10 填充预设按钮）

- [ ] **Step 1: 写失败测试**

```tsx
// 追加到 packages/web/tests/provider-tab.test.tsx
describe("§1 定高行列表", () => {
  it("列表用 grid 布局，5 列", () => {
    const h = renderTab(settingsWithThreeProviders());
    expect(decl(".provider-row", "display")).toBe("grid");
    expect(decl(".provider-row", "grid-template-columns")).toBe("auto max-content max-content minmax(0, 1fr) max-content");
  });

  it("行内没有「应用」按钮（切换搬到弹窗）", () => {
    const h = renderTab(settingsWithThreeProviders());
    const rows = h.container.querySelectorAll(".provider-row");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect([...row.querySelectorAll("button")].some((b) => b.textContent?.includes("应用"))).toBe(false);
    }
  });

  it("行结构：点 / 名称 / 类型徽标 / 端点 / 尾列", () => {
    const h = renderTab(settingsWithThreeProviders());
    const row = h.container.querySelector(".provider-row[data-provider='ollama']")!;
    expect(row.querySelector(".dot")).not.toBeNull();
    expect(row.querySelector(".row-name")?.textContent).toContain("Ollama");
    expect(row.querySelector(".row-kind")?.textContent).toContain("本地");
    expect(row.querySelector(".row-endpoint")?.textContent).toContain("localhost:11434");
  });

  it("类型徽标：keyless 显「本地·免Key」，云端已配显「云端·已配」，缺 Key 显「云端·缺Key」", () => {
    const h = renderTab(settingsWithKeylessAndCloud());
    expect(h.container.querySelector(".provider-row[data-provider='ollama'] .row-kind")?.textContent).toContain("本地");
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-kind")?.textContent).toContain("云端");
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-kind")?.textContent).toContain("已配");
  });

  it("点击整行打开弹窗", async () => {
    const h = renderTab(settingsWithThreeProviders());
    await click(h.container.querySelector(".provider-row[data-provider='ollama']")!);
    expect(h.container.querySelector("[role='dialog']")).not.toBeNull();
  });

  it("当前供应商的尾列带「✓ 当前」", () => {
    const h = renderTab(settingsWithCurrent("deepseek"));
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-tail")?.textContent).toContain("当前");
  });
});
```

> `renderTab` / `settingsWithThreeProviders` / `click` 若本文件已有等价 helper 则复用，否则按本文件既有的 `mount(<ProviderTab …/>)` 写法内联。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/provider-tab.test.tsx -t "定高行列表"`
Expected: FAIL —— `.provider-row` 不存在（仍是 `.provider-card`）。

- [ ] **Step 3: 重写行 JSX + 类型徽标**

新增纯函数（放在 `ProviderTab.tsx` 顶部导出，便于单测）：

```tsx
/** §1.2 类型徽标 — the one word that tells a newcomer what this row IS.
 *  keyless rows are local services (no key needed); the rest are cloud
 *  endpoints whose readiness is the key's. */
export function rowKind(c: ProviderCard): string {
  if (c.keyless === true) return "本地·免Key";
  return c.status === "ready" ? "云端·已配" : "云端·缺Key";
}
```

行 JSX 替换掉原来的 `.provider-card` 块：

```tsx
<div
  key={c.provider}
  className="provider-row"
  data-status={c.status}
  data-provider={c.provider}
  data-keyless={c.keyless === true ? "true" : undefined}
  aria-current={isSelected ? "true" : undefined}
  onClick={pick}
>
  <span className={`dot ${c.status}`} title={DOT_TEXT[c.status]} />
  <span className="row-name">{c.provider === "wudao" ? "兼容端点(wudao)" : c.label}</span>
  <span className="row-kind">{rowKind(c)}</span>
  <span className="row-endpoint" title={c.endpoint ?? undefined}>
    {c.endpoint ?? "—"}
  </span>
  <span className="row-tail">
    {isDefault ? <span className="row-current">{"✓ 当前"}</span> : null}
    <span className="row-models">{`${cardModels(c, status).length} 模型`}</span>
  </span>
</div>
```

草稿行与 invalid 行保持原样（它们是少数派，不参与 5 列 layout —— 给它们 `className="provider-row provider-row-special"` 并让 CSS 用 `grid-template-columns: auto 1fr max-content` 覆盖）。

- [ ] **Step 4: 写 CSS**

`40-settings.css` 删除 `.provider-card` 那一整块（`:367-395`），换成：

```css
/* 2026-12-01 §1 — 定高一行。五列 grid，不折行：这张列表是「看一眼选一个」
   的控件，不是内容容器。flex-wrap 是「陈旧脆弱」的根因（高度随内容参差、
   尾部按钮孤悬、URL 中间断行）。 */
.provider-cards { display: flex; flex-direction: column; gap: 0; }
.provider-row {
  display: grid;
  grid-template-columns: auto max-content max-content minmax(0, 1fr) max-content;
  align-items: center;
  column-gap: var(--sp-2);
  padding: var(--sp-2) var(--sp-3);
  border-bottom: 1px solid var(--hair-1);
  cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease);
}
.provider-row:hover { background: var(--hover); }
.provider-row[aria-current="true"] { box-shadow: inset 2px 0 0 var(--accent); }
.provider-row:last-of-type { border-bottom: 0; }
.provider-row .row-name { font-weight: var(--fw-strong); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.provider-row .row-kind { color: var(--text-3); font-size: var(--fs-ui); white-space: nowrap; }
.provider-row .row-endpoint {
  font-family: var(--mono);
  font-size: var(--fs-ui);
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.provider-row .row-tail { display: flex; align-items: center; gap: var(--sp-2); white-space: nowrap; }
.provider-row .row-current { color: var(--accent); font-size: var(--fs-ui); }
.provider-row .row-models { color: var(--text-3); font-size: var(--fs-ui); }
/* 草稿行 / 无效行是少数派，不占五列 */
.provider-row-special { grid-template-columns: auto minmax(0, 1fr) max-content; }
```

`80-provider.css` 里删除现在作用于 `.provider-card` 的规则（`:349-363`），保留 `.provider-master` / `.provider-cards` 的滚动容器定义。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd packages/web && npx vitest run tests/provider-tab.test.tsx`
Expected: 新增 6 条 PASS。**其余旧用例会红** —— 它们指着 `.provider-card`。这些在 Step 6 处理。

- [ ] **Step 6: 迁移旧选择器**

Run: `grep -n "provider-card" packages/web/tests/provider-tab.test.tsx`
把 18 处 `.provider-card` 改成 `.provider-row`（草稿/无效的用例改成 `.provider-row-special`）。同样处理 `packages/web/tests/ui-sweep.test.tsx` 的 3 处。

Run: `cd packages/web && npx vitest run tests/provider-tab.test.tsx tests/ui-sweep.test.tsx`
Expected: PASS 全部。

- [ ] **Step 7: 提交**

```bash
git add packages/web/src/components/ProviderTab.tsx packages/web/src/styles/40-settings.css packages/web/src/styles/80-provider.css packages/web/tests/provider-tab.test.tsx packages/web/tests/ui-sweep.test.tsx
git commit -q -F - -- packages/web <<'MSG'
feat(web): 供应商列表改为定高一行（五列 grid）

去掉 flex-wrap 折行、去掉行内「应用」按钮。类型徽标：本地·免Key / 云端·已配 / 云端·缺Key。
点击整行开弹窗。旧 .provider-card 选择器全部迁移。
MSG'
```

---

### Task 10: 预设行 + 新建后开弹窗

列表末尾的 `╌ ＋ Ollama ╌ ＋ vLLM`，点击即建并把焦点交给弹窗。

**Files:**
- Modify: `packages/web/src/components/ProviderTab.tsx`（预设行 + `onCreatePreset`）
- Modify: `packages/web/src/styles/80-provider.css`（`.provider-presets`）
- Test: `packages/web/tests/provider-tab.test.tsx`

**Interfaces:**
- Consumes: `client.settingsCreatePreset`（Task 8）
- Produces: 新条目的 id 通过 `setSelectedId` + `setDetailOpen(true)` 打开弹窗（沿用现有选中 plumbing）

- [ ] **Step 1: 写失败测试**

```tsx
describe("§3.3 预设行", () => {
  it("列表底部有 ＋Ollama 与 ＋vLLM 两个按钮", () => {
    const h = renderTab(settingsWithThreeProviders());
    const bar = h.container.querySelector(".provider-presets")!;
    expect(btnByText(bar, "Ollama")).toBeTruthy();
    expect(btnByText(bar, "vLLM")).toBeTruthy();
  });

  it("点 ＋Ollama 调 settingsCreatePreset('ollama') 并打开新条目弹窗", async () => {
    const h = renderTab(settingsWithThreeProviders(), { createdId: "ollama" });
    await click(btnByText(h.container.querySelector(".provider-presets")!, "Ollama")!);
    await flush();
    expect(h.client.settingsCreatePreset).toHaveBeenCalledWith("ollama");
    expect(h.container.querySelector("[role='dialog']")).not.toBeNull();
  });

  it("预设行永远可见（不因已有实例而隐藏）", () => {
    const h = renderTab(settingsWithOllamaAlready());
    expect(h.container.querySelector(".provider-presets")).not.toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/provider-tab.test.tsx -t "预设行"`
Expected: FAIL —— `.provider-presets` 不存在。

- [ ] **Step 3: 实现预设行**

`ProviderTab.tsx` 中，在 `.provider-cards` 之后：

```tsx
<div className="provider-presets">
  <button type="button" className="ctl preset-add" onClick={() => createPreset("ollama")}>
    {"＋ Ollama"}
  </button>
  <button type="button" className="ctl preset-add" onClick={() => createPreset("vllm")}>
    {"＋ vLLM"}
  </button>
</div>
```

handler：

```tsx
  /** §3.3 — 预设建实例。设置页里「多个 Ollama」的唯一入口：每点一次建一条
   *  独立的注册表记录（id 由服务端去重：ollama / ollama-2 / …），建完直接
   *  打开它的详情弹窗——用户下一步通常是确认端口或拉模型。 */
  const createPreset = (preset: "ollama" | "vllm"): void => {
    client
      .settingsCreatePreset(preset)
      .then((r) => {
        if (!r.ok) {
          notify(`⚠️ 创建失败：${r.error}`);
          return;
        }
        setDraftNew(false);
        setSelectedId(r.id);
        setDetailOpen(true);
        refresh();
      })
      .catch((e: unknown) => notify(`⚠️ 创建失败：${errText(e)}`));
  };
```

CSS：

```css
.provider-presets {
  display: flex;
  gap: var(--sp-2);
  padding: var(--sp-2) 0 0;
  border-top: 1px dashed var(--hair-2);
  margin-top: var(--sp-2);
}
.provider-presets .preset-add { color: var(--text-2); border-style: dashed; }
.provider-presets .preset-add:hover:not(:disabled) { color: var(--text-1); border-color: var(--hair-2); }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/web && npx vitest run tests/provider-tab.test.tsx`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add packages/web/src/components/ProviderTab.tsx packages/web/src/styles/80-provider.css packages/web/tests/provider-tab.test.tsx
git commit -q -F - -- packages/web <<'MSG'
feat(web): 预设行 ＋Ollama / ＋vLLM — 多实例入口

每次点击建一条独立注册表记录（服务端 id 去重），建完打开其详情弹窗。
MSG'
```

---

### Task 11: 弹窗合并为单一表单（删「编辑」/「配置模型」两个门）

计划里最大的一块。`ProviderDetail` 吸收 `ModelConfigModal` 与 `NewProviderDetail` 的职责，读写两态合并为常驻表单。

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`（主体重写）
- Delete: `packages/web/src/components/ModelConfigModal.tsx`
- Delete: `packages/web/src/components/NewProviderDetail.tsx`
- Modify: `packages/web/src/components/ProviderTab.tsx`（import + 草稿分支收敛）
- Modify: `packages/web/src/styles/80-provider.css`、`90-provider-rounds.css`（`.mcm-*` 删除，表单样式内联）
- Test: `packages/web/tests/provider-detail-form.test.tsx`（**新建**，替代 `model-config-modal.test.tsx`）
- Delete: `packages/web/tests/model-config-modal.test.tsx`

**Interfaces:**
- Consumes: 全部既有 `client.*` ops；`ProviderCard` 的 keyless/preset（Task 7）
- Produces: `ProviderDetail({ card | draftId, … })` —— 单组件覆盖查看/编辑/创建

**设计要点（照 spec §2）：**
- 无 `editing` 状态。所有字段常驻可编辑。
- 模型 = 行列表 + 一行添加器（手输 + 「拉取 ▾」下拉）。
- 底部 `[取消] [保存]`。
- 顶部「切换到该供应商」—— 非当前 且 **模型列表非空** 时才可用（§2.5）。
- Key 行：输入框（有既存 key 时 placeholder 显示 "已配 · 环境变量" 之类）+ 测试连接 + **删除 Key**（二次确认）。

- [ ] **Step 1: 写失败测试（新文件）**

```tsx
// packages/web/tests/provider-detail-form.test.tsx  [新]
// 2026-12-01 §2 — 单一表单：无「编辑」/「配置模型」两个门，所有字段常驻可改。
import { describe, it, expect } from "vitest";
import { mount, unmount } from "./css-test-utils.js";
// …沿用 model-config-modal.test.tsx 里的 fake client / card fixture 写法…

const card = (over: Partial<ProviderCard> = {}): ProviderCard => ({
  provider: "ollama", label: "Ollama", status: "ready", keySource: null,
  endpoint: "http://localhost:11434/v1", baseUrl: "http://localhost:11434/v1",
  defaultModel: "qwen3:8b", custom: true, keyless: true, preset: "ollama",
  models: [{ name: "qwen3:8b", contextLength: 131072 }],
  ...over,
});

describe("§2 单一表单", () => {
  it("弹窗内不存在「编辑」「配置模型」按钮", () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card()} … />);
    const texts = [...c.querySelectorAll("button")].map((b) => b.textContent);
    expect(texts).not.toContain("编辑");
    expect(texts).not.toContain("配置模型");
  });

  it("打开即可编辑：端点/名称/协议/Key 输入框都不禁用", () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card()} … />);
    for (const sel of [".detail-label-input", ".detail-baseurl", ".key-input"]) {
      const el = c.querySelector(sel) as HTMLInputElement | null;
      if (el !== null) expect(el.disabled).toBe(false);
    }
    expect((c.querySelector(".detail-wire") as HTMLSelectElement).disabled).toBe(false);
  });

  it("改端点后保存 → settingsSaveProvider 收到新 baseUrl", async () => {
    const client = fakeClient();
    const c = mount(<ProviderDetail client={client} card={card()} … />);
    const input = c.querySelector(".detail-baseurl") as HTMLInputElement;
    await type(input, "http://192.168.1.9:11434/v1");
    await click(btnByText(c, "保存")!);
    expect(client.settingsSaveProvider).toHaveBeenCalledWith("ollama",
      expect.objectContaining({ baseUrl: "http://192.168.1.9:11434/v1" }));
  });

  it("模型区：手输一行 + 点添加 → 行出现在列表", async () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card({ models: [] })} … />);
    await type(c.querySelector(".model-add-name") as HTMLInputElement, "llama3.3:70b");
    await click(btnByText(c, "＋")!);
    expect(c.querySelectorAll(".model-row").length).toBe(1);
  });

  it("模型区：拉取 ▾ 下拉可选（失败时降级，不阻塞手输）", async () => {
    const client = fakeClient({ listModels: { ok: true, models: [{ name: "qwen3:8b" }, { name: "qwen3:32b" }] } });
    const c = mount(<ProviderDetail client={client} card={card({ models: [] })} … />);
    await click(btnByText(c, "拉取")!);
    await flush();
    expect(c.querySelector(".model-pull-menu")).not.toBeNull();
  });

  it("模型行可删", async () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card()} … />);
    await click(c.querySelector(".model-row .model-remove")!);
    expect(c.querySelectorAll(".model-row").length).toBe(0);
  });

  it("保存 payload 含模型列表", async () => {
    const client = fakeClient();
    const c = mount(<ProviderDetail client={client} card={card()} … />);
    await click(btnByText(c, "保存")!);
    expect(client.settingsSaveProvider).toHaveBeenCalledWith("ollama",
      expect.objectContaining({ models: [{ name: "qwen3:8b", contextLength: 131072 }] }));
  });

  it("§2.5 切换按钮：非当前且模型非空 → 可用并提交 /provider", async () => {
    const client = fakeClient();
    const c = mount(<ProviderDetail client={client} card={card()} currentProvider="deepseek" … />);
    const btn = btnByText(c, "切换到该供应商")!;
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    await click(btn);
    expect(client.submit).toHaveBeenCalledWith("/provider ollama");
  });

  it("§2.5 切换按钮：模型为空 → 禁用", () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card({ models: [] })} currentProvider="deepseek" … />);
    expect((btnByText(c, "切换到该供应商") as HTMLButtonElement).disabled).toBe(true);
  });

  it("§2.5 切换按钮：当前供应商 → 不渲染", () => {
    const c = mount(<ProviderDetail client={fakeClient()} card={card()} currentProvider="ollama" … />);
    expect(btnByText(c, "切换到该供应商")).toBeUndefined();
  });

  it("§4.3 删除 Key：二次确认后调 settingsDeleteKey", async () => {
    const client = fakeClient();
    const c = mount(<ProviderDetail client={client} card={card({ keySource: "credentials" })} … />);
    await click(btnByText(c, "删除 Key")!);
    await click(btnByText(c, "确认删除")!);
    expect(client.settingsDeleteKey).toHaveBeenCalledWith("ollama");
  });

  it("创建态与编辑态渲染同一组字段名", () => {
    const edit = mount(<ProviderDetail client={fakeClient()} card={card()} … />);
    const editFields = [...edit.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).sort();
    unmount();
    const create = mount(<ProviderDetail client={fakeClient()} card={null} draftId="new-1" … />);
    const createFields = [...create.querySelectorAll("[aria-label]")].map((e) => e.getAttribute("aria-label")).sort();
    // 创建态去掉只读身份类字段（id 可填、无删除），其余字段集合一致
    expect(createFields.filter((f) => f !== "新供应商 id")).toEqual(expect.arrayContaining(
      editFields.filter((f) => !f?.includes("显示名称") === false)));
  });
});
```

> `fakeClient` / `type` / `click` / `btnByText` / `flush`：从 `model-config-modal.test.tsx` 与 `provider-tab.test.tsx` 里抄出同名 helper（这两个文件已各自定义过，Task 11 里合并成一个本地 helper 区即可）。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/web && npx vitest run tests/provider-detail-form.test.tsx`
Expected: FAIL —— 「编辑」「配置模型」按钮仍存在；`.model-add-name` 不存在。

- [ ] **Step 3: 重写 ProviderDetail**

结构性改动，逐块进行：

1. **删 `editing` / `cancelEdit` / 读态分支**：所有 `editing ? <input/> : <span/>` 收敛为 `<input/>`。`clean` / F4 重播种守卫保留（保存后仍需从服务端回声 reseed）。

2. **吸收模型编辑**：把 `ModelConfigModal` 的 `rows` state、`modelsPayload`、`pull()` 搬进 `ProviderDetail`，渲染成行列表 + 添加行：

```tsx
<div className="model-manager">
  <div className="model-manager-head">{"模型"}</div>
  {rows.map((row, i) => (
    <div key={i} className="model-row">
      <input className="model-row-name wudao-input ctl" value={row.name}
        onChange={(e) => setRows((rs) => rs.map((r, j) => j === i ? { ...r, name: e.target.value } : r))} />
      <input className="model-row-ctx wudao-input ctl" value={row.ctx} placeholder="上下文(可空=继承)"
        onChange={(e) => setRows((rs) => rs.map((r, j) => j === i ? { ...r, ctx: e.target.value } : r))} />
      <button type="button" className="ctl model-remove" aria-label="删除该模型"
        onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>{"✕"}</button>
    </div>
  ))}
  <div className="model-add">
    <input className="model-add-name wudao-input ctl" placeholder="模型名…" value={newName}
      onChange={(e) => setNewName(e.target.value)} />
    <button type="button" className="ctl model-pull-toggle" onClick={pull}>{"拉取 ▾"}</button>
    <button type="button" className="ctl" disabled={newName.trim() === ""} onClick={addRow}>{"＋"}</button>
    {pullMenu}
  </div>
</div>
```

3. **Key 行加删除**：

```tsx
<div className="keyrow">
  <input type="password" className="wudao-input key-input ctl" value={keyDraft}
    onChange={(e) => setKeyDraft(e.target.value)}
    placeholder={card.keySource !== null ? `已配 · ${KEY_SOURCE_TEXT[card.keySource]}` : "粘贴 API Key"} />
  <button type="button" className="ctl" disabled={keyPending !== null} onClick={testConnection}>{"测试连接"}</button>
  {card.keySource === "credentials" ? (
    <button type="button" className="ctl key-del" onClick={() => setConfirmDeleteKey(true)}>{"删除 Key"}</button>
  ) : null}
</div>
{confirmDeleteKey ? (
  <div className="confirm-row" role="alert">
    <span>{"删除后下一笔请求即失效。确认？"}</span>
    <button type="button" className="ctl" onClick={() => { setConfirmDeleteKey(false); deleteKey(); }}>{"确认删除"}</button>
    <button type="button" className="ctl" onClick={() => setConfirmDeleteKey(false)}>{"取消"}</button>
  </div>
) : null}
```

`deleteKey` 调 `client.settingsDeleteKey(card.provider)` → `refresh()`。

4. **切换按钮**（弹窗顶部）：

```tsx
{card.provider !== currentProvider ? (
  <button type="button" className="ctl detail-switch"
    disabled={cardModels(card, status).length === 0}
    title={cardModels(card, status).length === 0 ? "该供应商还没有模型——先添加模型再切换" : `submit /provider ${card.provider}`}
    onClick={() => submitCommand(`/provider ${card.provider}`, `供应商 → ${card.provider} — 下一轮起切换端点,历史将全部重新处理(缓存全冷)`)}>
    {"切换到该供应商"}
  </button>
) : null}
```

5. **底部**：`[取消] [保存]`，创建态保存即创建。

6. **删 `NewProviderDetail.tsx`**，创建态由 `card === null && draftId !== undefined` 分支渲染同一组件（id 字段仅此分支出现）。

- [ ] **Step 4: 更新 ProviderTab 的引用**

`ProviderTab.tsx` 的 dialog 分支收敛成一条：

```tsx
const body = <ProviderDetail
  key={selected?.provider ?? draftId ?? "new"}
  client={client} card={selected} draftId={draftId}
  models={selected !== null ? cardModels(selected, status) : []}
  currentProvider={currentProvider} currentModel={currentModel}
  defaultModel={settings?.defaultModel} notify={notify} refresh={refresh} />;
```

`import { NewProviderDetail, ProviderDetail } from "./ProviderDetail.js"` 改为只 import `ProviderDetail`。

- [ ] **Step 5: 清理 CSS 与删除旧测试**

- 删 `90-provider-rounds.css` 里全部 `.mcm-*` 规则（模型弹窗退役）。
- 删 `packages/web/tests/model-config-modal.test.tsx`（557 行，已被 Step 1 的新文件覆盖同样四条路径）。
- 跑 `grep -rln "ModelConfigModal\|配置模型" packages/web/` 找到剩余 6 个引用文件，逐个改写或删除对应断言。

- [ ] **Step 6: 跑测试确认通过**

Run: `cd packages/web && npx vitest run tests/provider-detail-form.test.tsx`
Expected: PASS 全部 12 条。

Run: `cd packages/web && npx vitest run`
Expected: 全绿。若 6 个引用文件里还有残留断言，在此收敛。

- [ ] **Step 7: 提交**

```bash
git add packages/web/src/components/ProviderDetail.tsx packages/web/src/components/ProviderTab.tsx packages/web/src/styles packages/web/tests
git rm -q packages/web/src/components/ModelConfigModal.tsx packages/web/src/components/NewProviderDetail.tsx packages/web/tests/model-config-modal.test.tsx
git commit -q -F - -- packages/web <<'MSG'
refactor(web): 供应商弹窗合并为单一表单

删除「编辑」「配置模型」两个门与 ModelConfigModal / NewProviderDetail。
所有字段常驻可编辑，模型内嵌为行列表（手输 + 拉取）。
切换按钮：非当前且模型非空时可用。Key 行新增删除（二次确认）。
MSG'
```

---

### Task 12: 端到端验收 + 全量门

把前 11 个任务的成果串起来验一遍，并跑全量套件。

**Files:**
- Test: `packages/web/tests/e2e/`（若已有 e2e 基座则加一条；否则跳过此子步并在提交信息里说明）
- 无源码改动

- [ ] **Step 1: 跑全量类型检查**

Run: `pnpm check`
Expected: 无错误。若报 `dist/` 相关的 ENOENT，先 `pnpm build` 再重跑——这是项目已知的 dist 门与 build 并发问题（memory: `dist-gate-vs-build-race`），不是回归。

- [ ] **Step 2: 跑全量测试**

Run: `pnpm test`
Expected: 全绿。

> **注意**：本仓库有已知的 dist 门与 build 并发问题（见项目 memory `dist-gate-vs-build-race`）——扫 `dist/` 的门测试与 build 并发会 ENOENT 假红。若出现这类红，先 `pnpm build` 再单独重跑该套件，不要当成回归。

- [ ] **Step 3: 手工验收清单（真实 UI）**

启动 `pnpm start` 或桌面端，逐条确认：

1. 供应商页是五列定高行，不折行、高度一致。
2. 行末没有「应用」按钮。
3. 点任意行 → 弹窗打开；弹窗里**找不到**「编辑」和「配置模型」。
4. 点 `＋ Ollama` → 出现一条 `ollama` 行，弹窗自动打开，焦点在端点输入框。
5. 再点一次 `＋ Ollama` → 出现 `ollama-2`。
6. 在 ollama 弹窗点「拉取 ▾」（本机起了 Ollama 的话）→ 列出已 pull 的模型；没起 → 显示网络错误但手输仍可用。
7. 加一个模型 → 「切换到该供应商」由禁用变可用。
8. 点「切换到该供应商」→ 会话切到 ollama。
9. 在弹窗里给 deepseek 保存一个 Key → 卡片变「云端·已配」。
10. 点「删除 Key」→ 确认 → 卡片变「云端·缺Key」，且**下一笔请求被拒**（不是继续扣 token）。

- [ ] **Step 4: 提交验收记录**

```bash
git add -A
git commit -q -F - -- . <<'MSG'
chore: 供应商页重建验收通过

全量 pnpm check + pnpm test 绿；手工十项清单逐条确认。
MSG'
```

---

## Self-Review

**Spec 覆盖检查**（逐节对回任务）：

| Spec 节 | 任务 |
| --- | --- |
| §1 列表定高行 | Task 9 |
| §1.4 搜索/无效行保留 | Task 9（未改其逻辑，仅换选择器） |
| §1.5 不做探活 | 全计划无探活代码 ✓ |
| §2.1 删两个门 | Task 11 |
| §2.4 一次保存提交全部 | Task 11 Step 3 |
| §2.5 切换入口 + 无模型禁用 | Task 11 Step 3（第 4 点） |
| §2.7 删除供应商 | Task 11 未改（沿用现有 `detail-del`） |
| §3.2 keyless/preset 两列 | Task 3 |
| §3.3 预设行 + id 去重 | Task 8（数据）+ Task 10（UI） |
| §3.4 状态判定 | Task 7 |
| §3.5.0 env 门控 | Task 7（保持 + T27 测试） |
| §3.5.0b resolve 层 | Task 4 |
| §3.5.0c 探针 endpoint 门控 | Task 7 Step 4（明确"保持原样"） |
| §3.5.1 空池贯穿路径 | Task 1 + Task 2 |
| §3.5.2 两个探针 | Task 7 |
| §3.6 id 不可改 | 全计划无改 id 代码 ✓ |
| §4.1 实时解析 | Task 6 |
| §4.1a 借用池 | Task 6 Step 5 |
| §4.2 删除 op | Task 5 |
| §4.3 三态 + 文案 | Task 7（状态值）+ 文案未测（Global Constraints 已声明） |
| §4.4 请求被拒提示 | 由既有 browse-only 守卫 + `missing-key` 路径承担，无新代码 |
| §4.5 env 边界 | Task 5 测试第 2 条 + Task 7 T21 |
| §4.6 keyRefreshPending 退役 | Task 6 Step 6 |
| §5.1–5.4 测试 | 分布在各任务 |
| §7 实施顺序 | 任务编号即顺序 |

**类型一致性检查**：
- `select(): string | null` —— Task 1 定义，Task 2 消费 ✓
- `KeyPoolOptions.allowEmpty` —— Task 1 定义，Task 2/6 消费 ✓
- `PROVIDER_PRESETS` —— Task 3 定义，Task 8 消费 ✓
- `keyless` / `preset` —— Task 3（providers）→ Task 7（ProviderCardStatus）→ Task 9（web ProviderCard）✓
- `settingsDeleteKey` —— Task 5 定义，Task 11 消费 ✓
- `settingsCreatePreset` —— Task 8 定义，Task 10 消费 ✓
- `resolveSessionKeys` —— Task 6 内部，无跨任务消费 ✓

**占位符扫描**：无 TBD/TODO；每个代码步骤都给了实际代码。少数步骤标注了"沿用本文件现有 helper"——这是有意的，因为那些 helper 在目标文件里已存在，重复写出会与实际不符。

**自查发现并已修正的六处**（记录在此，便于实施时对照）：

| # | 问题 | 修法 |
| --- | --- | --- |
| P1 | Task 1 的静态池 `select()` 写成重新 canonicalize `rawKeys` —— 实际静态池读的是构造时捕获的 `keys`，那样写会改变现有语义 | 改为读 `keys`，并加显式说明 |
| P2 | Task 4 的 keyless 判定没写清位置 —— `registered` 的声明在 `if (!apiKey)` **之前**（:762 vs :773），顺序错了会编译失败 | 明确标注"替换 :773 那一行" |
| P3 | Task 6 的借用池从 `next.apiKey` 取值 —— 但 `next` 是**目标**的解析结果，借用的恰恰是目标没有 Key 时的旧池 | 改为从**切换前**的 `liveConfig` 取值 |
| P4 | Task 4 低估了 `apiKey` 可空的跨包冲击（`pnpm check` 会报 5+ 处） | 列出已知清单（repl.ts:2839/3306、session-engine.ts:826、provider.ts:116） |
| P5 | Task 12 没提示 dist 门假红 | 补上"先 build 再跑"的已知坑 |
| P6 | Task 7 的"keyless + 无端点"测试用了 custom 条目 —— 但 custom 无 baseUrl 直接是 invalid row，**该分支不可达** | 改用 wudao overlay（唯一能构造该形态的条目），invalid 行另起一条用例 |

**已知缺口（有意保留）**：
- §4.4 的"请求被拒时的提示"没有专门任务——它由现有的 browse-only 守卫与 `NO_KEY_REASON` 路径承担，没有新代码可写。若实施时发现提示文案不够明确，在 Task 6 的提交里补。
- Task 12 Step 3 的 e2e 子步未写具体代码——仓库 e2e 基座的具体形态未在计划编写时确认，硬写会失真。Task 12 Step 3 已改为手工验收清单，可执行且可核查。
