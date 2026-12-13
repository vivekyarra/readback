import { describe, expect, it } from "vitest";

import {
  crewTokenFromRequest,
  hashToken,
  newAccessToken,
  newCrewToken,
  safeEqual,
  tokenMatches,
} from "../../netlify/lib/auth";

describe("crew tokens", () => {
  it("stores only a sha256 hash", () => {
    const { token, hash } = newCrewToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hash).toBe(hashToken(token));
    expect(tokenMatches(token, hash)).toBe(true);
    expect(tokenMatches(`${token}x`, hash)).toBe(false);
  });

  it("compares without throwing on different lengths", () => {
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("same", "same")).toBe(true);
  });

  it("reads the crew token header, then a bearer token", () => {
    const withHeader = new Request("http://localhost/api/crews/x", {
      headers: { "X-Crew-Token": "  header-token  " },
    });
    expect(crewTokenFromRequest(withHeader)).toBe("header-token");

    const withBearer = new Request("http://localhost/api/crews/x", {
      headers: { Authorization: "Bearer bearer-token" },
    });
    expect(crewTokenFromRequest(withBearer)).toBe("bearer-token");

    const both = new Request("http://localhost/api/crews/x", {
      headers: { "X-Crew-Token": "header", Authorization: "Bearer bearer" },
    });
    expect(crewTokenFromRequest(both)).toBe("header");

    expect(crewTokenFromRequest(new Request("http://localhost/api/crews/x"))).toBeNull();
  });
});

describe("worker access tokens", () => {
  it("are short, url-safe and unique", () => {
    const tokens = new Set(Array.from({ length: 500 }, () => newAccessToken()));
    expect(tokens.size).toBe(500);
    for (const token of tokens) {
      expect(token).toHaveLength(24);
      expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    }
  });
});
