# 115 — Harbor 自定义 agent 接口侦察 + wudao-as-agent 适配器设计（2026-09-25）

> 目标：把 wudao CLI 变成**任何外部 harness 都可驱动的可嵌入 agent**（wudao-as-agent），
> Terminal-Bench（harbor）复测只是第一个用途。本文基于本地源码
> `wudao-bench/harbor/`（harbor-framework 本体）逐文件取证，非文档转述。
> 交叉参考：取证报告 114（TB 2.1 长程失败模式，P3/P5c/P5d 与本设计直接相关）。

## 0. 一句话裁决

**推荐架构 A（installed-agent：wudao 以 npm tarball 装进 env 容器、headless one-shot 直跑，
照 `claude_code.py`/`qwen_code.py` 模板写一个 ~700 行 harbor 侧 Python 适配器）。
wudao 本体零改动即可跑通 v1；半天出 hello-world 绿，2-3 天硬化（ATIF 轨迹转换 +
错误分类 + 断连续传）。** 任务 premise 里"terminus-2 是容器形态"不成立——terminus-2 是
宿主进程 agent，tmux 在 env 容器里；真正的容器形态叫 installed agent，且 agent 不是
独立镜像，而是 setup 阶段装进任务 env 容器本身。

---

## 1. Harbor agent 接口契约（源码事实）

### 1.1 只有两种 agent 形态，没有"agent 容器镜像"

`docs/content/docs/agents/index.mdx` + `src/harbor/agents/` 源码确认：

| 形态 | 基类 | 进程位置 | 与 env 交互方式 | 代表 |
| --- | --- | --- | --- | --- |
| **External agent** | `BaseAgent`（`agents/base.py:29`） | **宿主**（harbor Python 进程内） | `environment.exec()` 逐条发命令 | **terminus-2**、oracle、nop |
| **Installed agent** | `BaseInstalledAgent`（`agents/installed/base.py:346`，继承 BaseAgent） | **env 容器内**（headless CLI 进程） | 自带工具面直接操作容器文件系统 | claude-code、codex、qwen-code、gemini-cli…（40+ 个） |

**没有第三种"独立 agent 容器"**：harbor 一个 trial 只有一个任务 env 容器
（可多 service），installed agent 就是 setup 阶段被装进这个容器里的 CLI。
ACP（`agents/installed/acp.py`）是 installed 的一种泛化——在容器里跑一个
Python runner，经 JSON-RPC/stdio 驱动任意 ACP agent 进程。

### 1.2 BaseAgent 契约（external 形态的最小面）

`agents/base.py`：

```python
class BaseAgent(ABC):
    capabilities: ClassVar[AgentCapabilities]      # atif/resume/skills/mcp_servers/...
    options_model: ClassVar[type[AgentOptions] | None]  # --ak 选项的 pydantic schema
    MODEL_CONNECTION: ClassVar[ModelConnectionSpec | None]

    @staticmethod
    @abstractmethod
    def name() -> str: ...
    @abstractmethod
    def version(self) -> str | None: ...
    @abstractmethod
    async def setup(self, environment: BaseEnvironment) -> None: ...
    @abstractmethod
    async def run(self, instruction: str, environment: BaseEnvironment,
                  context: AgentContext) -> None: ...
    # 可选：resume() / load() / handoff() / populate_context_post_run()
```

- `run()` 里必须边跑边填 `context`（`n_input_tokens`/`n_output_tokens`/`n_cache_tokens`/
  `cost_usd`/`metadata`），超时被杀时 `finally` 仍会执行（terminus_2.py:1748 的范式）。
- `AgentContext` 定义在 `models/agent/context.py`，纯 pydantic 计量袋。
- 选项声明用 `options_model`（AgentOptions 子类）；harbor 在排队前 preflight 校验，
  未知 `--ak` 直接报错（`base.py:parse_options`）。

### 1.3 BaseInstalledAgent 契约（installed 形态的最小面）

`agents/installed/base.py:346`，在 BaseAgent 之上加：

```python
class BaseInstalledAgent(BaseAgent, ABC):
    @abstractmethod
    async def install(self, environment: BaseEnvironment) -> None: ...   # setup() 自动调
    async def exec_as_root(self, environment, command, ...) -> ExecResult  # 系统包
    async def exec_as_agent(self, environment, command, ...) -> ExecResult # 以任务用户跑
    # 可选：remote_session_logs_dir + convert_trajectory()  → 活体轨迹同步
    # 可选：populate_context_post_run() → 事后解析 session 日志填 context
```

