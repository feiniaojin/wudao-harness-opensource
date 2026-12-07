# 视觉升级设计 — DSH 令牌结构 · 暗色默认 + 绿主色

> Date:2026-08-19。用户裁决:全面视觉升级(两模式同一套令牌)/DSH 结构+自选色/高级模式结构不动视觉全换/**暗色主题+绿主色为默认,浅色可切换**/红仅点缀。mockup 已验收(`.superpowers/brainstorm/mockup-visual-upgrade-v2.html` 为视觉真源)。

## §1 设计令牌(从 mockup 提取,单一真源进 CSS vars)

| 令牌 | 暗色(默认) | 浅色 |
| --- | --- | --- |
| --bg | #171716 | #F7F7F5 |
| --surface | #202020 | #FFFFFF |
| --surface-2 | #2A2A28 | #F1F1EF |
| --text-1/2/3 | #EAEAE6 / #A6A6A0 / #70706A | #1A1A18 / #52524E / #8A8A84 |
| --line / --line-2 | #2E2E2C / #3A3A37 | #E6E6E2 / #D9D9D4 |
| --accent / --accent-ink | #0E9F6E / #FFFFFF(两主题同) | 同左 |
| --accent-weak | #0E9F6E1A | 同左 |
| --ok / --warn / --danger | #4ADE80 / #FBBF24 / #F87171 | #15803D / #92600A / #DC2626 |
| 圆角 | 卡 12px / 胶囊 22px / 芯片 8px | 同左 |
| 阴影 | shadow-1(1px 微) / shadow-2(6px 20px 45%) | 同构减弱 |
| 正文列宽 | --content-max: 720px(输入卡=列宽+32px) | 同左 |
| 字体 | -apple-system/链 PingFang SC;mono=SF Mono/Menlo | 同左 |

**红色律**:--danger 只出现在错误活动卡/diff 删除行/需确认徽标/拒绝路径——永不作主题色或交互主色。**主色三选保留**(黑/蓝/绿设置可选,绿为出厂默认;暗色下墨黑反转为浅墨 #E8E8E4)。

## §2 输入区(核心改造,两模式同构)
- **胶囊输入卡**:22px 圆角、surface 底、line-2 边、shadow-2;内含 textarea(自动增高,min 1 行)+ 工具行;宽度=正文列+32px 居中。**无任何外挂行**。
- **工具行左**:📎 附件位(占位,不实现功能);**权限芯片**(26px 高小芯片,选中态 accent-weak 底;点击弹菜单三档,危险档带红"需确认"徽标——菜单是唯一入口,不再常驻任何行);运行中额外出现 ⏳ 排队/注入 芯片(空闲隐藏);高级模式多一个 `/` 命令芯片。
- **工具行右**:ContextMeter 20px 环;**发送钮=34px 圆形图标钮**(accent 底/accent-ink 箭头;**空文 opacity .4**,有字变实;Enter 为主通道,钮为辅)。
- 权限接管时:输入卡整体替换为**批准卡**(warn 底 7% 混合、warn 30% 边;琥珀"等待你的批准"条+一句话理由+mono 命令块(内滚动)+右对齐 拒绝/允许一次);处理后恢复输入卡。

## §3 会话流(两模式共用渲染,简洁模式投影不同)
- 用户消息:accent 底/accent-ink 字,16/16/4/16 圆角,右对齐,最大 78%。
- 助手消息:无气泡,小号粗体"悟道"署名+正文;行内 code=surface-2 底 5px 圆角。
- **活动卡(简洁)**:折叠=单行(状态符 ok 绿/run accent 旋转/err 红 + 动词 + mono 文件名 + ▾);展开=8 行上限卡内滚动;err 卡红边红字。工具卡类型:read/search/web/diff/IN-OUT 兜底。
- **diff**:红删行/绿增行(仅 diff 内的红绿,呼应 §1 红色律)。
- 错误卡(简洁):recovery 指令内嵌(截断→「继续」按钮)。

## §4 壳与两模式
- **顶栏 36px**:红绿灯区+会话名+右缘(简洁/高级胶囊开关、◐ 主题钮、⚙ 设置钮)。
- **主题切换**:`data-theme="light|dark"` 于根;出厂默认 **dark**;设置持久(settings `ui.theme`,tri-state:absent=dark);◐ 钮即切。
- **空态 hero**:52px 圆角 accent logo"悟"+标题+副题+三个任务芯片(🐛修个bug/📄写个页面/💡解释代码,点击预填)。
- **高级模式**:双栏结构不动(对话+工具流 340px+底部 28px 状态线);全部套令牌(工具行 hover surface-2、任务板勾绿、状态线 mono 11.5px、cache% 绿);输入区同 §2(多 `/` 芯片)。

## §5 范围与不动
- 改:packages/web 全组件样式(令牌文件+组件 CSS)、SimpleComposer(去 shield-row)、InputBox(工具行重构)、SettingsPage/Wizard 套令牌。
- 不动:双栏结构、WS 协议、driver 逻辑、组件数据流;TUI 终端端不套此令牌(它是另一形态,保持现主题)。
- 验收:组件测试的**选择器/类名断言随结构更新**(如 .shield-row 移除、.chip 新增),**数据流断言不变**(提交/审批/排队仍走原 op);新增令牌快照测试(两主题×关键组件,vars 解析正确);mockup 对照评审。
- **`ui.theme` 写入通道**:settingsSet 允许清单扩 `ui.theme`(tri-state:absent=dark,与 ui.defaultMode 先例同构);settings 页加主题/主色选择(三选芯片)。
- **Tauri 壳同步**:window background 配暗色(#171716)防启动白闪;应用图标集适配暗/浅两版。

## §6 实施注记
- 令牌单一真源:packages/web/src/tokens.css(:root + [data-theme]);组件全部改引令牌,删除散落 hex。
- **旧 `--t-*` 迁移**:现 styles.css 的 --t-line/--t-err 等一次性映射到新令牌(--t-line→--line 等),全组件替换不留别名层(一次改净,避免双轨)。
- 权限芯片弹出菜单=纯 CSS/受控组件;键盘可达(Tab+Enter);a11y:状态符配 visually-hidden 文本(研究 35 a11y 纪律)。
