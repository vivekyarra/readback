export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly hint?: string;
  readonly details?: unknown;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    options?: { hint?: string; details?: unknown; headers?: Record<string, string> },
  ) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.hint = options?.hint;
    this.details = options?.details;
    this.headers = options?.headers;
  }
}

export function badRequest(message: string, code = "bad_request", hint?: string): HttpError {
  return new HttpError(400, code, message, hint ? { hint } : undefined);
}

export function unauthorized(message = "That crew token is not valid.", code = "bad_token"): HttpError {
  return new HttpError(401, code, message);
}

export function forbidden(message: string, code = "forbidden"): HttpError {
  return new HttpError(403, code, message);
}

export function notFound(message = "Not found.", code = "not_found"): HttpError {
  return new HttpError(404, code, message);
}

export function gone(message: string, code = "gone"): HttpError {
  return new HttpError(410, code, message);
}

export function conflict(message: string, code = "conflict", hint?: string): HttpError {
  return new HttpError(409, code, message, hint ? { hint } : undefined);
}

export function unprocessable(message: string, code = "unprocessable", hint?: string): HttpError {
  return new HttpError(422, code, message, hint ? { hint } : undefined);
}

export function tooManyRequests(message: string, hint?: string): HttpError {
  return new HttpError(429, "rate_limited", message, hint ? { hint } : undefined);
}

export function serverError(message = "Something went wrong on our side.", code = "server_error"): HttpError {
  return new HttpError(500, code, message);
}

export function unavailable(message: string, code = "unavailable", hint?: string): HttpError {
  return new HttpError(503, code, message, hint ? { hint } : undefined);
}

export function isHttpError(error: unknown): error is HttpError {
  return error instanceof HttpError;
}

export function errorBody(error: unknown): {
  error: { code: string; message: string; hint?: string; details?: unknown };
} {
  if (isHttpError(error)) {
    return {
      error: {
        code: error.code,
        message: error.message,
        ...(error.hint ? { hint: error.hint } : {}),
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    };
  }
  return {
    error: {
      code: "server_error",
      message: "Something went wrong on our side. Please try again.",
    },
  };
}
