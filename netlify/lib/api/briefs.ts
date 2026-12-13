import type { BriefStateDTO } from "../../../shared/api";
import { SEED_BRIEF_TEXT } from "../../../shared/constants";
import { withTransaction } from "../db";
import { appendEvent } from "../events";
import { requireBrief, requireCrew } from "./context";
import { loadBriefState } from "./state";

export async function createBrief(
  request: Request,
  crewId: string,
  text: string,
): Promise<BriefStateDTO> {
  const crew = await requireCrew(request, crewId);
  const isSeed = text === SEED_BRIEF_TEXT;

  const briefId = await withTransaction(async (tx) => {
    const inserted = await tx.query<{ id: string }>(
      `INSERT INTO briefs (crew_id, original_text, status, is_seed, source)
       VALUES ($1, $2, 'draft', $3, 'live')
       RETURNING id`,
      [crewId, text, isSeed],
    );
    const id = inserted.rows[0]?.id;
    if (!id) throw new Error("Brief insert returned no id.");
    await appendEvent(tx, {
      crewId: crew.id,
      briefId: id,
      actor: "supervisor",
      type: "brief_created",
      payload: { seed: isSeed, characters: text.length },
    });
    return id;
  });

  const state = await loadBriefState(briefId);
  if (!state) throw new Error("Brief disappeared immediately after creation.");
  return state;
}

export async function getBriefState(
  request: Request,
  briefId: string,
): Promise<BriefStateDTO> {
  await requireBrief(request, briefId);
  const state = await loadBriefState(briefId);
  if (!state) throw new Error("Brief disappeared after authentication.");
  return state;
}
