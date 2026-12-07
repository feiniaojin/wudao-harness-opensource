# UX 深度优化第一轮 — Spec（12 件）

> Date:2026-08-21。用户令:不只修痛点,从用户角度全面审计。审计 22 项,本轮修 12(阻塞 5+高频 6+快捷键 1);下轮 10。

## §1 窗口拖动修复(#1)
- App.tsx 顶栏根元素加 `data-tauri-drag-region`(Tauri v2 原生拦截 mousedown→启动拖拽);按钮(◐ ⚙)不加(不阻断冒泡到顶栏 drag 区的方式:按钮为兄弟节点非子节点,或加 stopPropagation——用兄弟节点方案,顶栏 drag 区=中间空白,右缘钮独立)。

## §2 工作区切换器(#2)
- 文件树顶部改为 `[📁 当前目录名 ▾] [⟳]`:
  - `▾` 弹出最近工作区列表(最近 5 个,存 `~/.wudao/recent-workspaces.json`,格式 `{path, lastUsed}`)+「打开其他目录…」按钮。
  - 「打开其他目录」= Tauri dialog API 的 `open({directory:true})` → 选定后 **写 recent 列表 + 发 WS op `switchWorkspace {path}`** → 服务端重启 sidecar 到新目录(或告知用户需重启,v1 最简=通知+自动 `window.location.reload` 挂新 URL——sidecar 重启由 cli 的 `/dir` 命令行参数语义承担,`wudao ui` 的 URL 可携带 `?dir=<path>`)。
  - 当前目录名=路径最后一段,tooltip 全路径。
  - 最近列表在 web 端管理(读写 recent-workspaces.json 走 settings ops 新 op `recentWorkspaces` get/set)。

## §3 中栏多标签页 + 关闭 + 折叠(#3+#7)
- **标签栏 32px**:每个标签=文件名+× 关闭钮;[+]=空态占位;当前标签 accent 下划线;最多 10 个(FIFO 淘汰)。
- 快捷键:`Ctrl+W` 关当前、`Ctrl+Tab`/`Ctrl+Shift+Tab` 切换、`Ctrl+1~9` 跳第 N 个。
- **折叠**:标签栏右端 ◂ 钮折叠中栏(grid 变两栏);再点展开。
- 关最后一个标签→中栏显示空态。
- 标签数据结构:`{path, name, isDir}[]` 存 App state;FileTree 选中→打开标签(已存在则激活);标签激活→中栏渲染该文件内容。

## §4 目录点击→viewer 目录列表(#4)
- FileTree 的目录 onClick 改为**同时**(a)展开/折叠子树、(b)调 `onSelect(path, true)` 通知 App → 中栏打开一个目录标签 → viewer 显示该目录的 fileTree 结果列表(名称/类型/大小表格)。再次点击同一目录=折叠子树但不关标签。

## §5 文件树加载反馈(#5)
- 展开目录时子节点区域显示行内 spinner(⠋ 旋转字符或 CSS 动画 dot);加载完成替换为子项;加载失败显示「加载失败 · 点击重试」;首次加载根目录时整个树区显示 spinner。

## §6 Ctrl+P 文件搜索(#6)
- `Ctrl+P` 弹出搜索浮层(居中顶部 400px,背景 overlay 点击关闭)。
- **前端过滤**:对已展开+已缓存的树路径做模糊匹配(subsequence);未展开的目录不在结果里(不请求服务端——够快;可后续加服务端搜索)。
- ↑↓ 选择、Enter 打开(开标签)、Esc 关闭;高亮匹配字符。

## §7 文件树过滤(#8)
- 树顶部(工作区切换器下方)一个输入框,输入时**实时过滤**当前已展开+已缓存的树节点(hide 不匹配的);清空恢复;仅前端,不请求。

## §8 viewer 面包屑(#9)
- 标签栏下方一行:`src / pages / Login.tsx`(每段可点击=跳到该目录标签);当前文件名 accent 色;面包屑高度 24px。

## §9 聊天回到底部按钮(#10)
- 会话流向上滚动>200px 时,右下角出现 `↓` 浮动按钮(36px 圆形 accent 底白箭头);点击平滑滚到底并隐藏;到底后自动隐藏。

## §10 "新对话"按钮(#11)
- 顶栏 ◐ ⚙ 之间加 `+` 钮(或 ⚙ 旁);点击弹确认(「清空当前对话?未保存的工作保留在磁盘」→确认/取消);确认=走现有 `/clear` 提交路径。

## §11 .md 文件 markdown 渲染(#13——从第二轮提上来的高频件)
- FileViewer 检测 `.md` 扩展名→用现有 Markdown 组件渲染(非纯文本+行号);工具栏显示「源码/预览」切换(默认预览)。

## §12 输入框自动增高(#14)
- textarea `rows` 动态:1 行起步,输入超出可视高度时 `rows` 增至最大 6 行;超过 6 行进入内部滚动;`\`+Enter 多行不变;删除文本时 rows 收缩。

## §13 快捷键汇总(#15)
| 键 | 动作 |
| --- | --- |
| Ctrl+P | 文件搜索浮层 |
| Ctrl+W | 关当前标签 |
| Ctrl+Tab / Shift+Tab | 切换标签 |
| Ctrl+1~9 | 跳第 N 标签 |
| Ctrl+B | 切换左栏 |
| Ctrl+\ | 切换中栏 |
| Cmd+, | 打开设置 |

- 输入框有焦点时 Ctrl+P/W/Tab 不抢(Tab 要做 focus 移动);Ctrl+B/\ 全局生效。

## 文件
- Modify: App.tsx(拖拽区+标签状态+快捷键+新对话+回底)、FileTree.tsx(目录 onSelect+spinner+过滤)、FileViewer.tsx(标签渲染+面包屑+md 预览)、InputBox.tsx(自动增高+mention 联动)、styles.css(全部新样式)
- Modify: protocol.ts(recentWorkspaces op)、agent-driver.ts(recentWorkspaces 处理)、PROTOCOL.md
- Create: 无新组件文件(标签栏/搜索浮层/面包屑全内联在现有组件中,避免文件爆炸)

## 验收(det-55)
- 拖动:顶栏可拖(集成测试标注;单元测 data-tauri-drag-region 属性存在)。
- 工作区:最近列表读写;切换通知含新路径。
- 标签:开/关/切换/Ctrl 快捷/最多 10/关最后一个→空态;折叠→grid 两栏。
- 目录点击:子树展开+viewer 目录列表同时发生。
- spinner:展开期间 spinner 可见;失败重试。
- Ctrl+P:浮层弹出/模糊匹配/Enter 开标签/Esc 关。
- 树过滤:输入过滤+清空恢复。
- 面包屑:路径段可点击。
- 回到底部:滚>200px 出现/到底隐藏。
- 新对话:确认弹窗→/clear 提交。
- .md:预览模式渲染 markdown;源码切换。
- 输入框:1→6 行自动增高;>6 行滚动。
- 快捷键:全部生效;焦点在 textarea 时 Ctrl+P/W 不抢。
- 全量绿;eval 不降。

## 不做(本轮)
git 状态指示、长输出展开、会话切换 UI、通知、右键菜单、菜单栏、token 悬停(→第二轮)。
