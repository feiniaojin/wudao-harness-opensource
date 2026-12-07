# 活体系统 Plan 1：companion 包 + 果蝇三电路（潜意识层引擎）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 建立独立包 `packages/companion/`，实现 M-Fly spec 的三块果蝇子回路（MB 效价系统 / dFB 稳态压 / 选择 flip）+ 确定性积分器 + 解码器，全部纯函数、零依赖，验收对照果蝇实验定性曲线。

**Architecture:** 全部代码在 `packages/companion/src/circuits/` 下，纯函数 + 显式状态对象（无类、无定时器、无 IO）。文献参数集中在 `wiring/literature.ts`（带出处注释与 DEFAULTED 标注），动力学模块从 wiring 读参数——调参不改代码。解码器输出宪法规定的三种量（压力/效价/取舍），是后续 Plan 2（amplifier）的输入契约。

**Tech Stack:** TypeScript 5.6 strict / ESM / NodeNext；vitest 2.1.8；**零 npm 依赖、零 workspace 依赖**。

## Global Constraints（每个任务隐含遵守）

- 包名 `@wudao-org/companion`，version `0.5.11`（与 siblings 同步），`private: true`，`type: module`。
- tsconfig 继承 `../../tsconfig.base.json`（strict / NodeNext / rootDir src / outDir dist / composite）。
- 测试放 `packages/companion/tests/*.test.ts`；vitest 配置照抄 core 的形态。
- 相对导入一律带 `.js` 后缀（NodeNext house style，参照 core 源码）。
- **确定性红线**：无 Math.random / Date.now——随机只经 `createRng(seed)`，时间只经参数传入；同输入序列重放同输出。
- **零模型调用**：电路层不 import 任何 provider/model 代码。
- **零依赖红线**：`package.json` 的 dependencies/devDependencies 只允许 typescript + vitest。
- 文献参数：`status:"literature"` 必须带出处注释；不确定的用 `status:"defaulted"` + 兜底值（禁 TBD）。
- 注释诚实措辞：「连接组约束的子回路仿真」，不写「模拟果蝇大脑」。
- 每个文件头注释引用 spec：`M-Fly (docs/specs/2026-11-16-fly-connectome-motifs-design.md)` + 宪法 `M-Companion`。
- Commit 风格照仓库惯例：`feat(companion): 中文摘要`。

---

### Task 1: companion 包脚手架

**Files:**
- Create: `packages/companion/package.json`
- Create: `packages/companion/tsconfig.json`
- Create: `packages/companion/vitest.config.ts`
- Create: `packages/companion/src/index.ts`
- Test: `packages/companion/tests/smoke.test.ts`

**Interfaces:**
- Produces: 可被 workspace 解析的空包 `@wudao-org/companion`；`src/index.ts` 后续任务逐步导出。

- [ ] **Step 1: 写冒烟测试（先失败）**

`packages/companion/tests/smoke.test.ts`：

```ts
// Plan1 T1 — 包脚手架冒烟：包存在、ESM 可导入、零 workspace 依赖。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

describe("companion package scaffold", () => {
  it("package.json 声明零依赖（零 npm / 零 workspace）", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    expect(pkg.name).toBe("@wudao-org/companion");
    expect(pkg.dependencies).toBeUndefined();
    const dev = pkg.devDependencies ?? {};
    const allowed = new Set(["typescript", "vitest"]);
    for (const key of Object.keys(dev)) expect(allowed.has(key)).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run`
Expected: FAIL（找不到包/目录）

- [ ] **Step 3: 建脚手架文件**

`packages/companion/package.json`：

```json
{
  "name": "@wudao-org/companion",
  "version": "0.5.11",
  "private": true,
  "type": "module",
  "description": "wudao-harness 活体系统：连接组约束的果蝇子回路仿真（潜意识层）——M-Fly/M-Companion specs。",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
      "types": "./dist/index.d.ts",
      "import": "./dist/index.js"
    }
  },
  "files": ["dist"],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "devDependencies": {
    "typescript": "5.6.3",
    "vitest": "2.1.8"
  },
  "license": "MIT"
}
```

`packages/companion/tsconfig.json`：

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "tsBuildInfoFile": "dist/.tsbuildinfo",
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
```

`packages/companion/vitest.config.ts`：

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
```

`packages/companion/src/index.ts`：

```ts
// @wudao-org/companion — 活体系统（M-Companion 宪法约束，docs/specs/2026-11-16-companion-boundary-design.md）。
// Plan 1 只含 circuits（潜意识层动力学）；amplifier/接线在后续弧。
export const COMPANION_PACKAGE_VERSION = "0.5.11";
```

- [ ] **Step 4: 跑测试确认通过 + 构建绿**

Run: `cd packages/companion && pnpm vitest run && pnpm build`
Expected: 1 passed；tsc 无错误。

- [ ] **Step 5: Commit**

```bash
git add packages/companion
git commit -m "feat(companion): 包脚手架——@wudao-org/companion 空包（M-Fly Plan1 T1）"
```

---

### Task 2: FR 文献参数表 `wiring/literature.ts`

**Files:**
- Create: `packages/companion/src/circuits/wiring/literature.ts`
- Test: `packages/companion/tests/literature.test.ts`

**Interfaces:**
- Produces（后续所有动力学模块的唯一参数源）:
  - `type ValenceSign = -1 | 0 | 1`；`type ParamStatus = "literature" | "defaulted"`
  - `interface CompartmentSpec { name: string; sign: ValenceSign; danFamily: "PPL1"|"PAM"|"mixed"; danCount: number; mbonCount: number; signStatus: ParamStatus; note: string }`
  - `COMPARTMENTS: readonly CompartmentSpec[]`（15 个 canonical compartment，danCount 总和=21，mbonCount 总和=34）
  - `MB_PARAMS / DFB_PARAMS / FLIP_PARAMS`（见 Step 3 代码，字段为 const 断言字面量）

- [ ] **Step 1: 写 schema 失败测试**

`packages/companion/tests/literature.test.ts`：

