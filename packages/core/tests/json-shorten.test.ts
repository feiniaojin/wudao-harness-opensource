// 调研引入弧 R2（MiniMax Code r3 §1.4 / minimax-code
// packages/harness/src/agent-host/execution/ptc/structured-return.ts 语义、
// 本仓惯用语重写）——JSON 结构化缩短阶梯的纯函数面。
//
// 病灶：ω-1b 的 head/tail 对 JSON 形结果（MCP/自定义工具的 object/array
// 返回）砍的是「行」，一砍就丢整段数组元素/整批键——模型最需要的骨架
// （键名、数组形状）恰恰是被砍掉的部分。阶梯（docs/research/
// 37-minimax-code-round3.md §1.4 verdict）：
//   1. strings      每个长字符串保首尾（共享上限 L，下限 48），键/数组项/
//                   层级全保；
//   2. array_items  L=48 仍装不下 → 数组保首尾项（各 ≥1），L 再吃剩余空间；
//   3. object_keys  对象保首尾键，再数组项，再 L；
//   4. depth        深于 D 的值摘要化，再键/项/L；
//   5. head         兜底 = 旧行为（保开头）。
// 字符串值内嵌的 JSON 递归解析同规则处理（最多 4 层），重序列化为紧凑串；
// 无空白短串（URL/id/路径）永不切。预算单位 = UTF-16 code unit（与
// generic-result 的 byteThreshold 同口径——那边本来就是 raw.length）。
import { describe, it, expect } from "vitest";
import { shortenJsonResult, compactJsonText } from "../src/tools/json-shorten.js";

/** 长 ASCII 串（长度 = 重复数）。 */
const rep = (n: number, ch = "x"): string => ch.repeat(n);

function bigStringsObject(): string {
  return JSON.stringify({
    keep: "short",
    url: `https://example.com/${rep(80, "a")}`, // 无空白 → atomic，永不切
    first: rep(4_000, "f"),
    second: rep(4_000, "s"),
  });
}

