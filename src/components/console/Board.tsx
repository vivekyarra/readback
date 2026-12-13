import { useEffect, useState } from "react";
import QRCode from "qrcode";

import type { BriefStateDTO, DeliveryBoardDTO } from "../../../shared/api";
import {
  DELIVERY_META,
  initials,
  pluralize,
  verdictMeta,
} from "../../lib/console";

type BoardProps = {
  state: BriefStateDTO;
  onOpen: (deliveryId: string) => void;
  simulating: boolean;
  onRunCrew: () => void;
  botError: string | null;
};

function QrImage({ value }: { value: string }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(value, {
      margin: 1,
      width: 240,
      errorCorrectionLevel: "M",
      color: { dark: "#0b1220", light: "#f8fafc" },
    })
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc(null);
      });
    return () => {
      alive = false;
    };
  }, [value]);

  if (!src) return <span className="qr qr--pending" aria-hidden />;
  return <img className="qr" src={src} alt="QR code for the worker briefing link" width={92} height={92} />;
}

function pointDots(delivery: DeliveryBoardDTO, pointIds: { id: string; label: string }[]) {
  return pointIds.map((point) => {
    const answer = delivery.answers.find((item) => item.pointId === point.id);
    const meta = verdictMeta(answer?.finalVerdict ?? null);
    return { pointId: point.id, pointLabel: point.label, ...meta };
  });
}

export function Board({ state, onOpen, simulating, onRunCrew, botError }: BoardProps) {
  const points = state.points.map((point) => ({ id: point.id, label: point.label }));
  const pendingBots = state.deliveries.filter(
    (delivery) => delivery.isSimulated && (delivery.status === "sent" || delivery.status === "opened"),
  );

  return (
    <section className="console-card board" aria-labelledby="board-title">
      <div className="console-card__head">
        <div>
          <p className="mono-label">Crew board</p>
          <h2 id="board-title" className="console-card__title">
            Who is ready for the shift
          </h2>
        </div>
        {state.deliveries.length > 0 ? (
          <span className="chip">{pluralize(state.deliveries.length, "worker")}</span>
        ) : null}
      </div>

      {state.deliveries.length === 0 ? (
        <p className="board__empty">
          Worker cards appear when the briefing is sent. Each person gets their own private link.
        </p>
      ) : (
        <div className="board__list">
          {state.deliveries.map((delivery) => {
            const status = DELIVERY_META[delivery.status];
            const dots = pointDots(delivery, points);
            const isJudge = delivery.isJudgeSlot;
            return (
              <article key={delivery.deliveryId} className="worker-card">
                <button
                  type="button"
                  className="worker-card__hit"
                  onClick={() => onOpen(delivery.deliveryId)}
                  aria-label={`Open ${delivery.workerName}: ${status.label}`}
                >
                  <span className="worker-card__avatar" aria-hidden>
                    {initials(delivery.workerName)}
                  </span>
                  <span className="worker-card__who">
                    <span className="worker-card__name">
                      {delivery.workerName}
                      {isJudge ? <span className="chip chip--amber">You</span> : null}
                      {delivery.isSimulated ? (
                        <span className="worker-card__sim">Simulated</span>
                      ) : null}
                    </span>
                    <span className="worker-card__role">
                      {delivery.role}
                      {delivery.languageName ? ` · ${delivery.languageName}` : " · chooses language"}
                    </span>
                  </span>
                  <span className={`chip chip--${status.tone}`}>
                    <span aria-hidden>{status.glyph}</span>
                    {status.label}
                  </span>
                </button>

                <div className="worker-card__dots" aria-label={`${delivery.workerName} points`}>
                  {dots.map((dot) => (
                    <span
                      key={dot.pointId}
                      className={`pdot tone-${dot.tone}`}
                      title={`${dot.pointLabel}: ${dot.label}`}
                    >
                      <span className="pdot__label">{dot.pointLabel}</span>
                      <span className="pdot__glyph" aria-hidden>
                        {dot.glyph}
                      </span>
                      <span className="sr-only">
                        {dot.pointLabel}: {dot.label}
                      </span>
                    </span>
                  ))}
                </div>

                {isJudge && delivery.accessToken ? (
                  <div className="judge-block">
                    <QrImage value={`${window.location.origin}/w/${delivery.accessToken}`} />
                    <div className="judge-block__text">
                      <p className="mono-label">Open as worker</p>
                      <p>Scan with your phone, or open the link in this browser.</p>
                      <div className="judge-block__actions">
                        <a
                          className="btn btn--ghost btn--small"
                          href={`/w/${delivery.accessToken}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Open link
                        </a>
                        <CopyLink token={delivery.accessToken} />
                      </div>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      {botError ? (
        <p className="board__error" role="alert">
          {botError}
        </p>
      ) : null}

      {pendingBots.length > 0 ? (
        <div className="board__foot">
          <p>
            {pluralize(pendingBots.length, "simulated worker")} can answer now. They answer in their
            own words, then two providers grade each point.
          </p>
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={onRunCrew}
            disabled={simulating}
          >
            {simulating ? "Workers answering…" : "Run the crew"}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function CopyLink({ token }: { token: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    const url = `${window.location.origin}/w/${token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className="btn btn--quiet btn--small" onClick={copy}>
      {copied ? "Copied" : "Copy link"}
    </button>
  );
}
