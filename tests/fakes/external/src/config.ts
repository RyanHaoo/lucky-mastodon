export interface ExternalFakeConfig {
  host: string;
  port: number;
}

const DEFAULT_HOST = "0.0.0.0";
const DEFAULT_PORT = 4000;

export function parseExternalFakeConfig(
  environment: NodeJS.ProcessEnv,
): ExternalFakeConfig {
  const host = environment.EXTERNAL_FAKE_HOST?.trim() || DEFAULT_HOST;
  const rawPort = environment.EXTERNAL_FAKE_PORT;

  if (rawPort === undefined) {
    return { host, port: DEFAULT_PORT };
  }

  if (!/^\d+$/.test(rawPort)) {
    throw new Error(
      "EXTERNAL_FAKE_PORT must be an integer from 0 through 65535.",
    );
  }

  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(
      "EXTERNAL_FAKE_PORT must be an integer from 0 through 65535.",
    );
  }

  return { host, port };
}
