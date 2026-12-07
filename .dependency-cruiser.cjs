// dependency-cruiser 配置 —— 内核架构弧 P1（plan T1.1/T1.2）。
// 目标：把 docs/specs/2026-12-04-kernel-architecture.md §2 的分层规则变成机器强制。
//
// 运行方式（package.json `lint:layers`）：
//   depcruise packages apps/desktop/scripts scripts --config .dependency-cruiser.cjs
// 基线豁免走本文件的 options.knownViolations（内联引用
// .dependency-cruiser-known-violations.json，与 scripts/lint-baseline.json 同一
// 棘轮语义：存量入册只许降不许升，常规跑只报新增）。
// 基线再生（清偿后收口）：
//   ./node_modules/.bin/depcruise packages apps/desktop/scripts scripts \
//     --config .dependency-cruiser.cjs --baseline
//
// 设计约束（勿"优化"掉）：
// 1. `packages/*/dist` 是 gitignore 的构建产物（存在性不定）。规则一律
//    双形态匹配——resolved 路径形态（packages/<pkg>/…）与 unresolved 字面
//    speculator 形态（@wudao-org/<pkg>/…）都覆盖；且 from 一律排除 /dist/
//    （构建产物不作为违规起点，门不随构建状态漂移）。
// 2. `packages/cli` 的发布名是 `wudao-harness`（不是 @wudao-org/cli）——
//    所有指向"入口包 cli"的正则同时匹配两种名字。
// 3. `@wudao-org/engine`（P4 落地）与 `packages/engine` 目前不存在：
//    前瞻规则只做正则匹配、不要求包存在，天然空转，缺失不报错。
// 4. `../wudao-brain` 私有仓绝不在扫描路径里（lint:layers 的目录参数只含
//    仓内路径）；doNotFollow 保证即便经 companion 引用被解析到，也不深入。
"use strict";

const { existsSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

// 已知违规基线（存在则常规跑豁免，只报新增）。基线文件随仓库提交。
let knownViolations;
const baselineFile = join(__dirname, ".dependency-cruiser-known-violations.json");
if (existsSync(baselineFile)) {
  knownViolations = JSON.parse(readFileSync(baselineFile, "utf8"));
}

// —— 公共正则碎片 ——————————————————————————————————————————————
// from 起点排除 /dist/（见文件头约束 1）。
const SRC = (p) => `^(?!.*\\/dist\\/)${p}`;

// 某工作区包 X 的 import 目标，双形态（resolved 路径 | unresolved 字面量）：
//   resolved:  packages/X/… 或 node_modules/@wudao-org/X/…（pnpm 符号链接未被
//              realpath 归一时）
//   unresolved: 字面量 @wudao-org/X 或 @wudao-org/X/…
// pkgDir = packages/ 下的目录名；npmName = 发布名。
const PKG = (pkgDir, npmName) =>
  `(?:^packages\\/${pkgDir}\\/|^node_modules\\/${npmName}(?:\\/|$)|^${npmName.replace("/", "\\/")}(?:\\/|$))`;

// 六条规则按 spec §2 分层。命名与 docs/standards/layer-debt.md 一一对应。
const forbidden = [
  // ── 规则 1：no-circular（全部范围）─────────────────────────────
  // from 排除 /dist/：构建产物里的环是 src 环的镜像，不双计（文件头约束 1）。
  {
    name: "no-circular",
    comment:
      "任何循环依赖都不允许（spec 总则：依赖方向就是职责方向）。存量入基线，" +
      "只许降不许升。",
    severity: "error",
    from: {
      path: "^(?!.*\\/dist\\/)",
    },
    to: {
      circular: true,
    },
  },

  // ── 规则 2：core 无外部包 ─────────────────────────────────────
  // packages/core 不得 import 任何其它 @wudao-org/*（含 companion/companion-wiring）
  // 或 wudao-harness（cli）。对自身（@wudao-org/core 裸导入/子路径）不误报。
  // 这是 core/tests/no-companion-import.test.ts 宪法钉的泛化，现状零违规。
  {
    name: "core-no-workspace-deps",
    comment:
      "core 是领域层，对一切上层工作区包零依赖（宪法钉的泛化）。" +
      "core→companion 由 no-companion-import.test.ts 单独钉住。",
    severity: "error",
    from: {
      path: SRC("packages\\/core\\/"),
    },
    to: {
      path: [
        "^@wudao-org\\/(?!core(?:\\/|$))",
        "^node_modules\\/@wudao-org\\/(?!core(?:\\/|$))",
        "^wudao-harness(?:\\/|$)",
        "^node_modules\\/wudao-harness(?:\\/|$)",
        "^packages\\/(?!core\\/)[^\\/]+\\/",
      ],
    },
  },

  // ── 规则 3：adapters 不可 import engine/入口包 ────────────────
  // packages/providers、packages/browser 是 adapters；不得 import
  // engine（前瞻，P4 前不存在、空转）、cli（发布名 wudao-harness）、
  // server、slack。cli 的 @wudao-org/cli 名字也一并匹配（防将来改名）。
  {
    name: "adapters-no-engine-or-entries",
    comment:
      "adapters 只向下依赖 core（经 ports/），不得向上碰 engine 与入口包" +
      "（spec §2 规则 2/4）。",
    severity: "error",
    from: {
      path: SRC("packages\\/(?:providers|browser)\\/"),
    },
    to: {
      path: [
        PKG("engine", "@wudao-org/engine"),
        PKG("cli", "wudao-harness"),
        PKG("server", "@wudao-org/server"),
        PKG("slack", "@wudao-org/slack"),
        "^@wudao-org\\/cli(?:\\/|$)",
      ],
    },
  },

  // ── 规则 4：engine 不可 import adapters 具体路径（前瞻）────────
  // spec §2 规则 3：engine 只依赖 core；adapters 只经端口与注入进入 engine。
  // 因此 engine 对 providers/browser 的一切 import（包根与子路径）都算违规。
  // P4 之前 packages/engine 不存在，规则空转但在册。
  {
    name: "engine-no-adapters",
    comment:
      "engine 只依赖 core；adapters 一律构造期注入（spec §2 规则 3）。" +
      "前瞻规则：P4 前天然空转。",
    severity: "error",
    from: {
      path: SRC("packages\\/engine\\/"),
    },
    to: {
      path: [
        PKG("providers", "@wudao-org/providers"),
        PKG("browser", "@wudao-org/browser"),
      ],
    },
  },

  // ── 规则 5：入口包不可 import core 内部子路径 ─────────────────
  // packages/cli|server|slack 只可裸导入 @wudao-org/core（包根过渡合法态，
  // P2 建 ports/ 后收紧），不得 import @wudao-org/core/<深路径>
  // （如 @wudao-org/core/dist/loop.js）。core 的 exports 声明的公共子路径
  // ./trace（→ packages/core/dist/trace/index.js）不算内部路径。
  // resolved 与 unresolved 双形态；unresolved 时深子路径的字面量直接命中。
  {
    name: "entries-no-core-internals",
    comment:
      "入口包只走 core 公共面：包根 + exports 声明的子路径（./trace）。" +
      "dist/src 内部直入 = 越层。裸导入现阶段合法，P2 ports/ 落地后收紧。",
    severity: "error",
    from: {
      path: SRC("packages\\/(?:cli|server|slack)\\/"),
    },
    to: {
      path: [
        // 字面量形态：@wudao-org/core/<深路径>，例外 = exports 公共子路径 trace。
        "^@wudao-org\\/core\\/(?!trace(?:\\/|$))",
        // 符号链接形态：node_modules/@wudao-org/core/<深路径>。
        "^node_modules\\/@wudao-org\\/core\\/(?!trace(?:\\/|$))",
        // 解析后形态：packages/core/{src,dist}/<非公共入口文件>。
        "^packages\\/core\\/(?:src|dist)\\/(?!index\\.[cm]?js$)(?!trace\\/index\\.[cm]?js$)",
      ],
    },
  },

  // ── 规则 6：web 只可 import engine 的 viewmodel/协议类型出口（前瞻）─
  // spec §2 规则 5：web（View）只依赖 engine/viewmodel 的输出类型与
  // engine/transport 协议类型。engine 尚不存在，本版先钉"web 只许碰
  // @wudao-org/engine（其余工作区包一律禁）"；P4/P5 engine 落地后再把
  // 允许面收窄到 viewmodel/协议类型出口。packages/web 现状零工作区 import，
  // 规则空转但在册。
  {
    name: "web-only-engine-surface",
    comment:
      "web 是 View 层：只可 import engine 的 viewmodel/协议类型出口" +
      "（spec §2 规则 5）。engine 未建前先禁其余一切工作区包；" +
      "engine 建成后收窄到其 viewmodel/transport 出口。",
    severity: "error",
    from: {
      path: SRC("packages\\/web\\/"),
    },
    to: {
      path: [
        "^@wudao-org\\/(?!engine(?:\\/|$))",
        "^node_modules\\/@wudao-org\\/(?!engine(?:\\/|$))",
        "^wudao-harness(?:\\/|$)",
        "^node_modules\\/wudao-harness(?:\\/|$)",
        "^packages\\/(?!web\\/|engine\\/)[^\\/]+\\/",
      ],
    },
  },
];

module.exports = {
  forbidden,
  options: {
    // 不深入 npm 依赖与 ../wudao-brain 私有仓（边保留、内部不爬）——
    // 门的健康度只取决于本仓。
    doNotFollow: ["node_modules", "wudao-brain"],
    // 把 `import type` 的依赖也算进图：type-only 越层 import 同样是
    // 编译期耦合（preCompilationOnly 标记），不能从门缝里溜过去。
    tsPreCompilationDeps: true,
    ...(knownViolations
      ? {
          // 棘轮：常规跑豁免基线内违规（severity→ignore），只报新增。
          ignoreKnown: true,
          knownViolations,
        }
      : {}),
  },
};
