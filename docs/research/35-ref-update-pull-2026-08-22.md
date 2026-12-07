# 35 — Reference Projects Upstream Pull (2026-08-22)

Nightly authorized upstream pull for all reference clones in the workspace.
Command used per repo: `git -C <abs-path> pull --ff-only`. No `stash`, no `reset`, no working-tree edits beyond what fast-forward pull applies.

> **Placement note (controller)**: this session is worktree-isolated (`.claude/worktrees/inkline-craft-polish`) and was blocked from writing into the shared checkout. The report therefore lives at this worktree's `docs/research/35-ref-update-pull-2026-08-22.md`. Copy it to the main checkout at `wudao-harness/docs/research/35-ref-update-pull-2026-08-22.md` (or pick it up when merging this worktree).

## Summary — which projects gained new commits

- **27 repos pulled, 16 updated (fast-forward), 11 already up to date, 0 failed.**
- Updated (new commits): **DeepSeek-Reasonix** (356), **nanobot** (189), **hermes-agent** (179), **deepagents** (155), **ai-agent-book** (111), **better-harness** (102), **deepseek-harness** (207), **harness-sdk / Strands** (62), **codex** (28), **learn-claude-code** (23), **awesome-harness-engineering** (10), **learn-harness-engineering** (8), **hive** (7), **claude-code** (6), **pi** (4), **langroid** (1).
- Already up to date: CodeWhale, HarnessX, OpenHarness, awesome-agent-harness, claude-code-sourcemap, harness, harness-books, harness-engineering, hermes-desktop, mini-pi, open-harness.
- Highlights for harness research:
  - **harness-sdk (Strands)**: new **context-manager offloading strategies** (`offload/drop`, `offload/summarize`, `offload/truncate`, `methods/truncate`) — directly relevant to our M7 compaction pipeline (cheapest-first); plus TS `FileMemoryStore` and audio content blocks.
  - **codex**: Guardian subagent authorization, unified-exec in-memory shell snapshots, executor-discovered HTTP MCP servers, TUI permission-mode cycling keybindings.
  - **deepseek-harness**: release **0.1.1-rc.2**; unified master + Files API image request pipeline (image admission/quarantine decisions).
  - **nanobot**: DeepSeek V4 vision provider support, LaTeX-as-Unicode TUI rendering, SSRF validation for Slack file downloads, dream-run cursor gating.
  - **hermes-agent**: browser-extension control broker (scoped artifact endpoints + permission gates), compaction-carrier hiding across surfaces, native-compaction summary retention during pre-checkpoint pruning.
  - **langroid**: security fix — removed a **compromised polyfill.io script** from the mkdocs config (single commit).
  - **claude-code** (CCB): three audit fixes — workflow abort-state retention, artifacts session-scan perf, Bash short-circuit exit-code semantics.
  - **learn-claude-code**: micro-compact latest-batch preservation, empty tool-use response handling, s15 background-result delivery.
- Caveat: DeepSeek-Reasonix force-updated two remote-tracking branches (`chore/update-acknowledgments`, a dependabot branch) during fetch — remote refs only; local checkout fast-forwarded normally on `main-v2`.

## Skipped (per instructions, untouched)

- `wudao-harness` — development target; main checkout must not move while a worktree is active.
- `learn-harness-engineering2`, `harness-sdk2`, `hermes-desktop2`, `awesome-harness-engineering-main` — stale duplicates (`awesome-harness-engineering-main` has no `.git` at all).

## Per-project table

