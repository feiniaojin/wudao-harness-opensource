# 供应商草稿探活（Draft Probe）设计

- **日期**：2026-12-09
- **状态**：已确认，待实现
- **来源**：用户报障 —— 「给小精灵配置了 workbuddy 这个 provider，但返回 400。此外我需要先保存才能测试连接，交互非常差；所见即所得。」

## 1. 问题

### 1.1 实测事实（取证）

用户配置（`~/.wudao/providers.json`）：

```json
"workbuddy": {
  "label": "workbuddy",
  "baseUrl": "http://0.0.0.0:8788",
  "reasoningFormat": "none",
  "wire": "anthropic",
  "models": [],
  "persona": "anthropic-cli:headers"
}
```

对 `127.0.0.1:8788`（workbuddy2api-hub v1.7.5）的探测：

| 探测 | 结果 |
| --- | --- |
| `GET /` | 200（服务在跑） |
| `POST /v1/messages`（无凭据） | 401，**anthropic 形状**错误体 |
| `POST /v1/messages`（`x-api-key: test`） | 401（假钥匙，符合预期） |
| `POST /v1/chat/completions`（`Bearer test`） | 401（假钥匙，符合预期） |
| `POST /v1/nonexistent-zzz`（对照） | **404「not found」** |

源码 `wb_proxy.py` 的证据链：

- 路由白名单同时包含 `"/v1/messages"` 与 `"/v1/chat/completions"`（`wb_proxy.py:18819-18826`）；
- `_supplied_key()` 接受 `Authorization: Bearer`、`x-api-key`、`api-key`、`x-auth-token`、`?key=`（`wb_proxy.py:15971-16008`）；
- 鉴权发生在 body 解析与模型校验**之前**（`wb_proxy.py:18827-18832`）。

**结论（修正先前误判）**：workbuddy 是**双协议**网关，**两种鉴权头都收**。它本身不会因为 `wire: "anthropic"` 而返回 400。

因此 400 另有来源，且 harness 侧有可查的缺陷（见 1.2 缺陷 D）。

### 1.2 缺陷

**缺陷 A —— 协议填错无人提示。**
探活按 `wire` 打对应路径。若用户填的 `wire` 与网关不符（例如 OpenAI-only 网关配成 `anthropic`），打中的是 404/400，而回执只说「HTTP 错误」，不告诉用户「这个端点说的是另一种协议」。

**缺陷 B —— 鉴权头单选，导致兼容性依赖隐藏配置。**
探活只在 `profile.bearerAuth === true` 时补 `Authorization: Bearer`，而该字段**不在 `validateUserProviderEntry` 白名单**（`packages/providers/src/registry.ts`），用户无法声明。对「只收 Bearer」的自定义网关（workbuddy 恰好两者都收，但同类网关很多只收一种），现有实现会 401 且无解。

**缺陷 C —— 新建时不能测，必须先保存。**
`ProviderDetail.tsx:644`：`disabled={keyPending !== null || isCreate}`。且 `testConnection` 调用的 `settingsTestConnection(provider, opts)` 要求 provider 已在矩阵中（`loadEffectiveProfiles().get(id)`）——保存前不存在，解禁按钮也无从测试。

**缺陷 D —— 400 无法归因（本次报障的直接面）。**
`classifyTestResponse`（`packages/engine/src/driver/test-response.ts`）只在 body 含 `model … not …` 时才把 400 映射为 `model`，其余 400 一律落 `http` 桶，回执是「HTTP 错误 (HTTP 400)」——**不附 body 片段**。用户无法判断是哪一端的问题。

**并且 `baseUrl: "http://0.0.0.0:8788"` 是监听地址而非可连接地址**——`0.0.0.0` 在多数环境下会被解析成本机回环以外的语义，是这类报障的高频来源，而现有实现原样使用、不做卫生处理。

用户原话：*「测试链接这个功能，理应直接用表单的数据进行测试，api key 的话，表单有就用表单的，没有再看有没有provider。」*

## 2. 目标与非目标

**目标**

1. 新建供应商时，**不保存**即可测试连接。
2. 协议**自动探测**，并把结论写回表单（用户不需要知道该选什么）。
3. 失败回执**可归因**：说明试过哪些组合、各自结果如何。
4. 全程**零落盘**。

**非目标（YAGNI）**

- 不改为「击键即测」（每次输入发网络请求是浪费）。
- 不扩展到 2×2 以上的探测矩阵（新增协议时再议）。
- 不改 Wizard（它已有「不保存就测」的通道，且只服务于内置供应商）。
- 不改已保存 provider 的「测试连接」行为。
- 不在 providers.json 开放 `bearerAuth`（探测已覆盖该需求，少一个配置面）。

