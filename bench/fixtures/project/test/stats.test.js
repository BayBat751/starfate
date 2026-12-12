import test from "node:test";
import assert from "node:assert/strict";
import { parseNumbers, mean, median, mode, summarize } from "../src/stats.js";

test("parseNumbers ignores blanks and trims", () => {
  assert.deepEqual(parseNumbers("1, 2, ,3,"), [1, 2, 3]);
});

test("mean", () => {
  assert.equal(mean([1, 2, 3]), 2);
  assert.equal(mean([]), 0);
});

test("median keeps the input intact and averages the middle for even counts", () => {
  const input = [3, 1, 2];
  assert.equal(median(input), 2);
  assert.deepEqual(input, [3, 1, 2]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
});

test("mode picks the most frequent, ties go to the smallest value", () => {
  assert.equal(mode([1, 2, 2, 3]), 2);
  assert.equal(mode([5, 5, 1, 1]), 1);
});

test("summarize end to end", () => {
  assert.deepEqual(summarize("1,2,2,3"), { count: 4, mean: 2, median: 2, mode: 2 });
});