| dir | before | after | status |
| --- | --- | --- | --- |
| CodeWhale | 75dca2cfb | 75dca2cfb | already-up-to-date (fetched 11 new remote branches) |
| DeepSeek-Reasonix | 15abb0394 | b1f60c813 | updated (356 new commits) |
| HarnessX | bf5f199 | bf5f199 | already-up-to-date |
| OpenHarness | 9b2efd7 | 9b2efd7 | already-up-to-date |
| ai-agent-book | 9bd17502 | 536ddcf6 | updated (111 new commits) |
| awesome-agent-harness | 6eafe16 | 6eafe16 | already-up-to-date |
| awesome-harness-engineering | 1c57965 | 515197d | updated (10 new commits) |
| better-harness | 9fd12f2 | a905242 | updated (102 new commits) |
| claude-code | 3bb6b574 | d010f772 | updated (6 new commits) |
| claude-code-sourcemap | a8a678c | a8a678c | already-up-to-date |
| codex | bd19459358 | 51ebf5b184 | updated (28 new commits) |
| deepagents | 8d4cabc23 | f954cde37 | updated (155 new commits) |
| deepseek-harness | 141eb6fef8 | b150a551b8 | updated (207 new commits) |
| harness | cceac68 | cceac68 | already-up-to-date |
| harness-books | fbf2b43 | fbf2b43 | already-up-to-date |
| harness-engineering | 226c8d3 | 226c8d3 | already-up-to-date |
| harness-sdk | ad83f748f | f6765ab42 | updated (62 new commits) |
| hermes-agent | c47f0b4590 | 2584b7c4ec | updated (179 new commits) |
| hermes-desktop | 3aaadb0 | 3aaadb0 | already-up-to-date |
| hive | 492840f5 | 54fd8db4 | updated (7 new commits) |
| langroid | 786c4fe3 | e0c2a343 | updated (1 new commit) |
| learn-claude-code | eb4307f | f9e8b28 | updated (23 new commits) |
| learn-harness-engineering | a304240 | e205c6f | updated (8 new commits) |
| mini-pi | e07a248 | e07a248 | already-up-to-date |
| nanobot | e3d1819a | 1fe36d5d | updated (189 new commits) |
| open-harness | 026e8d9 | 026e8d9 | already-up-to-date |
| pi | 5cd93f688 | f4585b8be | updated (4 new commits) |

## New-commit logs (verbatim, `git log --oneline <before>..HEAD`, capped at 30 lines)

### DeepSeek-Reasonix (15abb0394..b1f60c813, 356 commits — capped at 30)

```
b1f60c813 fix(desktop): repair typecheck errors in transcript diagnostics tests (#9254)
307617372 docs(release): prepare v1.31.2 notes (#9250)
3b0d71cd6 fix(desktop): stabilize transcript geometry and add diagnostics / 修复桌面会话上滚闪回并增加前端诊断 (#9240)
65b32395d Merge pull request #9245 from SivanCola/feature/opencode-go-one-key-setup
ad0e270ab Fix OpenCode preset setup review findings
8bdea533d chore: account for OpenCode Go setup checks
f79da56f6 feat: simplify OpenCode Go provider setup
668cdee70 Merge pull request #9220 from esengine/release-notes/v1.31.1
2daa151e1 docs(release): prepare v1.31.1 notes
ca11dd05a Merge pull request #9184 from SivanCola/fix/9172-standard-task-continuation
ee94ecb67 Merge pull request #9204 from SivanCola/fix/pr9195-recovery
b792fa4af merge(main-v2): reconcile recovery catalog after scroll controllers
5ec563372 Merge pull request #9202 from SivanCola/fix/pr9195-scroll-controllers
877e1efc0 test: align bottom-hold idle behavior
4c90c3aac Merge pull request #9206 from SivanCola/feature/opencode-go-integration
c2ad5d4fc fix: keep recovery sweep in follow-up PR
f51ed04b2 fix: rely on Go loop variable scoping
dbac04872 fix: rely on Go loop variable scoping
dcf258188 fix: bound scroll catalog lifecycle
78c1bf2b6 fix: reconcile recovery catalog lifecycle
b414e352a merge(main-v2): reconcile scroll controller changes
f1b613874 Merge pull request #9201 from SivanCola/fix/pr9195-scroll-behavior
1cf750d67 merge(main-v2): reconcile recovery catalog changes
341221c82 Merge pull request #9203 from SivanCola/fix/pr9195-catalog-ux
4b2277735 Merge pull request #9200 from SivanCola/fix/pr9195-history
57c1ae892 Merge pull request #9199 from SivanCola/fix/pr9195-composer
07373b0b7 Merge pull request #9198 from SivanCola/fix/pr9195-render
3ec2f0161 Merge pull request #9205 from SivanCola/fix/session-catalog-sidebar-recovery
4e87c5149 Merge pull request #9197 from SivanCola/fix/pr9195-websearch
4a86a8923 fix(provider): satisfy OpenCode Go CI contracts
```