## 3. 方案

### 3.1 新增 op：`settingsProbeDraft`

```
settingsProbeDraft(draft: {
  baseUrl: string              // 必填
  wire?: ProtocolId            // 可选；缺省 = 自动探测
  key?: string                 // 可选；缺省回落该 provider 的已存凭据
  model?: string               // 可选；缺省用表单首个模型或探测默认
  provider?: string            // 可选；仅用于回落已存凭据时定位
}) → ProbeDraftResult
```

返回形状：

```ts
interface ProbeDraftResult {
  ok: boolean;
  /** 命中的协议；ok=true 时必有 */
  detectedWire?: ProtocolId;
  /** 命中的鉴权方式；ok=true 时必有 */
  detectedAuth?: "bearer" | "x-api-key" | "dual";
  /** 失败时：完整的尝试记录（按顺序），供界面归因 */
  attempts: { wire: ProtocolId; auth: string; status: number | null; message: string }[];
  /** 面向用户的结论（中文，见 §4.3 文案） */
  message: string;
  /** 既有分类器产出的状态（ok / auth / model / network / http） */
  state: TestConnectionState;
}
```

**落点**：`packages/engine/src/driver/settings-ops.ts`（与 `settingsTestConnection` 同模块并排，共享 `doFetch` seam、`timeoutMs` 预算与 `classifyTestResponse`）；server 侧 `packages/server/src/index.ts` 新增 `case "settingsProbeDraft"`（校验 `baseUrl` 必填且是 http(s) URL）；transport 侧 `client.ts` / `http-sse-client.ts` 各加一个方法；`packages/web/src/protocol.ts` 加类型镜像。

**纪律：零落盘。** 草稿只作为请求参数；不读不写 `providers.json`，不读不写凭据文件（回落凭据时只**读**）。测试须断言两文件的 mtime 不变。

### 3.2 探测矩阵与顺序

串行，任一命中即停；总预算 10s（单次 3s，剩余时间不足则不发起下一次）。

| # | wire | 鉴权头 | 请求 |
| --- | --- | --- | --- |
| 1 | `openai-chat` | 双发（`Authorization: Bearer` + `x-api-key`） | `POST {base}/chat/completions` |
| 2 | `anthropic` | 双发（同上） | `POST {base}/v1/messages` |

**为什么每个协议只探一次**：实测与源码都证明多协议网关普遍接受多种鉴权头（workbuddy 的 `_supplied_key()` 收 Bearer / x-api-key / api-key / x-auth-token / `?key=`）。同一次请求携带两个头是合法 HTTP，且不增加请求数——探测矩阵从 2×2=4 次降为 **2 次**。`detectedAuth` 仍单独记录（报障时判断网关偏好），但不作为探测维度。

**顺序理由**：兼容 OpenAI 的网关占绝对多数，第 1 步即命中；真 anthropic 网关在第 2 步命中。

**端点规整**：`baseUrl` 去掉尾部 `/`；若以 `/v1` 结尾则拼接时不重复加 `/v1`（沿用 `settingsTestConnection` 既有的拼接规则，避免「/v1/v1」）。

**判定**：HTTP 2xx 即命中。非 2xx 记为一条 attempt 继续。

**失败归因**：全部失败时优先取「非 404」的 attempt 作为 `state`（401 指向鉴权、400 指向请求形状、非 4xx 指向网关异常）；全是 404 时明确说「两种协议路径都不存在，确认 baseUrl 是否少了 `/v1` 或端口是否写对」。**回执必须附 body 片段**（`truncateSafe(body, 200)`）——这是缺陷 D 的直接修补。

**地址卫生**：`baseUrl` 的主机是 `0.0.0.0` 时，探测前替换为 `127.0.0.1` 并在文案里点名（`0.0.0.0` 是监听地址，不是可连接地址——用户实际配的就是这个）。

**模型名处理**：探活 body 必须带 `model`（两种协议都要求）。草稿没有模型时用占位名 `wudao-probe`；若网关因此回「模型不存在」，分类器归到 `model` 状态——这正是用户需要知道的信息，而不是被当成网络故障。

### 3.3 表单回写

探测成功时，ProviderDetail 把结果写回草稿：

- `wire` ← `detectedWire`（界面上协议下拉框随之更新，并高亮一行动态回执「已自动识别为 OpenAI 协议」）
- 鉴权方式记入该行的只读回执（providers.json 不新增字段；探测每次重跑都可复现）

用户点「保存」时，落盘的是**探测得出的 wire**，而不是最初手选的那个。

### 3.4 鉴权解析（与用户口径一致）

