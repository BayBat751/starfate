import test from "node:test";
import assert from "node:assert/strict";
import { range } from "../src/stats.js";

test("range returns max minus min; empty -> 0", () => {
  assert.equal(range([4, 1, 9]), 8);
  assert.equal(range([]), 0);
  assert.equal(range([5, 5]), 0);
});