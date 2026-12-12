#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { summarize } from "../src/stats.js";

const file = process.argv[2];
if (!file) {
  console.error("usage: node bin/stats.js <file>");
  process.exit(1);
}

const text = readFileSync(file, "utf8").trim();
console.log(JSON.stringify(summarize(text)));