关键机制（全部源码取证）：

- **exec 语义**：`_exec`（base.py:950）拼 `set -o pipefail; <cmd>` 后走
  `environment.exec()` → docker 环境 = `docker compose exec <main-service>`
  （`environments/docker/docker.py:1311`），cwd 默认 task workdir。
  **非零退出码抛 `NonZeroAgentExitCodeError`**，并按 `ERROR_PATTERNS`
  （base.py:487，~40 条正则）分类成 `ApiRateLimitError`/`NetworkConnectionError`/
  `ApiOverloadedError` 等——harbor 的 job 级重试（`--max-retries --retry-include ...`）
  就吃这些异常类型。wudao 的报错文本要能被这些正则命中（"rate limit"/"connection
  refused" 类措辞天然命中）。
- **SYSTEM_PACKAGES**（base.py:363）：跨发行版包名映射（apt/dnf/yum/apk），
  `ensure_system_dependencies(environment, ("curl","nodejs",...))` 幂等安装；
  **Node 生态专用**：`agents/installed/node_install.py` 的
  `nvm_node_install_snippet()` 装 nvm+Node 22（要求 curl + glibc；Alpine/musl 不行）。
- **`/logs/agent` 直通宿主**：env 容器 `/logs/agent` bind-mount 到
  `trial_dir/agent/`（`models/trial/paths.py:EnvironmentPaths`）。CLI 的
  stdout `tee /logs/agent/xxx.txt`、session 文件拷进来，宿主直接可见。
- **活体轨迹同步**：`trial/sync_trajectory.py` 对声明了 `remote_session_logs_dir`
  的 installed agent，每 2s 经 SSH tar 拉取 `*.jsonl` 并调
  `convert_trajectory()` 刷新宿主侧 `trajectory.json`——trial 中途死掉也有轨迹。
- **超时**：trial 层 `asyncio.wait_for(run(...), timeout)`（`trial/trial.py:606`）。
  超时/取消会砍掉 exec 协程；session JSONL 是 append-only 所以部分轨迹存活。
  setup 默认 360s（`DEFAULT_SETUP_TIMEOUT_SEC`，可乘 multiplier）。
- **网络相位**：agent.run() 期间容器网络切到 agent-phase 策略
  （`trial/network_policy.py:resolve_agent_phase_policy`），
  `--allow-agent-host <host>` 可追加白名单。**closed-internet 任务的容器默认无
  egress——installed agent 调模型 API 必须显式放行模型域名**（§5）。

### 1.4 加载：`--agent` / `--ak`，不需要改 harbor 源码

`cli/jobs.py:593` 起 + `agents/factory.py`：

```bash
harbor run -d <dataset> \
  --agent wudao_adapter:WudaoAgent          # 任意 import path（module:Class）
  --model glm-code/glm-5.3                  # 传给 agent 构造器的 model_name
  --ak tarball_path=/pkg/wudao.tgz          # AgentOptions 声明的选项，可重复
  --ae WUDAO_API_KEY=$KEY                    # 注入 agent 进程的环境变量
  --allow-agent-host open.bigmodel.cn        # agent 相位放行模型网关
```

- `--agent` 接受三类值：注册名（`AgentName` 枚举）、**自定义 import path
  `module.path:ClassName`**（factory.py:223 显式支持）、ACP 简写 `acp:opencode@1.3.9`。
- import path 形态**完全不用动 harbor 源码**——只要模块在 harbor 进程的
  `sys.path` 上（pip 装的包、`PYTHONPATH`、或 cwd 相对路径如
  `examples.agents.marker_agent:MarkerAgent`，见 `examples/agents/marker_agent.py`）。
- 注册成内置名（`AgentName.WUDAO`）需要改 harbor 源（枚举 + factory map，
  CLAUDE.md "Adding a New Agent" 四步），适合后续上游 PR，不是复测前提。

### 1.5 terminus-2 实际怎么跑（纠正任务 premise）

`agents/terminus_2/terminus_2.py`（2101 行）+ `tmux_session.py`（876 行）：

- **LLM 循环在宿主**：LiteLLM/Tinker 后端直接从 harbor Python 进程调用；
  `reasoning_effort`/`max_thinking_tokens`/前缀 session-id 亲和都是宿主侧参数。
