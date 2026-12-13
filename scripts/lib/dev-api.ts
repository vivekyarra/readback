import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";

import { handleApi } from "../../netlify/lib/api/router";

const MAX_DEV_BODY = 1_500_000;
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

/**
 * Mounts the exact production router in the Vite dev server. No second API
 * implementation, no mock-only behaviour: `npm run dev` exercises the same
 * handlers, database access and AI adapters as the deployed function.
 */
export function apiDevMiddleware(): Plugin {
  return {
    name: "readback-api",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (!request.url?.startsWith("/api/")) {
          next();
          return;
        }
        void handleDevRequest(request, response).catch((error: unknown) => {
          console.error("[readback] dev api middleware failed", error);
          if (!response.headersSent) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json; charset=utf-8");
          }
          response.end(
            JSON.stringify({
              error: {
                code: "dev_middleware_error",
                message: "The local API middleware failed. Check the Vite terminal.",
              },
            }),
          );
        });
      });
    },
  };
}

async function handleDevRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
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

  const host = request.headers.host ?? "localhost:5173";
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

  const buffer = Buffer.from(await webResponse.arrayBuffer());
  response.setHeader("content-length", String(buffer.byteLength));
  response.end(buffer);
}

async function readBody(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    size += buffer.byteLength;
    if (size > MAX_DEV_BODY) {
      throw new Error("Local API request body exceeded 1.5 MB.");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}
