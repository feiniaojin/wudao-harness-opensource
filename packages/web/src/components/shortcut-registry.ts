// 145 下弧①（快捷键帮助层）——键位注册表：帮助层与测试共读的单一数据源。
//
// 纪律（145 终审 M1 的收口形状）：本表只列**真实存在**的绑定——每一条
// 都对得上一个真实的 keydown 分支（源文件见分组注记）；改键必须同步本
// 表，shortcuts-help 测试读同一份导出钉「表 ↔ 渲染」一致，盘点语义由
// use-panel-layout 的探针钉背书（IDE 和弦在简洁/Buddy 面=不触发）。
// 没有的功能不列；分组按「面」组织（通用 / 高级面 / 输入框 / 会话与
// 列表），`keys` 展示串沿用界面既有词法（Ctrl+P / ↑↓ / Shift+Tab）。

/** 一条键位：`keys` 为展示串（如「Ctrl+Shift+Tab」），`action` 为动作
 *  描述（中文文案，全角标点），`note` 为作用面限定（如「焦点在分隔条」）。 */
export interface ShortcutEntry {
  readonly keys: string;
  readonly action: string;
  readonly note?: string;
}

/** 一个分组：`id` 供测试寻址，`title` 为面板小节标题。 */
export interface ShortcutSection {
  readonly id: "general" | "ide" | "composer" | "lists";
  readonly title: string;
  readonly entries: readonly ShortcutEntry[];
}

/** 帮助层的全部内容——ShortcutsHelp 按序渲染，测试按同一导出对账。
 *  源头盘点（2026-12-16，145 下弧①）：
 *  - 通用/高级面：use-panel-layout.ts（window 级两处监听；IDE 和弦已按
 *    uiMode==="advanced" 门控，Cmd+, 三面通用）+ 本弧新增 ？ 键。
 *  - 输入框：InputBox.tsx onKeyDown（简洁/高级两壳共用同一组件）。
 *  - 会话与列表：app-consts.tsx FileSearch、app-panels.tsx 会话拣选器、
 *    ResumePicker.tsx、SettingsPage.tsx（页级 Esc + tablist 漫游）。 */
export const SHORTCUT_SECTIONS: readonly ShortcutSection[] = [
  {
    id: "general",
    title: "通用",
    entries: [
      { keys: "?", action: "打开快捷键帮助（Esc 关闭）" },
      { keys: "Cmd+, / Ctrl+,", action: "打开设置" },
    ],
  },
  {
    id: "ide",
    title: "高级面（IDE）",
    entries: [
      { keys: "Ctrl+P", action: "文件搜索面板" },
      { keys: "Ctrl+B", action: "折叠 / 展开左侧文件栏" },
      { keys: "Ctrl+\\", action: "折叠 / 展开中间查看栏" },
      { keys: "Ctrl+Shift+\\", action: "进入 / 退出审查专注" },
      { keys: "Ctrl+W", action: "关闭当前标签" },
      { keys: "Ctrl+Tab / Ctrl+Shift+Tab", action: "切换标签" },
      { keys: "Ctrl+1 ~ 9", action: "跳转第 N 个标签" },
      { keys: "← → / Home End", action: "调节面板宽度", note: "焦点在面板分隔条时" },
    ],
  },
  {
    id: "composer",
    title: "输入框",
    entries: [
      { keys: "Enter", action: "发送" },
      { keys: "Shift+Enter", action: "换行" },
      { keys: "↑ / ↓", action: "召回上一条 / 下一条历史输入", note: "光标在首行 / 末行时" },
      { keys: "Shift+Tab", action: "切换权限模式" },
      { keys: "Esc", action: "中断生成", note: "运行中且无弹层时" },
      { keys: "/", action: "唤出斜杠命令菜单", note: "行首输入；菜单内 ↑↓ 选择 · Tab/Enter 补全 · Esc 关闭" },
    ],
  },
  {
    id: "lists",
    title: "会话与列表",
    entries: [
      { keys: "↑ ↓", action: "移动选择", note: "文件搜索 · 会话拣选 · 恢复会话" },
      { keys: "Enter", action: "打开选中项" },
      { keys: "Esc", action: "关闭弹层" },
      { keys: "Del", action: "删除选中会话", note: "会话拣选器；Enter 确认 · Esc 取消" },
      { keys: "1 ~ 9", action: "直选第 N 条", note: "恢复会话弹窗" },
      { keys: "← → / Home End", action: "切换设置分区", note: "设置页分区导航" },
    ],
  },
];
