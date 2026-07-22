const DEFAULT_EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS = 86_400;
const MAX_SIGNED_INTEGER = 2_147_483_647;

export function parseEventAuthorizationCheckLeadTimeMs(
  value: string | undefined,
): number {
  if (value === undefined || value === "") {
    return DEFAULT_EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS * 1_000;
  }

  const seconds = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > MAX_SIGNED_INTEGER
  ) {
    throw new Error(
      "EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS must be a positive signed 32-bit integer.",
    );
  }

  return seconds * 1_000;
}
