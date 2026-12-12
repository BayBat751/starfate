import { build, context } from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";

const watch = process.argv.includes("--watch");
const outdir = "dist";

/** Bundles the three entry points (main, preload, renderer) with esbuild. */
async function run() {
  if (!watch) {
    await rm(outdir, { recursive: true, force: true });
  }
  await mkdir(`${outdir}/renderer`, { recursive: true });

  const common = { bundle: true, sourcemap: true, logLevel: "info" };

  const configs = [
    {
      ...common,
      entryPoints: ["src/main/index.ts"],
      outfile: `${outdir}/main/index.js`,
      platform: "node",
      format: "cjs",
      target: "node20",
      external: ["electron", "@modelcontextprotocol/sdk", "@modelcontextprotocol/sdk/*"],
    },
    {
      ...common,
      entryPoints: ["src/preload/index.ts"],
      outfile: `${outdir}/preload/index.js`,
      platform: "node",
      format: "cjs",
      target: "node20",
      external: ["electron"],
    },
    {
      ...common,
      entryPoints: ["src/renderer/renderer.ts"],
      outfile: `${outdir}/renderer/renderer.js`,
      platform: "browser",
      format: "iife",
      target: "chrome120",
    },
  ];

  if (watch) {
    await Promise.all(
      configs.map(async (c) => {
        const ctx = await context(c);
        await ctx.watch();
      }),
    );
  } else {
    await Promise.all(configs.map((c) => build(c)));
  }

  await cp("src/renderer/index.html", `${outdir}/renderer/index.html`);
  await cp("src/renderer/styles.css", `${outdir}/renderer/styles.css`);

  console.log(`Build complete${watch ? " (watching…)" : ""}`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
