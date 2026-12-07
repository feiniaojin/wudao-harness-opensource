# CC《interactive-mode》《skills》差分 — TUI 体验与 Skills 2.0 筛选(只取高价值)

> Date: 2026-08-18。来源:code.claude.com/docs interactive-mode.md + skills.md(自主拉取)。→ **M66(TUI 输入与可观测)+ M67(Skills 2.0)**。

## A. TUI 输入与可观测(interactive-mode.md)→ M66

| # | 特性 | 我们现状 | 裁决 |
| --- | --- | --- | --- |
| 1 | **Ctrl+R 反向历史搜索**(交互式过滤跨会话历史) | 历史✓(M58-B),搜索✗ | ✅ 高价值 |
| 2 | **Ctrl+O transcript viewer**:详细工具用法+时间戳+每条消息所用模型;`[` 写入终端原生 scrollback(可 Cmd+F/tmux 搜索);`v` 导出 $EDITOR | ✗ | ✅ 长会话可观测的核心缺口 |
| 3 | **Ctrl+S 提示词暂存/恢复**(含光标与粘贴内容) | ✗ | ✅ 便宜 |
| 4 | **Ctrl+G / Ctrl+X Ctrl+E 外部编辑器**(可选把上一回复作 `#` 注释前缀,保存时剥离) | ✗ | ✅ 长提示词刚需 |
| 5 | **`@` 文件路径补全**(触发自动补全菜单) | 疑缺(待探针) | ✅ 高频 |
| 6 | `?` 空输入快捷键面板 / Ctrl+L×2=/clear / Ctrl+T 板切换 / Ctrl+B 后台化(M65 联动) / Alt+P 换模型 / Alt+T thinking 开关 | 部分 | ✅ 批量小件 |
| 7 | 多行输入光标-历史两段导航(多行先移动光标,到边缘才翻历史) | 部分 | ✅ 打磨 |
| 8 | `/recap` 会话摘要(追加式,不替换历史——缓存安全) | ✗ | ✅ 便宜 |
| 9 | `/btw` 侧问题(不打断主线的脚注问答) | ✗ | 缓议(语义待深挖) |
| 10 | Vim 模式全套 / emoji 短码 / 语音 | ✗ | ❌ 低价值大面;跳过 |

## B. Skills 2.0(skills.md)→ M67

| # | 特性 | 我们现状 | 裁决 |
| --- | --- | --- | --- |
| 1 | **`allowed-tools` 回合期预批**(调用技能的 turn 内免问;下条消息即清;**`${CLAUDE_SKILL_DIR}` 在正文与规则两处替换**→捆绑脚本免问运行) | ✗ | ✅ 安全域授权的优雅落地 |
| 2 | **`disallowed-tools`**(技能活跃期移除工具,如自主循环禁 ask_user;下条消息恢复) | ✗ | ✅ 与 1 成对 |
| 3 | **`user-invocable: false`**(隐藏于 / 菜单,模型专属背景知识) | ✗(有反向的 disable-model-invocation) | ✅ 便宜补全 |
| 4 | **`context: fork` + `agent:` + `background: false`**(技能在子代理上下文运行,可等待结果) | ✗ | ✅ 研究型技能隔离;复用 M29 |
| 5 | **`model:`/`effort:` 回合覆盖**(turn 级不落盘;**切换=冷轮,回执必须带 M58#13 缓存提示**) | ✗ | ✅ 与 provider 矩阵/缓存教义联动 |
| 6 | **`paths:` 激活**(glob 匹配文件才自动加载——与 M62 rules 同机制共享) | ✗(M62 rules 先行) | ✅ M67 复用 M62 机制 |
| 7 | `arguments:` 命名位置参数($name)/`$ARGUMENTS[N]`/转义规则/`argument-hint` | $0/$1 有 | ✅ 补全矩阵 |
| 8 | `${CLAUDE_SESSION_ID/EFFORT/SKILL_DIR/PROJECT_DIR}` 替换族 | 部分(目录隐式) | ✅ 显式化 |
| 9 | `when_to_use` + **listing 组合截断 1536 字符**(上下文经济) | description 有 | ✅ 截断必取 |
| 10 | 命名规则:目录名即命令;**嵌套同名→ `/子路径:名`**;插件 `name:` 覆盖末段 | 部分 | ✅ 定案命名矩阵 |
| 11 | 技能 Skill(name) deny / allow-only 规则 | overrides 有(M58-B) | ✅ 补 deny 面 |
| 12 | 布尔宽解析(yes/no/on/off/1/0 任意大小写) | true/false | ✅ 顺手 |
| 13 | Agent Skills 开放规范互操作(name/description/license/compatibility/metadata 六字段纯净模式) | — | 缓议(生态期) |
| 14 | `!`cmd`` 动态注入 / `shell:` 字段 | — | ❌ 维持 22 号 RCE 裁决 |
| 15 | 热重载(live change detection)+ 父/嵌套目录发现 | 部分(两层发现) | ✅ 小件 |

## 排期
- **M66 = TUI 输入与可观测包**:A#1-8(det 计数顺延)。
- **M67 = Skills 2.0**:B#1-12/15(依赖 M62 的 paths 机制先行)。
