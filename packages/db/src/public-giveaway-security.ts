import { Buffer } from "node:buffer";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

const TOKEN_BYTE_LENGTH = 32;
const CREDENTIAL_IV_BYTE_LENGTH = 12;
const CREDENTIAL_AUTH_TAG_BYTE_LENGTH = 16;
const CREDENTIAL_ENVELOPE_AAD = Buffer.from(
  "public-giveaway-credential-envelope:v1:aes-256-gcm",
  "utf8",
);

export const CREATION_LINK_TTL_MS = 48 * 60 * 60 * 1_000;
export const CONFIRMATION_DRAFT_SCHEMA_VERSION = 2;
export const PERSISTED_ELIGIBILITY_RULES = [
  "favorite",
  "boost",
  "reply",
] as const;
export type PersistedEligibilityRule =
  (typeof PERSISTED_ELIGIBILITY_RULES)[number];
export type PersistedEligibilityRuleSet = readonly [
  PersistedEligibilityRule,
  ...PersistedEligibilityRule[],
];
const persistedEligibilityRuleValues = new Set<unknown>(
  PERSISTED_ELIGIBILITY_RULES,
);

export interface ConfirmationDraftValues {
  title: string;
  deadline: string;
  displayTimezone: string;
  winnerCount: string;
  eligibilityRule: string;
}

export interface ConfirmationDraftValuesV2 {
  title: string;
  deadline: string;
  displayTimezone: string;
  winnerCount: string;
  eligibilityRules: readonly PersistedEligibilityRule[];
}

const CONFIRMATION_DRAFT_FIELD_LIMITS = {
  title: 2_048,
  deadline: 128,
  displayTimezone: 128,
  winnerCount: 64,
} as const satisfies Record<
  Exclude<keyof ConfirmationDraftValuesV2, "eligibilityRules">,
  number
>;

export interface CreationToken {
  token: string;
  tokenDigest: string;
  expiresAt: Date;
}

export interface CredentialEnvelopeV1 {
  version: 1;
  algorithm: "aes-256-gcm";
  iv: string;
  ciphertext: string;
  authenticationTag: string;
}

export type CredentialEnvelope = CredentialEnvelopeV1;

export function createHighEntropyToken(): string {
  return randomBytes(TOKEN_BYTE_LENGTH).toString("base64url");
}

export function digestCreationToken(token: string): string {
  return digestOpaqueValue(token, "creation-token");
}

export function getCreationTokenExpiresAt(createdAt: Date): Date {
  const createdAtMs = getValidTimestamp(createdAt, "createdAt");
  const expiresAt = new Date(createdAtMs + CREATION_LINK_TTL_MS);

  getValidTimestamp(expiresAt, "expiresAt");
  return expiresAt;
}

export function isCreationTokenExpired(
  expiresAt: Date,
  now: Date = new Date(),
): boolean {
  return (
    getValidTimestamp(now, "now") >= getValidTimestamp(expiresAt, "expiresAt")
  );
}

export function createCreationToken(
  createdAt: Date = new Date(),
): CreationToken {
  const token = createHighEntropyToken();

  return {
    token,
    tokenDigest: digestCreationToken(token),
    expiresAt: getCreationTokenExpiresAt(createdAt),
  };
}

export function createSessionReference(): string {
  return createHighEntropyToken();
}

export function validateConfirmationDraftValues(
  input: unknown,
): ConfirmationDraftValuesV2 {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Confirmation draft must contain allowlisted fields.");
  }
  const record = input as Record<string, unknown>;
  const fields = [
    ...Object.keys(CONFIRMATION_DRAFT_FIELD_LIMITS),
    "eligibilityRules",
  ];
  if (
    Object.keys(record).length !== fields.length ||
    Object.keys(record).some((field) => !fields.includes(field))
  ) {
    throw new TypeError(
      "Confirmation draft must contain only allowlisted fields.",
    );
  }

  const result = {} as Omit<ConfirmationDraftValuesV2, "eligibilityRules">;
  for (const field of Object.keys(
    CONFIRMATION_DRAFT_FIELD_LIMITS,
  ) as (keyof typeof CONFIRMATION_DRAFT_FIELD_LIMITS)[]) {
    const value = record[field];
    if (typeof value !== "string") {
      throw new TypeError(`Confirmation draft ${field} must be a string.`);
    }
    if (value.length > CONFIRMATION_DRAFT_FIELD_LIMITS[field]) {
      throw new RangeError(
        `Confirmation draft ${field} exceeds its size limit.`,
      );
    }
    result[field] = value;
  }

  const rawRules = record.eligibilityRules;
  if (!Array.isArray(rawRules)) {
    throw new TypeError(
      "Confirmation draft eligibility rules must be an array.",
    );
  }
  if (rawRules.length === 0) {
    return { ...result, eligibilityRules: [] };
  }

  let rules: PersistedEligibilityRuleSet;
  try {
    rules = parsePersistedEligibilityRuleSet(rawRules);
  } catch {
    throw new TypeError(
      "Confirmation draft eligibility rules must be unique known values.",
    );
  }
  if (rules.some((rule, index) => rawRules[index] !== rule)) {
    throw new TypeError(
      "Confirmation draft eligibility rules must use canonical order.",
    );
  }
  return { ...result, eligibilityRules: [...rules] };
}