```ts
// Plan1 T2 — 文献参数表 schema：计数守恒、符号域、状态标注完整。
import { describe, expect, it } from "vitest";
import { COMPARTMENTS, MB_PARAMS, DFB_PARAMS, FLIP_PARAMS } from "../src/circuits/wiring/literature.js";

describe("M-Fly wiring literature tables", () => {
  it("15 compartments；DAN 总数 21、MBON 总数 34（Aso et al. 2014 普查口径）", () => {
    expect(COMPARTMENTS).toHaveLength(15);
    expect(COMPARTMENTS.reduce((s, c) => s + c.danCount, 0)).toBe(21);
    expect(COMPARTMENTS.reduce((s, c) => s + c.mbonCount, 0)).toBe(34);
  });
  it("效价符号域合法且与 DAN 家族自洽（PPL1→−1，PAM→+1，mixed/未定→0）", () => {
    for (const c of COMPARTMENTS) {
      expect([-1, 0, 1]).toContain(c.sign);
      if (c.sign === -1) expect(c.danFamily).toBe("PPL1");
      if (c.sign === 1) expect(c.danFamily).toBe("PAM");
    }
  });
  it("每个条目带状态标注与说明（禁 TBD）", () => {
    for (const c of COMPARTMENTS) {
      expect(["literature", "defaulted"]).toContain(c.signStatus);
      expect(c.note.length).toBeGreaterThan(3);
      expect(c.note).not.toContain("TBD");
    }
  });
  it("MB 参数在验收带内：KC 2000、k=64（≈3.2% ∈ [2%,5%] 稀疏带）", () => {
    expect(MB_PARAMS.kcCount).toBe(2000);
    expect(MB_PARAMS.kcActiveK).toBe(64);
    const sparsity = MB_PARAMS.kcActiveK / MB_PARAMS.kcCount;
    expect(sparsity).toBeGreaterThanOrEqual(0.02);
    expect(sparsity).toBeLessThanOrEqual(0.05);
  });
  it("负记忆半衰期 > 正记忆半衰期（负强持久的文献定性）", () => {
    expect(DFB_PARAMS).toBeDefined();
    expect(MB_PARAMS.negHalfLifeMs).toBeGreaterThan(MB_PARAMS.posHalfLifeMs);
    expect(FLIP_PARAMS.hysteresisMargin).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/literature.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现参数表（FR 弧产出落点——执行本任务时按注释出处核对/修订数值，修订不改接口）**

`packages/companion/src/circuits/wiring/literature.ts`：

```ts
// M-Fly FR（docs/specs/2026-11-16-fly-connectome-motifs-design.md）——文献参数表。
// 结构普查出处：Aso, Sitaraman et al. 2014, eLife《Mushroom body output neurons encode
// valence and guide memory-based action selection》——15 compartment / 21 DAN / 34 MBON
// 细胞类型普查；效价符号按 PPL1（厌恶）/PAM（愉快）家族归属（同文及后续功能研究）。
// 诚实标注纪律：signStatus="literature"=注释所引文献有据；"defaulted"=FR 弧未钉定的
// 兜底值（语义安全：动力学代码 sign-agnostic，换表不改码）。FlyWire 原始边表不进仓库。
export type ValenceSign = -1 | 0 | 1;
export type ParamStatus = "literature" | "defaulted";

export interface CompartmentSpec {
  readonly name: string;
  readonly sign: ValenceSign;
  readonly danFamily: "PPL1" | "PAM" | "mixed";
  readonly danCount: number;
  readonly mbonCount: number;
  readonly signStatus: ParamStatus;
  readonly note: string;
}

// compartment 命名 = Aso 2014 希腊字母口径。danCount/mbonCount 按普查口径分摊
// （家族归属明确的条目 status=literature；α2/α'1 归属存疑 → defaulted）。
export const COMPARTMENTS: readonly CompartmentSpec[] = [
  // ---- PPL1 家族（厌恶强化；电击厌恶学习通路，Aso 2014 Fig. 谱系 +后续 PPL1 功能研究）----
  { name: "α3",   sign: -1, danFamily: "PPL1", danCount: 2, mbonCount: 3, signStatus: "literature", note: "PPL1-α3 电击厌恶强化" },
  { name: "α'2",  sign: -1, danFamily: "PPL1", danCount: 1, mbonCount: 3, signStatus: "literature", note: "PPL1-α'2 厌恶强化" },
  { name: "γ1",   sign: -1, danFamily: "PPL1", danCount: 1, mbonCount: 1, signStatus: "literature", note: "PPL1-γ1γ2 厌恶强化（合并条目；跨室 MBON 主室单计）" },
  { name: "γ2",   sign: -1, danFamily: "PPL1", danCount: 1, mbonCount: 1, signStatus: "literature", note: "PPL1-γ1γ2 厌恶强化（合并条目；跨室 MBON 主室单计）" },
  { name: "γ3",   sign: -1, danFamily: "PPL1", danCount: 1, mbonCount: 2, signStatus: "literature", note: "PPL1-γ3 厌恶强化" },
  { name: "α2",   sign: -1, danFamily: "PPL1", danCount: 1, mbonCount: 2, signStatus: "defaulted", note: "PPL1-α2α'2 归属存疑，FR 待核" },
  // ---- PAM 家族（愉快强化；糖奖赏通路）----
  { name: "β'2",  sign:  1, danFamily: "PAM", danCount: 3, mbonCount: 3, signStatus: "literature", note: "PAM-β'2 糖奖赏强化" },
  { name: "γ4",   sign:  1, danFamily: "PAM", danCount: 2, mbonCount: 2, signStatus: "literature", note: "PAM-γ4 糖奖赏强化" },
  { name: "γ5",   sign:  1, danFamily: "PAM", danCount: 2, mbonCount: 3, signStatus: "literature", note: "PAM-γ5 糖奖赏强化（含 γ5β'2a）" },
  { name: "β1",   sign:  1, danFamily: "PAM", danCount: 1, mbonCount: 2, signStatus: "literature", note: "PAM-β1 愉快强化" },
  { name: "β2",   sign:  1, danFamily: "PAM", danCount: 1, mbonCount: 2, signStatus: "literature", note: "PAM-β2 愉快强化" },
  { name: "β'1",  sign:  1, danFamily: "PAM", danCount: 1, mbonCount: 2, signStatus: "literature", note: "PAM-β'1 愉快强化" },
  { name: "α1",   sign:  1, danFamily: "PAM", danCount: 1, mbonCount: 3, signStatus: "literature", note: "PAM-α1 愉快强化" },
  // ---- 未定（defaulted 0——不参与效价池，直到 FR 钉定）----
  { name: "α'1",  sign:  0, danFamily: "mixed", danCount: 1, mbonCount: 2, signStatus: "defaulted", note: "归属未定，兜底不参与池" },
  { name: "α'3",  sign:  0, danFamily: "mixed", danCount: 2, mbonCount: 3, signStatus: "defaulted", note: "归属未定，兜底不参与池" },
];

// MB 动力学参数（数值多为 defaulted：定性性质来自文献，具体常数 FR 可调，接口不变）。
export const MB_PARAMS = {
  /** Kenyon 细胞数（成体 MB 量级，FlyWire 普查口径）。 */
  kcCount: 2000,
  /** 每 context 激活 KC 数（≈3.2%，落在 [2%,5%] 稀疏带验收内）。 */
  kcActiveK: 64,
  /** 多巴胺门控学习率。 */
  learnRate: 0.3,
  /** 突触权重上限。 */
  wMax: 1,
  /** 消退：无强化再暴露的被动衰减系数/次（0.88¹²≈0.22——12 次暴露后池值余 ~22%）。 */
  extinctionDecay: 0.12,
  /** 正记忆半衰期（愉快通道，defaulted——定性有据：正记忆弱于负）。 */
  posHalfLifeMs: 12 * 3600 * 1000,
  /** 负记忆半衰期（厌恶通道，defaulted——「一朝被蛇咬」负强持久）。 */
  negHalfLifeMs: 72 * 3600 * 1000,
} as const;

// dFB 稳态压（睡眠压力回路；时间常数为 defaulted，结构来自背扇形体睡眠驱动文献）。
// 量级标定：持续活动 ~10h 到 θhi、安静 ~4h 放电过半、隔日触发的节奏。
export const DFB_PARAMS = {
  /** 活动充压：每 ms 活动加多少压力（与 leak 平衡时 p*=1）。 */
  chargePerActivityMs: 4.5e-8,
  /** 安静放电：每 ms 放多少（1.0→0.5 约 4h）。 */
  dischargePerMs: 3.5e-8,
  /** 渗漏（压力自然回落，时间常数 ≈6h）。 */
  leakPerMs: 4.5e-8,
  /** 触发阈值（上位）。 */
  thetaHi: 0.8,
  /** 解除阈值（下位——滞回带）。 */
  thetaLo: 0.5,
  /** 压力上限。 */
  pMax: 1,
} as const;

