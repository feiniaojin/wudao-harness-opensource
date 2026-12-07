# CC《sessions》《checkpointing》差分 — 校验 + 尾巴筛选(只取高价值)

> Date:2026-08-18。来源:code.claude.com/docs 两页(自主拉取)。M53 分支/M37 rewind/M55 /rename/M58-B fork 主体稳固;以下为探出的尾巴。→ 并入 **M66(扩容为 TUI 与会话体验包)**。

## 🎯 选取

| # | 特性 | 现状 | 量级 |
| --- | --- | --- | --- |
| 1 | **`--continue`**(恢复当前目录最近会话) | 只有 --resume <id> 与选择器 | S |
| 2 | **`--resume <name>`**(按名恢复;歧义名→选择器预填搜索) | 仅 id | S |
| 3 | **resume 模式守卫**:`bypass`/`plan` 模式**永不恢复**(回退新会话起始档);auto 条件恢复;`--permission-mode` 显式覆盖 | 无守卫(安全问题) | S |
| 4 | **中点双向摘要**:rewind 菜单 `Summarize from here` / `Summarize up to here`(从此点向前/向后压缩,可选**引导指令**输入);摘要点留标记 | M52 只有全量压缩 | M |
| 5 | 恢复对话后**原提示词回填输入框**(可改可重发) | 无 | S |
| 6 | **rewind 跨 /clear**(菜单顶部"previous session"条目) | 无 | S |
| 7 | 选择器过滤键:Ctrl+B 分支过滤、Ctrl+W 扩到仓库全部 worktree、Ctrl+A 全项目、Ctrl+R 选择器内改名、Space 预览 | M58-B 有 worktree 默认过滤+--all | S |
| 8 | **跨项目 id 检索**(--resume <id> 先当前目录+worktree,再全机唯一匹配解析;重复副本报 not-found) | 每工作区独立 | M |
| 9 | AI 会话标题(小模型后台摘要首prompt作显示名;/rename 覆盖) | 无(名字仅手动) | S(可配默认关) |
| 10 | **resume-from-summary 对话框**(>1h 未活动且 >100k token:提示缓存已过期,给"立即压缩/原样恢复/不再问"三选) | 无 | S |
| 11 | rewind **symlink/硬链接跳过警告**(跳过文件计数+debug 日志点名) | M12 有 symlink 走查他处 | S |
| 12 | 命名冲突变体(活会话同名→两词后缀变体) | 无 | S |
| 13 | 逐 prompt 检查点粒度(我们=逐编辑,更细;保留现状,菜单粒度按 prompt 聚合显示) | — | 设计注记 |
| 14 | /loop 首发会话在选择器隐藏;分支名取首 prompt(压缩后穿透) | — | 微件顺带 |

## ❌ 不做 / 缓议
- `--from-pr` + 选择器贴 PR URL 搜索(需 PR 关联元数据,缓议)· /cd 迁移存储(无 /cd)· 远程控制跟随分支(无此功能)· VS Code 首快照基线例外(无 IDE)· 后台子代理输出进新分支(实现细节随 M64)。

## 排期落位
并入 **M66(更名:TUI 与会话体验包)**:批 A=TUI 键位/查看器(原有)+ 本表 #4/5/6/11(rewind 侧);批 B=会话面 #1/2/3/7/8/9/10/12/14。det 计数顺延。
