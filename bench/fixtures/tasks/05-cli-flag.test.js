import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function run(args) {
  return execFileSync(process.execPath, ["bin/stats.js", "fixtures/numbers.txt", ...args], {
    cwd: root,
    encoding: "utf8",
  });
}

test("CLI --key median prints only the value", () => {
  assert.equal(run(["--key", "median"]).trim(), "2");
});

test("CLI --key mean prints only the value", () => {
  assert.equal(run(["--key", "mean"]).trim(), "2");
});