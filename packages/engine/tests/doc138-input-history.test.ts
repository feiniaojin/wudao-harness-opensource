// doc-138 — the web face's pure half (root cause 1):
//   mergeLoadedHistory  (viewmodel/input-state) — the race-safe merge of an
//                       asynchronously-loaded project prompt list under
//                       whatever the composer already holds (a session seed
//                       or a submit that raced the load).
// Pure, zero IO, zero clocks — deterministic table-driven pins. (The TUI
// face's pure half — sessionUserPrompts — lives in doc138-session-prompts.)
import { describe, expect, it } from "vitest";
import {
  createInputHistory,
  mergeLoadedHistory,
  recallNewer,
  recallOlder,
  submitToHistory,
  INPUT_HISTORY_MAX,
} from "../src/viewmodel/input-state.js";

describe("mergeLoadedHistory (doc-138)", () => {
  it("seeds an EMPTY history with the loaded project prompts (the fresh-session path)", () => {
    const merged = mergeLoadedHistory(createInputHistory(), ["a", "b"]);
    expect(merged).toEqual({ entries: ["a", "b"], pointer: 2, draft: null });
  });

  it("prepends the loaded segment UNDER a session seed, dropping the session's own prompts from it (the overlap the file already recorded)", () => {
    // A reopened session: seed = its own two prompts; the project file's
    // tail repeats BOTH plus older prompts from other sessions.
    const seed = { entries: ["mine-1", "mine-2"], pointer: 2, draft: null };
    const merged = mergeLoadedHistory(seed, ["older-x", "mine-1", "mine-2", "older-y"]);
    expect(merged).toEqual({ entries: ["older-x", "older-y", "mine-1", "mine-2"], pointer: 4, draft: null });
  });

  it("merges a submit that raced the async load (root cause 2's race: append-instead-of-skip), without duplicating the seam", () => {
    // The user submitted "fast one" before the load landed; the server may
    // have appended it to the file BEFORE the read returned — either way ↑
    // must recall both, the submitted one newest, exactly once.
    const raced = submitToHistory(createInputHistory(), "fast one");
    expect(mergeLoadedHistory(raced, ["prior-a", "prior-b"])).toEqual({
      entries: ["prior-a", "prior-b", "fast one"],
      pointer: 3,
      draft: null,
    });
    expect(mergeLoadedHistory(raced, ["prior-a", "fast one"])).toEqual({
      entries: ["prior-a", "fast one"],
      pointer: 2,
      draft: null,
    });
  });

  it("never yanks the list while a recall is mid-walk (pointer off the live position keeps the old skip)", () => {
    const seed = submitToHistory(createInputHistory(), "held");
    const recalling = recallOlder(seed, "typed draft")!;
    expect(recalling.pointer).toBe(0); // mid-recall
    const merged = mergeLoadedHistory(recalling, ["loaded"]);
    expect(merged).toBe(recalling); // unchanged — the user is reading entry 0
  });

  it("caps the merged list at INPUT_HISTORY_MAX keeping the NEWEST tail, and preserves a stashed live draft", () => {
    const old: string[] = Array.from({ length: INPUT_HISTORY_MAX }, (_, i) => `l${i}`);
    const held = submitToHistory(createInputHistory(), "held");
    // ↑ then ↓: back at the live position with the pre-recall draft stashed.
    const up = recallOlder(held, "my draft")!;
    const live = recallNewer(up)!;
    expect(live.pointer).toBe(live.entries.length); // live
    const merged = mergeLoadedHistory(live, old);
    expect(merged.entries).toHaveLength(INPUT_HISTORY_MAX);
    expect(merged.entries[merged.entries.length - 1]).toBe("held");
    expect(merged.entries[0]).toBe("l1"); // l0 dropped by the cap (newest kept)
    expect(merged.pointer).toBe(merged.entries.length); // live
    expect(merged.draft).toBe("my draft"); // the pre-recall buffer survives
  });

  it("a fully-held load is a no-op (same identity)", () => {
    const held = submitToHistory(createInputHistory(), "x");
    expect(mergeLoadedHistory(held, ["x"])).toBe(held);
  });
});