- **tmux 会话在 env 容器里**：`setup()` 调 `TmuxSession.start()` →
  `environment.exec("tmux new-session -x 160 -y 40 -d -s terminus-2 'bash --login' \;
  pipe-pane 'cat > /logs/agent/terminus_2.pane'")`；容器缺 tmux/asciinema 时
  自动装（apt→源码编译回退，全程有 240s 预算上限）。
- **发命令 = 发键**：宿主经 `environment.exec("tmux send-keys -t <sess> -- <keys>")`
  把命令"打"进容器内的交互 shell；>16KB 的载荷走 base64 落盘 +
  `tmux load-buffer/paste-buffer` 回退（tmux 命令长度硬限）。
- **收输出 = 刷屏快照**：`tmux capture-pane -p -S -` 抓全量 pane 文本，
  `get_incremental_output()` 与上次快照 diff 出"新输出"，超 10KB 截首尾。
- **阻塞语义**：命令后缀 `; tmux wait -S done` + 宿主侧
  `timeout Ns tmux wait done`（默认 180s）。
- **录屏**：容器内 asciinema rec 包在 tmux 里，结束后下载回宿主合并时间戳标记。

> 这就是取证报告 114 里 P3（长输出滚屏）/P5c（终端当内存）/P5d（sed-perl 编辑摩擦）
> 的结构性根源：terminus-2 对文件系统的唯一写入通道是"往终端里敲字符"。
> wudao-as-agent 要摆脱的正是这个通道。

---

## 2. 三候选架构对比

### 架构 A：installed-agent（wudao 装进 env 容器，headless 直跑）——推荐

照 `claude_code.py`（1975 行，最成熟模板）+ `qwen_code.py`（632 行，Node CLI 最小模板）：

- **install()**：`ensure_system_dependencies(("curl","nodejs","npm"))`（或
  nvm snippet），然后 `npm install -g /installed-agent/wudao-harness-<v>.tgz`
  ——tarball 由适配器经 `environment.upload_file()` 推进容器
  （**零外部网络依赖**，不依赖 GitHub/npm egress；wudao 未发 npm，
  404 已验证 `registry.npmjs.org/wudao-harness`）。
- **run()**：一次 `exec_as_agent`：
  ```bash
  WUDAO_PROVIDER=glm-code WUDAO_MODEL=glm-5.3 \
  wudao "$instruction" --auto --trust-workspace --reasoning-effort high \
    2>&1 | tee /logs/agent/wudao.txt
  ```
  注意 wudao 的 one-shot 是**位置参数 prompt**（`wudao "<prompt>"`，无 `-p`
  旗标——index.ts:889 用法原文；args.ts:122 "first prompt word ends the flag
  window"）。instruction 经环境变量中转再展开（claude_code.py:1943 的 uuid
  变量技巧，避开 argv 长度/引号转义问题）。`--auto`=全自动放行
  （permission-modes.ts:126）、`--trust-workspace`=CI 信任门、位置参数=one-shot
  ——三个机制 wudao 已全部具备（`packages/cli/src/args.ts` 取证）。
- **收尾**：`finally` 里 `cp -r <ws>/.wudao/sessions /logs/agent/wudao-sessions/`
  （qwen 范式）；`populate_context_post_run()` 在宿主解析 session JSONL →
  ATIF `trajectory.json` + context 计量。

**工具面映射（问题 3 的答案）**：wudao 的 shell/edit/read-file/write-file/grep/glob/
python-kernel（`packages/core/src/tools/`）全部操作"本机"文件系统——而 wudao 进程
就在 env 容器里，"本机"= 任务文件系统。**edit 工具原样工作，不需要 tmux、不需要
docker exec、不需要任何工具改造**。114 报告的 P5d（sed/perl 连败）被结构性消解；
P3/P5c（刷屏/终端当内存）同步消解——工具结果是结构化回传进上下文，不是 pane 快照。
这是 A 对 B 的决定性优势。

| 维度 | 评估 |
| --- | --- |
| wudao 改动 | **零**（v1 全部用现有旗标/env） |
| M24 影响 | **零**（wudao 内核/缓存线不动） |
| harbor 改动 | 零（import-path 加载） |
| 新增代码 | ~700 行 Python 适配器（单文件）+ 打包脚本 |
| 模型线 | 容器内直连 open.bigmodel.cn，需 agent-phase 放行（§5） |
| 安装开销 | tarball 上传+npm i ≈ 5-15s；Node 缺失时 +60-120s（nvm） |
| 风险 | 超时语义=砍 exec 协程（session JSONL append-only，部分轨迹存活）；ATIF 转换器要与 wudao session 格式对齐 |

