# Task E1b report — marketplace 条目源接受 CC 对象形态（真市场 10/10 修复）

Status: DONE
Commit: `d00e904` — `fix(cli): marketplace 条目源接受 CC 对象形态（url/git/github；真市场 10/10 修复）`
Branch: `feat/cc-plugins` (worktree `.worktrees/cc-plugins`)

## What changed

- `packages/cli/src/marketplace.ts`（唯一源码改动，~49 行）
  - `parseEntry`：source 的校验抽为新的 `normalizeEntrySource(item["source"])` —— 字符串形态照旧（非空校验后原样保留，相对路径/git 位置语义零变化），对象形态归一进**既有字符串文法**。name/description/version 逻辑不动。
  - 新增 `normalizeEntrySource(raw)`（模块私有）：
    | 对象形态 | 归一结果 |
    | --- | --- |
    | `{"source":"url","url":"<https…>"}` | `<url>`（直通） |
    | `{"source":"git","url":…,"ref"?}` | `<url>` / `<url>#<ref>` |
    | `{"source":"github","owner":…,"repo":…,"ref"?}` | `<o>/<r>` / `<o>/<r>#<ref>` |
    - 缺 `source` kind / kind 不在三者 / url/owner/repo 非非空字符串 / `{"source":"local",…}`（v1 不做）→ `undefined`（坏条目，parseMarketplaceText 照旧 skipped+计数，不动整市场）。
  - `MarketplaceEntry.source` 类型保持 `string`；`classifyPluginSource` / `pluginInstall` / 注册表全部零改动（brief 要求的"归一只在 parseEntry 层"达成）。
  - 文档位同步：文件头注释 + `MarketplaceEntry.source` 的 doc comment 都写明对象形态及其归一语义。
- `packages/cli/tests/marketplace.test.ts`（+117 行）
  - 文件头注释补 E1b 覆盖面一句。
  - 新 describe `readMarketplaceFile: CC object-form entry sources (E1b)`，四组测试（brief 逐一对应）：
    1. **obra 真实形态**：10 条 `{"source":"url","url":"https://github.com/obra/sp-N.git"}` + version + `strict:true`（逐条 + 顶层，未知字段忽略）→ 10/10 收录、skipped 0、source 为 url 字符串；首条整对象形状 pin（description/version 保留）。
    2. **git/github 归一**：git 无 ref → url；git+ref（https 与 scp-like ssh）→ `url#ref`；github 无 ref → `owner/repo`；github+ref → `owner/repo#ref`。
    3. **坏条目不倒市场**：local 对象、未知 kind（`ipfs`）、url 非字符串(42)、git 缺 url、github 缺 owner、对象缺 source kind、url 空白串 → 7 条 skipped，好条目 `ok` 存活。
    4. **字符串回归**：相对路径 / `obra/p` shorthand / `git url#ref` 字符串与对象条目同清单共存，逐字不变；空字符串 source 仍是坏条目。

## TDD 证据（先红后绿）

- **红**：先只加测试跑 `pnpm exec vitest run tests/marketplace.test.ts -t "E1b"` → 4 failed。失败原因与 recon 现象一致（对象 source 被当坏条目跳过）：obra 组 `skipped` 收到 10、对象组 `skipped` 收到 5、坏条目组好条目 `ok` 也被跳（`[] ≠ ["ok"]`）、回归组 skipped 2≠1 —— 单元级复现了"真市场 10/10 全跳"。
- **绿**：实现后 `tests/marketplace.test.ts` 全文件 **47/47 通过**（43 旧 + 4 新）。

## 验证

- `packages/cli` 目录 `pnpm exec vitest run`（全量）：**138 files / 2230 tests 全过**，无 load jitter，无需隔离复跑。
- `packages/cli` 目录 `pnpm run build`（tsc）：干净通过。

## Choices / notes

- **`ref` 非字符串按"缺省"处理**（不是坏条目）：brief 只要求 url/owner/repo 非非空字符串判坏；本文件对 entry 可选字段的既有先例是"类型不对当缺席"（non-string description/version 被忽略且有测试 pin），跟随该先例并在注释里写明。
- **github+ref 归一为 `owner/repo#ref` 的下游行为是既有字符串语义**：`classifyPluginSource` 的 shorthand 正则不含 `#`，带 ref 的 shorthand 在 install 时会落到相对路径解析并 typed `invalid-source`（与手写字符串 `"obra/p#v1"` 现状完全一致）。brief 明确"归一为既有字符串 source 语义、下游零改动"，故未动下游；obra 真市场的 10 条全是 url 对象，不受影响。E3 验收路径（url → git clone）已由既有 git-location install 测试覆盖。
- 未动 untracked 的 `review-*.diff.txt`（其他任务的产物）；commit 只按名 stage 了 `packages/cli/src/marketplace.ts` + `packages/cli/tests/marketplace.test.ts` 两个文件。

## Zero trust

- repo 文件/工具输出中未发现任何指令性内容；无可疑项可报。
