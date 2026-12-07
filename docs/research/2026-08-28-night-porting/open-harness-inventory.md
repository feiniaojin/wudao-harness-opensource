# open-harness feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/open-harness` (read-only). MaxGfeller's TS agent toolkit on Vercel AI SDK 5: `packages/core` (Agent/Session/Conversation/Runner+middleware/tools/skills/MCP/subagents/UI-stream), `packages/provider-chatgpt` (ChatGPT/Codex OAuth), `packages/provider-vfs` (virtual FS), `packages/{react,vue}` (chat UI bindings), `examples/{cli,nextjs-demo,nuxt-demo}`, `apps/{docs,web}`.

## Highlights — the most distinctive features

- **Runner/middleware algebra** — an Agent becomes a `Runner` (same signature as `agent.run`); `Middleware = (runner) => Runner`; `pipe(...mw)` composes outermost-first via reduceRight, `apply(runner, ...mw)` is the shorthand. Cross-cutting behavior is five 30–70-line generators, not a base class. `packages/core/src/runner.ts:7-38`.
- **Background subagent registry with await-semantics tools** — opt-in background config (`maxConcurrent`, `timeout`, `autoCancel`, per-tool toggles) registers `agent_status`, `agent_cancel`, and `agent_await` where await takes explicit modes `all | any | race | allSettled` — Promise combinators exposed to the model as tool arguments. `packages/core/src/agent-registry.ts:1-36` (types), `:99` (`class AgentRegistry`), `packages/core/src/agent.ts:488-513` (registration), `:677-721` (status/cancel/await tools).
- **Resumable subagent sessions with four modes** — the auto-generated `task` tool supports `stateless | new | resume | fork` per call, backed by pluggable `SessionStore` + `SubagentSessionMetadataStore`; children inherit templates, depth budget, and the `onSubagentEvent` ancestry path (`["explore","search"]`). `packages/core/src/subagents.ts:1-40`, `packages/core/src/agent.ts:114`, `:515` (`createChildFromTemplate`), `:547` (`createTaskTool`).
- **Environment-provider seam** — tools consume `FsProvider`/`ShellProvider` interfaces, not Node APIs; Node is just one implementation, with VFS (in-memory, SQLite-backed, or real-FS-rooted), E2B/Cloudflare/Daytona named as future implementations. `packages/core/src/providers/types.ts:1-60`, `packages/core/src/providers/node.ts:14-50`, `packages/provider-vfs/src/vfs-provider.ts:40-46`, `:129`.
- **Prune-before-summarize compaction** — `DefaultCompactionStrategy` phase 1 walks backward to a `protectedTokens` boundary (40k default) and replaces older tool results with `[pruned]`, only if savings ≥ `minPruneSavings` (20k); phase 2 falls back to LLM summarization with a structured summary re-injected as a `[Previous conversation summary]` user message. `packages/core/src/session.ts:152-221`, `pruneToolResults` at `:240-291`.
- **ChatGPT/Codex OAuth provider** — PKCE + device-flow authorization against ChatGPT's backend, JWT account extraction, refresh-skew token stores (file/OpenCode-compatible), Codex URL/header rewriting, and Responses→chat transform with model normalization. `packages/provider-chatgpt/src/auth.ts:1-45`, `src/transform.ts:1-24`, `src/index.ts:1-20`.
- **One event stream, three consumers** — a single `AgentEvent`/`SessionEvent` union maps to AI SDK 5 `UIMessageChunk`s (text/reasoning/tool part lifecycles plus OH data parts for subagents, compaction, retry, turns) via `sessionEventsToUIStream`; `Session.toResponse()` yields an HTTP `Response`, and React/Vue `useChat` wrappers consume the same wire with typed data-part dispatch and stream resume. `packages/core/src/ui-stream.ts:8-14`, `packages/core/src/session.ts:539`, `packages/react/src/transport.ts:20-34`, `packages/react/src/hooks/use-open-harness.ts:33-56`.
- **Framework parity packages** — identical hook sets for React and Vue (`useOpenHarness`, `useSubagentStatus`, `useSessionStatus`, `useSandboxStatus`, `useTodos`) so a chat UI gets subagent status, sandbox status, session status, and todos without touching the stream. `packages/react/src/hooks/`, `packages/vue/src/composables/`.
- **Tool-result truncation-safe messages bridge** — `extractUserInput` decodes data-URL file parts to raw base64 because `convertToModelMessages` passes them through and providers then try (and fail) to HTTP-fetch `data:` URLs. `packages/core/src/messages.ts:1-32`.
- **Stream combinators** — `tap`, `filter` (never drops `done`), `map`, `takeUntil` as reusable async-generator transforms over any event stream. `packages/core/src/stream.ts:8-51`.

## Feature catalog

### Core loop (packages/core/src)

- **Agent** — stateless multi-step executor over any AI SDK `LanguageModel`: tools, subagents, MCP, skills, `maxSteps`, abort with partial-message finalization (`buildAbortedStepMessages`). `agent.ts:130-190` (options), `:440-460` (abort finalize).
- **Approval as a tool wrapper** — single `approve?: ApproveFn` callback wrapped around every tool call; deny becomes a tool error. `agent.ts:67-83` (`ApproveFn`), `:1115-1127` (`wrapToolsWithApproval`).
- **Event vocabulary** — `text/reasoning.delta|done`, `tool.start|done|error`, `step.start|done`, `error`, `done{result: complete|stopped|max_steps|error}`. `agent.ts:37-61`.
- **Lazy subsystems** — MCP connections and skill discovery happen on first run, not construction. `agent.ts:148-152`, `mcp.ts:36-60`.

