import express, {
  type ErrorRequestHandler,
  type Express,
  type Router,
} from "express";

export interface ExternalFakeAppOptions {
  routers: readonly Router[];
}

function getErrorStatus(error: unknown): number {
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status >= 400 &&
    error.status < 500
  ) {
    return error.status;
  }

  return 500;
}

export function createExternalFakeApp({
  routers,
}: ExternalFakeAppOptions): Express {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  for (const router of routers) {
    app.use(router);
  }

  app.use((_request, response) => {
    response.status(404).json({ error: "not_found" });
  });

  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    _next,
  ) => {
    const status = getErrorStatus(error);
    response
      .status(status)
      .json({ error: status < 500 ? "bad_request" : "internal_error" });
  };
  app.use(errorHandler);

  return app;
}
