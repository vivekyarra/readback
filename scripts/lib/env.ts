import { existsSync } from "node:fs";

/**
 * Loads .env.local / .env for local scripts. Existing environment variables
 * always win. Node 20.12+ provides process.loadEnvFile.
 */
export function loadLocalEnv(): void {
  if (typeof process.loadEnvFile !== "function") return;
  for (const file of [".env.local", ".env"]) {
    if (!existsSync(file)) continue;
    try {
      process.loadEnvFile(file);
    } catch {
      // A malformed local env file should not stop a CLI that got its values
      // from the real environment.
    }
  }
}
