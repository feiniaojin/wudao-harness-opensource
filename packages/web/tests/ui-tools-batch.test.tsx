// @vitest-environment jsdom
// 2026-12-10 UI 弧 Task5（批 3 工具面）钉：终端卡语法落到工具面
// （改动/电脑操作/仪表盘卡 = surface 卡身 + surface-2 顶条 + hair-1 分隔），
// ContextMenu 玻璃按 Task2 审计表保留（系统 float 层），Icon 族统一
// 线宽 1.5 + 尺寸三档 16/13/11。先红后绿（TDD）。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

const SRC = join(__dirname, "../src");
const read = (p: string): string => readFileSync(join(SRC, p), "utf8");

function walkTsx(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walkTsx(p) : p.endsWith(".tsx") ? [p] : [];
  });
}
// final-fix：全量递归扫 src（原只扫 src/*.tsx + src/components/**，
// src/pet/** 逃过 size={12|14|15} 离档门——宠物文件当前干净，门须覆盖）。
const TSX = walkTsx(SRC);

describe("Task5 工具面终端卡语法", () => {
  it("改动面板 .chg-run = 终端卡：surface 卡身 + .chg-run-h surface-2 顶条（hair-1 下缘）", () => {
    expect(decl(".chg-run", "background")).toBe("var(--surface)");
    expect(decl(".chg-run-h", "background")).toBe("var(--surface-2)");
    expect(decl(".chg-run-h", "color")).toBe("var(--text-2)");
    expect(decl(".chg-run-h", "font-size")).toBe("var(--fs-ui)");
  });
  it("电脑操作面板 .cap-run = 终端卡：surface 卡身 + .cap-run-h surface-2 顶条", () => {
    expect(decl(".cap-run", "background")).toBe("var(--surface)");
    expect(decl(".cap-run-h", "background")).toBe("var(--surface-2)");
    expect(decl(".cap-run-h", "color")).toBe("var(--text-2)");
  });
  it("仪表盘卡族 = 终端卡：.dash-panel/.dash-kpi/.dash-chart surface 卡身，面板头 surface-2 顶条", () => {
    expect(decl(".dash-panel", "background")).toBe("var(--surface)");
    expect(decl(".dash-panel-head", "background")).toBe("var(--surface-2)");
    expect(decl(".dash-kpi", "background")).toBe("var(--surface)");
    expect(decl(".dash-chart", "background")).toBe("var(--surface)");
  });
  it("工具表 sticky 表头归 surface-2 顶条族（旧 --bg-1 未定义令牌退役）", () => {
    expect(decl("table.dash-tools th", "background")).toBe("var(--surface-2)");
  });
  it("查看器头 .fv-head 套终端卡顶条：surface-2 底", () => {
    expect(decl(".fv-head", "background")).toBe("var(--surface-2)");
  });
  it("权限引导卡 .perm-guide 补上缺失的终端卡壳（此前零样式裸 DOM）", () => {
    expect(decl(".perm-guide", "background")).toBe("var(--surface)");
    expect(decl(".perm-guide .perm-head", "background")).toBe("var(--surface-2)");
  });
});

describe("Task5 玻璃纪律（Task2 审计表执法）", () => {
  it("ContextMenu 的 .menu 家族保留玻璃（系统 float 层——审计表 #2）", () => {
    expect(decl(".menu", "background")).toBe("var(--glass-fill)");
    expect(decl(".menu", "backdrop-filter")).toBe("blur(var(--glass-blur))");
  });
  it("树顶工作空间下拉 .ws-menu 保持实底（arc119「换世界卡」裁决不翻案）", () => {
    expect(decl(".ws-menu", "background")).toBe("var(--surface)");
  });
});

describe("Task5 Icon 族统一（线宽 1.5 + 尺寸三档 16/13/11）", () => {
  it("Icon.tsx 与 icons.tsx 的 size prop 收敛为 16|13|11 字面联合", () => {
    expect(read("components/Icon.tsx")).toContain("size?: 16 | 13 | 11");
    expect(read("components/icons.tsx")).toContain("size?: 16 | 13 | 11");
  });
  it("两套字形同线宽 1.5（vendored 集与自绘集）", () => {
    expect(read("components/Icon.tsx")).toContain("strokeWidth={1.5}");
    expect(read("components/icons.tsx")).toMatch(/strokeWidth:\s*1\.5/);
  });
  it("src 内零离档尺寸（size={12}/14/15 全量归档 11/13/16）", () => {
    const offenders: string[] = [];
    for (const f of TSX) {
      const text = readFileSync(f, "utf8");
      for (const m of text.matchAll(/size=\{(12|14|15)\}/g)) offenders.push(`${f.split("/").pop()}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
});

describe("Task5 干净原则（删除清单的钉）", () => {
  it("「命令改动」徽标退役（组头叙事已含归因，徽标是重复信号）", () => {
    expect(read("components/ChangesPanel.tsx")).not.toContain("chg-cmd-badge");
    expect(read("styles/90-provider-rounds.css")).not.toContain(".chg-cmd-badge");
  });
  it("命令组的嵌套 surface-2 底退役（顶条已承分层，嵌套底是塑料感源）", () => {
    expect(read("styles/90-provider-rounds.css")).not.toMatch(/\.chg-cmdgroup[^{]*\{[^}]*background/s);
  });
  it("仪表盘横幅的 warn 左缘粗边退役（警示由文字色承担）", () => {
    expect(read("styles/55-dashboard.css")).not.toContain("border-left");
  });
  it("向导完成头的 party-popper 装饰图标退役", () => {
    expect(read("components/Wizard.tsx")).not.toContain("party-popper");
  });
});
