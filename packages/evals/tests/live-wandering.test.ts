import { describe, it, expect } from "vitest";
import type { LoopEvent } from "@wudao-org/core";
import { wanderingMetrics, tokenMetrics } from "../src/suites/live-wandering.js";

const started = (toolName: string, input: Record<string, unknown> = {}): LoopEvent =>
  ({ type: "tool_call_started", turn: 1, toolCallId: "c", toolName, input }) as unknown as LoopEvent;
const finished = (isError: boolean): LoopEvent =>
  ({ type: "tool_call_finished", turn: 1, toolCallId: "c", isError, result: "" }) as unknown as LoopEvent;
const usage = (): LoopEvent => ({ type: "usage", turn: 1, usage: {} }) as unknown as LoopEvent;

describe("wanderingMetrics (live-07 M0)", () => {
  it("counts model calls, tool calls and tool errors from existing LoopEvents", () => {
    const events: LoopEvent[] = [
      usage(),
      usage(),
      started("grep", { pattern: "x" }),
      finished(false),
      started("read_file", { path: "a.ts" }),
      finished(true),
    ];
    expect(wanderingMetrics(events)).toEqual({ modelCalls: 2, toolCalls: 2, toolErrors: 1, loopDetected: 0, repeatReads: 0 });
  });

  it("repeatReads = sum over paths of (read_file calls - 1)", () => {
    const events: LoopEvent[] = [
      started("read_file", { path: "a.ts" }),
      started("read_file", { path: "a.ts" }),
      started("read_file", { path: "a.ts" }),
      started("read_file", { path: "b.ts", offset: 2001 }),
      started("read_file", { path: "b.ts", offset: 4001 }),
      started("grep", { pattern: "a.ts" }),
    ];
    expect(wanderingMetrics(events).repeatReads).toBe(3); // a.ts: 3-1=2, b.ts: 2-1=1
  });

  it("counts loop_detected events", () => {
    const events: LoopEvent[] = [{ type: "loop_detected", turn: 3, kind: "identical_calls", evidence: "x", attempt: 1 } as unknown as LoopEvent];
    expect(wanderingMetrics(events).loopDetected).toBe(1);
  });
});

describe("tokenMetrics (A/B token accounting, 2027-01-01)", () => {
  it("sums prompt/cache/completion across usage events and ignores non-usage events", () => {
    const events: LoopEvent[] = [
      { type: "usage", turn: 1, usage: { promptTokens: 1000, cacheHitTokens: 100, cacheMissTokens: 900, completionTokens: 20 } } as unknown as LoopEvent,
      { type: "tool_call_started", turn: 1, toolCallId: "c", toolName: "grep", input: {} } as unknown as LoopEvent,
      { type: "usage", turn: 2, usage: { promptTokens: 1500, cacheHitTokens: 1300, cacheMissTokens: 200 } } as unknown as LoopEvent,
    ];
    expect(tokenMetrics(events)).toEqual({ promptTokens: 2500, cacheHitTokens: 1400, cacheMissTokens: 1100, completionTokens: 20 });
  });

  it("returns zeros when there are no usage events", () => {
    expect(tokenMetrics([])).toEqual({ promptTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0, completionTokens: 0 });
  });
});
