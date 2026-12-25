export class AppError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 500) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super("validation_error", message, 400);
  }
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

export function toErrorResponse(err: unknown): Response {
  if (err instanceof AppError) {
    return new Response(
      JSON.stringify({ error: { code: err.code, message: err.message } }),
      {
        status: err.status,
        headers: { "content-type": "application/json; charset=utf-8" },
      },
    );
  }
  console.error("Unhandled API error:", err);
  return new Response(
    JSON.stringify({
      error: { code: "internal_error", message: "Internal server error" },
    }),
    {
      status: 500,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  );
}
