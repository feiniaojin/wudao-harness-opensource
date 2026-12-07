# wudao-harness 官网（静态单页）

`index.html` 是自包含的单文件落地页（内嵌 CSS，零 JS）。本文件是唯一的维护手册。

**页面信息架构约定：**
- **不出现**：版本号、开源免费、开源协议、GitHub 链接。
- 下载按钮只在 Hero 区（mac 主按钮 + Windows 占位）。
- 主题色为墨绿系（jade `#3ce6a4` 强调 + 深绿黑底 `#04100b`），改色请动 `:root` 变量。

## 发版时要改什么

页面不携带版本号，发版**无需改页面**。只需在产物就绪时更新下载链接。

### 下载链接（只在 Hero 区）
- **mac**：把 hero 主按钮
  `<a class="btn primary" data-platform="mac" href="#">⬇ 下载 macOS</a>`
  的 `href="#"` 换成 R2 直链（meta 行是平台信息，不含体积，无需随发版改）。
- **Windows 上线时**：把 hero 的
  `<button class="btn disabled" data-platform="windows" disabled>Windows 即将推出</button>`
  整体替换为
  `<a class="btn primary" data-platform="windows" href="你的R2直链">⬇ 下载 Windows</a>`。

### og:image
`<meta property="og:image" content="assets/og.png" />` 目前是相对路径占位。
**对外分享前**必须换成部署域名的绝对 URL（如 `https://你的域名/assets/og.png`），
并把 1200×630 的 og.png 放进 `assets/`。

## 公众号二维码
拿到 `gzh.jpg` 后：复制到 `assets/`，取消 footer 里 `<!-- 公众号占位 -->` 注释。

## 本地预览
直接双击 `index.html`，或 `open index.html`。无需构建。

## 部署（任选）
- **Cloudflare R2 / Pages**：把 `website/` 目录整目录上传。
- **GitHub Pages**：Settings → Pages → 从 `main` 分支 `/website` 目录发布（仅作托管，页面本身不含 GitHub 链接）。
- 注意：产物（dmg/exe）走 R2 直链，与本页面托管无关。
