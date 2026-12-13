import type { QueryResultRow } from "pg";

import { requireCrewToken, tokenMatches } from "../auth";
import { one } from "../db";
import { notFound, unauthorized } from "../errors";

export type CrewRow = QueryResultRow & {
  id: string;
  name: string;
  site_type: string;
  supervisor: string;
  owner_token: string;
  is_template: boolean;
  created_at: Date;
};

export type BriefRow = QueryResultRow & {
  id: string;
  crew_id: string;
  original_text: string;
  status: string;
  is_seed: boolean;
  source: string;
  ambiguities: unknown;
  error: string | null;
  created_at: Date;
  sent_at: Date | null;
};

export async function requireCrew(request: Request, crewId: string): Promise<CrewRow> {
  const token = requireCrewToken(request);
  const crew = await one<CrewRow>(
    `SELECT id, name, site_type, supervisor, owner_token, is_template, created_at
     FROM crews WHERE id = $1`,
    [crewId],
  );
  if (!crew || crew.is_template || !tokenMatches(token, crew.owner_token)) {
    throw unauthorized("That crew link does not match this browser. Open the console from the link that created it.");
  }
  return crew;
}

export async function requireBrief(
  request: Request,
  briefId: string,
): Promise<{ crew: CrewRow; brief: BriefRow }> {
  const brief = await one<BriefRow>(
    `SELECT id, crew_id, original_text, status, is_seed, source, ambiguities, error,
            created_at, sent_at
     FROM briefs WHERE id = $1`,
    [briefId],
  );
  if (!brief) throw notFound("That briefing does not exist.");
  const crew = await requireCrew(request, brief.crew_id);
  return { crew, brief };
}

export async function loadBriefRow(briefId: string): Promise<BriefRow | null> {
  return one<BriefRow>(
    `SELECT id, crew_id, original_text, status, is_seed, source, ambiguities, error,
            created_at, sent_at
     FROM briefs WHERE id = $1`,
    [briefId],
  );
}
