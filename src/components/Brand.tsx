import { Link } from "react-router-dom";

type BrandProps = {
  to?: string;
  showTag?: boolean;
};

export function Brand({ to = "/", showTag = true }: BrandProps) {
  return (
    <Link className="brand" to={to} aria-label="Readback home">
      <span className="brand__mark" aria-hidden>
        <svg viewBox="0 0 24 24" fill="none">
          <path
            d="M3 15c2-6 4-6 6 0s4 6 6 0 3.4-4 5-2"
            stroke="currentColor"
            strokeWidth="1.9"
            strokeLinecap="round"
          />
        </svg>
      </span>
      <span>
        <span className="brand__name">READBACK</span>
        {showTag ? <span className="brand__tag">SHIFT COMPREHENSION SYSTEM</span> : null}
      </span>
    </Link>
  );
}
