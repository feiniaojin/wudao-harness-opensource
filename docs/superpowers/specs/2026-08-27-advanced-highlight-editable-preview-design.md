# 高级模式：代码高亮扩展 + 预览窗可编辑 — 设计 spec

- 日期：2026-08-27
- 状态：已批（用户逐节确认 §1–§5）
- 来源：用户需求「高级模式，实现代码文本关键字高亮，实现预览窗口可编辑」+ 澄清（全选四个高亮落点；语言扩 SQL/HTML/CSS/clike 增补；编辑器选零依赖 overlay；新增「tool 编辑的文件，点击之后要自动打开」）
- 方案：A —— 单 spec 双轨，高亮先行，一次评审一次收尾

## 0. 现状基线（探索结论）

- `packages/web/src/highlight.ts` 已存在：零依赖单行词法器，`Token{text, cls?}` 五类（`tok-key/tok-str/tok-com/tok-num/tok-fn`），三语族关键词表（clike/shell/python）+ JSON 字符串数字；合同自述 "fenced blocks look like code"（非编辑器级解析）。
- 会话围栏代码块（`markdown.tsx:314`，两模式共用）与 FileViewer 源码态（`Tokens` 组件）已接着色；`.tok-*` 样式在 styles.css 有 7 处。**未着色面：DiffView、工具卡参数行。**
- `FileViewer.tsx`（M74-ide §3）只读：loading/file/dir/error 四态；`.md` 默认预览 + 源码/预览 toggle；>100KB 或截断帽 2000 行；二进制占位卡。
- op 链现状：`FileOpsClient{ fileTree, fileRead, recentWorkspaces? }` → server `case "fileTree"/"fileRead"` → cli `agent-driver.ts` 的 `fileReadContent()`（`resolveWorkspacePath` 逃逸守卫 + 敏感路径门：`.git/.ssh` 段、`.env/credentials` 前缀 basename，拒绝在存在性检查之前 + 1MB 硬帽/100KB 前缀）。无 fileWrite。
- 可选方法降级先例：`recentWorkspaces?` 缺席时 ▾ 菜单降级。

## 1. 架构总览（两轨）

```
轨 1 —— 高亮扩展（纯 web 前端，零协议改动）
  highlight.ts  ── 扩三族词法：SQL / HTML-XML / CSS-SCSS（+php/objc 入 clike）
                  新导出 languageFromPath(path)（ext→lang 纯函数，一处派生两处用）
  DiffView      ── diff 行接 Tokens（语言由 entry.path 扩展名推导）
  HistoryList   ── run_command 参数行 shell 族着色；edit 条目 + write_file 卡
                   路径 chip 可点 → onOpenFile(path)
  App(高级壳)   ── onOpenFile → 打开/激活 FileViewer tab（简洁模式不传，退化纯文本）

轨 2 —— 预览窗可编辑（op 链 + 编辑器）
  protocol.ts   ── fileWrite op（additive）
  server        ── case "fileWrite" → driver.fileWrite?（镜像 fileRead case）
  agent-driver  ── fileWriteContent()：守卫全量镜像 fileReadContent +
                   写前重读比对（冲突不落盘）+ 原子写（tmp+rename）
  FileViewer    ── 「编辑」按钮（门控见 §4）→ CodeEditor
  CodeEditor.tsx（新）── 零依赖 overlay 高亮编辑器
```

边界裁定（落死）：
1. **用户手编不走模型权限门**（那是模型发起动作的门）；server 侧路径守卫全量适用。
2. **冲突 v1 = 写前重读内容比对**（无 mtime）：磁盘当前 ≠ base 即冲突，回 current 不落盘。
3. **点击打开只做高级模式**（简洁模式无 IDE 面板；回调缺席 → chip 退化纯文本）。
4. **文件变更探测照常注入**——viewer 编辑对会话就是外部变更，notice 语义正确，不抑制。
5. **driver 方法可选**（`fileWrite?`）：老 server/mock 不实现即降级（编辑按钮隐藏）。

