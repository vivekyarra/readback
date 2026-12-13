import { randomUUID } from "node:crypto";

import type { CreateCrewResponse, CrewStateDTO } from "../../../shared/api";
import { SEED_BRIEF_TEXT } from "../../../shared/constants";
import { DEMO_WORKERS, JUDGE_WORKER } from "../../../shared/demo";
import { newCrewToken } from "../auth";
import { withTransaction } from "../db";
import { appendEvent } from "../events";
import { requireCrew } from "./context";
import { loadCrewState } from "./state";

export const CREW_NAME = "Dock 3 · Night shift";
export const CREW_SUPERVISOR = "Sam Patel";

/**
 * A private demo crew with no account: the browser keeps the only copy of the
 * owner token, and the database keeps its SHA-256. Five workers are created so
 * the board and every worker link exist before the first stage runs.
 */
export async function createCrew(): Promise<CreateCrewResponse> {
  const crewId = randomUUID();
  const briefId = randomUUID();
  const token = newCrewToken();

  await withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO crews (id, name, site_type, supervisor, owner_token)
       VALUES ($1, $2, 'warehouse', $3, $4)`,
      [crewId, CREW_NAME, CREW_SUPERVISOR, token.hash],
    );

    for (const worker of DEMO_WORKERS) {
      await tx.query(
        `INSERT INTO workers
           (crew_id, name, role, language_code, language_name, is_simulated,
            is_judge_slot, sim_profile, ord)
         VALUES ($1, $2, $3, $4, $5, true, false, $6, $7)`,
        [
          crewId,
          worker.name,
          worker.role,
          worker.languageCode,
          worker.languageName,
          worker.simProfile,
          worker.ord,
        ],
      );
    }
    await tx.query(
      `INSERT INTO workers
         (crew_id, name, role, language_code, language_name, is_simulated,
          is_judge_slot, sim_profile, ord)
       VALUES ($1, $2, $3, NULL, NULL, false, true, NULL, $4)`,
      [crewId, JUDGE_WORKER.name, JUDGE_WORKER.role, JUDGE_WORKER.ord],
    );

    await tx.query(
      `INSERT INTO briefs (id, crew_id, original_text, status, is_seed, source)
       VALUES ($1, $2, $3, 'draft', true, 'live')`,
      [briefId, crewId, SEED_BRIEF_TEXT],
    );

    await appendEvent(tx, {
      crewId,
      actor: "supervisor",
      type: "crew_created",
      payload: {
        crew: CREW_NAME,
        workers: DEMO_WORKERS.length + 1,
        seedBriefId: briefId,
      },
    });
    await appendEvent(tx, {
      crewId,
      briefId,
      actor: "supervisor",
      type: "brief_created",
      payload: { seed: true, characters: SEED_BRIEF_TEXT.length },
    });
  });

  return { crewId, crewToken: token.token, briefId };
}

export async function getCrewState(request: Request, crewId: string): Promise<CrewStateDTO> {
  await requireCrew(request, crewId);
  const state = await loadCrewState(crewId);
  if (!state) {
    const error = new Error("Crew disappeared after authentication.");
    error.name = "CrewVanishedError";
    throw error;
  }
  return state;
}