describe("shortenJsonResult — 阶梯语义", () => {
  it("原样装得下 → mode none，逐字节透传", () => {
    const raw = JSON.stringify({ a: rep(50), b: [1, 2, 3] }, null, 2);
    const out = shortenJsonResult(raw, 5_000);
    expect(out.report.mode).toBe("none");
    expect(out.text).toBe(raw);
  });

  it("strings 阶：每个长字符串保首尾，全部键保留，切点计数与 path 上报", () => {
    const raw = bigStringsObject();
    const out = shortenJsonResult(raw, 1_000);
    expect(out.report.mode).toBe("structured");
    expect(out.report.phase).toBe("strings");
    expect(out.text.length).toBeLessThanOrEqual(1_000);
    const parsed = JSON.parse(out.text) as Record<string, unknown>;
    // 骨架完整：所有键都在。
    expect(Object.keys(parsed).sort()).toEqual(["first", "keep", "second", "url"]);
    // 短串与 atomic（无空白 URL）逐字节不动。
    expect(parsed.keep).toBe("short");
    expect(parsed.url).toBe(`https://example.com/${rep(80, "a")}`);
    // 长串保首尾 + 切断标记。
    expect(String(parsed.first)).toMatch(/^f+…\[\d+ chars cut\]…f+$/);
    expect(String(parsed.second)).toMatch(/^s+…\[\d+ chars cut\]…s+$/);
    expect(out.report.cutStrings).toBe(2);
    expect(out.report.cutChars).toBeGreaterThan(6_000);
    expect(out.report.cutStringPaths.map((p) => p.path)).toContain("$.first");
    expect(out.report.stringLimit).toBeGreaterThanOrEqual(48);
  });

  it("array_items 阶：数组保首尾项（各 ≥1），中间项数入账", () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ id: i, body: rep(900, "e") }));
    const raw = JSON.stringify(items);
    const out = shortenJsonResult(raw, 3_000);
    expect(out.report.phase).toBe("array_items");
    expect(out.text.length).toBeLessThanOrEqual(3_000);
    const parsed = JSON.parse(out.text) as unknown[];
    const bodies = parsed.filter((x) => typeof x === "object") as { id: number }[];
    expect(bodies.length).toBeGreaterThanOrEqual(2); // 首尾各 ≥1
    expect(bodies[0]?.id).toBe(0); // 首项保真
    expect(bodies[bodies.length - 1]?.id).toBe(59); // 尾项保真
    expect(out.report.omittedItems).toBeGreaterThan(0);
    expect(out.report.omittedItems).toBe(60 - bodies.length);
    expect(out.report.omittedItemPaths.map((p) => p.path)).toContain("$"); // 根即数组：path = $
    // 省略处有显式标记元素。
    expect(out.text).toContain("items omitted");
  });

  it("object_keys 阶：对象保首尾键 + 省略标记键", () => {
    const record: Record<string, string> = {};
    for (let i = 0; i < 40; i++) record[`key${String(i).padStart(2, "0")}`] = rep(900);
    const raw = JSON.stringify(record);
    const out = shortenJsonResult(raw, 2_000);
    expect(out.report.phase).toBe("object_keys");
    expect(out.text.length).toBeLessThanOrEqual(2_000);
    const parsed = JSON.parse(out.text) as Record<string, unknown>;
    expect(Object.keys(parsed)).toContain("key00"); // 首键
    expect(Object.keys(parsed)).toContain("key39"); // 尾键
    expect(out.report.omittedKeys).toBeGreaterThan(0);
    expect(out.report.omittedKeyPaths.map((p) => p.path)).toContain("$");
    expect(out.text).toContain("keys omitted");
  });

  it("depth 阶：深于 D 的非空容器值摘要化", () => {
    // atomic 串（≤256、无空白——永不可切）：strings 阶无处可缩、array_items
    // /object_keys 的最小保留（首尾各 1）也装不下——只有 depth 阶能救。
    const block = Array.from({ length: 10 }, () => rep(250, "q"));
    const raw = JSON.stringify({ a: block, b: block, c: block });
    const out = shortenJsonResult(raw, 300);
    expect(out.report.phase).toBe("depth");
    expect(out.text.length).toBeLessThanOrEqual(300);
    expect(out.report.collapsedValues).toBe(3);
    expect(out.text).toContain("[array of 10 items]");
    expect(out.report.collapsedPaths.map((p) => p.path).sort()).toEqual(["$.a", "$.b", "$.c"]);
  });

  it("字符串值内嵌 JSON：递归解析同规则缩短，紧凑重序列化，仍留为字符串", () => {
    const embedded = JSON.stringify({ list: Array.from({ length: 20 }, (_, i) => rep(300, "z") + i) });
    const raw = JSON.stringify({ note: `prefix ${embedded} suffix`, plain: rep(2_000) });
    const out = shortenJsonResult(raw, 2_000);
    expect(out.report.mode).toBe("structured");
    expect(out.report.embeddedJson).toBe(1);
    const parsed = JSON.parse(out.text) as { note: string };
    expect(parsed.note).toContain("prefix ");
    expect(parsed.note).toContain("suffix");
    // 内嵌 JSON 被紧凑重排（无 ",  " 形双空格）且可再解析。
    const inner = /(\{.*\})/.exec(parsed.note)?.[1];
    expect(inner).toBeDefined();
    expect(JSON.parse(inner ?? "{}")).toHaveProperty("list");
  });

  it("内嵌 JSON 的短尾巴整发（R2 评审修复：不再重复 + 负计数标记），全串逐字节断言", () => {
    // 构造：内嵌 JSON 的字符串值全是不可切内容（atomic pad + 微型数组），
    // 预算逼到 depth 阶——内嵌根折叠为摘要；尾巴 "sfx"（3 < L）必须整发。
    // 旧缺陷：无条件 cut 让 truncateSafe/truncateTailSafe 各返回整串，渲染
    // 成 `sfx…[-3 chars cut]…sfx`（重复 + 负计数 + 标记污染骨架）。
    const embedded = JSON.stringify({ pad: rep(250, "q"), ids: [1, 2, 3] });
    const raw = JSON.stringify({ note: `pfx ${embedded} sfx` });
    const out = shortenJsonResult(raw, 280);
    expect(out.report.mode).toBe("structured");
    expect(out.report.phase).toBe("depth");
    // 全串 EXACT：折叠摘要带引号入串，短尾巴整发、无任何切断标记。
    expect(out.text).toBe(JSON.stringify({ note: 'pfx "[object with 2 keys]" sfx' }));
    expect(out.text).not.toContain("chars cut");
  });

  it("切断标记的长度计入 L（R2 评审修复 #2）：保首尾合计 ≤ report.stringLimit", () => {
    const raw = bigStringsObject();
    const out = shortenJsonResult(raw, 1_000);
    expect(out.report.phase).toBe("strings");
    if (out.report.stringLimit === undefined) throw new Error("no stringLimit");
    const parsed = JSON.parse(out.text) as Record<string, string>;
    for (const key of ["first", "second"]) {
      const m = /^(.*?)…\[(\d+) chars cut\]…(.*)$/s.exec(parsed[key] ?? "");
      if (m === null) throw new Error(`no cut marker in ${key}`);
      expect(m[1]!.length + m[3]!.length).toBeLessThanOrEqual(out.report.stringLimit!);
    }
  });

  it("非 JSON / 解析失败 / 标量根 → head 兜底（保开头，truncateSafe 语义）", () => {
    const notJson = shortenJsonResult(rep(5_000), 1_000);
    expect(notJson.report.mode).toBe("head");
    expect(notJson.report.headReason).toBe("not_json");
    expect(notJson.text).toBe(rep(1_000));

    const broken = shortenJsonResult(`{"a": ${rep(5_000)}`, 1_000);
    expect(broken.report.mode).toBe("head");
    expect(broken.report.headReason).toBe("parse_failed");

    const scalar = shortenJsonResult(rep(5_000, "7"), 1_000); // 合法 JSON number
    expect(scalar.report.mode).toBe("head");
    expect(scalar.report.headReason).toBe("not_json");
  });

  it("骨架本身超预算 → head 兜底（最坏情况 = 旧行为）", () => {
    // 每个键名就吃掉预算——任何结构化渲染都装不下（值全是叶子，depth 阶也无处可缩）。
    const record: Record<string, string> = {};
    for (let i = 0; i < 60; i++) record[rep(60, `k${i}`.slice(0, 1)) + i] = "v";
    const raw = JSON.stringify(record);
    const out = shortenJsonResult(raw, 100);
    expect(out.report.mode).toBe("head");
    expect(out.report.headReason).toBe("skeleton_over_budget");
    expect(out.text).toBe(raw.slice(0, 100));
  });

  it("大整数保真（>2^53 的 id 不经 Number 圆整）", () => {
    // 字面量手拼：源码里的数值字面量本身就会被 JS 圆整。
    const raw = `{"id":324237400418742274,"pad":"${rep(4_000)}"}`;
    const out = shortenJsonResult(raw, 500);
    expect(out.report.mode).toBe("structured");
    expect(out.text).toContain("324237400418742274");
  });

  it("结构化输出永不超预算", () => {
    for (const budget of [600, 1_200, 2_500, 5_000]) {
      const raw = JSON.stringify({
        arr: Array.from({ length: 25 }, (_, i) => ({ i, body: rep(700) })),
        meta: { deep: { deeper: { deepest: rep(3_000) } } },
      });
      const out = shortenJsonResult(raw, budget);
      if (out.report.mode === "structured") expect(out.text.length).toBeLessThanOrEqual(budget);
    }
  });

  it("compactJsonText：可解析的 object/array 根 → 无损紧凑重渲染（大整数保真）；否则 undefined", () => {
    const pretty = '{\n  "id": 324237400418742274,\n  "list": [1, 2, { "x": "y" }]\n}';
    const compact = compactJsonText(pretty);
    expect(compact).toBe('{"id":324237400418742274,"list":[1,2,{"x":"y"}]}');
    expect(compactJsonText("not json")).toBeUndefined();
    expect(compactJsonText("42")).toBeUndefined();
  });
});
