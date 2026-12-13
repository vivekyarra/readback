import type {
  BriefDTO,
  ChainIntegrityDTO,
  LedgerCellDTO,
  LedgerDTO,
  LedgerEventDTO,
  LedgerRowDTO,
} from "../../../shared/api";
import { many, one } from "../db";
import { verifyChain } from "../events";
import type { EventRow } from "../events";
import { requireCrew } from "./context";
import type { BriefRow } from "./context";
import { briefDto, crewDto, iso } from "./state";

type PointRow = {
  id: string;
  label: string;
  text: string;
  critical: boolean;
};

type WorkerRow = {
  id: string;
  name: string;
  role: string;
  language_code: string | null;
  language_name: string | null;
  is_simulated: boolean;
  is_judge_slot: boolean;
  ord: number;
  delivery_id: string | null;
  status: string | null;
};

type ResultRow = {
  delivery_id: string;
  point_id: string;
  final_verdict: string;
  round: number;
  decided_at: Date;
};

const MAX_EVENTS = 500;

/**
 * The ledger is the product's proof surface: a worker-by-point matrix of the
 * latest result, the append-only event chain for the crew, and a live
 * verification of that chain. Everything is read from the database; no AI call
 * is needed to draw it.
 */
export async function getLedger(request: Request, crewId: string): Promise<LedgerDTO> {
  const crew = await requireCrew(request, crewId);

  const latestBrief = await one<BriefRow>(
    `SELECT id, crew_id, original_text, status::text AS status, is_seed, source, ambiguities,
            error, created_at, sent_at
     FROM briefs WHERE crew_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [crew.id],
  );

  const [points, workers, results, eventRows] = await Promise.all([
    latestBrief
      ? many<PointRow>(
          "SELECT id, label, text, critical FROM points WHERE brief_id = $1 ORDER BY ord ASC",
          [latestBrief.id],
        )
      : Promise.resolve([] as PointRow[]),
    many<WorkerRow>(
      `SELECT w.id, w.name, w.role, w.language_code, w.language_name, w.is_simulated,
              w.is_judge_slot, w.ord, d.id AS delivery_id, d.status::text AS status
       FROM workers w
       LEFT JOIN deliveries d ON d.worker_id = w.id AND d.brief_id = $2
       WHERE w.crew_id = $1
       ORDER BY w.ord ASC`,
      [crew.id, latestBrief?.id ?? null],
    ),
    latestBrief
      ? many<ResultRow>(
          `SELECT r.delivery_id, r.point_id, r.final_verdict, r.round, r.decided_at
           FROM v_latest_point_result r
           JOIN deliveries d ON d.id = r.delivery_id
           WHERE d.brief_id = $1`,
          [latestBrief.id],
        )
      : Promise.resolve([] as ResultRow[]),
    many<EventRow>(
      `SELECT id, crew_id, brief_id, worker_id, actor, type, payload, prev_hash, hash, created_at
       FROM events WHERE crew_id = $1 ORDER BY id ASC`,
      [crew.id],
    ),
  ]);

  const resultByDeliveryPoint = new Map<string, ResultRow>();
  for (const row of results) {
    resultByDeliveryPoint.set(`${row.delivery_id}:${row.point_id}`, row);
  }

  const matrix: LedgerRowDTO[] = workers.map((worker) => {
    const cells: LedgerCellDTO[] = points.map((point) => {
      const result = worker.delivery_id
        ? resultByDeliveryPoint.get(`${worker.delivery_id}:${point.id}`)
        : undefined;
      return {
        pointId: point.id,
        label: point.label,
        finalVerdict: (result?.final_verdict as LedgerCellDTO["finalVerdict"]) ?? null,
        round: result?.round ?? null,
        decidedAt: iso(result?.decided_at ?? null),
      };
    });
    return {
      workerId: worker.id,
      name: worker.name,
      role: worker.role,
      languageCode: worker.language_code,
      languageName: worker.language_name,
      isSimulated: worker.is_simulated,
      isJudgeSlot: worker.is_judge_slot,
      ord: worker.ord,
      deliveryId: worker.delivery_id,
      status: worker.status as LedgerRowDTO["status"],
      cells,
    };
  });

  const verified = verifyChain(eventRows);
  const integrity: ChainIntegrityDTO = {
    ok: verified.ok,
    checked: verified.checked,
    brokenAt: verified.brokenAt,
    reason: verified.reason,
  };

  const events: LedgerEventDTO[] = eventRows
    .slice(-MAX_EVENTS)
    .reverse()
    .map((row) => ({
      id: String(row.id),
      briefId: row.brief_id,
      workerId: row.worker_id,
      actor: row.actor,
      type: row.type,
      payload: row.payload ?? {},
      prevHash: row.prev_hash,
      hash: row.hash,
      createdAt: iso(row.created_at) ?? new Date().toISOString(),
    }));

  let brief: BriefDTO | null = null;
  if (latestBrief) {
    brief = briefDto(latestBrief);
  }

  return {
    crew: crewDto(crew),
    brief,
    points,
    workers: matrix,
    events,
    integrity,
    generatedAt: new Date().toISOString(),
  };
}
