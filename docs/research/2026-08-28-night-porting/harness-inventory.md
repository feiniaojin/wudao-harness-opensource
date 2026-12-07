# harness (bare) feature inventory (2026-08-28)

**Project**: `revfactory/harness` v1.2.0 — "The Team-Architecture Factory for Claude Code" (`.claude-plugin/plugin.json`)
**Path**: `harness/` (repo root; all paths below are relative to it)

## 0. What this project actually is (headline finding)

**This is NOT a runtime codebase — it contains zero source code** (verified: 36 files total, 0 `.ts/.js/.py/.sh` files). It is a "bare" harness: a single Claude Code **meta-skill** (~2,210 lines of Korean markdown) plus 6 reference documents, packaged as a plugin whose only executable surface is Claude Code itself. Given a one-sentence domain description, it *generates* an agent team (`.claude/agents/*.md`) and skills (`.claude/skills/*/SKILL.md`) — i.e., an **L3 meta-factory that produces harnesses rather than being one** (`README.md` "Category" section).

### Minimal core, precisely stated (files, exports, responsibilities)

| File | Lines | Responsibility |
|---|---|---|
| `skills/harness/SKILL.md` | 457 | The entire "program": YAML frontmatter (name + pushy multi-trigger description) + 8-phase workflow (Phase 0–7) + final checklist |
| `skills/harness/references/agent-design-patterns.md` | 300 | Execution modes (team/subagent/hybrid), 6 architecture patterns, agent file structure, agent/skill separation, reuse matrix |
| `skills/harness/references/orchestrator-template.md` | 292 | 3 fill-in-the-blank orchestrator SKILL.md templates (A: team, B: subagent, C: hybrid) |
| `skills/harness/references/team-examples.md` | 328 | 5 complete worked examples (research, SF-novel, webtoon, code review, migration) incl. full agent-file texts |
| `skills/harness/references/skill-writing-guide.md` | 298 | Skill authoring: description patterns, body style, progressive disclosure, data schemas |
| `skills/harness/references/skill-testing-guide.md` | 307 | Eval methodology: A/B with/without skill, assertion grading, trigger validation |
| `skills/harness/references/qa-agent-guide.md` | 228 | QA agent design: boundary-mismatch bug taxonomy from 7 real bugs (SatangSlide project) |
| `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | — | Plugin manifest + marketplace listing (17 keywords, EN+KO description) |
| `_workspace/*.md` (6 files) | — | Dogfooding artifacts: outputs of the harness's own agent team auditing/launching this repo |
| `docs/quickstart.md`, `docs/experimental-dependency.md` | 117/153 | 5-minute onboarding with inline failure FAQ; experimental-flag dependency risk plan |

Everything else (`README{,_KO,_JA}.md`, `index.html` landing page, `CHANGELOG.md`, `CONTRIBUTING.md`, `.github/`, `privacy.html`, 4 PNGs) is distribution/GTM packaging.

---

## 1. Highlights — most distinctive design decisions

- **Zero-code harness philosophy**: the product is a markdown procedure + reference library; the runtime is Claude Code primitives (`TeamCreate`/`SendMessage`/`TaskCreate`/`Agent`). No hooks, no commands dir, no scripts (`docs/experimental-dependency.md` dependency graph; entire repo tree).
- **Self-description as "L3 Meta-Factory / Team-Architecture Factory"** with an explicit layer table distinguishing itself from Archon (runtime-config factory), meta-harness (Codex port), and ECC (cross-harness standardization) — deliberate category positioning (`README.md` "Category — Where Harness Sits").
- **Agent = WHO, Skill = HOW separation, enforced by file mandate**: every agent MUST be a file `.claude/agents/{name}.md` even when using builtin types; putting the role inline in an Agent-tool prompt is explicitly forbidden, with 3 stated reasons (`skills/harness/SKILL.md` Phase 3).
- **CLAUDE.md "pointer-only" policy**: register ONLY a trigger rule + change-history table in CLAUDE.md; agent lists, skill lists, and directory trees are banned from it as duplication (single source of truth = filesystem + orchestrator skill) (`skills/harness/SKILL.md` Phase 5-4; simplified in v1.2.0 per `CHANGELOG.md`).
- **Three execution modes with teams as opinionated default**: Agent Teams / Sub-agents / Hybrid, with a decision tree and the rule "subagents only when peer communication is provably unnecessary" (`skills/harness/SKILL.md` Phase 2-1; `skills/harness/references/agent-design-patterns.md` "모드 선택 의사결정 트리").
- **Six named team-architecture patterns, each rated for team-mode suitability** (Pipeline, Fan-out/Fan-in, Expert Pool, Producer-Reviewer, Supervisor, Hierarchical Delegation), plus 3 composite patterns (`skills/harness/references/agent-design-patterns.md`; `README.md` pattern table).
- **`_workspace/` file-based inter-agent bus**: artifacts named `{phase}_{agent}_{artifact}.{ext}`, preserved (never deleted) for post-hoc verification and audit trails; final outputs go elsewhere (`skills/harness/SKILL.md` Phase 5-1; `skills/harness/references/orchestrator-template.md` Template A Phase 5).
- **With-skill vs without-skill A/B evaluation as a first-class phase**: two subagents spawned in parallel per test prompt, graded by assertions with a strict JSON schema; claims +60% avg quality, 15/15 win rate from an author-measured n=15 A/B on the sister repo (`skills/harness/SKILL.md` Phase 6-3; `skills/harness/references/skill-testing-guide.md` §3; `README.md` "Built with Harness").
- **Trigger validation via near-miss queries**: 8–10 should-trigger + 8–10 should-NOT-trigger queries, where near-misses (keyword-overlapping but wrong-tool queries) are explicitly the valuable cases; obviously-irrelevant queries declared worthless (`skills/harness/SKILL.md` Phase 6-4; `skills/harness/references/skill-testing-guide.md` §7-1).
- **Follow-up-trigger requirement ("don't let the harness die")**: orchestrator descriptions MUST include follow-up keywords ("다시 실행", "수정", "보완", "이전 결과 개선") or the harness becomes dead code after first run — stated as a hard rule with rationale (`skills/harness/SKILL.md` Phase 5-5; `skills/harness/references/orchestrator-template.md` "description 작성 시 후속 작업 키워드").
- **Harness-as-evolving-system**: an entire phase dedicated to post-run feedback collection, a feedback-type → modification-target routing table, a 4-column change-history table in CLAUDE.md, and proactive evolution triggers (e.g., same feedback twice, repeated agent failure, observed user bypassing the orchestrator) (`skills/harness/SKILL.md` Phase 7-1…7-4).
- **QA as boundary-crossing verification, not existence checking**: bug taxonomy of 6 boundary-mismatch classes (API-response↔hook-type, path↔href, state-map↔update-code, endpoint↔hook 1:1, sync↔async shape) extracted from 7 real production bugs; core rule "read BOTH sides simultaneously" (`skills/harness/references/qa-agent-guide.md` §1–§3).
- **Experimental-flag dependency governance**: 3 contingency scenarios (GA promotion / Managed Agents / breaking change) each with detection trigger, T+24/48/72h time-boxed actions, artifacts, and a public 72h update SLA (`docs/experimental-dependency.md`).
- **The repo dogfoods its own pattern**: `_workspace/` holds real outputs of a 5-agent team (repo-auditor, content-creator, community-scout, launch-strategist, release-engineer) that audited and GTM-launched the repo itself, including a version-triple-mismatch fix audit (`_workspace/release/audit-2026-04-18.md`, `_workspace/release/post-m0-audit-2026-04-18.md`).

---

## 2. Feature catalog by subsystem

### 2.1 Meta-skill workflow (the "loop")
- Phase 0 current-state audit: read existing `.claude/agents/`, `.claude/skills/`, `CLAUDE.md`; branch into new-build / extend / operate-maintain; detect drift between files and CLAUDE.md records (`skills/harness/SKILL.md` Phase 0).
- Phase-selection matrix for incremental extension: per change type (add agent / add skill / change architecture), which of Phase 1–6 to run (`skills/harness/SKILL.md` Phase 0 table).
- Phase 1 domain analysis incl. user-proficiency detection from conversational cues, adjusting communication tone (no unexplained jargon for novices) (`skills/harness/SKILL.md` Phase 1 step 5).
- Phase 3-0 / 4-0 mandatory duplication review before creating any new agent or skill, with a 4-situation reuse matrix (fully-contained → reuse; partially-contained+generalizable → extend; intentional specialization → new) (`skills/harness/SKILL.md` Phase 3-0/4-0; `skills/harness/references/agent-design-patterns.md` "에이전트 재사용 설계").
- Builtin-type usage guidance: `general-purpose` (full tools), `Explore`/`Plan` (read-only) selection criteria table; custom types via `.claude/agents/{name}.md` invoked as `subagent_type` (`skills/harness/references/agent-design-patterns.md` "에이전트 타입 선택").
- Hard rule: all Agent calls must pass `model: "opus"` (quality pinned to reasoning ability) (`skills/harness/SKILL.md` Phase 3 "모델 설정").
- Final artifact checklist with 17 items incl. "no `.claude/commands/` generated" (`skills/harness/SKILL.md` "산출물 체크리스트").

### 2.2 Multi-agent orchestration
- Agent Teams as default mode: `TeamCreate` + peer `SendMessage` + shared task list `TaskCreate`/`TaskUpdate` for self-coordination; constraints documented (one active team per session, no nesting, fixed leader, higher token cost) (`skills/harness/references/agent-design-patterns.md` "에이전트 팀").
- Team re-construction across phases: save prior team's artifacts to `_workspace/` → `TeamDelete` → new `TeamCreate`, enabling per-phase specialist mixes despite the one-team limit (`skills/harness/SKILL.md` Phase 3 "팀 재구성"; `skills/harness/references/team-examples.md` Example 2).
- Hybrid mode: per-phase mode mixing with named recipes (parallel collection via subs → consensus integration via team; team drafts → single subagent verification), each Phase header must state its mode (`skills/harness/SKILL.md` Phase 5-0; `skills/harness/references/orchestrator-template.md` Template C).
- Mode transition rules: team→sub requires `TeamDelete` first; sub→team passes file artifacts as Read paths (`skills/harness/references/orchestrator-template.md` "하이브리드 전환 규칙").
- Four data-passing strategies table (message-based / task-based / file-based / return-value-based) with recommended combos per mode (`skills/harness/SKILL.md` Phase 5-1).
- Error-handling policy: 1 retry then proceed-with-gap-noted-in-report; conflicting data kept with both sources cited, never deleted; majority-failure → ask user (`skills/harness/SKILL.md` Phase 5-2; `skills/harness/references/orchestrator-template.md` error table).
- Team size guidelines: 2–3 members for 5–10 tasks up to 5–7 for 20+ tasks, with "3 focused members beat 5 distracted ones" (`skills/harness/SKILL.md` Phase 5-3).
- Agent definition file structure: mandatory sections (핵심 역할/작업 원칙/입출력 프로토콜/에러 핸들링/협업) + team-communication-protocol section for team mode (`skills/harness/references/agent-design-patterns.md` "에이전트 정의 구조").
- Agent separation criteria on 4 axes: specialty, parallelism, context load, reusability (`skills/harness/references/agent-design-patterns.md` "에이전트 분리 기준").
- Three skill↔agent binding mechanisms: Skill-tool invocation / inline inclusion (≤50 lines) / lazy reference load (`skills/harness/references/agent-design-patterns.md` "스킬 ↔ 에이전트 연결 방식").
- 5 fully worked team examples incl. complete agent-file texts (research fan-out/fan-in; SF-novel pipeline+fanout with cross-phase team re-construction; webtoon producer-reviewer in subagent mode; code-review team with peer challenge messages; supervisor-pattern migration with dynamic claim-based assignment) (`skills/harness/references/team-examples.md`).

### 2.3 Context management
- Three-tier progressive disclosure: metadata (~100 words, always loaded) → SKILL.md body (<500 lines, on trigger) → `references/` (unlimited, on demand; scripts run with zero loading) (`skills/harness/SKILL.md` Phase 4-4).
- Size-management rules: split to references/ near 500 lines with "when to read this file" pointers; ToC mandatory for reference files >300 lines; per-domain reference splits so only the relevant file loads (`skills/harness/SKILL.md` Phase 4-4; `skills/harness/references/skill-writing-guide.md` §5).
- "Context window is a public good" doctrine: delete anything Claude already knows; keep only what prevents mistakes; replace long explanations with one concrete example (`skills/harness/SKILL.md` Phase 4-3; `skills/harness/references/skill-writing-guide.md` §2).
- Why-first writing principle: explain reasons instead of ALWAYS/NEVER commands so LLMs generalize to edge cases (`skills/harness/references/skill-writing-guide.md` §2).
- Anti-overfitting fix rule: generalize feedback at principle level, not narrow example-specific patches (`skills/harness/SKILL.md` Phase 6-3 step 4; `skills/harness/references/skill-testing-guide.md` §6-2).
- Generalization stopping rule: stop at the *intended* responsibility boundary; keep deliberate domain specialization, remove only accidental coupling (`skills/harness/references/skill-writing-guide.md` §9 "어디까지 일반화할지").
- Explicit exclusion list for skills: no README/CHANGELOG/INSTALL docs, no meta info about skill creation, no user-facing manuals (`skills/harness/references/skill-writing-guide.md` §8).

### 2.4 Session persistence & re-entry
- Orchestrator Phase 0 context check: `_workspace/` absent → initial run; present + partial-modify request → partial re-run (re-invoke only affected agents); present + new input → new run with old `_workspace/` moved to `_workspace_{timestamp}/` (`skills/harness/SKILL.md` Phase 5-5; `skills/harness/references/orchestrator-template.md` Template A Phase 0).
- Agent definitions must include "behavior when prior artifacts exist" (read and improve vs. modify-only-requested-part) (`skills/harness/SKILL.md` Phase 5-5 item 3).
- CLAUDE.md pointer registration template: goal one-liner + trigger rule + change-history table; nothing else (`skills/harness/SKILL.md` Phase 5-4).
- CLAUDE.md change history as regression-prevention mechanism: every agent/skill add/modify/delete logged with date/change/target/reason (`skills/harness/SKILL.md` Phase 7-3).
- Operations/maintenance workflow (Phase 7-5): audit → incremental one-at-a-time changes with immediate sync → CLAUDE.md history update → re-validation scaled to change size (`skills/harness/SKILL.md` Phase 7-5).

### 2.5 Validation, evaluation & observability
- Six validation sub-phases: structural, per-mode, execution testing, trigger validation, dry-run (dead-link/fallback-path checks), test-scenario authoring (`skills/harness/SKILL.md` Phase 6-1…6-6).
- With-skill vs without-skill parallel A/B execution with per-iteration preserved directories (`skills/harness/references/skill-testing-guide.md` §3).
- Assertion-based grading with strict JSON schema (`expectations[].{text,passed,evidence}` + summary with pass_rate); field-name variants explicitly forbidden (`skills/harness/references/skill-writing-guide.md` §7; `skills/harness/references/skill-testing-guide.md` §4-4).
- Non-discriminating-assertion detection: assertions passing in both arms measure nothing — remove or harden (`skills/harness/references/skill-testing-guide.md` §4-3).
- Timing/token capture discipline: `total_tokens`/`duration_ms` must be saved immediately from subagent completion notifications — unrecoverable afterwards (`skills/harness/references/skill-writing-guide.md` §7 timing.json; `skills/harness/references/skill-testing-guide.md` §3-3).
- Three specialist eval agents: Grader (assertions + claim extraction + eval-quality feedback), Comparator (blind A/B anonymized comparison), Analyzer (non-discriminating assertions, high-variance evals, time/token trade-offs) (`skills/harness/references/skill-testing-guide.md` §5).
- Description auto-optimization protocol (optional): 20 queries, 60/40 train/test split, select best description on test set to avoid overfitting, max 5 iterations, run via `claude -p` only after skill stabilizes (`skills/harness/references/skill-testing-guide.md` §7-3).
- Workspace layout standard for evals: `iteration-N/eval-{descriptive-name}/{with_skill,without_skill}/{outputs,timing.json,grading.json}` + benchmark.json; descriptive (not numeric) eval names; never overwrite prior iterations (`skills/harness/references/skill-testing-guide.md` §8).
- Orchestrator must embed a `## 테스트 시나리오` section with ≥1 happy path + ≥1 error path (`skills/harness/SKILL.md` Phase 6-6).

### 2.6 QA subsystem (specialized)
- Boundary-mismatch bug taxonomy: 6 interface classes where each side is individually correct but the contract mismatches (`skills/harness/references/qa-agent-guide.md` §1-1).
- Why static review misses these: generic casting defeats TypeScript, `npm run build` passing ≠ runtime correctness, existence-check ≠ connection-check (`skills/harness/references/qa-agent-guide.md` §1-2).
- Four cross-verification procedures: API-response-shape↔hook-generic-type; file-path↔href/router.push mapping; state-transition-map↔all `status:` updates (incl. dead transitions); API-endpoint↔hook 1:1 mapping with intent judgment (`skills/harness/references/qa-agent-guide.md` §2).
- QA agent must be `general-purpose` not `Explore` (needs script execution); verify→report→fix-request protocol (`skills/harness/references/qa-agent-guide.md` §3-1).
- Weak-vs-strong checklist doctrine: "does the endpoint exist?" → "does its response shape match the consumer's type?" (`skills/harness/references/qa-agent-guide.md` §3-2).
- Incremental QA: run QA immediately after each module completes, not once at the end — early boundary mismatches propagate (`skills/harness/references/qa-agent-guide.md` §3-4).
- Ready-made integration-coherence checklist (API↔frontend, routing, state machine, data flow) + QA agent definition template (`skills/harness/references/qa-agent-guide.md` §4–§5).
- Evidence-based: all content derived from 7 real bugs with per-bug boundary/causes table (`skills/harness/references/qa-agent-guide.md` closing table).

### 2.7 Extensibility & packaging
- Plugin marketplace distribution: `marketplace.json` + `plugin.json` with 17 SEO keywords and bilingual description (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`).
- Alternative global-skill install path (copy `skills/harness` to `~/.claude/skills/`) (`README.md` Installation).
- Generated-output contract: `.claude/agents/`, `.claude/skills/`, CLAUDE.md pointer, `_workspace/` — the plugin's entire output surface (`README.md` "Output").
- Ecosystem interop narrative: absorb wshobson/agents catalog entries as parts; combine with Archon (architecture→runtime); Codex port pointer (`README.md` "Coexistence").

### 2.8 Skill-trigger engineering (its own subsystem here)
- "Pushy description" doctrine: description is the ONLY trigger mechanism; must compensate for Claude's conservative triggering by listing all capabilities + concrete trigger situations + boundary conditions, with good/bad examples (`skills/harness/SKILL.md` Phase 4-2; `skills/harness/references/skill-writing-guide.md` §1).
- Trigger-conflict check against existing skills' descriptions when adding a new one (`skills/harness/SKILL.md` Phase 6-4; `skills/harness/references/skill-testing-guide.md` §7-2).
- Multi-language trigger phrases baked into the meta-skill's own frontmatter: Korean, English, Japanese trigger sentences (`.claude-plugin/plugin.json` description; `skills/harness/SKILL.md` frontmatter).

### 2.9 Docs, community & dependency governance
- 5-minute strict time-budget quickstart with per-step expected output and 5 inline failure FAQs (version, locale, empty output, flag-not-set-in-shell, cost anxiety) (`docs/quickstart.md`).
- Experimental-flag (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`) dependency doc: primitive-level flag matrix, dependency graph, 3 scenarios with T+24/48/72h action tables, monitoring sources, enterprise FAQ incl. "design-time-only in regulated industries" pattern (`docs/experimental-dependency.md`).
- Quantified-evidence marketing with mandatory disclosure phrasing: "+60% avg quality (49.5→79.3), 15/15 win-rate, −32% variance (n=15, author-measured A/B, third-party replications pending)" and an FAQ defending the claim (`README.md`).
- Maintainer SLA table: PR 72h, issue triage 48h, P0/P1 bug 14d, security 7d/30d, biweekly releases; `sla-breach` label; `quickstart-gap` 48h (`CONTRIBUTING.md`; `docs/quickstart.md` footer).
- Issue-form triage (YAML forms: bug/feature/question + Discussions contact links + private security email) (`.github/ISSUE_TEMPLATE/`).
- Trilingual README (EN/KO/JA) + dark-themed i18n landing page (`README_KO.md`, `README_JA.md`, `index.html`).
- Semantic-versioned changelog documenting the design's own evolution: 6-phase v1.0.0 → Phase 0/7 + follow-up support v1.1.0 → hybrid mode + CLAUDE.md pointer simplification v1.2.0 → reuse reviews + version-sync fix v1.2.1 (`CHANGELOG.md`).
- Self-audit dogfooding artifacts: repo-readiness audit scoring 5.5/10 with prioritized recommendations, HN launch copy, awesome-list outreach map with star tiers and submission mechanics, KPI-timed launch plan, and a post-merge PASS/FAIL verification audit (`_workspace/01_auditor_repo_audit.md` … `_workspace/04_strategist_launch_plan.md`, `_workspace/release/`).

**Absent subsystems** (a finding in itself): no tool implementations, no permissions model, no hooks, no session storage beyond `_workspace/` files, no runtime UI (landing page only), no CI/tests (acknowledged as a weakness in its own audit: `_workspace/01_auditor_repo_audit.md` "Trust Signals 3/10 — no CI/CD, no tests").

---

## 3. Patterns worth copying

- **Pointer-only CLAUDE.md registration** (trigger rule + 4-column change-history table; everything else lives in the filesystem/orchestrator) — cheap session persistence without context bloat. Source: `skills/harness/SKILL.md` Phase 5-4.
- **`_workspace/` artifact bus** with `{phase}_{agent}_{artifact}` naming, timestamped archival on re-run, and never-delete-for-audit rule. Source: `skills/harness/SKILL.md` Phase 5-1; `skills/harness/references/orchestrator-template.md` Phase 0/5.
- **Phase-0 re-entry branching** (initial / partial re-run / new run) decided purely by `_workspace/` existence + request type. Source: `skills/harness/references/orchestrator-template.md` Template A Phase 0.
- **Duplication-review gate before creating any agent/skill** with the 4-situation reuse matrix — directly counters agent/skill accumulation drift in repeatedly-built harnesses. Source: `skills/harness/SKILL.md` Phase 3-0/4-0; `skills/harness/references/agent-design-patterns.md` "에이전트 재사용 설계".
- **Feedback-type → modification-target routing table** (output quality → skill; role → agent file; order → orchestrator; team shape → orchestrator+agent; missed trigger → description). Source: `skills/harness/SKILL.md` Phase 7-2.
- **Proactive evolution triggers** (same feedback ≥2×, repeated agent failure, user observed bypassing the orchestrator). Source: `skills/harness/SKILL.md` Phase 7-4.
- **Pushy-description + near-miss trigger eval** as a matched pair for skill-dispatch reliability. Source: `skills/harness/references/skill-writing-guide.md` §1; `skills/harness/references/skill-testing-guide.md` §7.
- **With/without-skill A/B harness** with `eval_metadata.json` / `grading.json` / `timing.json` schemas and immediately-captured token/duration telemetry. Source: `skills/harness/references/skill-testing-guide.md` §3–§4; `skills/harness/references/skill-writing-guide.md` §7.
- **QA "read both sides" cross-comparison checklists** per boundary type (producer column vs. consumer column) — portable to any multi-agent build verification. Source: `skills/harness/references/qa-agent-guide.md` §2–§4.
- **Incremental QA placement** (per-module completion, not end-of-build) with propagation rationale. Source: `skills/harness/references/qa-agent-guide.md` §3-4.
- **Three-tier progressive disclosure with size thresholds and ToC rules** — concrete numbers (100 words / 500 lines / ToC at 300 lines). Source: `skills/harness/SKILL.md` Phase 4-4.
- **Script-bundling decision signals** (same helper script in 3/3 test runs → bundle; repeated identical installs → declare dependency step). Source: `skills/harness/references/skill-writing-guide.md` §6.
- **One-retry-then-degrade error policy** with gap-disclosure in final report and keep-both-sources conflict handling. Source: `skills/harness/SKILL.md` Phase 5-2.
- **Cross-phase team re-construction protocol** (`TeamDelete` → `TeamCreate` with file handoff) to work around one-active-team limits. Source: `skills/harness/SKILL.md` Phase 3; `skills/harness/references/team-examples.md` Example 2.
- **Experimental-dependency scenario planning** with detection triggers, time-boxed T+24/48/72h commitments, and a public update SLA. Source: `docs/experimental-dependency.md`.
- **Quantified claims with mandatory disclosure phrasing** (effect size always paired with n, author-measured status, replication status). Source: `README.md` "Built with Harness" + FAQ Q1.
- **Time-budgeted quickstart with inline failure FAQs** at every step ("if not at Step 5 in 5 minutes, that's a bug in this document"). Source: `docs/quickstart.md`.
- **Dogfooded self-audit trail**: the harness's own `_workspace/` doubles as living example output and regression audit of the repo's releases. Source: `_workspace/release/post-m0-audit-2026-04-18.md`.