export function parsePersistedEligibilityRuleSet(
  input: unknown,
): PersistedEligibilityRuleSet {
  if (!Array.isArray(input) || input.length < 1 || input.length > 3) {
    throw new TypeError("Persisted eligibility rule set is invalid.");
  }
  const seen = new Set<PersistedEligibilityRule>();
  for (const value of input) {
    if (!persistedEligibilityRuleValues.has(value)) {
      throw new TypeError("Persisted eligibility rule set is invalid.");
    }
    const rule = value as PersistedEligibilityRule;
    if (seen.has(rule)) {
      throw new TypeError("Persisted eligibility rule set is invalid.");
    }
    seen.add(rule);
  }
  const canonical = PERSISTED_ELIGIBILITY_RULES.filter((rule) =>
    seen.has(rule),
  );
  const first = canonical[0];
  if (!first) {
    throw new TypeError("Persisted eligibility rule set is invalid.");
  }
  return [first, ...canonical.slice(1)];
}

export function restoreConfirmationDraftValues(
  input: unknown,
): ConfirmationDraftValuesV2 {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Confirmation draft must contain allowlisted fields.");
  }
  const { schemaVersion, ...values } = input as Record<string, unknown>;
  if (schemaVersion === 2) {
    return validateConfirmationDraftValues(values);
  }
  if (schemaVersion !== 1 || values.eligibilityRule !== "favorite_only") {
    throw new TypeError("Confirmation draft schema version is unsupported.");
  }
  const { eligibilityRule: _legacyRule, ...legacyValues } = values;
  return validateConfirmationDraftValues({
    ...legacyValues,
    eligibilityRules: ["favorite"],
  });
}

export function digestSessionReference(sessionReference: string): string {
  return digestOpaqueValue(sessionReference, "session-reference");
}

export function parseCredentialEncryptionKey(encodedKey: string): Buffer {
  return decodeCanonicalBase64(
    encodedKey,
    "Credential encryption key must be a canonical base64-encoded 32-byte value",
    32,
  );
}

export function encryptCredential(
  plaintext: string,
  encodedKey: string,
): CredentialEnvelopeV1 {
  const key = parseCredentialEncryptionKey(encodedKey);
  const iv = randomBytes(CREDENTIAL_IV_BYTE_LENGTH);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: CREDENTIAL_AUTH_TAG_BYTE_LENGTH,
  });
  cipher.setAAD(CREDENTIAL_ENVELOPE_AAD);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  return {
    version: 1,
    algorithm: "aes-256-gcm",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authenticationTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptCredential(
  envelope: CredentialEnvelope,
  encodedKey: string,
): string {
  if (envelope.version !== 1 || envelope.algorithm !== "aes-256-gcm") {
    throw new Error("Unsupported credential envelope");
  }

  const key = parseCredentialEncryptionKey(encodedKey);
  const iv = decodeCanonicalBase64(
    envelope.iv,
    "Invalid credential envelope IV",
    CREDENTIAL_IV_BYTE_LENGTH,
  );
  const ciphertext = decodeCanonicalBase64(
    envelope.ciphertext,
    "Invalid credential envelope ciphertext",
  );
  const authenticationTag = decodeCanonicalBase64(
    envelope.authenticationTag,
    "Invalid credential envelope authentication tag",
    CREDENTIAL_AUTH_TAG_BYTE_LENGTH,
  );
  const decipher = createDecipheriv("aes-256-gcm", key, iv, {
    authTagLength: CREDENTIAL_AUTH_TAG_BYTE_LENGTH,
  });
  decipher.setAAD(CREDENTIAL_ENVELOPE_AAD);
  decipher.setAuthTag(authenticationTag);

  return Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");
}

function digestOpaqueValue(value: string, purpose: string): string {
  if (value.length === 0) {
    throw new Error("Opaque value must not be empty");
  }

  return createHash("sha256")
    .update(`public-giveaway:${purpose}:v1\0`, "utf8")
    .update(value, "utf8")
    .digest("base64url");
}

function decodeCanonicalBase64(
  value: string,
  errorMessage: string,
  expectedByteLength?: number,
): Buffer {
  if (value.length === 0 || value.trim() !== value) {
    throw new Error(errorMessage);
  }

  const decoded = Buffer.from(value, "base64");
  const hasExpectedLength =
    expectedByteLength === undefined || decoded.length === expectedByteLength;

  if (!hasExpectedLength || decoded.toString("base64") !== value) {
    throw new Error(errorMessage);
  }

  return decoded;
}

function getValidTimestamp(value: Date, name: string): number {
  const timestamp = value.getTime();

  if (!Number.isFinite(timestamp)) {
    throw new RangeError(`${name} must be a valid Date`);
  }

  return timestamp;
}