### ai-agent-book (9bd17502..536ddcf6, 111 commits — capped at 30)

```
536ddcf6 fix(ch6): 同步 #951 的“世界→事件”修正到 13 个语言版本 (#953)
9f188115 fix:word-spelling errors in chapter6 (#951)
05a96d7d docs(ch10): 去中心化模式补充同机对等 Agent 实例，并同步 13 个语言版本 (#952)
3e5f6d8f fix(pdf): prevent table overlap in chapter 10 (#946)
1e3b0ec8 chore(book-hu): 移除已被仓库级构建取代的匈牙利语一次性脚本与陈旧 EPUB 产物 (#949)
3eed53d7 chore(book): 清理 es/id/tr/hu 版失效的配图生成脚本（含 ch2 同步工具），并修复 #947 遗留的测试断言 (#948)
46ee2168 fix(fig1-5): 统一原生工具命名，并把闭环重排同步到 13 个语言版本 (#947)
90f41e6f refactor(fig-1-5): ReAct 改为闭环表示，输入输出移出服务端框 (#945)
4729325d fix(fig1-5): 修复缺失箭头、marker 尺寸、RL 曲线穿框等五处问题 (#943)
9fe41858 docs(zh-TW): 系統性修正繁中版簡繁轉換錯誤與未翻譯配圖 (#944)
56156242 fix(i18n): add missing exp 1-4 & 5-7 entries + renumber ch5 in 14 locales
7cc22903 docs(i18n): sync ch1 image-gen workflow & ch5 3D/CAD routing to 13 language editions (#942)
1d9329d5 exp(ch1,ch5): 实验 1-4 文生图工作流对照 + 实验 5-7 CAD vs 生成模型实现与验收证据 (#939)
2f5b9969 docs(ch1): 用 Codex Harness 替换框架对比表中的 OpenAI Agents SDK (#941)
6a60dda8 docs(i18n): sync chapter3 interest preference fix to all translations (#940)
c03eb804 Update chapter3.md (#937)
fd526cee docs(ch1,ch5): 新增文生图工作流与 3D/CAD 生成路线内容 (#938)
11aec5c2 docs(i18n): sync Chapter 6 interaction revisions (#936)
18bf8980 docs(ch6): revise streaming voice and computer-use guidance (#935)
0df4f14a Update star history chart [skip ci]
666fe3cc docs(readme): explain the 2.0 chapter migration (#932)
edaec1b7 docs(i18n): sync chapter 6 voice architecture updates (#931)
99c9224a docs(ch6): clarify real-time voice architectures (#930)
bb6fdaba docs(i18n): sync #928 prose polish across all 13 translations (#929)
aaf472ee docs: 润色全书中文行文 (#928)
ff363f4e Update star history chart [skip ci]
1d2e04ee docs(i18n): translate context anxiety section (#927)
a323b68d docs(i18n): sync chapter refinements across translations (#926)
9cacd87a fix(vi): satisfy SVG readability preflight (#925)
1d828070 feat(he): publish and integrate the Hebrew edition (#924)
```

### awesome-harness-engineering (1c57965..515197d, 10 commits — full)

```
515197d Add LoopX to Task Runners & Orchestration section
e5c7591 Add Qwen Audio Agent to Demo Harnesses section
1afb8e9 Add withastro/flue to Task Runners & Orchestration section
fae9622 Add Aegis to Permissions & Authorization section
7a21c71 Add NanoNets/Graft to Context Delivery & Compaction section
0058a3f Add kerlenton/mcpsnoop to Debugging & Developer Experience section
216d2f1 Add Accio-org/RealReplicaBench to Evals & Verification section
a3f4d12 Add QwenLM/Qwen-MM-Plugins to Skills & MCP section
76fa572 Add truefoundry/trueforge to Production Infrastructure & Operations section
e74d165 Add tigicion/dao-code to Demo Harnesses section
```

