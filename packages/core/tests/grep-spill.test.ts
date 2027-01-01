import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGrepTool, GREP_SPILL_THRESHOLD_CHARS } from "../src/tools/grep.js";

describe("grep spill (C2)", () => {
  let root: string;
  let spillDir: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "grep-spill-ws-"));
    await mkdir(join(root, "many"), { recursive: true });
    for (let i = 0; i < 60; i += 1) {
      await writeFile(join(root, "many", `f-${String(i).padStart(2, "0")}.txt`), `${"x".repeat(400)} NEEDLE ${String(i).padStart(2, "0")}\n`, "utf8");
    }
    spillDir = join(await mkdtemp(join(tmpdir(), "grep-spill-out-")), "spill");
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("spills a >20K result: head/tail preview + path + retrieval hint, full text readable back", async () => {
    const raw = (await createGrepTool({ workspaceRoot: root }).execute({ pattern: "NEEDLE", output_mode: "content" })).content;
    expect(raw.length).toBeGreaterThan(GREP_SPILL_THRESHOLD_CHARS);
    const res = await createGrepTool({ workspaceRoot: root, spillDir }).execute({ pattern: "NEEDLE", output_mode: "content" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("[grep output is");
    expect(res.content).toContain("[retrieval:");
    const m = /full output saved to (.+?)\]/.exec(res.content);
    expect(m?.[1]).toBeDefined();
    expect(await readFile(m![1]!, "utf8")).toBe(raw);
    expect(res.content.startsWith(raw.slice(0, 2000))).toBe(true);
    expect(res.content).toContain(raw.slice(-2000));
    expect(res.content.length).toBeLessThan(raw.length);
  });

  it("below the threshold the output is byte-identical and nothing is written", async () => {
    const args = { pattern: "NEEDLE", output_mode: "content", path: "many/f-00.txt" };
    const raw = (await createGrepTool({ workspaceRoot: root }).execute(args)).content;
    const res = await createGrepTool({ workspaceRoot: root, spillDir }).execute(args);
    expect(res.content).toBe(raw);
    expect(res.content.length).toBeLessThanOrEqual(GREP_SPILL_THRESHOLD_CHARS);
    await expect(readdir(spillDir)).rejects.toThrow();
  });

  it("no spillDir → oversized output passes through unchanged", async () => {
    const res = await createGrepTool({ workspaceRoot: root }).execute({ pattern: "NEEDLE", output_mode: "content" });
    expect(res.content).not.toContain("[grep output is");
    expect(res.content.split("\n").length).toBe(60);
  });
});