### 架构 B：external（宿主进程直跑 wudao CLI，docker exec 驱动 env 容器）

terminus-2 同位形态：适配器在宿主 spawn `wudao "<prompt>"`（one-shot），但 wudao 的工具面全部假定
本地文件系统——工具必须改造成"远端后端"：

- **b1（shell 工具包 docker exec）**：wudao 增加执行后端抽象——shell 工具前缀
  `docker exec <ctr>`、read/edit/write 经 `docker exec cat` + heredoc 回写或
  `docker cp` 双向搬运。这是对 `packages/core/src/tools/` 的侵入式改造：
  工作区边界检查、权限管线、snapshot/回滚、python-kernel（长驻进程！）、
  LSP 全部假设本地 fs。**周级以上**，且引入语义裂缝（路径两边各一套、
  编辑原子性跨进程边界、每条工具调用付一次容器 exec 进程税）。
- **b2（wudao TUI 跑在容器内 tmux 里，宿主敲键）**：等价于把 terminus-2 的
  屏幕抓取原样继承——P3/P5c/P5d 全部复现，还要让 wudao 的交互式 TUI 在
  无 tty 的 tmux 里存活。否决。
- B 的真实优点只有一个：**模型 API 从宿主发出，closed-internet 任务不需要
  容器 egress**（terminus-2 正因此能在断网任务上跑）。但 harbor 已有
  agent-phase 网络豁免机制（`--allow-agent-host`），这个优点可被 A 吸收。

### 架构 C：ACP（wudao 实现 Agent Client Protocol server）

harbor 的 `AcpAgent`（1721 行）支持 `--agent acp:<registry>@<ver>` 或本地 source：
它在容器里装一个 Python runner，经 JSON-RPC/stdio 驱动 agent 进程
（initialize/session/new/session/prompt/permission 请求/工具事件流）。

- 优点：接口标准化（Zed 等编辑器即插即用）、事件流双向（进度/权限回合）、
  harbor 侧零定制（generic runner 通吃）。
- 缺点：wudao 要实现完整 ACP server 面（会话生命周期、流式事件、权限请求
  语义），**比 one-shot 模式大一个量级**；headless 基准场景里权限请求回合
  反而新增失败模式（必须自动批/拒）；调试多一层 runner。
- 定位：**v2+ 演进项**（若将来要进编辑器生态再做），不是基准用途的最短路径。

### 对比总表

| | A installed | B external(b1) | B external(b2) | C ACP |
| --- | --- | --- | --- | --- |
| wudao 改动 | 零 | 大（工具后端抽象，周级） | 小（TUI 无 tty 适配） | 大（协议实现） |
| harbor 改动 | 零（import path） | 零 | 零 | 零（registry/本地 source） |
| 工具语义 | **原生**（edit/读写在容器 fs） | 改造后可用 | 屏幕抓取（P3/P5c/P5d 复现） | 原生（agent 在容器内） |
| 模型 egress | 需 agent-phase 放行 | 宿主直发，无需放行 | 需放行 | 需放行 |
| 适配器规模 | ~700 行 | ~400 行 + wudao 周级改造 | ~600 行 | wudao 侧协议栈 |
| 断连/超时存活 | session JSONL 落盘 + sync | 宿主进程，最好 | 同 terminus-2 | events 文件落盘 |
| 复用性（任何外部 harness） | 高（npm 包即插） | 低（绑定 docker exec） | 低 | **最高**（标准协议） |

**结论：A。** C 留作将来通用性升级；B 否决。

---

## 4. 推荐架构 A 的实现分解

### 4.1 harbor 侧适配器（新增，不在 harbor 仓里——放 wudao-bench 或独立 pip 包）

单文件 `wudao_agent.py`（+ 测试），~700 行：

