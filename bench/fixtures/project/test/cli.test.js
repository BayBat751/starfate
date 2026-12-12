import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

test("CLI prints a JSON summary", () => {
  const out = execFileSync(process.execPath, ["bin/stats.js", "fixtures/numbers.txt"], {
    cwd: root,
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(out), { count: 4, mean: 2, median: 2, mode: 2 });
});