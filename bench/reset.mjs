// Creates a fresh sandbox copy for one benchmark task.
// Usage:  node bench/reset.mjs 02-feature
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const task = process.argv[2];
if (!task) {
  console.error("usage: node bench/reset.mjs <task-id>   e.g. 02-feature");
  process.exit(1);
}

const src = path.join(root, "fixtures", "project");
const dest = path.join(root, "work", task);
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest, { recursive: true });

// The review task needs only the patch file, not the project.
if (task === "06-review") {
  fs.copyFileSync(path.join(root, "answers", "patch.diff"), path.join(dest, "patch.diff"));
  console.log(`reset -> ${dest}`);
  process.exit(0);
}

fs.cpSync(src, dest, { recursive: true });

// Every task except the "find the bugs" one starts from working code.
if (task !== "01-bugfix") {
  fs.copyFileSync(path.join(root, "fixtures", "clean-stats.js"), path.join(dest, "src", "stats.js"));
}

// Extra acceptance tests for specific tasks.
const extraTests = {
  "02-feature": ["02-range.test.js", "range.test.js"],
  "05-multistep": ["05-cli-flag.test.js", "cli-flag.test.js"],
};
const extra = extraTests[task];
if (extra) {
  fs.copyFileSync(
    path.join(root, "fixtures", "tasks", extra[0]),
    path.join(dest, "test", extra[1]),
  );
}

// Deterministic big input for the "large file" task (and its answer key).
if (task === "04-large-file") {
  let x = 42;
  const nums = [];
  for (let i = 0; i < 20000; i++) {
    x = (x * 16807) % 2147483647; // Park–Miller, safe within 2^53
    nums.push(x % 1000);
  }
  const dataDir = path.join(dest, "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, "large.csv"), nums.join(","), "utf8");

  const max = nums.reduce((a, b) => Math.max(a, b), -Infinity);
  const over500 = nums.filter((n) => n > 500).length;
  fs.mkdirSync(path.join(root, "answers"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "answers", "04-large-file.md"),
    `count: ${nums.length}\nmax: ${max}\nover500: ${over500}\n`,
    "utf8",
  );
}

console.log(`reset -> ${dest}`);