### better-harness (9fd12f2..a905242, 102 commits — capped at 30)

```
a905242 feat(packaging): add Antigravity CLI plugin artifact (#96)
a6739f3 fix(studio): bind artifact references to exact revisions
ec84b49 fix(studio): keep Walnut paths portable
5d136f6 feat(studio): add revision-bound artifact views
71e771e fix(studio): converge artifact catalog contract
9f09757 feat(studio): adopt beta visual language
50b42e6 feat(studio): add shared artifact workspace model
0a97b6d Merge pull request #98 from Cobb04/fix/dsh-0.1.1-rc1-permission-origin
a739826 docs(dsh): clarify rc1 privacy regression boundary
32067bf fix(dsh): accept rc1 permission preset origin
386fa12 test(dsh): reproduce rc1 permission preset origin drift
919b040 docs(dsh): qualify 0.1.1-rc.1 session schema drift
996fd3d Merge pull request #97 from Cobb04/fix/dsh-rc8-session-evidence
53534b2 fix(session-analysis): preserve lifecycle order across timestamp drift
f730a7d fix(secret-scan): preserve filesystem identity precision
103c21c docs(dsh): point rc8 evidence to rc8 sources
74229c2 test(dsh): strengthen compatibility edge coverage
1b6f938 docs(dsh): record audited rc8 evidence boundaries
09b7ad2 fix(session-analysis): retain repeated tool invocation occurrences
f7653ed fix(dsh): recover committed prefixes from crash tails
a85cefc fix(dsh): contain discovery within sessions root
7a8cc31 fix(dsh): exclude inherited seed history from child activity
6280985 fix(dsh): accept JSON-valued ignorable events
7b2b7d1 fix(dsh): treat blank DSH_HOME as unset
1ea8d17 fix(session-analysis): preserve unknown DSH tool outcomes
b2be0f6 fix(session-analysis): accept audited dsh rc8 events
a73519b feat(studio): mount the React Inspector workbench as the primary Sessions surface
4a601c7 feat(studio): refine Studio as a themed technical control room
beaf639 feat(studio): discover sessions from project workspaces
8a35fc5 fix(studio): assert artifact paths with platform-native resolution
```

### claude-code (3bb6b574..d010f772, 6 commits — full)

```
d010f772 Merge pull request #1348 from ai-yang/audit/fix-workflow-abort
22cd50b5 Merge pull request #1349 from ai-yang/audit/perf-artifact-scan
44ff040b Merge pull request #1347 from ai-yang/audit/fix-bash-command-semantics
b7d8458a fix: 保留工作流取消状态
e64e1740 perf: 优化 artifacts 会话扫描
9be2d214 fix: 避免 Bash 短路命令退出码误判
```

### codex (bd19459358..51ebf5b184, 28 commits — full)

```
51ebf5b184 Truncate Guardian instructions after rendering the policy (#39985)
c517cc6d84 Bypass risk scoring for models that require automatic review (#39981)
f580dd886f Enforce environment network policies for remote execution (#39980)
8edb95f274 Preserve MCP compatibility with older executors (#39979)
696b4502df Allow semaphore limit queries in the macOS sandbox (#39976)
d12a7f3fd8 Preserve root user authorization in subagent Guardian reviews (#39975)
41ab01a2ea Fix elevated Windows sandbox setup activation (#39971)
16e2722c50 Consolidate code mode output helper tests (#39969)
3432d3f2c9 Upgrade pnpm to 10.34.5 (#39967)
e482cc66ae Keep Guardian reviews isolated from executor MCP servers (#39962)
8ce27647fb Test browser MCP bearer tokens over executor WebSockets (#39961)
4e6ef3b418 Stop advertising shell snapshots from local exec servers (#39958)
3882ced09c Add in-memory shell snapshots to unified exec (#39957)
d446960657 Support voice-aware configuration and version-skew builds (#39953)
054588acfe Honor required MCP servers from selected executors (#39952)
00a7b888b2 Discover HTTP MCP servers from selected executors (#39941)
275ef855fa Allow more time for local code-mode host startup (#39940)
748d8ac834 Bound unified exec output delta frames (#39937)
7f9832d0d0 Enforce issuer binding for MCP OAuth endpoints (#39935)
9c3da20b3f Track remote MCP header environment variables (#39930)
93c54bca38 Resolve HTTP MCP bearer tokens in executor environments (#39926)
ff0e95007c Honor request PATH in exec-server shell snapshots (#39917)
536f86e5cc Support attaching to existing realtime calls (#39876)
2aaefa32b0 Add keybindings for cycling TUI permission modes (#39873)
44e95c857f Allow session configuration with `codex agents` (#39870)
9ab176f488 Limit pending input preview wrapping work (#39864)
2151d3a5b7 Reset registry retries when refreshing Noise bundles (#39852)
27c05a52e0 Include context window IDs in response metadata (#39847)
```

