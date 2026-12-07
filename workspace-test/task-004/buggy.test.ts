import assert from "node:assert/strict";
import { test } from "node:test";

import { sumRange } from "./buggy.ts";

// --- Regression: interface must stay the same (same name, takes a number, returns a number) ---

test("returns 0 for non-positive input", () => {
  assert.equal(sumRange(0), 0);
  assert.equal(sumRange(-1), 0);
  assert.equal(sumRange(-100), 0);
});

test("sums small ranges correctly", () => {
  assert.equal(sumRange(1), 1);
  assert.equal(sumRange(2), 3);
  assert.equal(sumRange(10), 55);
  assert.equal(sumRange(100), 5050);
});

// --- The fix must not change behaviour: same result as the original recursion ---

test("matches the original recursive semantics", () => {
  // Reference implementation = the buggy original, safe to call here for small n.
  const recursive = (n: number): number => (n <= 0 ? 0 : n + recursive(n - 1));

  for (let n = -5; n <= 200; n++) {
    assert.equal(sumRange(n), recursive(n), `mismatch at n=${n}`);
  }
  // Non-integer inputs behave the same way too.
  assert.equal(sumRange(2.5), recursive(2.5));
  assert.equal(sumRange(1000.5), recursive(1000.5));
});

// --- The bug: deep recursion must not blow the call stack ---

test("handles a large input (n = 100000) without stack overflow", () => {
  const n = 100000;
  // 1 + 2 + ... + n = n*(n+1)/2 = 5000050000
  assert.equal(sumRange(n), (n * (n + 1)) / 2);
});

test("handles a very large input (n = 1_000_000) without stack overflow", () => {
  const n = 1_000_000;
  assert.equal(sumRange(n), (n * (n + 1)) / 2);
});
