// 用户报障 12-18（方案C）：命令改动收据文本收敛——文件名永不平铺，
// 目录分布摘要（一级目录计数，前4+其他；≤5 目录全列；根级归其他）。
import { describe, expect, it } from "vitest";
import { cmdChangeSummaryText } from "../src/services/cmd-receipt.js";

const many = (dir: string, n: number): string[] => Array.from({ length: n }, (_, i) => `${dir}/f${i}.txt`);

describe("cmdChangeSummaryText", () => {
  it("317 文件多目录：前4目录+其他；文本不含任何文件名", () => {
    const paths = [...many("server", 118), ...many("app", 96), ...many("admin", 41), ...many("docs", 25), ...many("play", 20), ...many("tool", 9), ...many("misc", 8)];
    const t = cmdChangeSummaryText(paths);
    expect(t).toBe("命令改动 317 文件 · server 118 · app 96 · admin 41 · docs 25 · 其他 37");
    expect(t).not.toContain("f0.txt");
  });
  it("≤5 目录：全列、无「其他」", () => {
    expect(cmdChangeSummaryText(["a/1", "a/2", "b/3"])).toBe("命令改动 3 文件 · a 2 · b 1");
  });
  it("根级文件归「其他」；同数目录按计数降序（稳定序破平手）", () => {
    expect(cmdChangeSummaryText(["x.txt", "d/1", "y.txt"])).toBe("命令改动 3 文件 · d 1 · 其他 2");
  });
  it("空清单防御：仍出「命令改动 0 文件」", () => {
    expect(cmdChangeSummaryText([])).toBe("命令改动 0 文件");
  });
});
