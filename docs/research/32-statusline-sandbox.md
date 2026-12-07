# CC《statusline》《sandboxing》差分 — M66 补件 + M68 sandbox-v2(只取高价值)

> Date:2026-08-18。来源:code.claude.com/docs 两页(自主拉取)。

## A. 脚本化状态栏(statusline.md)→ 并入 M66

| # | 语义 | 裁决 |
| --- | --- | --- |
| 1 | settings `statusLine.command`:stdin 喂 JSON 会话数据,stdout 首行(或多行)成为状态栏;`/statusline` 交互式生成 | ✅ 现成扩展缝;我们 statusline --json(M53)已有数据面,加脚本执行即可 |
| 2 | JSON 输入字段全集(model/context/cost/duration/git/session…)+ 更新触发时机 + 缓存贵操作的官方建议(节流) | ✅ 契约照抄字段名对齐 |
| 3 | 子代理状态线(subagent 各自的行) | 缓议(fleet 期) |
| 4 | ANSI 色彩支持 + 多行 | ✅ 顺带 |

## B. sandbox-v2(sandboxing.md)→ **M68**

**动机**:我们 M21 = Docker `--network none`(重依赖、无文件系粒度);CC = OS 原生执法(macOS **Seatbelt**/Linux **bubblewrap**),零容器,可写区+保护路径+网络代理三层。

| # | 语义 | wudao 落点 |
| --- | --- | --- |
| 1 | **OS 级执法**:macOS Seatbelt(内置零装)/Linux bubblewrap;`/sandbox` 面板(模式/依赖检查) | run_command 新执行后端,`--sandbox=seatbelt\|docker\|off` |
| 2 | **文件系隔离**:cwd+子目录+$TMPDIR 可写;全机可读(除拒绝表);shell-rc/系统二进制禁写;**git worktree 共享 .git 可写但 hooks/config 禁** | 同款 profile |
| 3 | **可写区内保护路径**(执法侧,与权限侧 protected-paths 互补):settings/skills/agents/hooks 目录、.mcp.json、workflows/scheduled_tasks、shell rc + .gitconfig + .vscode/.idea + .git hooks+config、裸仓标记文件(顶层 HEAD/objects/refs——Linux 下运行中出现即删!)、~/.wudao 全域;**symlink 出现在保护路径→跟随拒写**;allowWrite 不能豁免(只有 filesystem.disabled 全关) | 同款四组清单换成 .wudao 系 |
| 4 | **网络隔离=外置代理**:域名白名单按需批准(会话内记住);`strictAllowlist`(拒而不问);TLS 终结可选;**IPv6 方括号记法+歧义保守解析**(deny 取全部读法/allow 不放宽);覆盖一切子进程 | Node 侧本地代理进程,域白名单联动 M59 web.allowDomains |
| 5 | **模式**:sandbox 自动放行(OS 执法替代逐条审批)/常规权限/未沙箱重试逃生门(`allowUnsandboxedCommands`) | 三模式同款 |
| 6 | **凭据防护**:sandbox.credentials 阻读+摘除秘密 env;mask 环境变量;凭据文件遮蔽 | ✅ 子集(env 摘除已有 M12,补阻读) |
| 7 | macOS 代理/osaccessd 细节、AWS 重签 | ❌/缓议(Anthropic 云特有/低频) |

**安全边界注记**(写进 spec):Seatbelt profile 生成必须 fail-closed(profile 编译失败→回退到常规权限而非裸跑);保护路径清单与权限侧 protected-paths 单一来源(两处清单漂移=洞)。

## 排期落位
- **M66 追加**:statusLine 脚本缝(A#1/2/4)。
- **M68 = sandbox-v2**(B#1-#6):run_command OS 执法后端 + 保护路径执法层 + 本地网络代理;依赖 M65(run_command 2.0)先行。