// 选择 flip 回路（互抑 + 滞回；时间常数 defaulted）。
export const FLIP_PARAMS = {
  /** 挑战者需超出锁定者得分的比例（滞回带宽 15%）。 */
  hysteresisMargin: 0.15,
  /** 马斯洛层序 → 互抑权重基数（层 1 存续最高）。 */
  maslowLevels: 5,
} as const;
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/literature.test.ts`
Expected: PASS（5 项全绿）

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src packages/companion/tests
git commit -m "feat(companion): FR 文献参数表——15 compartment/21 DAN/34 MBON 带出处与 DEFAULTED 标注（M-Fly Plan1 T2）"
```

---

### Task 3: 确定性积分器 `integrator.ts`

**Files:**
- Create: `packages/companion/src/circuits/integrator.ts`
- Test: `packages/companion/tests/integrator.test.ts`

**Interfaces:**
- Produces:
  - `hashString(s: string): number`（32 位确定性哈希）
  - `createRng(seed: number | string): () => number`（mulberry32；**唯一随机源**）
  - `splitSteps(totalMs: number, maxStepMs: number): number[]`（积分步切分）

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/integrator.test.ts`：

```ts
// Plan1 T3 — 确定性积分器：哈希稳定、RNG 可重放、步切分单调覆盖。
import { describe, expect, it } from "vitest";
import { createRng, hashString, splitSteps } from "../src/circuits/integrator.js";

