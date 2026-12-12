import { execFileSync } from "node:child_process";

/**
 * Reports whether each command can be resolved on PATH. Uses `where` on
 * Windows and `which` elsewhere, so it matches what a spawned MCP server will
 * actually see.
 */
export function checkTools(names: string[]): Record<string, boolean> {
  const finder = process.platform === "win32" ? "where.exe" : "which";
  const out: Record<string, boolean> = {};
  for (const name of names) {
    const command = name.trim();
    if (!command || command in out) continue;
    try {
      execFileSync(finder, [command], { stdio: "ignore", timeout: 4000 });
      out[command] = true;
    } catch {
      out[command] = false;
    }
  }
  return out;
}