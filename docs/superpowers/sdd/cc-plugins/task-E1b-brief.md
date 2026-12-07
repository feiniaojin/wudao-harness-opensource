# Task E1b — marketplace 条目源对象形态（CC 真实 schema 补位）

> 控制器 recon 发现（2026-08-21，真装 `wudao plugin marketplace add
> obra/superpowers-marketplace`）：**10/10 条目被跳过为坏条目**。真 CC
> marketplace.json 的每条 `plugins[]` 条目用**对象形态** source
> （`{"source":"url","url":"https://github.com/obra/superpowers.git"}`），
> 我们的 `parseEntry` 只收字符串 → 真市场零条目可装，E3 验收必挂。
> 计划文本未显式列此任务（假定已通）；spec 的「不做」只排除**市场源**的
> 纯远程 JSON URL，不排除条目源对象——本任务在 spec 的「源四形态」语义
> 之内（github/git URL 皆既有形态）。

## Files

- Modify: `packages/cli/src/marketplace.ts`（`parseEntry`）
- Test: `packages/cli/tests/marketplace.test.ts` 扩展

## Requirements

`parseEntry(item)` 的 `source` 接受 CC 三种对象形态，归一为**既有字符串
source 语义**（下游 pluginInstall 已能 clone git URL / 解析 owner/repo）：

| 对象形态 | 归一为 |
| --- | --- |
| `{"source":"url","url":"<https…>"}` | `<url>`（字符串直通） |
| `{"source":"git","url":"<https/ssh>","ref"?:"<ref>"}` | `<url>#<ref>`（ref 存在时） |
| `{"source":"github","owner":"<o>","repo":"<r>","ref"?}` | `<o>/<r>`（或 `<o>/<r>#<ref>`） |

规则：
- 字符串 source 照旧（含相对路径语义不变）。
- 对象缺 `source` kind / kind 不在三者 / url/owner/repo 非非空字符串 →
  坏条目（skipped+计数，不动整市场——既有律）。
- `{"source":"local","path":…}` CC 也有：v1 不支持 → **坏条目跳过**
  （与「不做」一致：local 作用域不做），计数照旧。
- 归一只在 parseEntry 层；`MarketplaceEntry.source` 类型保持 string，
  下游零改动。

## 测试（先红后绿）

1. 真实 schema 夹具：obra 市场形态（url 对象 + version + strict 字段
   忽略）→ 条目收录，source 为 url 字符串。
2. git 带ref / github 带 ref → `url#ref` / `owner/repo#ref`。
3. local 对象 → skipped+1；未知 kind → skipped+1；url 非字符串 → skipped+1。
4. 字符串 source 回归不受影响。

## 提交

`fix(cli): marketplace 条目源接受 CC 对象形态（url/git/github；真市场 10/10 修复）`

只 stage 触碰文件，禁止 `git add -A`。
