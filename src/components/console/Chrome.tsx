import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";

import { Brand } from "../Brand";
import { ArrowRight, Shield } from "../Icons";

type ConsoleHeaderProps = {
  crewId: string;
  crewName: string;
  subline: string;
  /** Which nav item to mark current; null on the console itself. */
  active: "ledger" | "insights" | "how" | null;
  onNewBriefing?: () => void;
};

export function ConsoleHeader({
  crewId,
  crewName,
  subline,
  active,
  onNewBriefing,
}: ConsoleHeaderProps) {
  return (
    <header className="console-header">
      <div className="console-header__inner">
        <Brand />
        <div className="console-header__crew">
          <p className="console-header__name">{crewName}</p>
          <p className="console-header__meta mono">{subline}</p>
        </div>
        <nav className="console-nav" aria-label="Console sections">
          <NavLink to={`/c/${crewId}/ledger`} className={active === "ledger" ? "active" : undefined}>
            Ledger
          </NavLink>
          <NavLink
            to={`/c/${crewId}/insights`}
            className={active === "insights" ? "active" : undefined}
          >
            Insights
          </NavLink>
          <NavLink to={`/c/${crewId}/how`} className={active === "how" ? "active" : undefined}>
            Under the hood
          </NavLink>
          {onNewBriefing ? (
            <button type="button" className="console-nav__new" onClick={onNewBriefing}>
              New briefing
            </button>
          ) : (
            <Link className="console-nav__new" to={`/c/${crewId}`}>
              Console
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}

export function ConsoleFooter({ crewId }: { crewId: string }) {
  return (
    <footer className="console-footer">
      <div className="console-footer__links">
        <Link to={`/c/${crewId}`}>Console</Link>
        <Link to={`/c/${crewId}/ledger`}>Ledger</Link>
        <Link to={`/c/${crewId}/insights`}>Insights</Link>
        <Link to={`/c/${crewId}/how`}>Under the hood</Link>
      </div>
      <p className="console-footer__note">
        Readback supports, and does not replace, qualified safety training and interpreters.
      </p>
    </footer>
  );
}

export function PageHero({
  eyebrow,
  title,
  lead,
  meta,
  actions,
}: {
  eyebrow: string;
  title: string;
  lead: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="subpage-hero">
      <div className="subpage-hero__copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p className="lead">{lead}</p>
        {meta ? <div className="subpage-hero__meta">{meta}</div> : null}
      </div>
      {actions ? <div className="subpage-hero__actions">{actions}</div> : null}
    </section>
  );
}

export function MissingToken() {
  return (
    <div className="console-shell console-shell--error">
      <Brand />
      <div className="console-lock panel">
        <Shield width="28" height="28" />
        <h1>This page needs the owner key kept in your browser.</h1>
        <p>
          The ledger, insights and call log are supervisor-only. Run a briefing from the home page
          in this browser, or open the console link you used when you created the crew.
        </p>
        <Link className="btn btn--primary" to="/">
          Start a briefing
          <ArrowRight width="16" height="16" />
        </Link>
      </div>
    </div>
  );
}

export function PageLoading({ label }: { label: string }) {
  return (
    <div className="console-shell console-shell--loading" aria-busy="true">
      <p className="mono-label">Readback</p>
      <p>{label}</p>
    </div>
  );
}

export function PageError({
  message,
  hint,
  crewId,
}: {
  message: string;
  hint?: string;
  crewId: string;
}) {
  return (
    <div className="console-shell console-shell--error">
      <Brand />
      <div className="console-lock panel">
        <Shield width="28" height="28" />
        <h1>{message}</h1>
        {hint ? <p>{hint}</p> : null}
        <Link className="btn btn--ghost" to={`/c/${crewId}`}>
          Back to the console
        </Link>
      </div>
    </div>
  );
}
