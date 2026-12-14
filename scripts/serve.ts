import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { handleApi } from "../netlify/lib/api/router";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(HERE, "../dist");
const PORT = Number(process.env.PORT ?? 8888);
const HOST = process.env.HOST ?? "127.0.0.1";
const MAX_BODY = 2_000_000;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

const HOP_BY_HOP = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "accept-encoding",
]);

if (!existsSync(resolve(DIST, "index.html"))) {
  console.error("dist/index.html is missing. Run `npm run build` before `npm run serve`.");
  process.exit(1);
}

function safePath(pathname: string): string | null {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const candidate = resolve(DIST, `.${decoded}`);
  if (candidate !== DIST && !candidate.startsWith(`${DIST}${sep}`)) return null;
  return candidate;
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.byteLength;
    if (size > MAX_BODY) throw new Error("Request body exceeded 2 MB.");
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function handleApiRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const body = await readBody(request);
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(key.toLowerCase())) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }

  const host = request.headers.host ?? `${HOST}:${PORT}`;
  const method = request.method ?? "GET";
  const webRequest = new Request(new URL(request.url ?? "/api/health", `http://${host}`), {
    method,
    headers,
    body: body.length > 0 && method !== "GET" && method !== "HEAD" ? body.toString("utf8") : undefined,
  });

  const webResponse = await handleApi(webRequest);
  response.statusCode = webResponse.status;
  webResponse.headers.forEach((value, key) => {
    response.setHeader(key, value);
  });
  if (webResponse.status === 204 || webResponse.status === 304) {
    response.end();
    return;
  }
  const payload = Buffer.from(await webResponse.arrayBuffer());
  response.setHeader("content-length", String(payload.byteLength));
  response.end(payload);
}

function serveStatic(response: ServerResponse, pathname: string): void {
  const candidate = safePath(pathname);
  if (!candidate) {
    response.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    response.end("Bad request path.");
    return;
  }

  const target =
    existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : extname(pathname) === ""
        ? resolve(DIST, "index.html")
        : null;

  if (!target || !existsSync(target) || !statSync(target).isFile()) {
    response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    response.end("Not found.");
    return;
  }

  const type = MIME[extname(target).toLowerCase()] ?? "application/octet-stream";
  response.writeHead(200, {
    "content-type": type,
    "cache-control": target.startsWith(resolve(DIST, "assets"))
      ? "public, max-age=31536000, immutable"
      : "public, max-age=0, must-revalidate",
  });
  createReadStream(target).pipe(response);
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? `${HOST}:${PORT}`}`);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    void handleApiRequest(request, response).catch((error: unknown) => {
      console.error("[serve] API request failed", error);
      if (!response.headersSent) {
        response.statusCode = 500;
        response.setHeader("content-type", "application/json; charset=utf-8");
      }
      response.end(JSON.stringify({ error: { code: "serve_error", message: "Local server failed." } }));
    });
    return;
  }

  serveStatic(response, pathname);
});

server.listen(PORT, HOST, () => {
  console.log(`Readback serving ${DIST}`);
  console.log(`Local:   http://${HOST}:${PORT}`);
  console.log(`API:     http://${HOST}:${PORT}/api/health`);
  console.log(`Worker:  http://${HOST}:${PORT}/w/<token>`);
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