describe("deterministic integrator", () => {
  it("hashString 稳定且区分输入", () => {
    expect(hashString("ctx:a")).toBe(hashString("ctx:a"));
    expect(hashString("ctx:a")).not.toBe(hashString("ctx:b"));
  });
  it("createRng 同种子同序列（重放逐位相等），不同种子不同序列", () => {
    const a1 = createRng("seed-x"), a2 = createRng("seed-x"), b = createRng("seed-y");
    const s1 = Array.from({ length: 8 }, () => a1());
    const s2 = Array.from({ length: 8 }, () => a2());
    const sb = Array.from({ length: 8 }, () => b());
    expect(s1).toEqual(s2);
    expect(s1).not.toEqual(sb);
    for (const v of s1) expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThan(1);
  });
  it("splitSteps 覆盖总时长、每步 ≤ 上限、总和精确", () => {
    const steps = splitSteps(1000, 300);
    expect(steps.reduce((s, x) => s + x, 0)).toBe(1000);
    for (const st of steps) expect(st).toBeLessThanOrEqual(300);
    expect(splitSteps(0, 300)).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/integrator.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/integrator.ts`：

```ts
// M-Fly —— 确定性积分器：全包唯一随机源与时间步切分。
// 红线（M-Companion 宪法/Plan1 全局约束）：禁 Math.random / Date.now——随机只经
// createRng（mulberry32），时间只经参数；同序列重放同输出（验收=重放逐点相等）。
/** 32 位确定性字符串哈希（FNV-1a 变体——跨运行/跨平台稳定）。 */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32——[0,1) 确定性伪随机；companion 的唯一随机源。 */
export function createRng(seed: number | string): () => number {
  let a = typeof seed === "number" ? seed >>> 0 : hashString(seed);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 把 totalMs 切成 ≤maxStepMs 的定长步（尾步余量）——保证 ODE 式推进的稳定性。 */
export function splitSteps(totalMs: number, maxStepMs: number): number[] {
  if (totalMs <= 0) return [];
  const full = Math.floor(totalMs / maxStepMs);
  const rest = totalMs - full * maxStepMs;
  const steps = Array.from({ length: full }, () => maxStepMs);
  if (rest > 0) steps.push(rest);
  return steps;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/integrator.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/integrator.ts packages/companion/tests/integrator.test.ts
git commit -m "feat(companion): 确定性积分器——hashString/createRng(mulberry32)/splitSteps，唯一随机源（M-Fly Plan1 T3）"
```

---

### Task 4: 接线投影 `wiring/index.ts`（KC 稀疏投影 + 池导出）

**Files:**
- Create: `packages/companion/src/circuits/wiring/index.ts`
- Test: `packages/companion/tests/wiring.test.ts`

**Interfaces:**
- Consumes: `createRng/hashString`（Task 3）、`COMPARTMENTS/MB_PARAMS`（Task 2）
- Produces:
  - `interface ContextTuple { workspace: string; domain: string; actionClass: string; outcomeBand: string; dayOfWeek: number; hourBand: "morning"|"afternoon"|"evening"|"night"; daysSinceBucket: "d0"|"d3"|"d7"|"d30"|"older"|"none"; recalledMemoryTag?: string; workingHook?: string }`
  - `canonicalContext(t: ContextTuple): string`
  - `projectContext(t: ContextTuple): ReadonlySet<number>`（k=64 个 KC 下标）
  - `compartmentsOfSign(sign: ValenceSign): readonly CompartmentSpec[]`

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/wiring.test.ts`：

```ts
// Plan1 T4 — KC 稀疏投影：k=64 恒定、确定性、区分度、池导出自洽。
import { describe, expect, it } from "vitest";
import { canonicalContext, compartmentsOfSign, projectContext, type ContextTuple } from "../src/circuits/wiring/index.js";
import { MB_PARAMS } from "../src/circuits/wiring/literature.js";

const base: ContextTuple = {
  workspace: "w", domain: "build", actionClass: "edit", outcomeBand: "ok",
  dayOfWeek: 4, hourBand: "afternoon", daysSinceBucket: "d0",
};

describe("KC sparse projection", () => {
  it("恒定 k=64 且下标在界内", () => {
    const kc = projectContext(base);
    expect(kc.size).toBe(MB_PARAMS.kcActiveK);
    for (const i of kc) expect(i).toBeGreaterThanOrEqual(0), expect(i).toBeLessThan(MB_PARAMS.kcCount);
  });
  it("确定性：同元组重放同投影（Set 序无关——比对排序数组）", () => {
    const a = [...projectContext(base)].sort((x, y) => x - y);
    const b = [...projectContext({ ...base })].sort((x, y) => x - y);
    expect(a).toEqual(b);
  });
  it("区分度：不同元组投影大部分不同（重叠 < 20%）", () => {
    const a = projectContext(base);
    const c = projectContext({ ...base, domain: "test", dayOfWeek: 5 });
    let overlap = 0;
    for (const i of c) if (a.has(i)) overlap++;
    expect(overlap / MB_PARAMS.kcActiveK).toBeLessThan(0.2);
  });
  it("canonicalContext 键序稳定（可选字段缺席可复现）", () => {
    expect(canonicalContext(base)).toBe(canonicalContext(base));
    expect(canonicalContext({ ...base, workingHook: "x" })).not.toBe(canonicalContext(base));
  });
  it("compartmentsOfSign 池自洽：厌恶/愉快池非空且来自 COMPARTMENTS", () => {
    const neg = compartmentsOfSign(-1), pos = compartmentsOfSign(1);
    expect(neg.length).toBeGreaterThan(0);
    expect(pos.length).toBeGreaterThan(0);
    expect(compartmentsOfSign(0).every((c) => c.danFamily === "mixed")).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/wiring.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/wiring/index.ts`：

```ts
// M-Fly —— 接线投影：上下文元组 → KC 稀疏编码（果蝇触角叶→Kenyon 随机投影的工程同构），
// 以及 compartment 池导出。M-Remember 扩容字段（时间特征/召回特征/工作记忆钩子）已入元组。
import { createRng, hashString } from "../integrator.js";
import { COMPARTMENTS, MB_PARAMS, type CompartmentSpec, type ValenceSign } from "./literature.js";

/** M-Remember（docs/specs/2026-11-16-memory-integration-design.md）扩容后的上下文元组。 */
export interface ContextTuple {
  readonly workspace: string;
  readonly domain: string;
  readonly actionClass: string;
  readonly outcomeBand: string;
  readonly dayOfWeek: number;
  readonly hourBand: "morning" | "afternoon" | "evening" | "night";
  readonly daysSinceBucket: "d0" | "d3" | "d7" | "d30" | "older" | "none";
  readonly recalledMemoryTag?: string;
  readonly workingHook?: string;
}

/** 确定性序列化（键序固定；可选字段缺席=省略——字节可复现）。 */
export function canonicalContext(t: ContextTuple): string {
  const parts: string[] = [
    `ws=${t.workspace}`, `dom=${t.domain}`, `act=${t.actionClass}`, `out=${t.outcomeBand}`,
    `dow=${t.dayOfWeek}`, `hr=${t.hourBand}`, `dsb=${t.daysSinceBucket}`,
  ];
  if (t.recalledMemoryTag !== undefined) parts.push(`mem=${t.recalledMemoryTag}`);
  if (t.workingHook !== undefined) parts.push(`hook=${t.workingHook}`);
  return parts.join("|");
}

/** 上下文 → k=64 个 KC 下标（种子化部分洗牌——同元组恒同投影）。 */
export function projectContext(t: ContextTuple): ReadonlySet<number> {
  const rng = createRng(hashString(canonicalContext(t)));
  const pool = Array.from({ length: MB_PARAMS.kcCount }, (_, i) => i);
  const picked = new Set<number>();
  for (let n = 0; n < MB_PARAMS.kcActiveK; n++) {
    const j = n + Math.floor(rng() * (pool.length - n));
    const tmp = pool[n]!;
    pool[n] = pool[j]!;
    pool[j] = tmp;
    picked.add(pool[n]!);
  }
  return picked;
}

/** 按效价符号取 compartment 池（动力学代码 sign-agnostic 的前提）。 */
export function compartmentsOfSign(sign: ValenceSign): readonly CompartmentSpec[] {
  return COMPARTMENTS.filter((c) => c.sign === sign);
}

export { COMPARTMENTS, MB_PARAMS } from "./literature.js";
export type { CompartmentSpec, ValenceSign } from "./literature.js";
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/wiring.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/wiring/index.ts packages/companion/tests/wiring.test.ts
git commit -m "feat(companion): KC 稀疏投影——上下文元组→k=64 KC 确定性投影+池导出（M-Fly Plan1 T4）"
```

---

### Task 5: MB 效价系统 `mb-valence.ts`

**Files:**
- Create: `packages/companion/src/circuits/mb-valence.ts`
- Test: `packages/companion/tests/mb-valence.test.ts`

**Interfaces:**
- Consumes: `projectContext/compartmentsOfSign/ContextTuple`（Task 4）、`MB_PARAMS/ValenceSign`（Task 2）
- Produces:
  - `interface MbState { weights: Float64Array; lastEventAtMs: Float64Array }`（weights 长 `kcCount × nComp`，行主序 `k*nComp+c`；lastEventAtMs 长 `kcCount × nComp`，行主序同 weights——per-synapse 衰减锚点，跨语境不串扰）
  - `createMbState(): MbState`
  - `interface MbTrainInput { tuple: ContextTuple; sign: ValenceSign; strength: number; nowMs: number }`
  - `mbTrain(state: MbState, input: MbTrainInput): MbState`（多巴胺门控增强——不可变，返回新状态）
  - `mbExpose(state: MbState, tuple: ContextTuple, nowMs: number): MbState`（消退：无强化再暴露被动衰减）
  - `readValence(state: MbState, tuple: ContextTuple, nowMs: number): { approach: number; avoid: number; valenceDelta: number }`

- [ ] **Step 1: 写失败测试（对照果蝇实验的三条定性验收）**

`packages/companion/tests/mb-valence.test.ts`：

```ts
// Plan1 T5 —— MB 效价系统验收 = 果蝇实验定性曲线（M-Fly spec 验收 1-4）。
import { describe, expect, it } from "vitest";
import { createMbState, mbExpose, mbTrain, readValence } from "../src/circuits/mb-valence.js";
import type { ContextTuple } from "../src/circuits/wiring/index.js";

const HOUR = 3600 * 1000;
const ctxA: ContextTuple = { workspace: "w", domain: "d", actionClass: "a", outcomeBand: "b", dayOfWeek: 1, hourBand: "morning", daysSinceBucket: "d0" };
const ctxB: ContextTuple = { ...ctxA, domain: "other" };

describe("MB acquisition / extinction / asymmetry", () => {
  it("厌恶训练→回避：训后 ctxA 效价显著为负且低于未训 ctxB（果蝇厌恶条件反射）", () => {
    let st = createMbState();
    for (let i = 0; i < 3; i++) st = mbTrain(st, { tuple: ctxA, sign: -1, strength: 1, nowMs: i * HOUR });
    const a = readValence(st, ctxA, 3 * HOUR);
    const b = readValence(st, ctxB, 3 * HOUR);
    expect(a.valenceDelta).toBeLessThan(-0.05);
    expect(a.valenceDelta).toBeLessThan(b.valenceDelta);
  });
  it("消退：无强化重复暴露→效价单调回升、回避池余量收敛到首次的 40% 以下", () => {
    let st = createMbState();
    for (let i = 0; i < 3; i++) st = mbTrain(st, { tuple: ctxA, sign: -1, strength: 1, nowMs: i * HOUR });
    const readings: number[] = [];
    let firstAvoid = Infinity;
    for (let e = 0; e < 12; e++) {
      st = mbExpose(st, ctxA, (3 + e) * HOUR);
      const r = readValence(st, ctxA, (3 + e) * HOUR);
      if (e === 0) firstAvoid = r.avoid;
      readings.push(r.valenceDelta);
    }
    for (let i = 1; i < readings.length; i++) expect(readings[i]!).toBeGreaterThan(readings[i - 1]!);
    const finalQ = readValence(st, ctxA, 15 * HOUR);
    expect(finalQ.avoid).toBeLessThanOrEqual(firstAvoid * 0.4);
  });
  it("负正不对称：同强度训练后延迟读取，|负效价| > |正效价|（负记忆更持久）", () => {
    let neg = createMbState(), pos = createMbState();
    neg = mbTrain(neg, { tuple: ctxA, sign: -1, strength: 1, nowMs: 0 });
    pos = mbTrain(pos, { tuple: ctxA, sign: 1, strength: 1, nowMs: 0 });
    const at = 48 * HOUR; // 4×正半衰期 vs 0.67×负半衰期
    const nv = readValence(neg, ctxA, at).valenceDelta;
    const pv = readValence(pos, ctxA, at).valenceDelta;
    expect(Math.abs(nv)).toBeGreaterThan(Math.abs(pv) * 1.5);
  });
  it("确定性：同训练序列重放→读数逐位相等", () => {
    const run = () => {
      let st = createMbState();
      st = mbTrain(st, { tuple: ctxA, sign: -1, strength: 1, nowMs: 0 });
      st = mbExpose(st, ctxA, HOUR);
      return readValence(st, ctxA, 2 * HOUR).valenceDelta;
    };
    expect(run()).toBe(run());
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/mb-valence.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/mb-valence.ts`：

```ts
// M-Fly —— 蕈形体（MB）效价系统：KC 稀疏编码 × 多巴胺门控 KC→MBON 可塑性 →
// 趋近/回避池比值读出。机制出处：Aso et al. 2014（compartment 效价谱系）；
// 厌恶/消退/负正不对称的定性性质见 spec 验收 1-3。纯函数、不可变状态、零随机。
import { MB_PARAMS, type ValenceSign } from "./wiring/literature.js";
import { compartmentsOfSign, projectContext, type ContextTuple } from "./wiring/index.js";

const N_COMP = ... // 由 COMPARTMENTS.length 派生——见下（用 compartmentsOfSign 全表）

export interface MbState {
  /** KC×compartment 突触权重（行主序 k*nComp+c）。 */
  readonly weights: Float64Array;
  /** 每 KC×compartment 突触最近强化时间（行主序 k*nComp+c，同 weights——per-synapse 衰减锚点）。 */
  readonly lastEventAtMs: Float64Array;
}

export function createMbState(): MbState {
  return {
    weights: new Float64Array(MB_PARAMS.kcCount * N_COMP),
    lastEventAtMs: new Float64Array(MB_PARAMS.kcCount * N_COMP),
  };
}

export interface MbTrainInput {
  readonly tuple: ContextTuple;
  readonly sign: ValenceSign;
  readonly strength: number;
  readonly nowMs: number;
}

/** 多巴胺门控增强：该符号族的 compartment 上，激活 KC 的突触 Δw=η·strength·(wMax−w)。 */
export function mbTrain(state: MbState, input: MbTrainInput): MbState {
  const kcs = projectContext(input.tuple);
  const comps = compartmentsOfSign(input.sign);
  const w = Float64Array.from(state.weights);
  const t = Float64Array.from(state.lastEventAtMs);
  for (const k of kcs) {
    for (const c of comps) {
      const idx = k * N_COMP + c.index;
      w[idx] = w[idx]! + MB_PARAMS.learnRate * input.strength * (MB_PARAMS.wMax - w[idx]!);
      t[idx] = input.nowMs; // per-synapse 锚点：随权重更新同址刷新
    }
  }
  return { weights: w, lastEventAtMs: t };
}

/** 消退：无强化再暴露——该上下文激活 KC 上的权重被动衰减（context 特异性）。 */
export function mbExpose(state: MbState, tuple: ContextTuple, nowMs: number): MbState {
  const kcs = projectContext(tuple);
  const w = Float64Array.from(state.weights);
  for (const k of kcs) {
    for (let c = 0; c < N_COMP; c++) {
      const idx = k * N_COMP + c;
      w[idx] = w[idx]! * (1 - MB_PARAMS.extinctionDecay);
    }
  }
  return { weights: w, lastEventAtMs: Float64Array.from(state.lastEventAtMs) };
}

/** 惰性衰减的有效权重：w·0.5^((now−lastEvent)/halfLife(comp))。 */
function effective(state: MbState, k: number, c: number, nowMs: number, negHalf: number, posHalf: number): number {
  const raw = state.weights[k * N_COMP + c]!;
  if (raw === 0) return 0;
  const comp = compartmentsOfSign(-1).concat(compartmentsOfSign(1)).find((x) => x.index === c)!;
  const half = comp.sign === -1 ? negHalf : posHalf;
  const dt = Math.max(0, nowMs - state.lastEventAtMs[k * N_COMP + c]!);
  return raw * Math.pow(0.5, dt / half);
}

/** 池比值读出：approach/avoid 归一化后差值即效价增量（M-Within 的输入）。 */
export function readValence(
  state: MbState,
  tuple: ContextTuple,
  nowMs: number,
): { approach: number; avoid: number; valenceDelta: number } {
  const kcs = projectContext(tuple);
  const pos = compartmentsOfSign(1), neg = compartmentsOfSign(-1);
  let approach = 0, avoid = 0;
  for (const k of kcs) {
    for (const c of pos) approach += effective(state, k, c.index, nowMs, MB_PARAMS.negHalfLifeMs, MB_PARAMS.posHalfLifeMs);
    for (const c of neg) avoid += effective(state, k, c.index, nowMs, MB_PARAMS.negHalfLifeMs, MB_PARAMS.posHalfLifeMs);
  }
  const norm = MB_PARAMS.kcActiveK;
  const a = approach / norm, v = avoid / norm;
  return { approach: a, avoid: v, valenceDelta: (a - v) / (1 + a + v) };
}
```

**实现注意（执行者必读）**：上面伪码里 compartment 的 `.index` 字段——`literature.ts` 的 `CompartmentSpec` 没有 index。执行时在 `mb-valence.ts` 内部自建 `const COMP_INDEX: ReadonlyMap<string, number>`（name→下标，遍历 COMPARTMENTS 赋号），`N_COMP = COMPARTMENTS.length`；`effective()` 用该映射查 sign 与 halfLife，不要给 literature.ts 加字段（参数表保持纯数据）。`COMPARTMENTS` 从 `wiring/index.ts` re-export 引入。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/mb-valence.test.ts`
Expected: PASS（4 项：acquisition / extinction 单调 / 不对称 / 重放相等）

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/mb-valence.ts packages/companion/tests/mb-valence.test.ts
git commit -m "feat(companion): MB 效价系统——KC×compartment 门控可塑性+池比值读出，厌恶训练/消退/负正不对称过验收（M-Fly Plan1 T5）"
```

---

### Task 6: dFB 稳态压 `dfb-pressure.ts`

**Files:**
- Create: `packages/companion/src/circuits/dfb-pressure.ts`
- Test: `packages/companion/tests/dfb-pressure.test.ts`

**Interfaces:**
- Consumes: `DFB_PARAMS`（Task 2）、`splitSteps`（Task 3）
- Produces:
  - `interface DfbState { pressure: number; firing: boolean }`
  - `interface DfbInput { activityMs: number; idleMs: number; quietMs: number }`（activity=engaged 墙钟：run 在途或用户轮后 10min 内——**beat 不计入**（防自我充压回路）；idle=清醒空闲只渗漏；quiet=安静时段渗漏+放电。口径的接线实现属 Plan 3，本契约先冻结）
  - `createDfbState(): DfbState`
  - `dfbAdvance(state: DfbState, input: DfbInput): { state: DfbState; fired: boolean }`
  - **语义（连续量原则，宪法不变量 13）**：`firing`=**电平**（疲惫读出——表达强度与 beat 节奏随压力**连续**变化）；`fired`=**沿事件**（恰好一次 → 一次"自我关照" beam）。**无行为档位**——"疲惫带/马拉松"这类词不进代码；测试只验证生理动力学量级，不定义行为。

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/dfb-pressure.test.ts`：

```ts
// Plan1 T6 —— dFB 稳态压验收（M-Fly spec 验收 5 + 语义钉死版）：
// 充/放/滞回/恰好一次触发/重放 + 现实日循环生理量级（每日 6h 活动不过阈、日末压力达高位、安静放电归零）。
import { describe, expect, it } from "vitest";
import { createDfbState, dfbAdvance } from "../src/circuits/dfb-pressure.js";
import { DFB_PARAMS } from "../src/circuits/wiring/literature.js";

const MIN = 60 * 1000;
const H = 60 * MIN;

describe("dFB homeostatic pressure", () => {
  it("活动充压：8 小时活动后压力达生理高位（< pMax 封顶）", () => {
    let st = createDfbState();
    st = dfbAdvance(st, { activityMs: 8 * H, idleMs: 0, quietMs: 0 }).state;
    expect(st.pressure).toBeGreaterThan(0.4);
    expect(st.pressure).toBeLessThanOrEqual(DFB_PARAMS.pMax);
  });
  it("持续充压过阈：连续活动恰好 fired 一次；firing 电平持续（滞回锁存）", () => {
    let st = createDfbState();
    let fires = 0;
    for (let i = 0; i < 60 * 24; i++) {
      const r = dfbAdvance(st, { activityMs: MIN, idleMs: 0, quietMs: 0 });
      if (r.fired) fires++;
      st = r.state;
    }
    expect(fires).toBe(1);
    expect(st.firing).toBe(true);
  });
  it("安静放电：放电窗口压力非增（放电可触底钳 0）且不触发；降到 θlo 以下解除 firing", () => {
    let st = createDfbState();
    for (let i = 0; i < 60 * 24; i++) st = dfbAdvance(st, { activityMs: 60 * MIN, idleMs: 0, quietMs: 0 }).state;
    expect(st.firing).toBe(true);
    const readings: number[] = [];
    let firedDuringQuiet = 0;
    for (let i = 0; i < 60 * 8; i++) {
      const r = dfbAdvance(st, { activityMs: 0, idleMs: 0, quietMs: MIN });
      if (r.fired) firedDuringQuiet++;
      st = r.state;
      readings.push(st.pressure);
    }
    expect(firedDuringQuiet).toBe(0);
    for (let i = 1; i < readings.length; i++) expect(readings[i]!).toBeLessThanOrEqual(readings[i - 1]!);
    expect(st.firing).toBe(false); // 已泄到 θlo 下
  });
  it("现实日循环：每日 6h 活动+9h 空闲+9h 安静 → 三日零触发、日末压力达高位(≥0.4)、晨间近零(<0.1)——生理动力学量级验证", () => {
    let st = createDfbState();
    let fires = 0;
    const dayEnd: number[] = [];
    const mornings: number[] = [];
    for (let d = 0; d < 3; d++) {
      for (let i = 0; i < 6; i++) {
        const r = dfbAdvance(st, { activityMs: 60 * MIN, idleMs: 0, quietMs: 0 });
        if (r.fired) fires++;
        st = r.state;
      }
      dayEnd.push(st.pressure); // 日末（活动后）
      st = dfbAdvance(st, { activityMs: 0, idleMs: 9 * H, quietMs: 0 }).state; // 白天空闲=只渗漏
      st = dfbAdvance(st, { activityMs: 0, idleMs: 0, quietMs: 9 * H }).state; // 夜间安静=放电
      mornings.push(st.pressure); // 晨间（睡饱后）
    }
    expect(fires).toBe(0); // 每日 6h 不过阈（持续 ~10h 才过）——动力学量级，非行为规则
    for (const p of dayEnd) expect(p).toBeGreaterThanOrEqual(0.4); // 充压达高位
    for (const p of mornings) expect(p).toBeLessThan(0.1); // 放电归零
  });
  it("确定性：同输入序列重放→状态序列逐点相等", () => {
    const run = () => {
      let st = createDfbState();
      const trace: number[] = [];
      for (let i = 0; i < 20; i++) {
        st = dfbAdvance(st, { activityMs: 30 * MIN, idleMs: 5 * MIN, quietMs: i % 3 === 0 ? 10 * MIN : 0 }).state;
        trace.push(st.pressure);
      }
      return trace;
    };
    expect(run()).toEqual(run());
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/dfb-pressure.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/dfb-pressure.ts`：

```ts
// M-Fly —— dFB（背扇形体）睡眠压力回路：渗漏累积器 + 滞回触发。结构出处：果蝇
// 睡眠稳态文献（背扇形体睡眠驱动/中央复合体连接组）；时间常数 defaulted（FR 可调）。
// 语义：活动充压、安静（=它的睡眠时段）放电、渗漏回落；θhi 触发（沿事件恰好一次）、
// θlo 解除——滞回防打嗝式重复触发。纯函数、不可变。
import { splitSteps } from "./integrator.js";
import { DFB_PARAMS } from "./wiring/literature.js";

export interface DfbState {
  readonly pressure: number;
  readonly firing: boolean;
}

export interface DfbInput {
  /** 活动（engaged）墙钟 ms——口径：run 在途或用户轮后 10min 内（Plan 3 接线契约）；beat 不计入（防自我充压回路）。 */
  readonly activityMs: number;
  /** 清醒空闲 ms（非活动非安静）——只渗漏，午后空档缓慢回落。 */
  readonly idleMs: number;
  /** 安静时段（=它的睡眠，quiet hours）ms——渗漏+放电。 */
  readonly quietMs: number;
}

export function createDfbState(): DfbState {
  return { pressure: 0, firing: false };
}

/** 单周期推进：activity → idle → quiet 三段各自切 ≤1min 步（同周期内语义顺序稳定）。
 *  语义：firing=疲惫电平（表达面困态+beat 节奏放缓）；fired=沿事件（恰好一次→自我关照 beam）。 */
export function dfbAdvance(state: DfbState, input: DfbInput): { state: DfbState; fired: boolean } {
  const STEP = 60 * 1000;
  let p = state.pressure;
  let firing = state.firing;
  let fired = false;
  const run = (ms: number, phase: "activity" | "idle" | "quiet"): void => {
    for (const step of splitSteps(ms, STEP)) {
      p = p + (phase === "activity" ? DFB_PARAMS.chargePerActivityMs * step : 0)
            - (phase === "quiet" ? DFB_PARAMS.dischargePerMs * step : 0)
            - DFB_PARAMS.leakPerMs * step * p;
      p = Math.min(DFB_PARAMS.pMax, Math.max(0, p));
      if (!firing && p >= DFB_PARAMS.thetaHi) { firing = true; fired = true; }
      if (firing && p <= DFB_PARAMS.thetaLo) firing = false;
    }
  };
  run(input.activityMs, "activity");
  run(input.idleMs, "idle");
  run(input.quietMs, "quiet");
  return { state: { pressure: p, firing }, fired };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/dfb-pressure.test.ts`
Expected: PASS（若 8h 充压断言的量级不达 0.05，调 `chargePerActivityMs` 兜底值直至通过——只改 literature.ts 数值，不改接口与代码）

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/dfb-pressure.ts packages/companion/tests/dfb-pressure.test.ts
git commit -m "feat(companion): dFB 稳态压——渗漏累积+滞回触发沿恰好一次，充/放/锁存过验收（M-Fly Plan1 T6）"
```

---

### Task 7: 选择 flip `choice-flip.ts`

**Files:**
- Create: `packages/companion/src/circuits/choice-flip.ts`
- Test: `packages/companion/tests/choice-flip.test.ts`

**Interfaces:**
- Consumes: `FLIP_PARAMS`（Task 2）
- Produces:
  - `type DriveId = "survive" | "order" | "belong" | "esteem" | "grow"`（M-Drive 五驱动，层序 1-5）
  - `interface FlipCandidate { id: string; drive: DriveId; deficit: number }`（deficit ∈ [0,1]）
  - `interface FlipState { locked: string | null; lockScore: number }`
  - `type UnlockEvent = "completed" | "significant" | null`
  - `flipArbitrate(candidates: readonly FlipCandidate[], state: FlipState, unlock?: UnlockEvent): { winner: string | null; state: FlipState }`
  - 记分规则：`score = deficit × (maslowLevels + 1 − layer(drive))`（层 1 存续权重最高——马斯洛层序=互抑权重）

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/choice-flip.test.ts`：

```ts
// Plan1 T7 —— flip 仲裁验收（M-Fly spec 验收 6）：滞回抑制近分切换/锁定期稳定/显著事件解锁/层序权重。
import { describe, expect, it } from "vitest";
import { createFlipState, flipArbitrate, type FlipCandidate } from "../src/circuits/choice-flip.js";

const c = (id: string, drive: FlipCandidate["drive"], deficit: number): FlipCandidate => ({ id, drive, deficit });

describe("choice flip arbitration", () => {
  it("无锁：层序权重生效——低层（存续）压过高层（成长）同亏欠", () => {
    const r = flipArbitrate([c("g", "grow", 0.9), c("s", "survive", 0.9)], createFlipState());
    expect(r.winner).toBe("s");
  });
  it("滞回：锁定者被近分挑战者（< 15% 优势）不切换；显著优势（> 15%）切换", () => {
    let st = createFlipState();
    let r = flipArbitrate([c("order", "order", 0.8)], st);
    expect(r.winner).toBe("order");
    st = r.state;
    // 挑战者 layer 权重使 score=0.9×5=4.5 vs 锁定 0.8×4=3.2 → 优势 40% > 15% → 切换
    r = flipArbitrate([c("order", "order", 0.8), c("survive", "survive", 0.9)], st);
    expect(r.winner).toBe("survive");
    st = r.state;
    // 近分：0.84×5=4.2 vs 锁定 4.5 → 优势 < 15% → 不切
    r = flipArbitrate([c("survive", "survive", 0.9), c("order2", "survive", 0.84)], st);
    expect(r.winner).toBe("survive");
  });
  it("锁定期稳定：同候选集反复仲裁→胜者不变、不抖动", () => {
    let st = flipArbitrate([c("a", "order", 0.8), c("b", "esteem", 0.78)], createFlipState()).state;
    const winners = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const r = flipArbitrate([c("a", "order", 0.8), c("b", "esteem", 0.78)], st);
      winners.add(r.winner ?? "none");
      st = r.state;
    }
    expect(winners.size).toBe(1);
  });
  it("解锁：completed（锁定者消失）与 significant（强制重赛）", () => {
    let st = flipArbitrate([c("a", "order", 0.8)], createFlipState()).state;
    let r = flipArbitrate([c("b", "grow", 0.5)], st, "completed");
    expect(r.winner).toBe("b");
    st = flipArbitrate([c("a", "order", 0.8)], createFlipState()).state;
    r = flipArbitrate([c("a", "order", 0.8), c("b", "grow", 0.5)], st, "significant");
    expect(r.state.locked).not.toBe(null); // 重赛后仍锁最优，但 lockScore 已按本轮重算
    expect(r.winner).toBe("a");
  });
  it("空集/全零亏欠→无胜者", () => {
    expect(flipArbitrate([], createFlipState()).winner).toBe(null);
    expect(flipArbitrate([c("z", "grow", 0)], createFlipState()).winner).toBe(null);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/choice-flip.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/choice-flip.ts`：

```ts
// M-Fly —— 选择 flip 回路：互抑胜者通吃 + 滞回。功能原型：果蝇进食/求偶互抑切换
// （低层亏欠压制高层行为）。马斯洛层序=互抑权重（M-Drive spec）：一次选择锁定到
// 完成或显著事件解锁——预算抖动不 flapping。纯函数。
import { FLIP_PARAMS } from "./wiring/literature.js";

export type DriveId = "survive" | "order" | "belong" | "esteem" | "grow";
const LAYER: Readonly<Record<DriveId, number>> = { survive: 1, order: 2, belong: 3, esteem: 4, grow: 5 };

export interface FlipCandidate {
  readonly id: string;
  readonly drive: DriveId;
  /** 亏欠度 [0,1]（drives 层的饱足度补数）。 */
  readonly deficit: number;
}

export interface FlipState {
  readonly locked: string | null;
  readonly lockScore: number;
}

export type UnlockEvent = "completed" | "significant" | null;

export function createFlipState(): FlipState {
  return { locked: null, lockScore: 0 };
}

function score(cand: FlipCandidate): number {
  return cand.deficit * (FLIP_PARAMS.maslowLevels + 1 - LAYER[cand.drive]);
}

export function flipArbitrate(
  candidates: readonly FlipCandidate[],
  state: FlipState,
  unlock: UnlockEvent = null,
): { winner: string | null; state: FlipState } {
  const live = candidates.filter((c) => c.deficit > 0);
  if (live.length === 0) return { winner: null, state: createFlipState() };
  const best = live.reduce((a, b) => (score(b) > score(a) ? b : a));
  // completed：锁定者不在候选集（其愿望已完成/消失）→ 解锁重赛。
  // significant：红/用户打断等显著事件 → 强制重赛（重算 lockScore）。
  const lockedGone = state.locked !== null && !live.some((c) => c.id === state.locked);
  if (unlock === "significant" || lockedGone || state.locked === null) {
    return { winner: best.id, state: { locked: best.id, lockScore: score(best) } };
  }
  // 已锁定：滞回带——挑战者须超出 lockScore×(1+margin) 才 flip。
  if (score(best) > state.lockScore * (1 + FLIP_PARAMS.hysteresisMargin)) {
    return { winner: best.id, state: { locked: best.id, lockScore: score(best) } };
  }
  return { winner: state.locked, state };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/choice-flip.test.ts`
Expected: PASS（若滞回断言的数值例与 margin 不吻合，先核对手算：order 层2 权重4、survive 层1 权重5——测试中的注释算式即验收算式）

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/choice-flip.ts packages/companion/tests/choice-flip.test.ts
git commit -m "feat(companion): 选择 flip——互抑 WTA+滞回+完成/显著解锁，层序权重过验收（M-Fly Plan1 T7）"
```

---

### Task 8: 解码器 `decoder.ts`（三种量接口契约）

**Files:**
- Create: `packages/companion/src/circuits/decoder.ts`
- Test: `packages/companion/tests/decoder.test.ts`

**Interfaces:**
- Consumes: 三电路的全部 Produces（Task 5/6/7）
- Produces（**Plan 2 amplifier 的输入契约，签名冻结**）:
  - `interface SubconsciousQuantities { pressure: number; firing: boolean; valenceDelta: number; approach: number; avoid: number; choice: string | null }`
  - `decode(parts: { dfb: DfbState; mb: MbState; tuple: ContextTuple; flip: FlipState; nowMs: number }): SubconsciousQuantities`

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/decoder.test.ts`：

```ts
// Plan1 T8 —— 解码器契约：三电路状态→三种量的快照（Plan 2 amplifier 依赖此形状，冻结）。
import { describe, expect, it } from "vitest";
import { decode } from "../src/circuits/decoder.js";
import { createMbState, mbTrain } from "../src/circuits/mb-valence.js";
import { createDfbState, dfbAdvance } from "../src/circuits/dfb-pressure.js";
import { createFlipState, flipArbitrate } from "../src/circuits/choice-flip.js";
import type { ContextTuple } from "../src/circuits/wiring/index.js";

const tuple: ContextTuple = { workspace: "w", domain: "d", actionClass: "a", outcomeBand: "b", dayOfWeek: 1, hourBand: "morning", daysSinceBucket: "d0" };

describe("subconscious decoder", () => {
  it("静态基线：零状态→pressure 0 / valenceDelta 0 / choice null", () => {
    const q = decode({ dfb: createDfbState(), mb: createMbState(), tuple, flip: createFlipState(), nowMs: 0 });
    expect(q.pressure).toBe(0);
    expect(q.valenceDelta).toBe(0);
    expect(q.choice).toBe(null);
  });
  it("三路贯通：充压+训练+仲裁后各量非平凡且类型正确", () => {
    const dfb = dfbAdvance(createDfbState(), { activityMs: 60 * 60 * 1000, quietMs: 0 }).state;
    const mb = mbTrain(createMbState(), { tuple, sign: -1, strength: 1, nowMs: 0 });
    const flip = flipArbitrate([{ id: "w1", drive: "order", deficit: 0.8 }], createFlipState()).state;
    const q = decode({ dfb, mb, tuple, flip, nowMs: 0 });
    expect(q.pressure).toBeGreaterThan(0);
    expect(q.valenceDelta).toBeLessThan(0);
    expect(q.choice).toBe("w1");
    expect(q.approach).toBeGreaterThanOrEqual(0);
    expect(q.avoid).toBeGreaterThan(0);
  });
  it("确定性快照：同输入重放→逐字段相等", () => {
    const parts = { dfb: createDfbState(), mb: createMbState(), tuple, flip: createFlipState(), nowMs: 0 } as const;
    expect(decode(parts)).toEqual(decode(parts));
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/decoder.test.ts`
Expected: FAIL

- [ ] **Step 3: 实现**

`packages/companion/src/circuits/decoder.ts`：

```ts
// M-Fly —— 解码器：三电路状态 → 宪法规定的三种量（压力/效价/取舍）。
// 这是潜意识层对上（Plan 2 amplifier / M-Pulse / M-Within / M-Drive）的唯一输出面
// ——签名冻结，后续弧只消费不改动。
import type { DfbState } from "./dfb-pressure.js";
import type { MbState } from "./mb-valence.js";
import { readValence } from "./mb-valence.js";
import type { FlipState } from "./choice-flip.js";
import type { ContextTuple } from "./wiring/index.js";

export interface SubconsciousQuantities {
  /** dFB 压力 [0,1]——beat 触发与疲惫态的来源。 */
  readonly pressure: number;
  /** dFB 触发锁存位。 */
  readonly firing: boolean;
  /** MB 池比值读出的效价增量（M-Within 输入）。 */
  readonly valenceDelta: number;
  readonly approach: number;
  readonly avoid: number;
  /** flip 仲裁胜者（M-Drive 愿望路由输入）。 */
  readonly choice: string | null;
}

export function decode(parts: {
  dfb: DfbState;
  mb: MbState;
  tuple: ContextTuple;
  flip: FlipState;
  nowMs: number;
}): SubconsciousQuantities {
  const v = readValence(parts.mb, parts.tuple, parts.nowMs);
  return {
    pressure: parts.dfb.pressure,
    firing: parts.dfb.firing,
    valenceDelta: v.valenceDelta,
    approach: v.approach,
    avoid: v.avoid,
    choice: parts.flip.locked,
  };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/companion && pnpm vitest run tests/decoder.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/circuits/decoder.ts packages/companion/tests/decoder.test.ts
git commit -m "feat(companion): 解码器——三电路→三种量输出面冻结（Plan2 amplifier 输入契约，M-Fly Plan1 T8）"
```

---

### Task 9: 公共面导出 + 零依赖棘轮 + 全量绿

**Files:**
- Modify: `packages/companion/src/index.ts`
- Test: `packages/companion/tests/exports.test.ts`

**Interfaces:**
- Consumes: Task 2-8 全部 Produces
- Produces: `@wudao-org/companion` 公共面（后弧全部从这里 import）

- [ ] **Step 1: 写失败测试**

`packages/companion/tests/exports.test.ts`：

```ts
// Plan1 T9 —— 公共面导出齐全 + 零依赖棘轮（src 内禁 npm/workspace import，只允许相对与 node: 内建）。
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import * as companion from "../src/index.js";

describe("companion public surface", () => {
  it("电路公共面导出齐全", () => {
    for (const name of [
      "COMPARTMENTS", "MB_PARAMS", "DFB_PARAMS", "FLIP_PARAMS",
      "createRng", "hashString", "splitSteps",
      "canonicalContext", "projectContext", "compartmentsOfSign",
      "createMbState", "mbTrain", "mbExpose", "readValence",
      "createDfbState", "dfbAdvance",
      "createFlipState", "flipArbitrate",
      "decode",
    ]) {
      expect((companion as Record<string, unknown>)[name], name).toBeDefined();
    }
  });
  it("零依赖棘轮：src/ 内只允许相对导入与 node: 内建（宪法：core 永不进 circuits 的依赖）", () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!p.endsWith(".ts")) continue;
        const src = readFileSync(p, "utf8");
        for (const m of src.matchAll(/from\s+"([^"]+)"/g)) {
          const spec = m[1]!;
          if (spec.startsWith(".") || spec.startsWith("node:")) continue;
          offenders.push(`${p}: ${spec}`);
        }
      }
    };
    walk(join(import.meta.dirname, "..", "src"));
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/companion && pnpm vitest run tests/exports.test.ts`
Expected: FAIL（公共面缺导出）

- [ ] **Step 3: 实现导出**

`packages/companion/src/index.ts` 全量替换为：

```ts
// @wudao-org/companion —— 活体系统（M-Companion 宪法：docs/specs/2026-11-16-companion-boundary-design.md）。
// Plan 1 = 潜意识层动力学（M-Fly 连接组约束的子回路仿真）；amplifier/接线在后续弧。
// 诚实措辞：连接组约束的子回路仿真（结构拓扑=连接组文献，符号=功能文献表）。
export { COMPARTMENTS, MB_PARAMS, DFB_PARAMS, FLIP_PARAMS } from "./circuits/wiring/literature.js";
export type { CompartmentSpec, ParamStatus, ValenceSign } from "./circuits/wiring/literature.js";
export { createRng, hashString, splitSteps } from "./circuits/integrator.js";
export { canonicalContext, compartmentsOfSign, projectContext } from "./circuits/wiring/index.js";
export type { ContextTuple } from "./circuits/wiring/index.js";
export { createMbState, mbExpose, mbTrain, readValence } from "./circuits/mb-valence.js";
export type { MbState, MbTrainInput } from "./circuits/mb-valence.js";
export { createDfbState, dfbAdvance } from "./circuits/dfb-pressure.js";
export type { DfbState, DfbInput } from "./circuits/dfb-pressure.js";
export { createFlipState, flipArbitrate } from "./circuits/choice-flip.js";
export type { DriveId, FlipCandidate, FlipState, UnlockEvent } from "./circuits/choice-flip.js";
export { decode } from "./circuits/decoder.js";
export type { SubconsciousQuantities } from "./circuits/decoder.js";
```

- [ ] **Step 4: 全量测试 + 构建绿**

Run: `cd packages/companion && pnpm vitest run && pnpm build`
Expected: 全部 PASS（smoke/literature/integrator/wiring/mb-valence/dfb-pressure/choice-flip/decoder/exports，9 个文件）；tsc 无错误。

- [ ] **Step 5: Commit**

```bash
git add packages/companion/src/index.ts packages/companion/tests/exports.test.ts
git commit -m "feat(companion): 公共面导出+零依赖棘轮——Plan1 潜意识层引擎收口（M-Fly Plan1 T9）"
```

---

## Plan 1 完成定义

- `packages/companion` 九个测试文件全绿、`pnpm build` 通过、零 npm/workspace 依赖（棘轮钉死）。
- 三条果蝇实验定性曲线过验：厌恶训练→回避、消退单调恢复、负正不对称；dFB 恰好一次触发；flip 滞回不抖动。
- `SubconsciousQuantities` 签名冻结——Plan 2（amplifier + M-Remember 特征）从这里接。
