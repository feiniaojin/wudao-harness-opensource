// 静态扫描（2026-12-04 用户令：不要惰性规范文档，要工具强制）。
// 三档：error=门里红；warn=债务清单；off=存量面明确豁免（附理由）。
// 基线：core 包首扫 171 error / 12 warn——规则有效性的证据，非噪音。
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globalsPkg from "globals";

// engine 深导禁令（spec §5.5；P4 起两档）：
//   全局档——只放行声明的薄面出口（./protocol ./viewmodel ./ports，
//   core/trace 先例），其余深径一律禁（server/slack/web 等公共面消费方）；
//   cli 过渡档——额外放行到文件级的 engine 深径（P4 迁包 shim 经 exports
//   通配 "./*" re-export engine 实体；P5 收窄 shim 面后回归全局档）。
const ENGINE_DEEP_BAN = {
  regex: "^@wudao-org/engine/(?!(protocol|viewmodel|ports)(/|$))",
  message:
    "禁 @wudao-org/engine 深路径导入（spec §5.5）：非薄面（protocol/" +
    "viewmodel/ports）深径一律禁——engine 内部实体必经入口装配或薄面出口" +
    "（cli 的迁包 shim 过渡豁免见下方 cli 块）。",
};

export default tseslint.config(
  {
    ignores: [
      "**/dist/**", "**/node_modules/**", "**/target/**", "**/*.d.ts",
      "**/binaries/**", "**/sidecar-resources/**", "**/.omc/**", "**/.claude/**",
      "**/.superpowers/**", "**/.worktrees/**", "patches/**", "**/vendor/**",
      // workflow 方言脚本（引擎注入 args/log/task、顶层 return/await）——
      // 非 node 独立程序，本 lint 无法解析其语义。
      // （gaia-benchmark.mjs 双重转义坏档已于 2026-12-04 用户裁决删除）
      "scripts/gaia-runner.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // ---- 规模（行业硬线） ----
      "max-lines": ["error", { max: 1000, skipBlankLines: true, skipComments: true }],
      "max-depth": ["error", 5],
      "max-params": ["warn", 5],
      "max-statements": ["warn", 120],
      complexity: ["warn", 40],
      // ---- 类型纪律 ----
      "@typescript-eslint/no-explicit-any": "error",
      // 存量豁免：协议/JSON 解析天然 any——后续按包收紧（见 §6 债务表）
      "@typescript-eslint/no-unsafe-assignment": "off",
      "@typescript-eslint/no-unsafe-member-access": "off",
      "@typescript-eslint/no-unsafe-argument": "off",
      "@typescript-eslint/no-unsafe-return": "off",
      "@typescript-eslint/no-unsafe-call": "off",
      // 存量豁免：调用上游库的宽松签名（ink/zod 等）
      "@typescript-eslint/no-unnecessary-type-assertion": "warn",
      // 存量豁免：正则/Tokenizer 需要控制字符与代理对（unicode-security 有意为之）
      "no-control-regex": "off",
      "no-irregular-whitespace": ["error", { skipStrings: true, skipTemplates: true, skipComments: true }],
      // 存量豁免：TUI 宽字符处理需要代理对遍历
      "@typescript-eslint/no-misused-promises": "warn",
      "@typescript-eslint/no-floating-promises": ["warn", { ignoreVoid: true }],
      "@typescript-eslint/require-await": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      "@typescript-eslint/restrict-template-expressions": ["warn", { allowNumber: true, allowBoolean: true }],
      "@typescript-eslint/no-base-to-string": "warn",
      // ---- 卫生 ----
      eqeqeq: ["error", "smart"],
      "prefer-const": "error",
      "no-duplicate-imports": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-console": ["warn", { allow: ["error", "warn"] }],
      "no-debugger": "error",
      "no-var": "error",
      // 存量豁免：JSON/YAML 键名的双引号（协议面）
      "quote-props": "off",
    },
  },
  // ── 分层规则镜像（内核架构 P1 T1.3，2026-12-05）──────────────────────
  // 与 .dependency-cruiser.cjs（T1.1/T1.2）同源：spec §2 分层规则 + §5.5
  // engine 公共面。分工：depcruise 管解析后的依赖图（pnpm lint:layers 门），
  // ESLint 管字面 import——用 @typescript-eslint 版使 import type / export
  // type from 同样受罚（对齐 depcruise tsPreCompilationDeps）。
  // 存量豁免语义：全仓 grep 现状零深导——error 档、零豁免；将来出现存量时
  // 按 depcruise known-violations 同款棘轮处理（基线入册只许降），不静默放行。
  {
    // ── file-size-discipline 白名单（内核架构 P5 弧显式帽，2026-12-05）──
    // T5.2/T5.3 的验收线：protocol.ts 薄壳 ≤400（实到 92）；App.tsx ≤800
    // （P5 F2 收口：六族 hook 外提 + 六块 JSX 外抽后到帽——有效行 701 ≤ 800，
    //   max-lines 错误归零；物理行 1265 中 500 行是随迁的 ω99 设计 rationale
    //   注释，帽按 skipBlankLines/skipComments 有效行计）。
    files: ["packages/web/src/protocol.ts"],
    rules: {
      "max-lines": ["error", { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["packages/web/src/components/App.tsx"],
    rules: {
      "max-lines": ["error", { max: 800, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    rules: {
      // 全仓前瞻：@wudao-org/engine/* 深导一律禁（bare 过渡合法）。
      "@typescript-eslint/no-restricted-imports": ["error", {
        patterns: [ENGINE_DEEP_BAN],
      }],
    },
  },
  {
    // 入口层（cli/server/slack src）：core 深路径禁——与 depcruise 规则 5
    // （entries-no-core-internals）完全同语义：裸 @wudao-org/core 过渡合法
    // （P2 建 ports/ 后收紧到 ports 白名单）；例外 = exports 声明的公共
    // 子路径 ./trace。本块整覆全仓块的同名规则——engine 深径在 cli（含
    // tests）走过渡档放行（迁包 shim 面），server/slack 重申全局档。
    files: ["packages/cli/src/**", "packages/cli/tests/**", "packages/server/src/**", "packages/slack/src/**"],
    rules: {
      "@typescript-eslint/no-restricted-imports": ["error", {
        patterns: [
          {
            regex: "^@wudao-org/engine/.+/.+/",
            message:
              "cli 过渡档（P4 迁包）：engine 深径放行到文件级（shim " +
              "re-export 所需），目录三级以上深径仍禁。",
          },
          {
            regex: "^@wudao-org/engine/(?!(protocol|viewmodel|ports|outline|driver|services|commands|agents|peer|teams|workflow|memory|improve|extensions|mcp|computer|telemetry|doc|wiring)(/|$))",
            message:
              "cli 过渡档（P4 迁包）：engine 深径只放行已知顶层目录" +
              "（迁包 shim 的 re-export 目标面）。",
          },
          {
            regex: "^@wudao-org/core/(?!trace(?:/|$))",
            message:
              "入口层禁 @wudao-org/core 深路径导入（depcruise " +
              "entries-no-core-internals 同语义）：走包根 import；P2 建 ports/ " +
              "后走 ports。@wudao-org/core/trace 是 exports 公共子路径，合法。",
          },
        ],
      }],
    },
  },
  {
    files: ["**/tests/**", "**/*.test.ts", "**/*.test.tsx", "**/scripts/**", "apps/desktop/scripts/**", "**/*.mjs"],
    // node 全局（console/process/Buffer…）：flat config 无 env，脚本与测试面声明之
    languageOptions: { globals: { ...globalsPkg.node, Bun: "readonly" } },
    rules: {
      "max-lines": ["warn", { max: 2500, skipBlankLines: true, skipComments: true }],
      "max-statements": "off",
      "max-depth": "off",
      // 基准/探针脚本是顺序长脚本——2026-12-05 用户裁决：shim 的 64 分支
      // 方言表不拆，阈值放宽一档定 80；发布物（packages/src）仍是 40。
      "complexity": ["warn", 80],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-floating-promises": "off",
      "@typescript-eslint/no-misused-promises": "off",
      "no-console": "off",
      "@typescript-eslint/no-base-to-string": "off",
      "@typescript-eslint/no-unnecessary-type-assertion": "off",
      "prefer-const": "warn",
    },
  },
);
