// 调研 143 #2（dsh-computer-use diff.ts + pi view.ts 的变化预算面）—— 观察
// diff 投影：连续 observe 只投影变化区（身份=role+title+位置；当前行用当前
// index），变化超预算/换窗回退全量。纯单元零 IO。
import { describe, expect, it } from "vitest";
import { observeRefEntry, parseObserveOutput, type ObserveTable } from "../src/computer/exec.js";
import { projectObservationDiff, renderDiffReceipt, type ObservationDiff } from "../src/computer/diff.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

const table = (lines: readonly string[], o: { app?: string; window?: string; sha?: string } = {}): ObserveTable => {
  const read = parseObserveOutput([
    `WUDAO_OBSERVE app=${o.app ?? "Safari"}`,
    `WUDAO_WINDOW ${o.window ?? "备忘录"}`,
    ...lines,
    `WUDAO_END nodes=${Math.max(1, lines.length)} truncated=0 sha256=${o.sha ?? SHA_A}`,
  ].join("\n"));
  if (read === undefined || !read.ok) throw new Error("bad observe fixture");
  return read.table;
};

/** diff 形收窄（kind 断言在用点各自钉；本助手只做类型面）。 */
const diffText = (r: ObservationDiff): string => {
  if (r.kind !== "diff") throw new Error(`expected diff projection, got ${r.kind}`);
  return r.text;
};

const ids = (t: ObserveTable): ReadonlySet<string> => {
  const s = new Set<string>();
  for (const l of t.elementLines) {
    const e = observeRefEntry(l);
    if (e !== undefined) s.add(`${e.role}|${e.title}|${e.x ?? ""},${e.y ?? ""}`);
  }
  return s;
};

const BASE = ['[e1] AXWindow "备忘录"', '  [e2] AXButton "添加" @10,20', '  [e3] AXTextField "搜索" @30,40'];

describe("调研 143 #2 — 观察 diff 投影", () => {
  it("同表重观察 → diff 形「无变化」标记（等价性：零差异零行）", () => {
    const r = projectObservationDiff(table(BASE), table(BASE));
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain("无变化");
  });

  it("新增元素 → `+ [eN]` 行用当前 index", () => {
    const next = table([...BASE.slice(0, 2), '  [e3] AXTextField "搜索" @30,40', '  [e4] AXButton "发送" @50,60'], { sha: SHA_B });
    const r = projectObservationDiff(table(BASE), next);
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain('+ [e4] AXButton "发送" @50,60');
  });

  it("移除元素 → `-` 行不带 index（旧身份）", () => {
    const next = table(BASE.slice(0, 2), { sha: SHA_B });
    const r = projectObservationDiff(table(BASE), next);
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain("- AXTextField");
    expect(diffText(r)).not.toContain("- [e3]"); // 移除行不印旧编号（编号属新表）
  });

  it("值变化 → `~` 行用当前 index 当前行", () => {
    const next = table([BASE[0]!, '  [e2] AXButton "添加" @10,20 value="已点"', '  [e3] AXTextField "搜索" @30,40'], { sha: SHA_B });
    const r = projectObservationDiff(table(BASE), next);
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain('~ [e2] AXButton "添加" @10,20 value="已点"');
  });

  it("纯编号平移（顶部插入使后续元素改号、内容不变）→ 不列行（编号平移非变化）", () => {
    const prev = table(['[e1] AXWindow "w"', '  [e2] AXButton "A" @1,1', '  [e3] AXButton "B" @2,2']);
    const next = table(['[e1] AXWindow "w"', '  [e2] AXButton "NEW" @9,9', '  [e3] AXButton "A" @1,1', '  [e4] AXButton "B" @2,2']);
    const r = projectObservationDiff(prev, next);
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain("+"); // 新元素在场
    expect(diffText(r)).not.toContain("~"); // A/B 只是改号：非变化
  });

  it("位置变化算身份变化（-/+ 对）；role+title 同但位移 → 移除+新增", () => {
    const next = table([BASE[0]!, '  [e2] AXButton "添加" @99,99', '  [e3] AXTextField "搜索" @30,40'], { sha: SHA_B });
    const r = projectObservationDiff(table(BASE), next);
    expect(r.kind).toBe("diff");
    expect(diffText(r)).toContain("- AXButton");
    expect(diffText(r)).toContain('+ [e2] AXButton "添加" @99,99');
  });

  it("换 app/换窗口 → 回退全量（diff 只在同窗内成立）", () => {
    const sameApp = table(BASE, { window: "别的窗口" });
    expect(projectObservationDiff(table(BASE), sameApp).kind).toBe("full");
    const otherApp = table(BASE, { app: "Notes" });
    expect(projectObservationDiff(table(BASE), otherApp).kind).toBe("full");
  });

  it("预算封顶：diff 字节越 maxBytes → 回退全量", () => {
    const next = table([...BASE, '  [e4] AXButton "很长很长很长很长很长的按钮标题" @1,2'], { sha: SHA_B });
    expect(projectObservationDiff(table(BASE), next, 8).kind).toBe("full");
  });

  it("变化量守卫：占比过高（>0.65 且总数>20）→ 回退全量（pi 变化预算纪律）", () => {
    const many = (n: number, salt: string): readonly string[] =>
      Array.from({ length: n }, (_, i) => `  [e${i + 2}] AXButton "按钮${i}${salt}" @${i},${i}`);
    const prev = table(["[e1] AXWindow \"w\"", ...many(30, "a")]);
    const next = table(["[e1] AXWindow \"w\"", ...many(30, "b")]); // 30/31 全变
    expect(projectObservationDiff(prev, next).kind).toBe("full");
  });

  it("等价性：diff 行复原出的身份集 == 新表身份集（全量↔diff 语义等价）", () => {
    const prev = table(BASE);
    const next = table([BASE[0]!, '  [e2] AXButton "添加" @10,20 value="x"', '  [e4] AXButton "发送" @50,60'], { sha: SHA_B });
    const r = projectObservationDiff(prev, next);
    expect(r.kind).toBe("diff");
    const prevIds = new Set(ids(prev));
    // diff 行解析：+ / ~ 行是当前表行（带 index），- 行是旧身份行（无 index——
    // 借 e1 壳解析 role/title/位置，ref 弃用）。
    const removed = new Set<string>();
    for (const line of diffText(r).split("\n")) {
      if (line.startsWith("- ")) {
        const e = observeRefEntry(`  [e1] ${line.slice(2)}`);
        if (e !== undefined) removed.add(`${e.role}|${e.title}|${e.x ?? ""},${e.y ?? ""}`);
      }
    }
    const reconstructed = new Set([...prevIds].filter((id) => !removed.has(id)));
    for (const line of diffText(r).split("\n")) {
      if (line.startsWith("+ ") || line.startsWith("~ ")) {
        const e = observeRefEntry(`  ${line.slice(2)}`);
        if (e !== undefined) reconstructed.add(`${e.role}|${e.title}|${e.x ?? ""},${e.y ?? ""}`);
      }
    }
    expect(reconstructed).toEqual(new Set(ids(next)));
  });

  it("回执头：diff 投影回执声明「仅列变化」与未列出元素的语义", () => {
    const receipt = renderDiffReceipt("Safari", "备忘录", '+ [e4] AXButton "发送" @50,60');
    expect(receipt).toContain("Safari");
    expect(receipt).toContain("备忘录");
    expect(receipt).toContain("变化");
    expect(receipt).toContain("+ [e4] AXButton");
  });
});