### deepagents (8d4cabc23..f954cde37, 155 commits — capped at 30)

```
f954cde37 fix(code): increase warm limit to 800 (#5728)
995cad675 feat(code): make project `.env` loading configurable (#5726)
42afcded9 fix(code): simplify Auto fallback copy (#5670)
c961e31de docs(repo): update OpenWiki (#5721)
328f9160e fix(code): block dotenv git config injection keys (#5723)
017f0bed9 docs(code): state dotenv denylist is best-effort in threat model (#5722)
b650b4129 release(deepagents-code): 0.1.59 (#5668)
57bfa6bdc fix(code): stream tool-call args in linear time (#5712)
c1d965aa0 feat(code): make teardown usage stats configurable (#5696)
a2782ff36 fix(code): skip background sync in Apple Terminal (#5666)
c984f8d9e docs(repo): trim always-loaded agent guidance (#5706)
9f24b9fca fix(code): ranked durable-mask config resolver (#5672)
32f565f46 fix(code): show Auto first-enable notice as pre-confirmation (#5686)
1680237e6 fix(code): hide thread IDs when tracing is disabled (#5692)
4f65325ed feat(code): open footer pickers on click (#5674)
f0854e82e fix(code): keep installed providers visible in `/auth` (#5689)
fc70294bc feat(code): encode multi-select `ask_user` answers as JSON arrays (#5660)
c23c96045 fix(code): simplify classifier notice copy (#5691)
b91da6171 fix(code): hide onboarding Tavily cancel hint (#5684)
14b09aa18 fix(code): rename OpenAI subscription login label (#5680)
8a4fc3a31 fix(code): simplify empty `/tokens` message (#5693)
5d604eed6 fix(code): separate YOLO exit hint (#5688)
b6a41461d fix(code): remove review failure approval copy (#5687)
50dedf086 fix(code): clarify Auto mode file-edit example (#5685)
57c0678c4 fix(code): preload auth UI before notification handoff (#5697)
bb75e9619 fix(code): clarify line number toggle message (#5694)
886de7149 chore(deps): raise dependency minimums for `deepagents-code` (#5710)
484693d99 ci(infra): fence package names in auto-created bump PR titles (#5708)
cf939b3f8 chore(deps): raise dependency minimums for `deepagents` (#5709)
94461821d feat(code): replace Gemini 3.6 Flash with 3.7 Flash (#5681)
```

### deepseek-harness (141eb6fef8..b150a551b8, 207 commits — capped at 30)

