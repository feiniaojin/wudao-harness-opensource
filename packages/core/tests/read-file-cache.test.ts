// M24 Task 2: read_file pagination (offset/limit + 2000-line / 50KB dual cap)
// and zero-repeat elision (B1). The elision probe is INJECTED (core stays
// dependency-free): no probe, or !force, or content not byte-present in the
// probe's messages → full content, exactly like before.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createReadFileTool, addLineNumbers } from "../src/tools/read-file.js";
import type { AgentMessage } from "../src/types.js";

const TRUNCATION_HINT = /— next: read_file \{"path": "[^"]*", "offset": (\d+), "limit": \d+\}\)$/;
const ELIDED_MARKER = "[elided]";

describe("read_file pagination (dual cap)", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rf-page-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("returns small files in full (no pagination artifacts, numbered)", async () => {
    const body = "line one\nline two\n";
    await writeFile(join(root, "small.txt"), body, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "small.txt" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe(addLineNumbers(body.replace(/\n$/, ""), 1));
  });

  it("returns an empty file verbatim (no pagination error)", async () => {
    await writeFile(join(root, "empty.txt"), "", "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "empty.txt" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe("");
  });

  it("truncates the head at 2000 lines and points at the next offset", async () => {
    const lines = Array.from({ length: 2500 }, (_, i) => `line-${i + 1}`);
    await writeFile(join(root, "big.txt"), `${lines.join("\n")}\n`, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "big.txt" });
    expect(res.isError).toBeFalsy();
    expect(res.content.startsWith("1\tline-1\n2\tline-2\n")).toBe(true);
    expect(res.content).toContain("2000\tline-2000\n");
    expect(res.content).not.toContain("2001\tline-2001");
    const m = TRUNCATION_HINT.exec(res.content.split("\n").at(-1) ?? "");
    expect(m?.[1]).toBe("2001");
    expect(res.content).toContain("500 more lines");
  });

  it("truncates at 50KB even under the line cap (whichever comes first)", async () => {
    // 600 lines x 101 bytes ≈ 60.6KB — the byte cap fires first.
    const line = "x".repeat(100);
    await writeFile(join(root, "wide.txt"), `${Array.from({ length: 600 }, () => line).join("\n")}\n`, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "wide.txt" });
    expect(res.isError).toBeFalsy();
    const body = res.content.slice(0, res.content.lastIndexOf("\n…"));
    expect(body.length).toBeLessThanOrEqual(50 * 1024 + 7 * body.split("\n").length);
    expect(TRUNCATION_HINT.test(res.content)).toBe(true);
    expect(res.content).toContain("more KB");
  });

  it("offset+limit select an exact window (with a paging hint when more remains)", async () => {
    const lines = Array.from({ length: 10 }, (_, i) => `L${i + 1}`);
    await writeFile(join(root, "ten.txt"), `${lines.join("\n")}\n`, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "ten.txt", offset: 4, limit: 3 });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe(addLineNumbers("L4\nL5\nL6", 4) + "\n… (4 more lines / 0 more KB — next: read_file {\"path\": \"ten.txt\", \"offset\": 7, \"limit\": 3})");
    // The final window ends flush with the file: no trailer.
    const last = await createReadFileTool({ workspaceRoot: root }).execute({ path: "ten.txt", offset: 8, limit: 3 });
    expect(last.content).toBe(addLineNumbers("L8\nL9\nL10", 8));
  });

  it("offset past the end is a friendly error, not a throw", async () => {
    await writeFile(join(root, "tiny.txt"), "only line\n", "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "tiny.txt", offset: 99 });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("offset 99");
    expect(res.content).toContain("beyond");
  });

  it("rejects non-positive or fractional offset/limit", async () => {
    await writeFile(join(root, "t.txt"), "x\n", "utf8");
    const tool = createReadFileTool({ workspaceRoot: root });
    for (const bad of [{ offset: 0 }, { offset: -3 }, { offset: 1.5 }, { limit: 0 }, { limit: -1 }, { limit: 2.5 }]) {
      const res = await tool.execute({ path: "t.txt", ...bad });
      expect(res.isError).toBe(true);
      expect(res.content).toMatch(/offset|limit/);
    }
  });

  it("documents offset/limit/force in the tool description", () => {
    const tool = createReadFileTool();
    expect(tool.description).toContain("offset");
    expect(tool.description).toContain("limit");
    expect(tool.description).toContain("force");
  });

  it("numbers lines as N\\t (no padding, no arrow), starting at offset", async () => {
    await writeFile(join(root, "num.txt"), "a\nb\nc\n", "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "num.txt" });
    expect(res.content).toBe("1\ta\n2\tb\n3\tc");
    const page = await createReadFileTool({ workspaceRoot: root }).execute({ path: "num.txt", offset: 2, limit: 1 });
    expect(page.content).toBe("2\tb\n… (1 more line / 0 more KB — next: read_file {\"path\": \"num.txt\", \"offset\": 3, \"limit\": 1})");
  });

  it("cuts a single line over 2000 chars with a char-count marker (C1)", async () => {
    const long = "x".repeat(2500);
    await writeFile(join(root, "wide-line.txt"), `short\n${long}\nend\n`, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "wide-line.txt" });
    const lines = res.content.split("\n");
    expect(lines[0]).toBe("1\tshort");
    expect(lines[1]).toBe(`2\t${"x".repeat(2000)}…(+500 chars)`);
    expect(lines[2]).toBe("3\tend");
  });

  it("the paging trailer carries an executable next call with the path and limit (A2)", async () => {
    const lines = Array.from({ length: 10 }, (_, i) => `L${i + 1}`);
    await writeFile(join(root, "ten-next.txt"), `${lines.join("\n")}\n`, "utf8");
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: "ten-next.txt", offset: 4, limit: 3 });
    expect(res.content.endsWith("\n… (4 more lines / 0 more KB — next: read_file {\"path\": \"ten-next.txt\", \"offset\": 7, \"limit\": 3})")).toBe(true);
    // 401 行的默认读：limit = min(2000, 剩余 401) = 401
    const rows = Array.from({ length: 2400 }, (_, i) => `line-${i + 1}`);
    await writeFile(join(root, "big-next.txt"), `${rows.join("\n")}\n`, "utf8");
    const head = await createReadFileTool({ workspaceRoot: root }).execute({ path: "big-next.txt" });
    expect(head.content.endsWith("— next: read_file {\"path\": \"big-next.txt\", \"offset\": 2001, \"limit\": 400})")).toBe(true);
  });
});

