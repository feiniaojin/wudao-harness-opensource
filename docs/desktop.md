# wudao-harness-desktop（M43-C）

> Tauri v2 桌面壳 + sidecar。`apps/desktop` 是工作区成员，但**不在任何根脚本的过滤范围里**（根
> `pnpm build` / `pnpm test` 均为显式过滤 `./packages/*` 或具名 `@wudao-org/*` 包）——它的生命周期只通过
> 根 `desktop:*` 脚本运行，Rust 编译永不拖累现有构建链。

## 形态

```
┌──────────────────────────── wudao-harness-desktop.app ─────────────────────┐
│  wudao-harness-desktop (Tauri 壳, Rust)                                    │
│    1. 解析 workspace 目录（默认 ~/.wudao-desktop/workspace，可用             │
│       WUDAO_DESKTOP_WORKSPACE 覆盖），.env / .wudao 会话都在这里            │
│    2. 拉起 sidecar（随机端口 + 32B token），读 stdout 直到协议行             │
│       `open: http://127.0.0.1:<port>/#<token>`（30s 握手上限；早退则把      │
│       stderr 尾巴报进窗口）                                                │
│    3. 1000×700 深色窗口导航到该 URL —— 复用 M43-A/B 的全部栈：web UI、       │
│       fragment 首帧鉴权、Host 白名单，一行未改                              │
│    4. 关窗/退出时终结 sidecar：SIGTERM → 3s 宽限 → SIGKILL 兜底 → 收尸       │
│  wudao-server (external binary)                                            │
│    = node 运行时（bundled-runtime 模式，universal lipo 合一）或单文件 SEA   │
│  Resources/sidecar-resources/（仅 bundled-runtime 模式非空）               │
│    = wudao-server.cjs（esbuild 单文件服务端 bundle）+ web/（web 构建产物）   │
└───────────────────────────────────────────────────────────────────────────┘
```

sidecar 就是 `wudao ui` 的独立打包形态：`src/sea-entry.cjs` 引入**已构建的**
`packages/cli/dist`（driver / tools / permissions / sessions / @wudao-org/server 全链），
只做两件桌面专属的事——把内嵌/资源目录里的 web 构建交给 server
（`WUDAO_UI_STATIC_DIR`，见 `packages/cli/src/ui.ts` 的 probe 覆盖缝），并把 argv
改写成 `wudao ui --no-open`（URL 打到 stdout 给壳解析）。协议行是**既有**的
announce 输出，没有为桌面新发明任何服务端接口。

## 构建与安装（macOS）

```sh
pnpm desktop:build      # = packages/web 构建链 → 服务端 bundle（esbuild）
                        #   → sidecar（见下 §SEA）→ tauri build
                        # darwin 默认产出 universal .dmg（aarch64 + x86_64）
pnpm desktop:sea        # 只做前两步（调试用）
pnpm desktop:smoke      # 无壳冒烟：直接拉起 sidecar，验证协议行 + web 静态服务
                        #   + SIGTERM 干净退出（dummy key，不触网）
