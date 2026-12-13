import { applyMigrations } from "./lib/migrate";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

function argValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const exact = process.argv.indexOf(`--${name}`);
  if (exact !== -1) {
    const next = process.argv[exact + 1];
    return next && !next.startsWith("--") ? next : undefined;
  }
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

async function main(): Promise<void> {
  const reset = process.argv.includes("--reset");
  const statusOnly = process.argv.includes("--status");
  const to = argValue("to");

  const result = await applyMigrations({ reset, to, statusOnly });
  if (result.applied.length > 0) {
    console.log(`Applied ${result.applied.length} migration(s): ${result.applied.join(", ")}`);
  } else if (!statusOnly) {
    console.log("Database already up to date.");
  }
  if (result.skipped.length > 0) {
    console.log(`Already present: ${result.skipped.join(", ")}`);
  }
  console.log(`Schema version: ${result.version ?? "unknown"}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