describe("read_file zero-repeat elision (B1)", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rf-elide-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const FILE = "note.txt";
  const BODY = "THE-CONTENT-SENTINEL-42\nsecond line\n";
  // The tool's model-visible output is the numbered rendering of BODY.
  const NUMBERED_BODY = addLineNumbers(BODY.replace(/\n$/, ""), 1);

  async function seed(): Promise<void> {
    await writeFile(join(root, FILE), BODY, "utf8");
  }

  it("elides when the exact content is byte-present in the probe messages", async () => {
    await seed();
    const probe = (): AgentMessage[] => [
      { role: "user", content: "read it" },
      { role: "tool", toolCallId: "c1", name: "read_file", content: NUMBERED_BODY },
    ];
    const res = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE });
    expect(res.isError).toBeFalsy();
    expect(res.content.startsWith(`${ELIDED_MARKER} ${FILE}`)).toBe(true);
    expect(res.content).toContain("force=true");
    // first-8 hash chars of the identical content
    expect(res.content).toMatch(/sha256:[0-9a-f]{8}/);
    expect(res.content).not.toContain("SENTINEL");
  });

  it("returns full content when the probe shows different content (fallback)", async () => {
    await seed();
    const probe = (): AgentMessage[] => [
      { role: "tool", toolCallId: "c1", name: "read_file", content: "something else entirely" },
    ];
    const res = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe(NUMBERED_BODY);
  });

  it("force=true bypasses the elision even when content is present", async () => {
    await seed();
    const probe = (): AgentMessage[] => [
      { role: "tool", toolCallId: "c1", name: "read_file", content: NUMBERED_BODY },
    ];
    const res = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE, force: true });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe(NUMBERED_BODY);
  });

  it("no probe injected → never elides (default wiring unchanged)", async () => {
    await seed();
    const res = await createReadFileTool({ workspaceRoot: root }).execute({ path: FILE });
    expect(res.content).toBe(NUMBERED_BODY);
  });

  it("compaction stubbing the old copy breaks presence → full content returns", async () => {
    await seed();
    const probe = (): AgentMessage[] => [
      { role: "user", content: "read it" },
      { role: "tool", toolCallId: "c1", name: "read_file", content: "[compacted tool_result c1: THE-CONTENT-SENTINEL…]" },
    ];
    const res = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE });
    expect(res.content).toBe(NUMBERED_BODY);
  });

  it("a re-read of a truncated window elides on the window bytes (zero repeat)", async () => {
    const lines = Array.from({ length: 2500 }, (_, i) => `line-${i + 1}`);
    await writeFile(join(root, "big.txt"), `${lines.join("\n")}\n`, "utf8");
    const tool = createReadFileTool({ workspaceRoot: root, contextProbe: () => [] });
    const first = await tool.execute({ path: "big.txt" });
    expect(first.isError).toBeFalsy();
    // The first (truncated) result is now "in context": a repeat default read elides.
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c9", name: "read_file", content: first.content }];
    const second = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: "big.txt" });
    expect(second.content.startsWith(ELIDED_MARKER)).toBe(true);
  });
});

