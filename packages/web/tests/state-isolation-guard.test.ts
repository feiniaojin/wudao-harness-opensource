// 隔离守卫（2026-12-20 用户裁定：只有设置是全局的，其余全是会话组装态）——
// 机器责任替代 review 责任：会话面字段（model/mode/live/agentRoot/
// pendingPermission）在组件/钩子里**直读主车道 status** = 复发家族
// （chip 停旧值 / ChatColumn / rootCard 三案同源）。唯一合法读取面 =
// use-lane-view 的 view 源派生；本门扫源码，白名单外出现即红。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(__dirname, "..", "src");

/** 白名单：合法直读主 status 会话面字段的文件（各带理由）。 */
const ALLOW: Record<string, string> = {
  "use-lane-view.ts": "视图源本体（viewingMain ? status.X : lane.X 的单一派生点）",
  "use-workspace-roots.ts": "chip 占位镜像/主车道回落（frameAgentRoot ?? status.agentRoot 是设计内回退）",
  "use-model-defaults.ts": "设置默认持久化（真全局面）",
  "use-app-projections.ts": "注释提及（无代码读取）",
  "components/PermissionsTab.tsx": "设置面板（真全局面）",
  "components/ProviderTab.tsx": "设置面板（真全局面）",
  "components/Dashboard.tsx": "仪表盘（进程级观测面）",
  "components/StatusBar.tsx": "状态栏（进程级界面 chrome）",
  "pet/pet-frame.ts": "精灵帧派生（pet 源；降级路径已隔离）",
  "components/SimpleMode.tsx": "view 可选回落双读（view?.X ?? status?.X——夹具兼容，主车道视图同值）；已从 8 处直读收敛到此形态",
};

const FIELDS = ["model", "mode", "live", "agentRoot", "pendingPermission"];
const RE = new RegExp(`status\\??\\.(${FIELDS.join("|")})\\b`);

function walk(dir: string, rel = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const r = rel === "" ? name : `${rel}/${name}`;
    if (statSync(full).isDirectory()) out.push(...walk(full, r));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) out.push(r);
  }
  return out;
}

describe("隔离守卫——会话面字段禁直读主车道 status（机器责任）", () => {
  it("白名单外的 src 文件零直读主 status 会话面字段", () => {
    const hits: string[] = [];
    for (const rel of walk(SRC)) {
      if (ALLOW[rel] !== undefined) continue;
      const lines = readFileSync(join(SRC, rel), "utf8").split("\n");
      lines.forEach((line, i) => {
        // 注释行（// 或 * 开头）不算——只扫代码
        const t = line.trim();
        if (t.startsWith("//") || t.startsWith("*")) return;
        if (RE.test(line)) hits.push(`${rel}:${i + 1}: ${t.slice(0, 90)}`);
      });
    }
    expect(hits, "会话面直读主车道——改走 view 源（use-lane-view）或按会话分键；若确属全局面，进白名单带理由").toEqual([]);
  });
});