Design note: Agent is a function-in-a-box; everything stateful (turn counting, persistence, compaction, retry) is middleware you compose — the class never grows hooks.

### Session, Conversation, middleware

- **Session** — batteries-included: compaction check (`lastInputTokens >= contextWindow - reservedTokens` or custom `shouldCompact`), retry, persistence via `SessionStore`, `SessionHooks` (`onBeforeSend`, `onAfterResponse`, `onCompaction` custom summary prompt, `onError` suppress). `session.ts:296`, `:361` (`send`), `:539` (`toResponse`).
- **Middleware set** — `withTurnTracking` (turn counter + per-turn usage), `withCompaction` (state across calls), `withRetry` (only retries if no content yielded yet — no double text), `withPersistence` (save on `done`), `withHooks`. `middleware/{turn-tracking,compaction,retry,persistence,hooks}.ts:1-60`.
- **Conversation** — thin wrapper: holds `messages`, updates from `done`, loads from store; no logic. `conversation.ts:12-55`.

Design note: retry's `hasYieldedContent` guard is the load-bearing line — middleware must be safe to re-invoke on a stream the user already saw.

### Compaction

- See Highlights; strategy is an interface (`CompactionStrategy.compact(context) -> CompactionResult`) so callers plug hierarchical/tool-aware strategies without forking Session. `session.ts:29-46`, `middleware/compaction.ts:13-60`.
- Custom token estimator injectable (default `JSON.stringify(msg).length / 4`). `session.ts:169-176`, `utils.ts`.

### Subagents

- **Task tool generation** — description auto-lists subagent names/descriptions from static array or a `SubagentCatalog` resolved at run time; depth-limited nesting via `maxSubagentDepth`. `agent.ts:547-676`, `subagents.ts:14-24`.
- **Background registry** — see Highlights; registry holds run ids + session ids; `agent_cancel` and timeout/autoCancel give the model real supervision. `agent-registry.ts:99`, `agent.ts:677-760`.
- **Nested-event paths** — `SubagentEventFn(path, event)` threads ancestry so UIs can render nested agent streams. `agent.ts:85-95`.

### Tools, providers, skills, MCP

- **Tool factories** — `createFsTools` (readFile/writeFile/editFile/listFiles/grep/deleteFile), `createBashTool` (timeout arg clamped 1s–5min), `createTodoTools` (TodoStore interface + statuses pending/in_progress/completed/cancelled, priorities), `createSkillTool`. `tools/create-{fs-tools,bash-tool,todo-tools,local-tools}.ts`, `tools/skill.ts:11-60`, `todos.ts:1-45`.
- **Skill tool** — XML listing of skills embedded in the tool description; invocation returns the SKILL.md body plus `scanSkillFiles` auxiliary-file listing and a base-dir statement. `tools/skill.ts:11-60`, `skills.ts:161`.
- **Skill discovery** — configured paths (`~` supported), later-paths-win collision policy, lowercase-hyphen name validation. `skills.ts:22-50`.
- **MCP** — stdio/http/sse configs, lazy `Promise.all` connect, tools namespaced `serverName_toolName`. `mcp.ts:15-60`.
- **AGENTS.md loader** — walks up to root, AGENTS.md beats CLAUDE.md per directory, wrapped in `<agents-md>` block. `instructions.ts:10-27`.

### UI streaming + framework packages

- See Highlights. `OHUIMessage` typed metadata/data parts defined in `types/ui-message.ts`; both frameworks route them through one provider context. `packages/react/src/{context,provider}.tsx`, `packages/vue/src/{context,provider}.ts`.

### Provider packages

- **provider-chatgpt** — see Highlights; ships its own fetch wrapper (`createChatGPTCodexFetch`) so the provider works with ChatGPT's non-standard endpoints. `packages/provider-chatgpt/src/{auth,fetch,provider,transform,token-store,jwt}.ts`.
- **provider-vfs** — `VfsFsProvider` over `node:vfs`/`@platformatic/vfs` with MemoryProvider default, SqliteProvider persistence, RealFSProvider rooting; optional module hooks and overlay mode. `packages/provider-vfs/src/vfs-provider.ts:1-46`, `:88-129`.

### Examples

- **cli** — single-file `examples/cli/cli.ts`: readline REPL, chalk/ora rendering, `--chatgpt` device login, tool-approval prompts, subagent wiring, middleware composition. `examples/cli/cli.ts:1-80`.

## Patterns worth copying

- **`Middleware = (runner) => Runner` with reduceRight composition** (`runner.ts:17-38`) — the smallest possible algebra; ordering is explicit and testable.
- **Await modes as tool arguments** (`agent-registry.ts:5`, `agent.ts:721`) — exposing Promise combinators (`all/any/race/allSettled`) to the model instead of inventing bespoke wait semantics.
- **Subagent session modes as an enum on the task call** (`agent.ts:114`) — stateless default, resumable/forkable opt-in, one tool.
- **Prune-only compaction escape hatch** (`session.ts:180-199`) — check savings against `minPruneSavings` before falling back to an LLM summary; most compactions cost zero tokens.
- **`filter` never drops `done`** (`stream.ts:21-29`) — a one-line invariant that keeps every downstream consumer's contract intact.
- **Provider interfaces before Node APIs** (`providers/types.ts:1-60`) — FsProvider/ShellProvider seams make sandboxing/VFS a constructor argument, not a fork.
- **data-URL decode at the UI boundary** (`messages.ts:1-32`) — the comment documents a real provider failure mode; boundary conversion belongs to the bridge, not the SDK.
