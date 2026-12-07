/**
 * Sums the range n + (n-1) + ... + 1, returning 0 for n <= 0.
 *
 * Iterative implementation: the previous version was recursive
 * (`return n + sumRange(n - 1)`), which overflowed the call stack with
 * `RangeError: Maximum call stack size exceeded` for large inputs such as
 * n = 100000. A loop keeps the call stack flat regardless of n.
 *
 * Interface unchanged: same name, takes a number, returns a number.
 */
export function sumRange(n: number): number {
  let total = 0;
  for (let i = n; i > 0; i--) {
    total += i;
  }
  return total;
}
