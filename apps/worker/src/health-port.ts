const defaultWorkerHealthPort = 3001;

export function parseWorkerHealthPort(value?: string): number {
  const candidate = value ?? String(defaultWorkerHealthPort);
  const healthPort = /^\d+$/.test(candidate) ? Number(candidate) : Number.NaN;

  if (!Number.isInteger(healthPort) || healthPort < 1 || healthPort > 65_535) {
    throw new Error("WORKER_HEALTH_PORT must be a valid TCP port.");
  }

  return healthPort;
}