pnpm desktop:dev        # host-arch sidecar + tauri dev
```

产物：`apps/desktop/src-tauri/target/universal-apple-darwin/release/bundle/dmg/
wudao-harness-desktop_0.3.42_universal.dmg`（产物名带 `apps/desktop` 的当前版本号，随每次 `pnpm desktop:build` 更新）。安装 = 拖入 Applications。
应用与安装包名为 wudao-harness-desktop；数据目录仍为
`~/.wudao-desktop`（沿用早期版本的目录名，老工作区不迁移不丢失）。

首次运行前，把模型配置放进 workspace（服务器与 CLI 同一套 `.env` 约定，
从 workspace 目录向上找）：

```sh
mkdir -p ~/.wudao-desktop/workspace
cp <你的项目>/.env ~/.wudao-desktop/workspace/   # WUDAO_API_KEY / WUDAO_BASE_URL / WUDAO_MODEL…
```

不放假 key：没有 key 时 sidecar 按 CLI 既有行为打印指引后退出，壳把这段
stderr 显示在窗口里。

## §SEA —— sidecar 打包策略（显式决策，非静默切换）

规格口径是"node SEA（优先 `node --compile`）"。实测结论（2026-08-17，本机
macOS 12 x86_64 / Node 24.7.0）：

| 路径 | 结果 |
| --- | --- |
| `node --compile` | **不存在**——Node 24.7.0 无此 flag（bad option） |
| 经典 SEA：`--experimental-sea-config` + postject 1.0.0-alpha.6（npm latest） | **SIGSEGV**。hello-world 级 CJS 入口、官方 Node 22.21.1 与 24.7.0 二进制、去签名/重签名/`--macho-segment-name` 全组合，均崩在 `node::sea::FindSingleExecutableResource` → `BlobDeserializer::ReadArithmetic`（NULL 解引用，崩溃报告在案）。相关上游 issue：nodejs/postject#76、#97 |

因此 `scripts/build-sea.mjs` 在每次构建时**现场探测**并按序选择：

1. **`node --compile`**（flag 可用即用；Node ≥ 25 落地后自动切换）；
2. **经典 SEA**（postject 注入）——但必须先通过 hello-world 健康探针
   （真的构建、真的执行、真的校验输出），而不是"flag 存在"就算数；
3. **bundled-runtime（当前实际生效的回退，即规格预留的回退路径）**：
   external binary = 官方 node 运行时，`wudao-server.cjs`（esbuild 单文件、
   含全部依赖、除 TUI 外零外部依赖）与 `web/` 构建作为 Tauri resources 随包分发，
   壳探测到 resource 里的 `wudao-server.cjs` 即以
   `node wudao-server.cjs` 方式拉起并设 `WUDAO_UI_STATIC_DIR`。

bundled-runtime 的取舍（明说）：

- 体积几乎不变（node 二进制 ~114MB/架构 本来就是体积大头，SEA 只是把它和
  2.6MB bundle "焊"在一起；universal dmg 实测 77.5MB——node 压缩率高）；
- 少了单文件的整洁，多了两个资源文件；换来的是**可执行、可调试**
  （bundle 就是普通 JS，能直接 `node wudao-server.cjs` 排障——`desktop:smoke`
  依赖这一点）；
- 探针是运行时决策：换一台 SEA 健康的机器/CI runner，同一脚本自动回到
  SEA 单文件形态，`sidecar-resources/` 会被清空（壳按文件存在性探测模式，
  无需配置同步）。

TUI 模块（ink/react）在服务端 bundle 里被 stub 掉：`wudao ui` 路径永不渲染
TUI，而 ink 的 reconciler 顶层 `await import()` 在 CJS 输出（SEA 主入口必须是
CJS）无法表达。stub 是模块级的：任何名字导入解析为可调用的"抛错占位"，
ui 路径不触达；若未来误触达会立刻响亮失败（见 `build-sea.mjs` 的 tuiStubPlugin）。

### 三平台

| 平台 | 目标 | 状态 |
| --- | --- | --- |
| darwin | universal .dmg（aarch64 + x86_64） | 本机全链验证（构建/安装/冒烟/退出清理） |
| win32 | x64 nsis `.exe` | tauri 配置就绪（`externalBin`/resources/icon.ico），**CI 出包后验**；sidecar 文件名需带 `-x86_64-pc-windows-msvc` 后缀（`.exe` 由 tauri 补） |
| linux | x64 AppImage + .deb | 同上；`DESKTOP_SIDECAR_TARGETS` + `DESKTOP_TAURI_TARGET` 已预留 |

跨架构 sidecar 需要目标架构的 node 二进制（bundled-runtime 直接用；
SEA 模式注入目标架构副本）——`scripts/fetch-node.mjs` 负责取官方 dist
（缓存于 `apps/desktop/.cache/node/`，镜像可经 `NODE_DIST_MIRROR` 覆盖，
fetch/curl 双通道重试：本网络对 nodejs.org 有间歇性干扰，已实测）。

## 未签名应用引导（v1 无签名/公证）

- macOS Gatekeeper 会拦未签名 app。首次打开：**右键 → 打开 → 再点"打开"**
  （或 系统设置 → 隐私与安全性 → 仍要打开）。本机自构建的 dmg 一般无此拦。
- Windows SmartScreen 类似（"更多信息 → 仍要运行"）。
- 正式签名/公证（Developer ID + notarytool / EV 证书）是 CI 里程碑的事，
  见下面"下一步"。

## 下一步（CI 与分发，v1 之后）

1. GitHub Actions matrix（macos / windows / linux runner）：
   `pnpm install → pnpm desktop:build`，每个 runner 只产本平台的
   sidecar triple（win/linux runner 上 `fetch-node` 只需 host 架构）；
   artifacts 上传 .dmg / .exe / .AppImage / .deb。
2. macOS 签名 + 公证（`APPLE_CERTIFICATE` / `APPLE_ID` secrets，
   tauri-action 或 `tauri build` 原生支持），消除右键打开引导。
3. Windows 侧验证清单：nsis 产物安装、sidecar spawn/握手/退出清理
   （Rust 侧 `#[cfg(not(unix))]` 直接 kill，无宽限段——文档化即可）。
4. 版本对齐：`apps/desktop/package.json` = `tauri.conf.json` = `Cargo.toml`
   （当前 0.3.42；改版本时三处同步，或后续引入单一来源。根 package.json 是私有
   根号 0.2.7，不参与桌面产物命名）。

## 代码地图

| 想看/想改 | 位置 |
| --- | --- |
| stdout 协议行解析 / 握手 / 终结（JS 可测规格） | `apps/desktop/src/sidecar-protocol.ts` |
| Rust 壳（镜像上述规格的最小实现） | `apps/desktop/src-tauri/src/main.rs` |
| SEA 入口（argv 改写 + 静态目录注入） | `apps/desktop/src/sea-entry.cjs` |
| 打包管线（策略探测/健康探针/资源物化） | `apps/desktop/scripts/build-sea.mjs` |
| 跨架构 node 获取 | `apps/desktop/scripts/fetch-node.mjs` |
| tauri 目标选择（darwin→universal） | `apps/desktop/scripts/tauri-build.mjs` |
| 无壳冒烟验收 | `apps/desktop/src/smoke.ts` |
| 测试（协议/握手/终结，伪 sidecar 真进程） | `apps/desktop/tests/` |
| CLI 静态目录覆盖缝（唯一的既有包改动） | `packages/cli/src/ui.ts` `probeStaticDir` |