| 组件 | 内容 | 参考模板 |
| --- | --- | --- |
| `WudaoOptions(InstalledAgentOptions)` | `tarball_path`（本地 tgz 路径）/`node_major`/`reasoning_effort`/`extra_args`；Env 回退 `WUDAO_API_KEY` | qwen_code.py:34 |
| `capabilities` | `AgentCapabilities(atif=True, resume=False, skills=False, mcp_servers=False)`（v1 关闭 resume/skills） | — |
| `MODEL_CONNECTION` | `ModelConnectionSpec(api_key_envs=("WUDAO_API_KEY","ANTHROPIC_AUTH_TOKEN"), base_url_envs=("WUDAO_BASE_URL",), passthrough=True)` | model_connection.py:154 |
| `install()` | ensure curl/nodejs/npm（或 nvm snippet）→ `upload_file(tarball)` → `npm install -g /installed-agent/wudao.tgz && wudao --version` | qwen_code.py:67 |
| `run()` | uuid 环境变量中转 instruction → `exec_as_agent("wudao \"$instr\" --auto --trust-workspace … \| tee /logs/agent/wudao.txt")`（位置参数 one-shot，无 `-p`）；`finally` 拷 `<ws>/.wudao/sessions` → `/logs/agent/wudao-sessions/` | claude_code.py:1940 |
| `populate_context_post_run()` | 解析 sessions JSONL → ATIF Trajectory（Step/Observation/ToolCall/Metrics）→ 写 `trajectory.json` + 填 context 计量 | qwen_code.py:513 |
| `remote_session_logs_dir` + `convert_trajectory()` | v1.5：挂活体同步（每 2s 刷宿主轨迹） | sync_trajectory.py |

ATIF 转换的映射要点（wudao session 格式 → `models/trajectories/`）：
`<sessionId>.jsonl` 主链 → steps；`side-<id>.jsonl` → `subagent_trajectories`
（天然对位，wudao sidechain 语义 = ATIF 子轨迹）；每条 assistant 消息带
usage 则填 Metrics；tool 调用/结果对位 ToolCall/ObservationResult
（qwen_code.py:122 的转换器可整段借形）。

### 4.2 wudao 侧（v1 零改动；v1.5 三个小增益，均为独立小弧）

1. `WUDAO_SESSIONS_DIR` 环境覆写（现钉死 `<cwd>/.wudao/sessions`，
   agent-driver.ts:412）→ 可直指 `/logs/agent/wudao-sessions`，免拷贝、
   活体同步免费获得。
2. one-shot 退出码纪律：致命错误非零退出 + stderr 一行摘要（供
   ERROR_PATTERNS 分类重试）；正常完成恒 0。
3. （可选）`--output-format stream-json`：事件流式 stdout，供将来的
   活体进度渲染；session JSONL 已够 ATIF 用，非必需。

### 4.3 打包与运行时线

- `pnpm build && pnpm --filter wudao-harness pack` → `wudao-harness-0.4.x.tgz`
  （脚本进 `scripts/`，与发版 ritual 衔接；tarball 家放 wudao-pack 惯例目录）。
- Node 运行时：优先 `ensure_system_dependencies(("nodejs","npm"))` 复用镜像自带
  Node（TB 2.1 大部分镜像有）；缺失走 nvm snippet（glibc 镜像成立，Alpine 需单测）。
- env 注入：`--ae WUDAO_API_KEY=... --ae ANTHROPIC_AUTH_TOKEN=...`
  （glm-code 双发 Bearer，providers/config.ts:284 取证）；
  `--allow-agent-host open.bigmodel.cn`。

### 4.4 验收（确定性）

1. `harbor trials start -p examples/tasks/hello-world --agent wudao_agent:WudaoAgent --model glm-code/glm-5.3 ...` → reward=1。
2. trial_dir/agent/ 里存在 `wudao.txt`（全程输出）、`wudao-sessions/*.jsonl`、
   `trajectory.json`（ATIF，能被 `harbor traces` 渲染）。
3. 断网任务（network=none 基线）+ `--allow-agent-host open.bigmodel.cn` 仍能跑完
   ——证明模型相位豁免生效。
4. 超时收割测试：给 60s 超时跑长任务 → trial 标 AgentTimeoutError 且
   trajectory.json 仍有部分步骤（append-only 存活性）。

---

## 5. 模型线确认（问题 4）

**确认成立，shim 不需要**：wudao 的 glm-code provider 是纯 HTTPS Anthropic-wire
网关（`https://open.bigmodel.cn/api/anthropic`，Bearer = `ANTHROPIC_AUTH_TOKEN`，
`--provider glm-code`/`WUDAO_PROVIDER` 选择，providers/config.ts:284-302）。
无论架构 A（容器内）还是 B（宿主）都是普通出站 HTTPS，无本地代理依赖。

唯一注意点（架构 A）：**agent 相位网络策略**。任务可声明 closed-internet，
容器默认无 egress；模型调用发生在 run() 相位内，需要
`--allow-agent-host open.bigmodel.cn`（或任务级 `[agent] phases.agent.hosts`）
放行。这是复测命令行的固定旗标，不是代码改动。（对照组：terminus-2 的模型
调用在宿主，无此约束——A 用 agent-phase 豁免等价获得。）

