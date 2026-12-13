import { Link } from "react-router-dom";

import { Brand } from "../components/Brand";
import { ArrowRight } from "../components/Icons";

export default function NotFound() {
  return (
    <main className="notfound">
      <div className="container notfound__inner">
        <Brand />
        <p className="eyebrow">Signal lost</p>
        <h1 className="display">This strip doesn&apos;t exist.</h1>
        <p className="lead">
          The page you asked for is not part of this crew. Head back to the briefing desk and start
          from a known point.
        </p>
        <Link className="btn btn--primary" to="/">
          Back to Readback
          <ArrowRight width="16" height="16" />
        </Link>
        <p className="notfound__code mono">ERR_ROUTE_NOT_FOUND · RB-404</p>
      </div>
    </main>
  );
}