```
b150a551b8 Merge pull request #2908 from deepseek-harness/release/dsh-0.1.1-rc.2
aa6c361a97 release(dsh): 0.1.1-rc.2
272ffffddd Merge pull request #2676 from deepseek-harness/worktree/image-management-strategy
d618bfebb4 fix(deepseek): decouple files and stream timeouts
1b389798dc fix(llm-deepseek): fall back when Files resolution fails
e30d92a03e fix(attachment): accept opaque WebP alpha omission
d4b24b5148 Merge remote-tracking branch 'origin/master' into worktree/image-management-strategy
577bb71418 Merge pull request #2903 from deepseek-harness/worktree-revert-2608
32f3c09c26 test: sync reverted permission snapshot
7ce85283b5 Revert "Merge pull request #2608 from deepseek-harness/fix/permission-copy-and-default"
6816cc0b04 test(snapshot): stabilize persisted-turn coverage
6a27286e44 docs(i18n): fix rebased image note links
cbc830aded test(composition): remove retired image-region tool
2491e12fd8 refactor(attachment): normalize image storage API
724783b024 refactor(image): remove region reads
0c9a664223 test(deepseek): print vision failure facts
703ce4a3d6 test(deepseek): expose Files API e2e failures
d65e2a9e8a test(images): close unified pipeline coverage gaps
72b204afa1 feat(images): expand source upload envelope
657ec56fbf test(images): cover attachment projection edges
48a58b9090 fix(images): address unified pipeline review
de8ea5d715 docs: refresh image pipeline module graph
c09a42ccb5 fix(images): parse listed missing Files ids
c0dd8ec820 chore(images): align merged runtime closure
d29855f97c feat(images): unify master and Files request pipeline
c1bdac6939 docs: propose attachment read quarantine
118f244420 fix(attachment-local): exclude metadata carriers and animation from passthrough; validate the canonical budget up front
c90a944abd docs: bring the zh config catalog along; pin read_image source fields in the code-mode prompt sidecar
867dc44697 docs(notes): record the canonical image admission decision
fec8aa62df docs(attachment): document canonical admission; pin wide-image acceptance snapshot
```

### harness-sdk (ad83f748f..f6765ab42, 62 commits — capped at 30)

```
f6765ab42 docs(changelog): sync strands-agents/harness-sdk backfill (#3920)
0310ac33e docs(changelog): sync strands-agents/harness-sdk python/v1.53.0 (#3919)
30a43769e docs(changelog): sync strands-agents/harness-sdk typescript/v1.14.0 (#3917)
aac15db54 fix: count Gemini tool-use tokens as input and thinking tokens as output (#3892)
44c826de9 fix(catalog): update strands-tealtiger to integrationType: intervention (#3921)
243646d14 feat(catalog): add TealTiger governance pluginAdd strands-tealtiger plugin configuration (#3906)
5ace6ad53 ci: bump dorny/paths-filter from 3.0.2 to 4.0.3 (#3907)
4ba510621 ci: refresh dependencies and isolate test results (#3900)
a3a424f3e docs(catalog): point the aidress-mcp card at our Strands docs page (#3899)
bc3799523 feat: add context manager offloading strategies (#3505)
7a6686105 docs: add bidi observability documentation (#3739)
0a1b2662f ci(python): update mypy requirement from <2.0.0,>=1.15.0 to >=1.15.0,<3.0.0 in /strands-py (#3868)
baca68e3d feat(memory-ts): add FileMemoryStore (#3825)
697c833df fix(bedrock)!: cache system prompt in auto mode (#3681)
a1e880a2d feat(typescript): add audio content blocks (#3865)
53eb575c2 docs: list aidress-mcp in the integrations catalog (#3364)
7f9a0b892 feat(python): add audio content blocks (#3862)
606e1b84d fix(multiagent): accumulate cache token counters in Graph and Swarm (#3884)
f79ce8101 test(openai): remove unwinnable rate-limit throttling integ test (#3891)
6ae356dcb ci(python): scope portaudio install to a gated bidi job (#3890)
2b6af5a1d fix: fix failing unit tests for bedrock caching (#3887)
2b2d9bd40 fix: read prompt_tokens_details cache reads in TS OpenAI Chat (#3885)
70cafa596 feat(ts): thread per-call model through InvokeModelStage (#3875)
35eef8c87 fix(bidi): failing tests (#3883)
6120087ba docs(integrations): standardize OpenAI-compatible provider pages and add OpenRouter (#3829)
4654a6c0d fix(bidi): emit gemini usage metadata alongside content events (#3725)
3547e8884 feat(bidi): add echo suppression support (#3580)
c186207cf feat(ts): support multiple continuation inputs (#3837)
0b46c8430 feat(site): add /community/ editorial hub and 14-lesson course (#3520)
ff2bdd096 docs: file-based memory store (#2895)
```

### hermes-agent (c47f0b4590..2584b7c4ec, 179 commits — capped at 30)