## 6. 工作量估算

| 阶段 | 内容 | 量级 |
| --- | --- | --- |
| v1 | 适配器单文件（options/install/run/收尾拷贝）+ pack 脚本 + hello-world 验收 | **半天～1 天** |
| v1.5 | ATIF 转换器（session JSONL→Trajectory，含 sidechain）+ 计量回填 + 退出码纪律 | +1 天 |
| v2 | 活体轨迹同步（remote_session_logs_dir）、resume（wudao `--resume` ↔ harbor resume）、skills/MCP 注册、断网/超时矩阵测试 | +1 天 |
| （另行立项） | ACP server 实现（编辑器生态通用性） | 周级，独立弧 |

**一句话：半天级出 v1，2-3 天到硬化 v2；wudao 本体零改动（v1.5 起三个可选小增益）。**

## 7. 风险与开放问题

1. **Alpine/musl 镜像**：nvm 官方 Node 二进制不跑 musl；TB 2.1 少数任务用
   Alpine 基镜像——需探测 `apk add nodejs npm` 回退路径（SYSTEM_PACKAGES
   已有 nodejs/npm 条目，够用）。
2. **session 格式漂移**：ATIF 转换器绑定 wudao session entry 的形状
   （format-version 已有版本字段，转换器要 fail-open：认不出的 entry 跳过
   而不是丢弃整条轨迹——qwen 转换器的容错范式）。
3. **`--auto` 权限语义**：全自动放行在基准容器内是期望行为（等价
   claude-code 的 `IS_SANDBOX=1` + bypassPermissions），但要确认 wudao 的
   bypass 免疫硬检查（`.git` 保护等）在容器 cwd 下不会误伤任务操作
   （TB 任务常要改 git 仓库内容——适配器实测时验证，必要时加旗标）。
4. **每 trial 安装开销**：多 trial 并发时 tarball 上传+npm i 各 ~10s，
   相对 TB 任务时长可忽略；Node 全装（nvm）+~2min，计入 360s setup 预算内。
5. **上游化**：复测稳定后把适配器 PR 进 harbor（AgentName.WUDAO + factory
   注册 + docs），获得 `--agent wudao` 短名与官方维护的 ERROR_PATTERNS 覆盖。

---

### 附：关键源码坐标（取证锚点）

| 事实 | 文件:行 |
| --- | --- |
| BaseAgent 契约 | harbor `src/harbor/agents/base.py:29-418` |
| BaseInstalledAgent（install/exec_as_*/SYSTEM_PACKAGES/ERROR_PATTERNS） | `src/harbor/agents/installed/base.py:346,487,950,1010,1067` |
| import-path 加载（不改源码接入） | `src/harbor/agents/factory.py:223-257`；`examples/agents/marker_agent.py` |
| --agent/--ak/--ae/--allow-agent-host | `src/harbor/cli/jobs.py:593-724` |
| terminus-2 宿主循环 + 容器内 tmux | `src/harbor/agents/terminus_2/terminus_2.py:494-513,1693`；`tmux_session.py:392-496,779` |
| claude-code 模板（stdin 中转/stream-json/tee） | `src/harbor/agents/installed/claude_code.py:1940-1962` |
| qwen-code 模板（nvm 安装/JSONL 回拷/ATIF） | `src/harbor/agents/installed/qwen_code.py:67-78,581-632` |
| /logs mount 直通 | `src/harbor/models/trial/paths.py`（EnvironmentPaths/TrialPaths） |
| 超时/网络相位/活体同步 | `src/harbor/trial/trial.py:538-617`；`trial/network_policy.py:105`；`trial/sync_trajectory.py` |
| ACP 泛化接入 | `src/harbor/agents/installed/acp.py:1692-1721` |
| wudao 旗标（-p/--auto/--trust-workspace/--no-tui） | wudao `packages/cli/src/args.ts:199-205,395-440` |
| wudao glm-code（Anthropic-wire 直连） | `packages/providers/src/config.ts:284-302` |
| wudao session 落盘（<ws>/.wudao/sessions/*.jsonl + side-*.jsonl） | `packages/cli/src/driver/agent-driver.ts:412`；`packages/core/src/session/store.ts:173` |
| wudao 未发 npm（tarball 安装线） | `registry.npmjs.org/wudao-harness` 404（2026-09-25 实测） |
