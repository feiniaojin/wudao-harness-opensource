### Task E3: README「插件与市场」+ 折入两个遗留 minor

**Files:**
- Modify: `README.md`（新节插入在 CC-plugin demo 之后、`## Security & trust` 之前，约 674 行处）
- Modify: `packages/cli/src/commands/plugins-command.ts:417` 附近（quote-aware tokenizer）
- Modify: `packages/web/src/components/SettingsPage.tsx:278-288` 附近（tabpanel a11y）
- Test: `packages/cli/tests/plugin-cli.test.ts`（tokenizer 用例）+ `packages/web/tests/`（SettingsPage a11y 用例）

**Step 1 — B1 minor: quote-aware slash tokenizer（先红后绿）**

`runPluginSlashCommand` 现以 `opts.args.trim().split(/\s+/)` 切词，带引号的
market source（如 `plugin marketplace add "file:///path with space"`）会保留
字面引号。改为支持单/双引号的 tokenizer：

```ts
function tokenizeArgs(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: '"' | "'" | null = null;
  let has = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch; has = true;
    } else if (/\s/.test(ch)) {
      if (cur !== "" || has) out.push(cur);
      cur = ""; has = false;
    } else cur += ch;
  }
  if (cur !== "" || has) out.push(cur);
  return out;
}
```

规则：引号内的空格不分词；成对引号包裹空串也产出一个空 token（`""` → `[""]`）；
未闭合引号到行尾（宽容，与 shell 交互习惯一致——测试钉死这个选择）。测试：
`file:///a b/c`（带引号→单 token、无引号→两 token）、`''` 空串 token、
未闭合 `'abc` → `["abc"]`、中文无引号分词不变。替换处保留原 trim 语义
（空串 → `[]`）。导出为纯函数供测试 import（命名 `tokenizeArgs`）。

**Step 2 — C2 minor: SettingsPage tabpanel a11y（先红后绿）**

现状（SettingsPage.tsx 278-288 附近）：tab 按钮有 `role="tab"` +
`aria-selected`，但无 `id`/`aria-controls`；面板无 `role="tabpanel"`。补：

- 每个 tab 按钮：`id={`settings-tab-${key}`}` +
  `aria-controls={`settings-panel-${key}`}`。
- 对应面板容器：`role="tabpanel"` + `id={`settings-panel-${key}`}` +
  `aria-labelledby={`settings-tab-${key}`}`。
- 键盘左右切换若已有则不动（不扩 scope）。

测试（web 测试文件，照现有 settings/plugin-tab 测试形态用
render+screen）：渲染后每个 `role="tab"` 有 aria-controls 指向存在的
`role="tabpanel"` id，且 tabpanel 的 aria-labelledby 回指 tab。

**Step 3 — README「插件与市场」节**

插入位置：CC-plugin demo 段之后、`## Security & trust`（约 674 行）之前。
节标题 `## Plugins & marketplace`。内容（中文，与 README 现有文风一致，
命令用代码块）：

1. **三入口命令表**（一行一入口，列：入口 / 命令 / 说明）：
   - REPL 斜杠：`/plugin …`（含 `/plugin marketplace …`；busy 守卫对删目录
     两 op 生效——uninstall、marketplace remove）
   - CLI：`wudao plugin …`（同面子命令：list/install/uninstall/enable/disable
     + marketplace add|list|update|remove；`--json` 单对象；exit 0/1/2）
   - 桌面 Web：设置页「插件」页签（市场/发现/已装三段；旧服务器降级提示
     「升级 wudao 后可用」）
2. **superpowers 实装三步**（真实可复制的命令序列）：
   ```bash
   wudao plugin marketplace add obra/superpowers-marketplace
   wudao plugin install superpowers@superpowers-marketplace
   # 会话内：/superpowers:<skill> 调用；SessionStart 钩子自举技能清单
   ```
3. **信任说明**（3-5 句）：市场/插件是第三方代码的载体——hooks 是命令执行
   缝、skills 的 `!cmd` 注入按 origin 分层（project/personal 可注入，plugin
   需信任判定）；装前看 `.claude-plugin/marketplace.json` 与 hooks/hooks.json；
   workspace 信任门（Hooks 2.0）与权限管线不受插件影响（deny-first 仍在前）。
   指向 `## Security & trust` 节。

不新增截图；不改动其他章节；长度控制在 ~60 行内。

**Step 3b — 同步 §Extensibility 里两处 M36 时代的陈旧句（新节与之矛盾必须一起改）：**

1. `README.md:478` 插件资产表 hooks 行现在是「unknown events warn + skip;
   CC `matcher` accepted but not applied」——E1 之后语义变了。改为：
   全 canonical 事件面（21 个 `on*`）+ CC 拼写（`SessionStart`/
   `UserPromptSubmit`/`Stop`/…经 HOOK_EVENT_MAP 映射，wudao 专属的
   `onTeammateIdle` 无 CC 拼写）；**CC 组级 `matcher` 透传到每条目并生效**
   （flat 条目自身 matcher 保留，own-over-group）。
2. `README.md:483` 信任段的「No marketplace is fetched — plugins arrive by
   clone/commit」——Batch A 起有市场了。改为：市场只是**发现层**（列条目、
   记来源），安装仍走 git clone/localDir 复制，**不执行任何市场代码、不拉
   tarball**；详见新节「Plugins & marketplace」。

**Step 4 — 验证 + 提交**

- cli：`cd packages/cli && pnpm exec vitest run tests/plugin-cli.test.ts` 绿；
  `pnpm exec tsc --noEmit` 干净。
- web：`cd packages/web && pnpm exec vitest run` 绿；`pnpm exec tsc --noEmit` 干净。
- 提交（worktree 根）：只 stage 触碰文件（README.md、
  packages/cli/src/commands/plugins-command.ts、
  packages/cli/tests/plugin-cli.test.ts、
  packages/web/src/components/SettingsPage.tsx、新增 web 测试文件），
  信息：`feat(docs+cli+web): README 插件与市场节 + B1 引号 tokenizer + C2 tabpanel a11y`

真装验收（marketplace add→install→会话内 SessionStart/技能调用/压缩重注入）
由控制器执行，不在本任务范围。
