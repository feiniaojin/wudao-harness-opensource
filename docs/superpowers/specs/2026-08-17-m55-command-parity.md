# M55 命令平价包 — Spec(用户点名缺口)

> Date: 2026-08-17。证据:docs/research/19-command-parity.md(四家全命令面 file:line)。**M55 改为本包**;多 key 池顺延 M56。M53 在飞(/edit /tree /switch /statusline 不含于此)。

## 批次 A(日常高频,S 工作量优先)
1. **/init**:扫描代码库(结构/栈/约定/常用命令)→ 生成 `AGENTS.md` 草稿(写入前展示预览 + y/N;已存在则提示追加节而非覆盖)。模型驱动,read-only 工具 + write 一次。
2. **/status**:版本/provider/model/mode/session/连通性(懒探测)/已加载面(skills/plugins/MCP/extensions 计数)一页纸。
3. **/cost**:会话累计 token/命中/cache%/时长(usage 数据已有,driver 汇总)。
4. **/rename <name>**:重命名当前会话(改写 session_name 条目;feeds /resume 与 /search)。
5. **/diff**:未提交变更(git)+ 本会话 per-turn 文件变更(rewind journal)。
6. **/memory edit** / **/config**:`/memory` 增 `edit` 子命令(打开 $EDITOR 或 cat+指引);`/config` 打印生效配置(settings+env+flags 合成视图,只读 v1)。

## 批次 B(中等)
7. **/model + /effort**:会话中切换(模型列表来自 profile 矩阵 + WUDAO_MODEL;切换 = 写 model_change 条目 + 下轮生效 —— M28 地基已在;TUI/Web 状态即时)。
8. **/permissions**:交互查看/增删 allow/deny/ask 规则(改 settings.json,走既有热重载;**保护路径规则不可由此工具放宽** —— 免疫层独立)。
9. **/export [file]**:会话 → markdown(用户/助手/工具摘要/board);默认 `.wudao/exports/<session>.md`。
10. **/review / /security-review**:对 pending git diff 的审查 prompt 命令(模板注入为用户消息;security 变体带检查单)。
11. **/mcp**:服务器状态(connected/tools 数/延迟)。
12. **/agents**:列出 roster(内置/插件/工作区,含钉死与写域摘要)。

## 批次 C(跟进)
13. **/add-dir**:会话中追加工作目录(workspace 边界扩展,路径守卫更新)。
14. **/doctor**:env/provider/keys/JSONL 完整性/缓存盘/版本体检 + 建议。
15. **/tasks**:后台 agent 一览(registry 快照,含谱系)。

## 验收
- 每命令:单测(纯逻辑)+ TUI 呈现;/init 与 /export 加 det(确定性:scripted 模型产出草稿形状/导出文件内容);live:真机逐命令走查(重点 /init 对本仓库生成的 AGENTS.md 质量)。
- 全量绿;命令注册经统一 listSlashCommands(联想菜单/帮助自动获得)。

## 不做
云/账号类(登录/分享/IDE 集成);/vim;/release-notes;/recap(/goal 入 M57 队列)。
