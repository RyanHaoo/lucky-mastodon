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
export const CONFIRMATION_DRAFT_SCHEMA_VERSION = 1;

export interface ConfirmationDraftValues {
  title: string;
  deadline: string;
  displayTimezone: string;
  winnerCount: string;
  eligibilityRule: string;
}

const CONFIRMATION_DRAFT_FIELD_LIMITS = {
  title: 2_048,
  deadline: 128,
  displayTimezone: 128,
  winnerCount: 64,
  eligibilityRule: 64,
} as const satisfies Record<keyof ConfirmationDraftValues, number>;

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
): ConfirmationDraftValues {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("Confirmation draft must contain allowlisted fields.");
  }
  const record = input as Record<string, unknown>;
  const fields = Object.keys(CONFIRMATION_DRAFT_FIELD_LIMITS);
  if (
    Object.keys(record).length !== fields.length ||
    Object.keys(record).some((field) => !fields.includes(field))
  ) {
    throw new TypeError(
      "Confirmation draft must contain only allowlisted fields.",
    );
  }

  const result = {} as Record<keyof ConfirmationDraftValues, string>;
  for (const field of fields as (keyof ConfirmationDraftValues)[]) {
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
  return result;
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
