# 高级模式 IDE 三栏布局 — Spec

> Date:2026-08-20。用户需求:高级模式=Cursor 式三栏(左文件树/中文件详情/右会话);简洁模式保持纯会话不变。裁决:只读+@联动/完整目录树/懒加载。自审补:折叠/二进制/树刷新/排序/安全。

## §1 布局

```
┌──────────┬────────────────────┬─────────────┐
│ 文件树    │  文件详情/空态       │  会话窗口     │
│ 240px    │  flex-1            │  400px      │
│ (可折叠)  │  (只读+语法高亮)     │  (现有不动)   │
│ (可拖宽)  │                    │  (可折叠)    │
└──────────┴────────────────────┴─────────────┘
```

- **三栏 grid**:`240px 1fr 400px`(初始值);左/右栏 5px~40% 可拖拽调宽(拖拽柄 4px，cursor:col-resize);**可折叠**(折叠钮 16px，收为 0px+钮展开);<900px 自动折叠左栏(用户可手动再展开)。
- 顶栏不变(◐ ⚙);状态栏仅高级模式(现有行为)。

## §2 左栏:文件树(FileTree.tsx)

- **懒加载**:初始只载根目录一级子项(`fileTree(workspaceRoot)`);点击目录展开→加载该目录一级子项;再点折叠(子项保留缓存,刷新时清)。
- **排序**:目录在前按字母序,文件在后按字母序。
- **隐藏项**:`.git`/`node_modules`/`.DS_Store`/`__pycache__`/.`env*`/`dist`/`target` 默认隐藏;树顶一个 ☰ 切换"显示隐藏项"。
- **选中**:点击文件→中栏打开+高亮该文件(仅单选);点击目录→展开/折叠。
- **刷新**:树顶刷新按钮(手动);**agent 写文件后自动刷新**:App 监听 history 中新增的 `kind:"tool"` 且 `name` 为 `write_file`/`edit_file` 的条目→触发当前展开目录集合重载(不清展开状态,只刷内容)。
- **@按钮**:每个文件条目右侧 hover 时出现 `@` 小按钮(12px);点击→往输入框插入 mention token(走 §4 状态机)。
- 图标:📁 目录 / 📄 文件(纯 CSS/emoji,v1 不引图标库)。
- 顶部:workspace 根路径(截断显示最后 2 段,tooltip 全路径)。

## §3 中栏:文件详情(FileViewer.tsx)

- **语法高亮**:复用 `highlight.ts` 的 token 化管线;按文件扩展名映射语言(ts/tsx→ts, py→python, md→markdown, json→json, 等常用 20 种;未知→纯文本)。
- **行号**:左槽行号列(min-width 3ch,右对齐,--text-3)。
- **大文件截断**:>100KB 只显示前 2000 行+尾部提示「截断:文件 N bytes,仅显示前 2000 行」。
- **二进制文件**:按扩展名(.png/.jpg/.gif/.pdf/.woff/.ico/.exe 等)或内容头(前 100 字节含 \x00)检测→显示占位卡片「二进制文件 · N bytes · 不支持预览」,不读内容。
- **空态**:未选文件时居中显示「从左侧选择文件查看内容」+--text-3。
- **目录选中**:选中目录时中栏显示该目录内容列表(名称/类型/大小,复用 fileTree 结果,简单表格)。

## §4 @-mention 联动

- @ 按钮 → 设置 InputBox 的 mention 状态为文件的**相对路径**(相对 workspace 根):`setMention(relPath)`;输入框尾部追加可视 `@<relPath>` chip(现有 mention 显示形态)。
- 发送时走**既有 expand 管线**(M35 @-mention expand:相对 workspace 根展开为绝对路径,以 file content 附着在消息中)。
- 非 @ 按钮入口(用户手动输入 @)的补全流程不变。

## §5 服务端:WS 协议 v1 扩展

### 新增 ClientOp

```typescript
| { op: "fileTree"; path: string }     // path = 相对 workspace 根的目录路径,"" = 根
| { op: "fileRead"; path: string }     // path = 相对 workspace 根的文件路径
```

### 新增 result 载荷

```typescript
// fileTree result:
{ entries: ReadonlyArray<{
    name: string;          // basename
    type: "file" | "dir";
    size?: number;         // bytes (files only)
    hidden?: boolean;      // dotfile / matched hidden list
}> }                       // sorted: dirs first alpha, then files alpha

// fileRead result:
{ content: string;         // UTF-8 text (truncated per §3)
  truncated: boolean;
  totalBytes: number;
  lines: number;           // total lines (pre-truncation)
  language: string;        // detected from extension, "text" fallback
  binary?: boolean;        // true → content is "" and this flag set
}
```

### 安全(数据面板不走权限管线,但硬校验)

- **路径校验**:`resolveWorkspacePath(path)` 同 read_file 工具——必须在 workspace 边界内;`..` 逃逸→`{err:"path escapes workspace"}`。
- **敏感路径拒绝**:`fileRead` 拒绝 `.git/**`、`.env*`、`**/credentials*`、`**/.ssh/**`(比 agent read_file 更严——数据面板不该读密钥);`fileTree` 对这些路径返回空 entries。
- **大小上限**:fileRead 1MB 硬限,超出→truncated=true 只返前 100KB。
- **PROTOCOL.md 更新**:增补两 op 的请求/响应/错误码。

## §6 客户端协议(WudaoClient)

```typescript
// protocol.ts 增:
fileTree(path: string): Promise<FileTreeResult>;
fileRead(path: string): Promise<FileReadResult>;
```

## §7 简洁模式

完全不渲染三栏——保持现有单栏会话+输入区,结构不变;切换模式即时生效(已有 live toggle)。

## §8 文件

- Create: `packages/web/src/components/FileTree.tsx`、`FileViewer.tsx`
- Modify: `packages/web/src/components/App.tsx`(三栏 grid+折叠/拖拽)、`protocol.ts`(两 op)、`packages/cli/src/driver/agent-driver.ts`(fileTree/fileRead 处理器+安全校验)、`packages/server/src/index.ts`(op 路由)
- Modify: `packages/server/PROTOCOL.md`(增补两 op)

## §9 验收(det-54)

- fileTree:根目录列举排序(dirs-first-alpha);隐藏项过滤+切换;嵌套展开懒加载;路径逃逸拒绝。
- fileRead:文本+语法高亮+行号;大文件截断;二进制检测+占位;敏感路径拒绝;.env 读不到。
- @联动:@按钮→输入框 mention chip→发送展开(断言消息中含 expand 后路径)。
- 树刷新:write_file 工具结果后树重载(mock 场景)。
- 折叠:<900px 左栏自动收;拖拽调宽;折叠钮展开恢复。
- 简洁模式:三栏不渲染;单栏不受影响。
- 全量绿;eval 不降。

## 不做

文件编辑/保存、文件搜索(Ctrl+P)、git 状态集成、文件 watch、图标库、目录树拖拽重排。
