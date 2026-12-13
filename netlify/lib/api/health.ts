import type { HealthDTO } from "../../../shared/api";
import { creditSummary } from "../ai/credits";
import { dbAiStore } from "../ai/store";
import { ping, schemaVersion } from "../db";
import { gatewayPresence } from "../models";

export async function health(): Promise<HealthDTO> {
  const dbOk = await ping();
  const migrations = dbOk ? await schemaVersion() : null;

  let creditsUsed = 0;
  if (dbOk) {
    try {
      creditsUsed = await dbAiStore.creditsUsed();
    } catch {
      // A readable health endpoint is more useful than a failed one; the
      // budget line simply reports zero when telemetry cannot be read.
    }
  }

  const summary = creditSummary(creditsUsed);
  const gateway = gatewayPresence();

  return {
    db: dbOk ? "ok" : "down",
    migrations,
    gateway,
    ai: {
      creditsUsed: summary.used,
      creditCap: summary.cap,
      mode: summary.mode,
    },
    demoMode: !Object.values(gateway).some(Boolean),
    service: "readback",
    at: new Date().toISOString(),
  };
}
