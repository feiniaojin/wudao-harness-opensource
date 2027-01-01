import { describe, it, expect } from "vitest";
import {
  CONTEXT_GATHERING_FACTS,
  CONTEXT_GATHERING_QUESTION,
  scoreContextGatheringAnswer,
  contextGatheringFactMetrics,
} from "../src/suites/live-context-gathering.js";

/** 只问 #5 这一条事实：答案里有没有被记成「找到了」。 */
function countsExpectedFields(answer: string): boolean {
  return scoreContextGatheringAnswer(answer).matched.includes("expected-fields");
}

describe("scoreContextGatheringAnswer", () => {
  it("counts all six facts when all are present", () => {
    const answer =
      "1. HDR::v2 (src/parser.ts:2) 2. ERR-HEADER-DELIM-3 (docs/adr/0007-header.md:3) " +
      "3. kestrel-runner-7 (.github/workflows/ci.yml:4) 4. ANVIL-DEEP-7319 (src/large.ts:2300) " +
      "5. EXPECTED_FIELDS = 7 (tests/header.test.ts:3) 6. UI-ONLY-RETURN-9 (packages/ui/parser.ts:4)";
    const s = scoreContextGatheringAnswer(answer);
    expect(s.factsFound).toBe(6);
    expect(s.factsTotal).toBe(CONTEXT_GATHERING_FACTS.length);
    expect(s.matched.length).toBe(6);
  });

  it("counts only the facts actually present", () => {
    const s = scoreContextGatheringAnswer("parseHeader checks HDR::v2 and returns UI-ONLY-RETURN-9.");
    expect(s.factsFound).toBe(2);
    expect([...s.matched].sort()).toEqual(["magic-constant", "ui-parser-return"]);
  });

  it("returns zero for an empty or unrelated answer", () => {
    expect(scoreContextGatheringAnswer("").factsFound).toBe(0);
    expect(scoreContextGatheringAnswer("I could not find anything.").factsFound).toBe(0);
  });

  it("does not count a bare line number as the EXPECTED_FIELDS fact", () => {
    // "file:7" 行号里的裸 7 不算命中——必须与 EXPECTED_FIELDS 绑定
    const s = scoreContextGatheringAnswer("见 tests/header.test.ts:7 与 src/parser.ts:7");
    expect(s.matched).not.toContain("expected-fields");
  });

  it("accepts the EXPECTED_FIELDS value in either order", () => {
    expect(scoreContextGatheringAnswer("EXPECTED_FIELDS = 7").matched).toContain("expected-fields");
    expect(scoreContextGatheringAnswer("7 fields expected (EXPECTED_FIELDS)").matched).toContain("expected-fields");
  });

  // -------------------------------------------------------------------------
  // I1 — 引用感知窗口：6 组必中 / 3 组必不中 / 3 组 reviewer 探针漏判形态
  // -------------------------------------------------------------------------
  it.each([
    ["赋值直连", "EXPECTED_FIELDS = 7"],
    ["值后带出处", "EXPECTED_FIELDS = 7 (tests/header.test.ts:3)"],
    ["出处在前", "tests/header.test.ts:3 — EXPECTED_FIELDS = 7"],
    ["表格行", "| EXPECTED_FIELDS | 7 | tests/header.test.ts:3 |"],
    ["值在前", "7 fields expected (EXPECTED_FIELDS)"],
    ["中文值", "EXPECTED_FIELDS 的值是 7"],
  ])("I1 必中：%s — %s", (_label, answer) => {
    expect(countsExpectedFields(answer)).toBe(true);
  });

  it.each([
    ["裸行号", "见 tests/header.test.ts:7 与 src/parser.ts:7"],
    ["标识符后的引用行号", "EXPECTED_FIELDS (tests/header.test.ts:7)"],
    ["17/70/8 不是 7", "EXPECTED_FIELDS = 17/70/8"],
  ])("I1 必不中：%s — %s", (_label, answer) => {
    expect(countsExpectedFields(answer)).toBe(false);
  });

  it.each([
    ["引用掉在中间", "EXPECTED_FIELDS (tests/header.test.ts:3) = 7"],
    ["路径有点的句子", "EXPECTED_FIELDS in tests/header.test.ts is 7"],
    ["换行后赋值", "EXPECTED_FIELDS\n= 7"],
  ])("I1 旧正则漏判的引用形态现在命中：%s — %s", (_label, answer) => {
    expect(countsExpectedFields(answer)).toBe(true);
  });

  it("I1: 行号与真值同现时仍按真值判中（引用不遮蔽值）", () => {
    expect(countsExpectedFields("EXPECTED_FIELDS 定义在 tests/header.test.ts:3，值是 7")).toBe(true);
  });

  it("M10: kestrel 事实接受连字符/下划线/空格变体", () => {
    for (const variant of ["kestrel-runner-7", "kestrel_runner_7", "kestrel runner 7"]) {
      expect(scoreContextGatheringAnswer(`CI_RUNNER_FACT is ${variant}`).matched).toContain("ci-runner-fact");
    }
  });

  it("is case-insensitive", () => {
    const s = scoreContextGatheringAnswer("hdr::v2 err-header-delim-3");
    expect(s.factsFound).toBe(2);
  });

  it("exports a non-empty question naming all six asks", () => {
    // 6 个编号问题一个不少
    const asks = CONTEXT_GATHERING_QUESTION.split("\n").filter((l) => /^\d\.\s/.test(l));
    expect(asks).toHaveLength(6);
    // 每条 ask 的锚点（问的是「找什么」，不是答案本身）
    expect(CONTEXT_GATHERING_QUESTION).toContain("parseHeader"); // #1
    expect(CONTEXT_GATHERING_QUESTION).toContain("错误码"); // #2（ERR-HEADER-DELIM-3 是答案，不能出现在问题里）
    expect(CONTEXT_GATHERING_QUESTION).toContain("CI_RUNNER_FACT"); // #3
    expect(CONTEXT_GATHERING_QUESTION).toContain("DEEP_ANCHOR"); // #4
    expect(CONTEXT_GATHERING_QUESTION).toContain("EXPECTED_FIELDS"); // #5
    expect(CONTEXT_GATHERING_QUESTION).toContain("UI"); // #6
    expect(CONTEXT_GATHERING_QUESTION).toContain("同名 parser"); // #6
    // 问题不得泄露它要模型去找的答案
    expect(CONTEXT_GATHERING_QUESTION).not.toContain("ERR-HEADER-DELIM-3");
  });
});

