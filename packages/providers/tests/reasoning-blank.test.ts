import { describe, expect, it } from "vitest";
import { normalizeReasoning } from "../src/reasoning-blank.js";

describe("空白 reasoning 归一（spec §1：网关无思考轮回传的 \" \" 不是思考）", () => {
  it("纯空白（空串/单空格/换行混排）→ undefined", () => {
    expect(normalizeReasoning("")).toBeUndefined();
    expect(normalizeReasoning(" ")).toBeUndefined();
    expect(normalizeReasoning(" \n\t ")).toBeUndefined();
  });
  it("真内容原样返回（不 trim 值本身——字节稳定）", () => {
    expect(normalizeReasoning("先找文件。")).toBe("先找文件。");
    expect(normalizeReasoning(" 开头带空格的思考 ")).toBe(" 开头带空格的思考 ");
  });
  it("undefined 透传", () => {
    expect(normalizeReasoning(undefined)).toBeUndefined();
  });
});