```
key = draft.key?.trim()
   || (draft.provider 存在 ? 该 provider 的已存凭据 : "")
   || keyless ? "" : 报 no-key
```

即：**表单有就用表单的，没有再看 provider**。`keyless` 端点（Ollama/vLLM）不要求 key。

## 4. 界面

### 4.1 变化

| 现状 | 改造后 |
| --- | --- |
| `disabled={… || isCreate}` | `disabled={keyPending !== null \|\| baseUrl 为空}` |
| 只发 `keyDraft` 给 `settingsTestConnection` | 发完整草稿给 `settingsProbeDraft` |
| 失败只显示「HTTP 错误」 | 显示分协议结论 |
| 测通后仍需保存才可用 | 测通即回写 wire；保存动作不变（仍由用户点） |

已保存 provider 的测试按钮**继续走 `settingsTestConnection`**（路径不变，先以最小改动收敛风险）；仅新建模式走新 op。

### 4.2 结果槽

沿用既有 `.test-result-slot`（固定高度、不引发布局跳变）。

### 4.3 文案（示例）

成功：

```
✅ 连接成功 — 已自动识别为 OpenAI 协议（POST /chat/completions），鉴权走 Bearer
```

鉴权失败：

```
❌ 端点可达，但两种协议都返回 401 — Key 可能无效，或该网关要求其它凭据头
   尝试记录：OpenAI(/chat/completions) → 401 invalid api key…；Anthropic(/v1/messages) → 401 missing or invalid API key
```

路径不存在：

```
❌ 两种协议路径都不存在（全 404）— 请确认 baseUrl 是否少了 /v1，或端口是否正确
```

地址卫生：

```
⚠️ 已把 0.0.0.0 换成 127.0.0.1 探测（0.0.0.0 是监听地址，不是可连接地址）
```

## 5. 测试（确定性）

新增测试文件，钉住六条：

1. **不保存即测**：只给 `{baseUrl, key}` 调 `settingsProbeDraft`，成功；断言 `providers.json` 与凭据文件 mtime 未变。
2. **自动识别 OpenAI**：假 fetch 只在 `/chat/completions` 回 200 → `detectedWire === "openai-chat"`、`detectedAuth === "bearer"`。
3. **自动识别 anthropic**：假 fetch 只在 `/v1/messages` 回 200 → `detectedWire === "anthropic"`、`detectedAuth === "dual"`。
4. **双头并发**：断言第一次探测请求同时携带 `Authorization` 与 `x-api-key`（网关只认其一时仍能命中）。
5. **全败归因**：假 fetch 全 401 → `attempts.length === 2`，主文案取 401 那条，且含 body 片段。
6. **预算与顺序**：假 fetch 在第一次尝试挂起超预算 → 后续尝试不发起，`attempts.length === 1`，`state === "network"`。

另加 web 侧一条：`ProviderDetail` 新建模式下测试按钮**不再禁用**（快照/行为断言）。

## 6. 影响面

| 文件 | 改动 |
| --- | --- |
| `packages/engine/src/driver/settings-ops.ts` | 新增 `settingsProbeDraft`（+ 类型） |
| `packages/server/src/index.ts` | 新增 op 分发与参数校验 |
| `packages/engine/src/transport/{client,http-sse-client}.ts` | 新增方法 |
| `packages/web/src/protocol.ts` | 类型镜像 |
| `packages/web/src/components/ProviderDetail.tsx` | 解禁按钮、改调新 op、回写 wire、结果渲染 |
| 引擎侧 `classifyTestResponse` 的 400 分支 | 未命中 `model not …` 的 400 也保留 body 片段（缺陷 D；先在草稿探活内实现，不改既有函数） |
| 新增测试 | engine 侧 6 条 + web 侧 1 条 |

**零行为变化面**：`settingsTestConnection` 与其调用方、Wizard、已保存 provider 的测试路径、`providers.json` 格式。

**文件行数**：`settings-ops.ts` 当前 **1797 行，帽值同为 1797**（file-size 棘轮，`packages/cli/tests/file-size-discipline.test.ts:41`）——**任何净增都破帽**。实现约束：

- 探测逻辑全部放新模块 `packages/engine/src/driver/draft-probe.ts`（纯函数 + 注入的 fetch/timer seam）；
- `settings-ops.ts` 里只加一行委托（`async settingsProbeDraft(draft) { return probeDraft(deps, draft); }`）与一行 import，**净增必须为 0**——因此要顺手把同文件里已可外提的等价体移出，或把该行压进既有的方法表续行；
- 若最终净增 > 0，必须按棘轮纪律显式改帽并在提交信息写明理由。

这不是可选优化：破帽会让 `pnpm test` 变红，和 0.5.75 的事故同型。
