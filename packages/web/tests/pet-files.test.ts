// packages/web/tests/pet-files.test.ts
// pet-file-command v1 —— 纯函数层验收：分类（扩展名表）/锚行/chip 归约（帽/删）。
import { describe, it, expect } from "vitest";
import { PET_MAX_DROP_FILES, classifyDroppedFile, anchorLine, appendChips, removeChip, rejectionNoticeText, type PetChipState } from "../src/pet/pet-files.js";

describe("classifyDroppedFile（扩展名推 mediaType——宠物窗拿不到 MIME）", () => {
  it("图片四扩展名映射；大小写不敏感；无扩展名/表外=document", () => {
    expect(classifyDroppedFile("a.PNG")).toEqual({ kind: "image", mediaType: "image/png" });
    expect(classifyDroppedFile("b.jpg")).toEqual({ kind: "image", mediaType: "image/jpeg" });
    expect(classifyDroppedFile("c.jpeg")).toEqual({ kind: "image", mediaType: "image/jpeg" });
    expect(classifyDroppedFile("d.webp")).toEqual({ kind: "image", mediaType: "image/webp" });
    expect(classifyDroppedFile("e.gif")).toEqual({ kind: "image", mediaType: "image/gif" });
    expect(classifyDroppedFile("report.csv")).toEqual({ kind: "document" });
    expect(classifyDroppedFile("noext")).toEqual({ kind: "document" });
    expect(classifyDroppedFile("")).toEqual({ kind: "document" });
  });
});

describe("anchorLine（文档轨文本锚——附在用户文本尾部）", () => {
  it("每文件一行；路径内换行被剥（消毒）；空列表=空串", () => {
    expect(anchorLine(["attachments/inbox/1-a.csv"])).toBe("〔拖入文件〕attachments/inbox/1-a.csv");
    expect(anchorLine(["attachments/inbox/1-a.csv", "attachments/inbox/2-b.md"]))
      .toBe("〔拖入文件〕attachments/inbox/1-a.csv\n〔拖入文件〕attachments/inbox/2-b.md");
    expect(anchorLine(["bad\npath"])).toBe("〔拖入文件〕badpath");
    expect(anchorLine([])).toBe("");
  });
});

describe("appendChips / removeChip（chip 归约——总数帽）", () => {
  const img = (id: string): { id: string; name: string; bytes: number; mediaType: string; relPath: string } => ({ id, name: `${id}.png`, bytes: 10, mediaType: "image/png", relPath: `attachments/inbox/${id}.png` });
  const doc = (id: string): { id: string; name: string; bytes: number; relPath: string } => ({ id, name: `${id}.csv`, bytes: 20, relPath: `attachments/inbox/${id}.csv` });
  it("增批入列；总数帽 9：装得下的进（保序），装不下的拒并计数（v1.1 部分接纳）", () => {
    const s0: PetChipState = { images: [], files: [] };
    const r1 = appendChips(s0, [img("i1"), doc("d1")]);
    expect(r1.rejected).toBe(0);
    expect(r1.state.images.map((c) => c.id)).toEqual(["i1"]);
    expect(r1.state.files.map((c) => c.id)).toEqual(["d1"]);
    // 帽内：已有 2，再投 4 → 全进（v1 整批全或无在此把 4 个全拒——真机反馈
    // 「多文件坏」的根因：补拖一个不进，还得先手动清）。
    const r2 = appendChips(r1.state, [img("a"), img("b"), doc("c"), img("e")]);
    expect(r2.rejected).toBe(0);
    expect(r2.state.images.length + r2.state.files.length).toBe(6);
    // 溢出：已有 7，再投 4 → 进 2 拒 2（保序，前 2 个进）。
    const seven = appendChips(s0, [img("1"), img("2"), img("3"), doc("4"), img("5"), img("6"), img("7")]).state;
    const r3 = appendChips(seven, [img("a"), img("b"), doc("c"), img("d")]);
    expect(r3.rejected).toBe(2);
    expect(r3.state.images.map((c) => c.id)).toEqual(["1", "2", "3", "5", "6", "7", "a", "b"]);
    expect(r3.state.files.map((c) => c.id)).toEqual(["4"]); // c/d 在溢出区——不进
    expect(r3.state.images.length + r3.state.files.length).toBe(PET_MAX_DROP_FILES);
    // 满仓后再投 → 全拒，state 不变。
    const r4 = appendChips(r3.state, [img("x")]);
    expect(r4.rejected).toBe(1);
    expect(r4.state).toEqual(r3.state);
  });
  it("removeChip 按 id 删（图片/文件两侧都查）", () => {
    const s = appendChips({ images: [], files: [] }, [img("i1"), doc("d1")]).state;
    const after = removeChip(s, "i1");
    expect(after.images).toHaveLength(0);
    expect(after.files.map((c) => c.id)).toEqual(["d1"]);
    expect(removeChip(after, "nope")).toEqual(after);
  });
});

// ---- 修复环 I-2: rejectionNoticeText（kind→文案单一事实源，表驱动钉） -------
// 审查回执：映射散在 PetApp onBatch 三元链里零测试钉（打错分支/改一字全绿）。
// 提为纯函数后：PetApp 说话泡与 Bubble 内联回执（I-1）同源消费。
// budget 归并档理由：budget=批量 base64 预算超限，行动指向与 count（数量超限）
// 同族——都是「这批带太多了，少带点」，而 oversize 的括号明言「单个」不可
// 复用；且归并保持 v1 现状行为（Task 5 else 分支），零文案漂移。

describe("rejectionNoticeText（拒绝回执文案——逐字钉，改一字即红）", () => {
  it.each([
    ["oversize", "这张图太大啦（直接看图有单张上限；当文件处理就不限）"],
    ["failed", "没接住——再拖一次试试"],
    ["count", "一次最多带 9 个文件"],
    ["budget", "一次最多带 9 个文件"], // 归并理由见上：与 count 同族（少带点），非「单文件太大」
    [undefined, "一次最多带 9 个文件"], // appendChips 超帽分支（无随行 rejected 可判）
  ] as const)("kind=%s → %s", (kind, text) => {
    expect(rejectionNoticeText(kind)).toBe(text);
  });
});
