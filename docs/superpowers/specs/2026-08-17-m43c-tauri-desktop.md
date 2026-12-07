# M43-C Tauri v2 桌面安装包 — Spec(三步曲之三)

> Date: 2026-08-17. 前置:M43-A(server)/M43-B(web)已并。Rust 工具链已探测就位(rustc 1.95.0)。已确认:Tauri v2、本机优先、三平台安装包。

## §1 形态(`apps/desktop`)
- **Tauri v2 壳 + sidecar**:壳加载 `packages/web` 构建产物;后端不以 Node 常驻 —— **sidecar 二进制 = 独立打包的 `wudao-server`**(pkg 口径:cli 的 server 入口经 `node --compile`(单文件可执行,Node 22+ 支持 SEA/单可执行)或 bun/deno 编译 —— 选 `node --compile`,零新构建体系;产物随 Tauri resources 分发)。壳启动时拉起 sidecar(随机端口+token 经 stdout 协议行读取)、退出时终结。
- 窗口:1000×700 默认、深色标题栏、dock/任务栏图标(简单字形 SVG→ico/icns 由 tauri 生成管线处理);菜单最小化(关于/退出)。
- URL:sidecar 打印的 `http://127.0.0.1:<port>/#<token>` 直接 navigate —— 复用全部既有鉴权(首帧 token、Host 白名单)。

## §2 打包与分发
- `apps/desktop`(tauri v2 工程:`src-tauri/` Rust 壳 + 配置);`pnpm desktop:build` = web 构建 → server SEA 编译 → `tauri build`。
- 三平台目标:`darwin`(universal aarch64+x86_64 .dmg)、`win32`(x64 .nsis .exe)、`linux`(x64 AppImage + .deb)。CI(GitHub Actions)matrix 出 artifacts(签名/公证 v1 不做,文档注明 macOS 首次打开的右键打开引导)。
- 版本与 CHANGELOG 沿用根(0.2.0)。

## §3 工程与验收
- 仓库内 `apps/desktop` 加入 workspace(排除于 pnpm 默认过滤,独立 `desktop:*` 脚本);构建链不拖累现有 `pnpm build`(Rust 编译独立按需)。
- 单测:sidecar stdout 协议行解析、启动握手(端口/token 提取、超时失败弹错)、退出清理(窗口关→sidecar 终,含僵死兜底 SIGKILL)。Rust 壳最小化(逻辑尽量在打包脚本/JS)。
- 验收(live,本机 macOS):`pnpm desktop:build` 产出 .dmg → 安装 → 启动即见 web UI 全功能(用 M43-B 验收剧本冒烟)→ 关窗 sidecar 随退(ps 验证无残留);Windows/Linux 以 CI artifacts + 文档为准(v1 不要求本机验证)。
- 全量 `pnpm build && pnpm test && pnpm eval` 不回归。

## 不做
自动更新(updater);代码签名/公证(文档引导);系统托盘;多窗口;远程模式。
