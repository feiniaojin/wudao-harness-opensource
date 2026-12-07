# IDE 三栏布局实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 高级模式变为 Cursor 式三栏(左文件树/中文件详情/右会话)，简洁模式不变。

**Architecture:** 服务端新增 WS 两 op(fileTree/fileRead)→ 客户端协议扩展→ 新组件(FileTree/FileViewer)→ App 三栏布局。

**Tech Stack:** React 19 + 手写 CSS;WS 协议 v1 扩展。

**Spec:** docs/superpowers/specs/2026-08-20-ide-layout-design.md

## Global Constraints

- 路径安全:resolveWorkspacePath 校验+敏感路径拒绝(.git/**/.env*/credentials)+1MB 上限。
- 排序:目录前字母序,文件后字母序。
- @联动走 mention 状态机,非纯文本插入。
- 简洁模式完全不渲染三栏。
- 行为断言不变;显式路径提交。

---

### Task 1: 服务端 fileTree/fileRead op + 协议文档

**Files:**
- Modify: `packages/cli/src/driver/agent-driver.ts`(两 op 的处理器+安全校验)
- Modify: `packages/server/src/index.ts`(op 路由)
- Modify: `packages/server/PROTOCOL.md`(增补两 op)
- Test: `packages/cli/tests/file-ops.test.ts`

**Interfaces:**
- Produces: WudaoClient 上 `fileTree(path: string): Promise<FileTreeResult>` 和 `fileRead(path: string): Promise<FileReadResult>`;类型在 protocol.ts。

- [ ] **Step 1: 失败测试** — fileTree(根目录排序/隐藏项/路径逃逸拒绝);fileRead(文本读取+截断+二进制检测+敏感路径拒绝+1MB 上限)。
- [ ] **Step 2: 红 → 实现 agent-driver 处理器 → 绿**
- [ ] **Step 3: Commit** `feat(server+cli): WS fileTree/fileRead ops with path security`

### Task 2: 客户端协议 + FileTree + FileViewer 组件

**Files:**
- Modify: `packages/web/src/protocol.ts`(ClientOp 增两 op;result 类型)
- Create: `packages/web/src/components/FileTree.tsx`
- Create: `packages/web/src/components/FileViewer.tsx`
- Modify: `packages/web/src/styles.css`(tree/viewer/grid 样式)
- Test: `packages/web/tests/file-tree.test.tsx`、`file-viewer.test.tsx`

- [ ] **Step 1: FileTree 失败测试** — 懒加载展开、目录前字母排序、隐藏项过滤+切换、选中高亮、@按钮设置 mention、刷新按钮。
- [ ] **Step 2: 红 → 实现 FileTree → 绿**
- [ ] **Step 3: FileViewer 失败测试** — 语法高亮渲染、行号、大文件截断提示、二进制占位、空态、目录列表模式。
- [ ] **Step 4: 红 → 实现 FileViewer → 绿**
- [ ] **Step 5: Commit** `feat(web): FileTree + FileViewer components`

### Task 3: App 三栏布局 + 折叠/拖拽 + agent 刷新 + @联动

**Files:**
- Modify: `packages/web/src/components/App.tsx`(三栏 grid、折叠钮、拖拽柄、mode 条件渲染)
- Modify: `packages/web/src/components/InputBox.tsx`(setMention 外部入口)
- Modify: `packages/web/src/styles.css`(grid/collapse/resizer)
- Test: `packages/web/tests/ide-layout.test.tsx`

- [ ] **Step 1: 失败测试** — 高级模式三栏渲染/简洁模式不渲染;左栏折叠+展开;<900px 自动折叠;拖拽调宽;@按钮→输入框 mention chip→发送展开;write_file 工具结果后树刷新;状态栏仅高级。
- [ ] **Step 2: 红 → 实现三栏 grid + 折叠 + 拖拽 + @联动 + agent 刷新 → 绿**
- [ ] **Step 3: Commit** `feat(web): three-panel IDE layout with collapse/drag/@-linkage/agent-refresh`
