import express from "express";

const host = "0.0.0.0";
const healthPort = Number.parseInt(
  process.env.WORKER_HEALTH_PORT ?? "3001",
  10,
);

if (!Number.isInteger(healthPort) || healthPort < 1 || healthPort > 65_535) {
  throw new Error("WORKER_HEALTH_PORT must be a valid TCP port.");
}

const app = express();

app.disable("x-powered-by");
app.get("/health/live", (_request, response) => {
  response.set("cache-control", "no-store");
  response.status(200).json({ service: "worker", status: "ok" });
});
app.use((_request, response) => {
  response.set("cache-control", "no-store");
  response.status(404).json({ status: "not-found" });
});

const server = app.listen(healthPort, host, () => {
  console.info(`Worker scaffold listening on ${host}:${healthPort}.`);
});

let isShuttingDown = false;

function shutDown(signal: NodeJS.Signals) {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.info(`Worker received ${signal}; shutting down.`);
  server.close(() => {
    console.info("Worker stopped.");
  });
}

server.on("error", (error) => {
  console.error("Worker health server failed.", error);
  process.exitCode = 1;
});

process.on("SIGINT", () => shutDown("SIGINT"));
process.on("SIGTERM", () => shutDown("SIGTERM"));
