const POSTGRES_SIGNED_INTEGER_MAX = 2_147_483_647;

export const CREATION_LINK_VALIDITY_SECONDS_DEFAULT = 172_800;
export const FREEZE_RECOVERY_WINDOW_SECONDS_DEFAULT = 86_400;

export interface AvailabilityConfig {
  readonly creationLinkValiditySeconds: number;
  readonly freezeRecoveryWindowSeconds: number;
}

export function parseAvailabilityConfig(
  environment: Readonly<Record<string, string | undefined>>,
): AvailabilityConfig {
  return {
    creationLinkValiditySeconds: parsePositiveSeconds(
      environment.CREATION_LINK_VALIDITY_SECONDS,
      "CREATION_LINK_VALIDITY_SECONDS",
      CREATION_LINK_VALIDITY_SECONDS_DEFAULT,
    ),
    freezeRecoveryWindowSeconds: parsePositiveSeconds(
      environment.FREEZE_RECOVERY_WINDOW_SECONDS,
      "FREEZE_RECOVERY_WINDOW_SECONDS",
      FREEZE_RECOVERY_WINDOW_SECONDS_DEFAULT,
    ),
  };
}

function parsePositiveSeconds(
  rawValue: string | undefined,
  variableName: string,
  defaultValue: number,
): number {
  if (rawValue === undefined) {
    return defaultValue;
  }

  const value = rawValue.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, "");
  if (value.length === 0) {
    throw new Error(`${variableName} must not be empty.`);
  }
  if (!/^[0-9]+$/.test(value)) {
    throw new Error(`${variableName} must contain base-10 digits only.`);
  }

  const parsed = Number(value);
  if (parsed === 0) {
    throw new Error(`${variableName} must be greater than zero.`);
  }
  if (parsed > POSTGRES_SIGNED_INTEGER_MAX) {
    throw new Error(
      `${variableName} must not exceed ${POSTGRES_SIGNED_INTEGER_MAX}.`,
    );
  }
  return parsed;
}