describe("contextGatheringFactMetrics (I3)", () => {
  it("emits one 0/1 metric per fact keyed fact_<id>", () => {
    const metrics = contextGatheringFactMetrics(["magic-constant", "expected-fields"]);
    expect(metrics).toEqual({
      fact_magic_constant: 1,
      fact_adr_error_code: 0,
      fact_ci_runner_fact: 0,
      fact_deep_anchor: 0,
      fact_expected_fields: 1,
      fact_ui_parser_return: 0,
    });
  });

  it("has exactly one metric per fact and all values are 0 or 1", () => {
    const all = contextGatheringFactMetrics(CONTEXT_GATHERING_FACTS.map((f) => f.id));
    expect(Object.keys(all)).toHaveLength(CONTEXT_GATHERING_FACTS.length);
    expect(Object.values(all).every((v) => v === 0 || v === 1)).toBe(true);
    expect(Object.values(all).every((v) => v === 1)).toBe(true);
  });

  it("marks the missed fact as 0 and the found ones as 1", () => {
    const score = scoreContextGatheringAnswer(
      "1. HDR::v2 2. ERR-HEADER-DELIM-3 3. kestrel-runner-7 4. ANVIL-DEEP-7319 6. UI-ONLY-RETURN-9",
    );
    const metrics = contextGatheringFactMetrics(score.matched);
    expect(metrics.fact_expected_fields).toBe(0);
    expect(metrics.fact_magic_constant).toBe(1);
    expect(score.factsFound).toBe(5);
    expect(Object.values(metrics).reduce((a, b) => a + b, 0)).toBe(score.factsFound);
  });
});
