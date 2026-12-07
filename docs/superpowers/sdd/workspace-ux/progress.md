Task A1: complete (commits 8a3a782..c5c8b77, review clean)
Task A1: minor (deferred→A2): test ""/array picker branches untested; dialog command string not pinned
Task A2: complete (commits c5c8b77..776e9c6, review clean; 1 INFO microtask-timer note, no action)
--- Batch A closed: merging to main ---
Task B1: complete (commits 3301b3c + 0e5ba19 on feat/workspace-ux; all suites green — cli 1949 / server 35 / web 515 / evals 86 / core 745 / providers 246 / slack 68)
Task B1: notes for B2/B3 — agentRootStatus().agentRoot reads live o.workspaceRoot (B2's agentWorkspaceRoot should become its home); client.switchWorkspace kept in protocol for B2/B3; r2-I4 confirm gate retired with its pins rewritten to the busy-safe panel-root contract; recordRecentWorkspace (settings-ops export) is the shared recents write
Task B1: implemented (commits 776e9c6..528bc29) — review in flight
Task B1: complete (commits 776e9c6..528bc29, review clean)
Task B1: minor (deferred): PROTOCOL settingsSet row 3-of-7 keys; panelRootSet gate-error row; panelRoot normalize at B2 card
Task B2: complete (commit ed924c2 on feat/workspace-ux; all suites green — cli 1955 (+6) / core 745 / server 36 (+1) / web 515 / evals 86 / slack 68; build+check clean) — B1's three deferred minors folded in (settingsSet 7-key row, panelRootSet gate-error row, realpath-normalized aligned)
Task B2: notes for B3/B4 — agentRootBox is the shared seam (buildToolSet + driver + index.ts hookWorkspaceRoot are one box; core read-file/run-script read options at exec time to make the getter real); TUI/REPL/one-shot paths unwired (no op surface there); prober stays boot-rooted (cosmetic rel-path only); web protocol client method is B3's; notice shape "agent 工作目录已切换 → <basename> (<abs path>)"
Task B2: review round 1 complete (MAJOR transcript_path boot-anchor via hookCommonFields/hookTranscriptRoot + MINOR no-op vs pending with realpath norm + INFO test nit; agent-root-switch 10 scenarios, cli full 1959 green)
Task B2: complete (commits 528bc29..f3aa20d, fix round 1 ALL ADDRESSED)
Task B3: implemented (commits f3aa20d..aaf73d3) — review dispatched (was missed during cross-tree incident)
Task B3: review complete (APPROVED — 内联审查：原审查代理死于 429 限流，控制器通读 review-B3.diff.txt 对照 brief)。六项行为全数落位并有测试钉死：armed 双 basename 文案/切换恒可点(busy 是 op 的事)/idle applied 消卡+driver notice 恰一次/busy queued 藏钮+settle 竞态两跳(先 not-aligned 保持卡,seam poke 的下一帧对齐才消)/保持现状 web notice 零 op/失败保持可答+错误通知。switchWorkspace 全链下线(类型+方法 @deprecated 注记,零调用点,每个测试断言无该 op)。一处 letter 偏差已认可:卡片挂 composer 区但刻意在 ask/resume/clear 挂载条件**之外**——槽内挂载会让 ask 接管时静默丢掉未决的根决定。advisory 1 条:alertdialog 无焦点管理(全 approval 卡通病,非本任务引入)。
Task B4: complete (uncommitted → this commit; evals 86/86 controller-verified in 91.5s, 50 suites incl. det-51-m81-dual-root)。实现代理死于 429 后由控制器通读产物代写报告+验证：det-51 覆盖计划全部五点+panel.busy/status/cwd 三个加验场景；makeSwitchableDriver 镜像生产接线（单一 agentRootBox 喂 buildToolSet+driver）。注意：本批与 40fff2e 已合并的 B1-B3 同分支续作，合并时 deterministic.ts/suites.test.ts 与 fleet 的 det-50 登记冲突需解到 51。
Task C1: complete (commit 0e586dc) — 顶栏双击最大化：tauriToggleMaximize 无 label（多窗安全）+ mousedown detail===2 分派（不用 dblclick 事件：首击拖拽会话可能吞事件，Tauri core.js zoom 同款）+ capability 补全。红→绿验证；web 523/523。设计偏差（onDoubleClick→mousedown detail）已在 task-C1-report.md 论证。已知边界：非 mac 平台若内建 drag-region 脚本生效会双重翻转，目标平台 macOS Overlay 已实证不触发。
