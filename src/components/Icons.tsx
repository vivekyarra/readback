import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const base = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  focusable: false,
};

export function ArrowRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 12h13" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export function ArrowDown(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 5v13" />
      <path d="m6 12 6 6 6-6" />
    </svg>
  );
}

export function Check(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

export function XIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

export function Question(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9.2 9a2.9 2.9 0 1 1 4.4 2.6c-.9.5-1.6 1.1-1.6 2.2" />
      <path d="M12 17.2h.01" />
      <circle cx="12" cy="12" r="9.2" />
    </svg>
  );
}

export function Shield(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 3.2 19 6v5.4c0 4.2-2.8 7.8-7 9.4-4.2-1.6-7-5.2-7-9.4V6l7-2.8Z" />
      <path d="m9 12 2.1 2.1L15.2 10" />
    </svg>
  );
}

export function Database(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <ellipse cx="12" cy="5.4" rx="7.2" ry="2.9" />
      <path d="M4.8 5.4v6.1c0 1.6 3.2 2.9 7.2 2.9s7.2-1.3 7.2-2.9V5.4" />
      <path d="M4.8 11.5v6.1c0 1.6 3.2 2.9 7.2 2.9s7.2-1.3 7.2-2.9v-6.1" />
    </svg>
  );
}

export function Gateway(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="6" cy="12" r="2.3" />
      <circle cx="18" cy="6" r="2.3" />
      <circle cx="18" cy="18" r="2.3" />
      <path d="M8.2 11 15.9 7M8.2 13l7.7 4" />
    </svg>
  );
}

export function Lock(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="4.5" y="10.2" width="15" height="10.3" rx="2.2" />
      <path d="M8 10.2V7.8a4 4 0 0 1 8 0v2.4" />
    </svg>
  );
}

export function Github(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden focusable="false" {...props}>
      <path d="M12 2C6.48 2 2 6.58 2 12.25c0 4.53 2.87 8.37 6.84 9.73.5.09.68-.22.68-.49 0-.24-.01-1.04-.01-1.89-2.78.62-3.37-1.21-3.37-1.21-.45-1.19-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.06 1.53 1.06.89 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.3 9.3 0 0 1 2.5-.34c.85 0 1.71.12 2.5.34 1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.59.69.49A10.05 10.05 0 0 0 22 12.25C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

export function Route(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="18" cy="6" r="2.2" />
      <path d="M8 17.2h5.2a4 4 0 0 0 0-8H10a4 4 0 0 1 0-8h.2" />
    </svg>
  );
}

export function LedgerIcon(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="4.5" y="4" width="15" height="16" rx="2" />
      <path d="M8.2 8.4h7.6M8.2 12h7.6M8.2 15.6h4.6" />
    </svg>
  );
}