describe("read_file elision window comparison (trailer excluded, M2)", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rf-elide-win-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  const FILE = "ten.txt";
  const BODY = Array.from({ length: 10 }, (_, i) => `L${i + 1}`).join("\n") + "\n";
  async function seed(): Promise<void> { await writeFile(join(root, FILE), BODY, "utf8"); }

  it("full read then a sub-range read elides (the sub-window is inside the full window)", async () => {
    await seed();
    const full = await createReadFileTool({ workspaceRoot: root }).execute({ path: FILE });
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c1", name: "read_file", content: full.content }];
    const sub = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE, offset: 4, limit: 3 });
    expect(sub.content.startsWith("[elided]")).toBe(true);
  });

  it("sub-range read then a full read does NOT elide (a larger window is not a substring)", async () => {
    await seed();
    const sub = await createReadFileTool({ workspaceRoot: root }).execute({ path: FILE, offset: 4, limit: 3 });
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c1", name: "read_file", content: sub.content }];
    const full = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE });
    expect(full.content.startsWith("[elided]")).toBe(false);
    expect(full.content.startsWith("1\tL1")).toBe(true);
  });

  it("a compacted stub breaks the match — the full window returns again", async () => {
    await seed();
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c1", name: "read_file", content: "[compacted tool_result c1: …]" }];
    const again = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: FILE });
    expect(again.content).not.toContain("[elided]");
    expect(again.content.startsWith("1\tL1")).toBe(true);
  });
});

describe("read_file elision line-boundary matching (final-review C1)", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "rf-elide-bnd-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("a line-number suffix collision does not elide (14\\t} is not a match for 4\\t})", async () => {
    // A.txt line 14 is "}" → its numbered rendering contains "14\t}".
    const aLines = Array.from({ length: 20 }, (_, i) => `a${i + 1}`);
    aLines[13] = "}";
    await writeFile(join(root, "A.txt"), `${aLines.join("\n")}\n`, "utf8");
    const a = await createReadFileTool({ workspaceRoot: root }).execute({ path: "A.txt" });
    expect(a.content).toContain("14\t}");

    // B.txt line 4 is also "}" → window text "4\t}" is a SUFFIX of "14\t}".
    const bLines = Array.from({ length: 10 }, (_, i) => `b${i + 1}`);
    bLines[3] = "}";
    await writeFile(join(root, "B.txt"), `${bLines.join("\n")}\n`, "utf8");
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c1", name: "read_file", content: a.content }];
    const b = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: "B.txt", offset: 4, limit: 1 });
    expect(b.isError).toBeFalsy();
    expect(b.content.startsWith("[elided]")).toBe(false);
    expect(b.content.startsWith("4\t}")).toBe(true);
  });

  it("a one-line blank read does not elide when the line number prefixes another line", async () => {
    // Earlier context contains "2\tline 2" — "2\t" is a PREFIX of it.
    const probe = (): AgentMessage[] => [{ role: "tool", toolCallId: "c1", name: "read_file", content: "1\tline 1\n2\tline 2" }];
    // Blank line 2 in the file being read.
    await writeFile(join(root, "blank.txt"), "first\n\nthird\n", "utf8");
    const res = await createReadFileTool({ workspaceRoot: root, contextProbe: probe }).execute({ path: "blank.txt", offset: 2, limit: 1 });
    expect(res.isError).toBeFalsy();
    expect(res.content.startsWith("[elided]")).toBe(false);
    expect(res.content.startsWith("2\t")).toBe(true);
  });
});
