import type { Config, Context } from "@netlify/functions";

import { handleApi } from "../lib/api/router";

/**
 * One catch-all function keeps the API surface in one typed router while still
 * giving Netlify a real function to deploy. The app-level limiter enforces the
 * per-stage budgets; this edge limit is the coarse safety net.
 */
export default async function handler(request: Request, _context: Context): Promise<Response> {
  return handleApi(request);
}

export const config: Config = {
  path: "/api/*",
  rateLimit: {
    windowLimit: 120,
    windowSize: 60,
    aggregateBy: ["ip", "domain"],
  },
};