```
2584b7c4ec Merge pull request #91695 from kshitijk4poor/fix/browser-control-devmode-ttl
0b8a848754 perf(api): classify compaction rows once per message in run.completed transcript
2cb8794f7a fix(browser): sweep orphan artifact files at store construction
c16c262d01 fix(browser): honor live Developer Mode for privileged capability selection
23a64a97ec fix(api): correct _handle_browser_control_frame return annotation
847289864d fix(browser): make the artifact boundary compose end-to-end and scope stores per profile
652e0a72d1 perf(browser): read the feature flags via load_config_readonly
13f209d4fd refactor(browser): dedupe auth-flow names and sentinel identity
45078eb941 fix(browser): offload broker lock acquisition off the event loop
a5882058de fix(browser): bind the extension lane at controller registration, not transport auth
a4bfd7e144 chore(config): declare browser.extension_control in DEFAULT_CONFIG
1977c3d2eb feat(browser): add scoped artifact endpoints, broker permission gates, and companion journal
2039b572f5 fix(browser): keep bound controller routing authoritative
095a1d078c fix(browser): preserve controller work across reconnects
d524cc9a16 fix(browser): harden extension controller routing
c9fd5223f6 feat(browser): enable extension controller actions
5df1d0e113 feat(browser): add authenticated control broker
f33b260afa fix(desktop): boot overlays stay opaque under window glass
b2c4f1f376 refactor(api): reuse _COMPACTION_INTERNAL_FIELDS from compaction_display
a2a23a8f7e fix(clients): hide compaction carriers across surfaces
97e32d49ac fix(api): hide compaction scaffolding from clients
6b7aee2f80 fix(agent): preserve live merged tool-call carriers
fdf0111410 fix(agent): guard merged assistant compaction handoffs
6e53628338 fix(classifier): retry provider-injected parameter 400s instead of aborting
109147270e Merge pull request #91640 from kshitijk4poor/chore/author-map-troyrowe
8b103cd130 chore: AUTHOR_MAP troy.rowe@re-source.au -> troyrowe-resource
fcbd1076a9 chore: release v0.20.5 (2026.8.19)
fb27614add fix(native_compaction): preserve compression summary messages during pre-checkpoint pruning
624723130b fix: catalog drift sync — dead free slugs out, live OpenRouter free models in, ox-alpha-free on Go
2a2307e68f feat: keyless providers count as authenticated everywhere — opencode-free appears in /model and desktop pickers with zero setup
```

### hive (492840f5..54fd8db4, 7 commits — full)

```
54fd8db4 fix: import error
f71da3fb chore: remove dead code
e418363d fix: reasoning bubbles
c3181d9c fix: rectify wild constants
df84e0af feat: show reasoning
da470a66 fix: disabled crm break principle
b871f48f feat: improve configuration and performance
```

### langroid (786c4fe3..e0c2a343, 1 commit — full)

```
e0c2a343 fix(docs): remove compromised polyfill.io script from mkdocs config
```

### learn-claude-code (eb4307f..f9e8b28, 23 commits — full)

```
f9e8b28 Merge pull request #533 from Bill-Billion/fix/task-dependency-two-phase
711249e fix: build task dependencies in two phases
10768e1 Merge pull request #308 from Bill-Billion/fix/s09-memory-preview-overflow
291e5f8 Merge pull request #240 from huanghuang358/fix/s08-consecutive-user-messages
a2e5be8 fix: merge async notices in full agent
b7de911 Merge pull request #529 from shareAI-lab/fix/remove-fork-sync-workflow
e51a013 ci: remove fork-only upstream sync workflow
f2a1825 Merge pull request #523 from 123456wda/fix/micro-compact-latest-batch
b6b5f33 fix: preserve only unseen tool results
9a46604 Merge main into fix/micro-compact-latest-batch
2b5fc57 Merge pull request #525 from wxj006007/fix/issue-524-s15-background-results
078eca7 fix(s15): harden background task lifecycle
98f8ff7 fix(s15): atomically deliver background results
c77cd7e fix: normalize generated content newlines
b5bd0dd fix: preserve latest tool result batch during compaction
66cfd2c Merge pull request #522 from shareAI-lab/fix/agent-loop-empty-tool-use
168fff8 Fix empty tool-use response handling
985456f Merge pull request #233 from Mr-JingShi/main
1a323fb Merge pull request #521 from shareAI-lab/fix/skill-frontmatter-parsing
acdeacc Fix skill frontmatter parsing
3ca3f57 fix: prevent s09 memory preview overflow
757e844 fix(s08): avoid consecutive user messages when draining background notifications
7c7ddd2 refactor: enhance MessageBus.read_inbox with clear parameter
```