## 2. 高亮词法（轨 1）

新三族全部复用现有五个 token 类（不加新 CSS）：

| 族 | 词法规则（单行近似，沿用既有合同） | 映射 |
| --- | --- | --- |
| SQL | 关键词表（select/from/where/join/on/group/order/by/insert into/values/update/set/delete/create/table/index/view 等，大小写不敏感）；行注释 `--`；块注释 `/* */` 行内闭合近似；字符串 `'…'`（`''` 转义）；数字；函数形态 `标识符(` → tok-fn | `.sql`；围栏 `sql` |
| HTML/XML | 独立 tokenize 分支（非关键词行词法）：标签名 `</?name` → tok-key；属性名 → tok-fn；属性值 `"…"/'…'` → tok-str；注释 `<!-- -->`；实体 `&…;` → tok-num | `.html/.htm/.xml/.svg/.vue`；围栏 `html/xml` |
| CSS/SCSS | 行首到 `{` 的选择器段 → tok-key；属性名 `prop:` → tok-fn；值内字符串/数字/`#hex` → tok-str/num；注释 `/* */`；SCSS `$var` → tok-num；`@media/@import` → tok-key | `.css/.scss/.less`；围栏 `css/scss` |

clike 增补映射：`php / objc（m,mm）/ hpp / cc / hh`。

落点：
1. **DiffView**：行渲染接 `Tokens`；语言 = `languageFromPath(entry.path)`。del/add 行红绿底是背景色，token 文字色叠加其上（可读，色调不冲突）。词级 intra-line 标注（改词深底）与 token 并存：词级 span 在外层，token 在内层。
2. **工具卡参数行**：常量 `TOOL_ARG_LANG: Record<string,string> = { run_command: "shell" }`（写死的可扩展缝）；只有映射命中的工具参数行着色，**write_file 等路径型参数保持单色**（裸路径着色是噪音）。
3. **会话代码块**：0.3.16 已有色——本弧只补钉住测试（围栏语言 → tok span 在 DOM）防回归。
4. **点击打开**：edit 条目头路径 + write_file / read_file 卡参数（`summarizeToolCall` 对三者的 summary 均为 path）渲染为 `fv-chip` 按钮；`onOpenFile` 存在时点击回调，缺席退化纯文本不渲染按钮。

## 3. fileWrite op 链（轨 2）

wire（additive，嵌套 op 面与 fileRead 同型）：

```
→ { t:"op", id, op:{ op:"fileWrite", path, content, base } }   // base = 打开时读到的原文
← { t:"result", id, ok:{ written:true } }
  | { t:"result", id, ok:{ conflict:true, current } }          // current 帽 100KB 前缀
  | { t:"result", id, ok:null, error?"…" }                     // 守卫拒绝/IO 失败
```

- `base` 是乐观锁全部：写前重读，磁盘 ≠ base 冲突；相等落盘。新建文件 = 磁盘 ENOENT 视作 `""`（`base:""` 可创建）。
- `protocol.ts`：`fileWrite(path, content, base)` 进 `FileOpsClient`（可选方法，降级先例 recentWorkspaces?）。
- `server/index.ts`：`case "fileWrite"` 镜像 fileRead case——driver 未实现 → 友好错误；参数校验（path/content/base 均 string）。
- `agent-driver.ts` `fileWriteContent(workspaceRoot, path, content, base)`，守卫顺序：
  1. `resolveWorkspacePath`（逃逸拒绝）
  2. 敏感路径门（`.git/.ssh` 段、`.env/credentials` 前缀 basename——拒绝在存在性检查之前，同读）
  3. `content` > 1MB 拒绝
  4. 重读比对：ENOENT→`""`；≠ base → 回 `{conflict:true, current}`（current 帽 100KB 前缀）不落盘
  5. 原子写：同目录 tmp + `rename`
  6. 成功回 `{written:true}`
