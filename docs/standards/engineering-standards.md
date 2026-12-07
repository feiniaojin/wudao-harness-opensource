# 工程规范（engineering standards）

> 起因（2026-12-04 用户）：数千行单文件「看起来就是一点规范都没有」。行业通用
> 规范不是可选项——本文件是可执行的规则，**每条都有对应的自动门**（没有门的规则
> 不写进来）。

## §1 文件规模（行业基线：200–400 行舒适，600 行警戒，1000 行硬线）

| 档 | 行数 | 要求 |
|---|---|---|
| 理想 | ≤ 400 | 单一职责一文件 |
| 警戒 | 400–600 | 必须有一段头注释写清职责边界与不拆的理由 |
| 硬线 | > 600 | **禁止新增**；存量进棘轮清单，只许减不许增 |
| 绝对线 | > 1000 | 必须拆（没有任何理由可豁免） |

当前杠杆：`packages/cli/tests/file-size-discipline.test.ts`（白名单 + 棘轮）。
缺口：它只管白名单里的文件，**未入册的新文件没有规模门** → 补 `max-lines` 全局门。

## §2 变更纪律（每次改动的四条硬要求）

1. **一文件一职责**：新功能优先新建文件；往 >600 行的文件里加逻辑 = 先拆再加。
2. **改前先读头注释**：每个模块顶部有一段「职责/边界/为什么这么设计」——
   没写的，改动时补上（本仓既有惯例，只是没成文）。
3. **不写死路径/名字**：跨包引用走解析或配置注入（`build-sea.mjs` 从 CLI
   包解析 `@wudao-org/companion` 的教训）。
4. **提交前跑改动面聚焦套件**（分钟级）；全量门仅发版前夜（见
   `full-suite-runs-user-gated`）。

## §3 类型与边界

- TS strict 全开，禁止 `any`（`unknown` + 收窄）；例外须注释说明。
- 跨包只经 `exports` 公共面；相对路径不得跨包（`../../packages/x` 是坏味道，
  桌面构建已因此翻车一次）。
- 纯函数与 IO 分离：可测的逻辑放在无 IO 的模块里（本仓 `protocol-commands.ts`
  /`pet-files.ts` 是正面样例）。
- 协议/线格式变化：字段只增不改；旧客户端兼容用「键缺席」（既有纪律）。

## §4 测试规范

- 测试名写**行为断言**不写实现细节（「切走后回前台 → 连接存活」）。
- 表驱动优先；同一断言的变体合并为 `it.each`。
- 不得依赖执行顺序/文件系统时序（今天 `rewind-turn` 的 teardown 竞态就是反例）。
- 异步清理前先排空队列（`await store.append(...)` 再 `rm` 的范式）。
- 端到端验收（jsdom 测不到的）必须进 e2e：几何/真 WebKit/连接生命周期。

## §5 注释规范

- 中文为主（本仓惯例），英文用于协议/上游引用。
- 「为什么」而不是「是什么」：解释取舍、踩过的坑、不明显的约束。
- 历史裁决进注释要带日期（`2026-12-04 报障：...`），便于回溯。

## §6 门清单（自动执行）

| 门 | 文件 | 管什么 |
|---|---|---|
| 文件规模棘轮 | `packages/cli/tests/file-size-discipline.test.ts` | 白名单只减不增 |
| 规模全局线 | 待建 `scripts/check-file-size.mjs` | 新增文件 ≤600，绝对线 1000 |
| 去 AI 味 | `deslop-gate.test.ts` / `o99-65-repl-deslop-gate.test.ts` | 注释/文案质量 |
| 孤儿 CSS | `packages/web/tests/orphan-css-gate.test.ts` | 死样式防回潮 |
| 设计语言 | `tests/design-language.test.tsx` | 视觉令牌与文案 |
| 版本位 | `scripts/check-version-positions.mjs` | 9 处版本一致 |
| 大脑私有 | 待建 `scripts/check-brain-private.mjs` | 公开仓无大脑源码 |

### §4 补（2026-12-05，ω99-268 教训）：拆分/外提弧的锚测纪律

外提弧的定点锚测必须覆盖**被迁家族的测试全集**（grep 家族名相关 test 文件），
否则收口必须跑全量——定点锚遗漏曾让 ω99-268 静默红 7 小时（T3.5 记忆三面
外提误删 wrapper 落地纪律，锚面不含 268），靠 P4 全量套件才兜出。

## §7 静态扫描（强制，非文档）

**TS**：`eslint.config.mjs`（flat config）+ `pnpm lint`
- 规模：`max-lines` 1000 error / 复杂度 / 深度 / 参数数
- 类型：`no-explicit-any` error（存量 @typescript-eslint/no-unsafe-* 按包收紧）
- 卫生：eqeqeq / prefer-const / no-duplicate-imports

**Rust**：`pnpm lint:rust`（`cargo clippy --all-targets -- -D warnings -W clippy::too_many_lines`）
- 规模：`clippy::too_many_lines`（阈值 100 行/函数，warning 经 -D warnings 升 error）
- 首扫基线 16 error 已清零（2026-12-04）：main()/handshake 拆函数、pet_layered 死代码 cfg 收口

**门**：`pnpm lint:all`（TS + Rust 两条串行）；接 release-gate 的 check 步之后。
**TS 基线**：core 首扫 181 problems（存量债务清单见 `eslint.config.mjs` 注释，分批清偿）。
