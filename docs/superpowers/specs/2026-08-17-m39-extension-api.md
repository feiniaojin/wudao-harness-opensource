# M39 ExtensionAPI v1 — Design Spec(pi 扩展系统核心,范围收敛)

> Date: 2026-08-17. 来源:docs/research/07 候选 3/8/9(pi ExtensionAPI + transformContext + appendEntry)。自主决策。**显式信任模型:扩展是代码,加载即执行**(与 plugin"配置包"不同,README 双线写明)。

## API(cli `extensions/api.ts` + `loader.ts`)
- 扩展 = `.wudao/extensions/*.mjs`(纯 ESM,零构建)导出 `export default function wudaoExtension(api: ExtensionAPI): void | Promise<void>`;启动时动态 import,工厂 throw → 警告跳过(不崩 CLI);重名(文件名)去重。
- **ExtensionAPI v1 面**(全部可选注册,handler 全部 try/catch 隔离 —— 观察事件失败仅警告;拦截事件失败降级放行,与 hooks 语义一致):
  - `on(event, handler)`:事件 = `run_start | run_stop | prompt_submit | pre_tool_use | post_tool_use | pre_compact | post_compact`(载荷 JSON 可序列化形状;`pre_tool_use` 可返 `{block:true, reason}` 拦截,`prompt_submit` 可返改写串/block,`run_stop` 可返 block —— 与 hooks 同语义,扩展与配置 hooks 并联共用管线)。
  - `registerTool(tool)`:完整 Tool 对象(走 buildTool 同校验,fail-closed;工具名前缀 `ext_` 强制防碰撞;进权限管线);注册后加入工具集(数组尾部,KV 一次性变化与 defer 同理)。
  - `registerCommand(name, handler)`:斜杠命令 `/<name>`(builtin/plugin 名优先;handler 收 `(args, ctx)`,ctx 提供 `submit(text)`/`notice(text)`;禁止再注册 `skill:`/`plan` 等保留前缀)。
  - `appendEntry(type, data)` / `readEntries()`:会话条目读写(M35 appendEntry 底座)。
  - `meta`:只读 `{version, workspaceRoot, sessionId}`。
- **transformContext(pi 候选 8)暂不做**(投影改写风险大,v2 再上)。

## 验收
- 单测:加载/工厂抛错隔离/重名;七事件载荷与拦截语义(扩展与配置 hooks 并联顺序:配置先、扩展后);registerTool 校验/ext_ 前缀/权限管线接入/defer 不作用;registerCommand 冲突与保留前缀拒绝;appendEntry 往返。
- det-28:确定性 —— fixture 扩展(注册 echo 工具 + 拦截 run_command + 注册 /ext-cmd)全链路生效(scripted);扩展抛错不影响主流程。
- live:一个真实 .mjs 扩展(如 拒绝深夜 run_command 的演示 + /ext-hello)跑通。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 31);README 扩展章节 + 信任模型。

## 不做
provider 注册、UI renderer、transformContext、热重载、npm 分发。