- 错误回执复用 fileRead 呈现通道：FileViewer `.viewer-err`（「服务器是安全边界，视图只渲染或报告」合同不变）。

## 4. CodeEditor（新组件，零依赖 overlay）

```
.fv-head ── 路径 + [✕]（不变）
.fv-edit ── [💾 保存]（干净/保存中禁用） [放弃]  ·  冲突时追加：
            「⚠ 文件已被外部修改」[用磁盘内容重开] [覆盖保存]
正文 ── .editor-wrap（relative, mono, 精确 line-height）
        ├ 行号 gutter（随纵向滚动同步）
        ├ .editor-hl —— <pre> 每行 Tokens（编辑中保持高亮）
        └ textarea.editor-ta —— 文字透明 / caret 可见 / 同字体同行高，
           absolute 盖顶；onscroll → hl 与 gutter 同步 scrollTop/Left
```

交互规则：
- **进入**：fv-head「编辑」按钮，门控 = 文本 ∧ 非截断 ∧ 非二进制 ∧ `client.fileWrite` 存在。`.md` 强制源码编辑态（预览 toggle 暂停，退出恢复）。
- **键**：Tab → 光标处插两格（preventDefault）；Esc 干净态退出，脏态忽略（退出脏文件必须点「放弃」这一明确动作）。
- **保存**：`fileWrite(path, content, base)` → `written` → 回执「已保存 path · N 行」+ 重读刷新 + 退出编辑；`conflict` → 冲突条——「覆盖保存」以 `base=current` 重试一次，「重开」以冲突回执的 `current` 为新底稿放弃本地（可编辑文件必 ≤100KB，`current` 恒完整，不再发 fileRead）；守卫/IO 错 → `.viewer-err`。
- **多 tab**：各 viewer tab 各持各编辑态（React state 隔离），v1 不做跨 tab 脏态联动。

## 5. 测试（确定性验收）

| 面 | 钉什么 |
| --- | --- |
| `highlight.ts` | SQL/HTML/CSS 三族 token 数组钉样例；`languageFromPath` 映射表 |
| DiffView | `.ts` 路径 diff 行出现 tok span；词级标注与 token 并存 |
| HistoryList | run_command 参数行 shell 着色；write_file 路径 chip = 按钮 + 回调；回调缺席退化纯文本 |
| CodeEditor | 输入双层同步；Tab 两格；脏态门；保存调 `fileWrite(path,content,base)`；冲突条两出口；放弃还原 |
| FileViewer | 编辑按钮门控矩阵（文本✓/二进制✗/目录✗/截断✗/无 op 客端✗）；保存后刷新 |
| server | fileWrite case：无 driver 友好错；透传 ok/conflict |
| agent-driver | 逃逸拒、`.git/.env` 拒在存在性之前、>1MB 拒、冲突不落盘+回 current、ENOENT+base`""` 新建、原子写后盘上内容验证 |
| CSS 门 | 编辑器样式全走 token/既有类，无新 hex 字面量 |

plan 期注意：
- `fileWrite` 的 driver 装配点 = `fileTree`/`fileRead` 的装配处（写 plan 时定位同一 session driver 对象的构造点），方法可选，同 `recentWorkspaces?` 降级型。
- `languageFromPath`（新，client）与 server `fileReadContent` 现派生的 `r.language` 并存：FileViewer 一律以客户端 `languageFromPath` 为准，server 字段留作兼容不删。

## 6. 非目标

- 不引 CodeMirror/Monaco 等编辑器依赖（overlay 零依赖是裁定）。
- 不接模型权限门（用户手编 ≠ 模型动作；server 路径守卫已覆盖安全面）。
- 简洁模式不做 viewer / 点击打开。
- 不做 mtime/FSWatch、跨 tab 脏态联动。
- 编辑不写会话消息；文件变更探测的 notice 是唯一副作用（语义正确，不抑制）。