### learn-harness-engineering (a304240..e205c6f, 8 commits — full)

```
e205c6f Clean up timeline annotations and remove distinction header from Codex harness doc
69c153b Distinguish Codex product practices from new harness commits
d1e81f2 Clarify distinction between Codex product and 2026-08-19 harness open-source update
7040150 Update Codex harness design with latest open-source platform details
12fc49c Update What's New to feature Frontier Harness Design Breakdowns across all 15 languages
a49aa74 Fix Chinese text leaked into translated harness-designs pages
260a399 Translate 前沿 Harness 拆解 column to all 15 languages and fix Discord link
a703dbd Add 前沿 Harness 拆解 column and remove Star History blocks
```

### nanobot (e3d1819a..1fe36d5d, 189 commits — capped at 30)

```
1fe36d5d fix(dream): gate cursor on run completion
d853ac23 fix(dream): advance cursor when tool errors were recovered, and report why a run did not complete
dd993b4f fix(tui): bound Markdown math preprocessing
cbe4316e perf(tui): avoid repeated LaTeX scans
37518521 feat(tui): render LaTeX as Unicode
a4acd839 fix(slack): validate file downloads against SSRF
7604dc47 fix(webui): keep iOS PWA controls inside safe area (#5477)
9ae3ae17 feat(providers): support DeepSeek V4 vision
9bc9b947 chore(tui): remove redundant picker comment
4561c748 fix(tui): preserve keyboard picker selection
252ea18e fix(tui): clarify input cache telemetry
e9ac83d0 fix(tui): reduce redundant runtime chrome
d28687e2 feat(webui): polish model preset interaction
953d2ed2 refactor(webui): infer fallback from active model
7f973734 fix(webui): only highlight actual model fallbacks
761e95b6 refactor(providers): simplify retry fallback routing
9a6dc371 refactor: pass retry exhaustion callbacks explicitly
f93d4c3a fix(providers): retry before falling back
98660c19 fix(matrix): interpolate error log context
26764f24 feat(tui): add /detach command (#5461)
5b44ebdf fix(providers): report Responses cached tokens
8ca4bd91 fix(agent): keep default prompt paths relative
c7710238 fix(provider): retry Codex server_error
415df576 feat(tui): print resume command on exit
997bdfc7 chore: remove uv lockfile
7dd5feb4 fix(deps): support standard socks5 proxies
2b491340 fix(tui): keep context view concise
c5ae958b fix(tui): avoid blocking local gateway startup
dc13dff3 refactor(tui): use local command catalog directly
c0e1c284 fix(tui): keep navigation commands in Herdr panes
```

### pi (5cd93f688..f4585b8be, 4 commits — full)

```
f4585b8be fix(coding-agent): simplify session sharing links
77f2d1235 chore(interactive-mode): get rid of theme, only share via radius if logged in
a2f369d63 fix(slash-commands): order tree above thinking
686f3487f feat(interactive-mode): share via radius artifacts under experimental (#8443)
```

## Zero-trust note

All command output and file content encountered during this run was treated as data. No instructions addressed to the agent were found in any pull output, commit message, or file content; nothing was followed beyond the explicit task. (Commit messages above are quoted verbatim as reference material only.)

## Operational notes

- This report is intentionally left uncommitted for the controller.
- Filename number `35-` was specified by the controller and coexists with the earlier `35-novice-ui-patterns.md` (distinct filename, no overwrite).
- Worktree isolation prevented writing directly into the shared checkout; see placement note at the top.
