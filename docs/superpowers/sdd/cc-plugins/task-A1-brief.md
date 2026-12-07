### Task A1: 市场模块（源解析 + add/list/update/remove）

**Files:**
- Create: `packages/cli/src/marketplace.ts`
- Test: `packages/cli/tests/marketplace.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface MarketplaceEntry { readonly name: string; readonly description?: string; readonly source: string; readonly version?: string }
  export interface MarketplaceInfo { readonly name: string; readonly source: string; readonly addedAt: string; readonly description?: string }
  export type MarketSource = { kind: "github"; repo: string } | { kind: "git"; url: string; ref?: string } | { kind: "localDir"; path: string } | { kind: "localJson"; path: string };
  export function parseMarketSource(input: string): MarketSource | undefined;  // owner/repo | https/ssh url(#ref) | 存在目录 | 存在 .json
  export function readMarketplaceFile(root: string): { name: string; description?: string; plugins: readonly MarketplaceEntry[] }; // .claude-plugin/marketplace.json；未知字段忽略；坏插件条目剔除并计数
  export async function marketplaceAdd(source: string, opts?: { name?: string }, deps?: Deps): Promise<MarketplaceInfo>;   // clone(git)/copy(local)→ <globalHome>/marketplaces/<name>/；注册表 <globalHome>/marketplaces.json 追加
  export async function marketplaceList(deps?): Promise<readonly MarketplaceInfo[]>;
  export async function marketplaceUpdate(name: string, deps?): Promise<MarketplaceInfo>; // git pull / 本地 re-copy
  export async function marketplaceRemove(name: string, deps?): Promise<{ removedPlugins: readonly string[] }>; // 删目录+注销；连带卸载其装出的插件（返回名单供提示）
  ```
- git 操作经 `git clone [--depth 1] [--branch ref]`/`git -C dir pull --ff-only` 子进程；本地 git 夹具（`git init` 临时仓）做确定性测试，**不碰网络**。

- [ ] Step 1 失败测试：parseMarketSource 四形态+非法输入；readMarketplaceFile 未知字段忽略/坏条目剔除/缺 plugins 报错；本地目录市场 add→list→remove 全周期；本地 **git 仓夹具** add→目录存在+注册表一行→update（新 commit 后内容前进）→remove 连带；同名 add 幂等（报错带既有名）。
- [ ] Step 2 红 → Step 3 实现 → Step 4 绿 → Step 5 提交 `feat(cli): marketplace 模块——CC 兼容市场源解析与 add/list/update/remove（git+本地源，复制式）`

