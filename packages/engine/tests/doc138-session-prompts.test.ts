// doc-138 root cause 2 — the TUI face's pure half: sessionUserPrompts
// (services/session-list) — the reopened session's OWN real user prompts off
// the session entries (marker / note / internal-continuation skips,
// adjacent-deduped, capped at the input-history max). The seed derivation
// behind tui/app.tsx's resume initializer and loadSession rotation.
import { describe, expect, it } from "vitest";
import { sessionUserPrompts } from "../src/services/session-list.js";
import { INPUT_HISTORY_MAX } from "../src/viewmodel/input-state.js";
import type { SessionEntry } from "@wudao-org/core";

describe("sessionUserPrompts (doc-138)", () => {
  it("extracts the session's real user prompts in file order, adjacent-deduped", () => {
    const entries: readonly SessionEntry[] = [
      { role: "user", content: "第一个指令" },
      { role: "assistant", content: "好的" },
      { role: "user", content: "第二个指令" },
      { role: "user", content: "第二个指令" }, // adjacent duplicate collapses
      { role: "tool", toolCallId: "t1", name: "read_file", content: "…" },
      { role: "user", content: "  " }, // whitespace-only is not a prompt
    ];
    expect(sessionUserPrompts(entries)).toEqual(["第一个指令", "第二个指令"]);
  });

  it("skips the machinery's own user-role entries (markers, notes, internal continuations)", () => {
    const entries: readonly SessionEntry[] = [
      { type: "session_name", name: "n", source: "derived" } as SessionEntry,
      { role: "user", content: "[system note: something]" },
      { role: "user", content: "[compacted summary] …" },
      { role: "user", content: "[todo board v1] …" },
      { role: "user", content: "[language: zh] …" },
      { role: "user", content: "继续", internalContinuation: { sliceIndex: 2 } },
      { role: "user", content: "真实指令" },
    ];
    expect(sessionUserPrompts(entries)).toEqual(["真实指令"]);
  });

  it("keeps only the newest INPUT_HISTORY_MAX prompts (the composer's own cap)", () => {
    const entries: readonly SessionEntry[] = Array.from({ length: INPUT_HISTORY_MAX + 5 }, (_, i) => ({
      role: "user" as const,
      content: `p${i}`,
    }));
    const out = sessionUserPrompts(entries);
    expect(out).toHaveLength(INPUT_HISTORY_MAX);
    expect(out[0]).toBe("p5");
    expect(out[out.length - 1]).toBe(`p${INPUT_HISTORY_MAX + 4}`);
  });
});
