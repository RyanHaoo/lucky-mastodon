import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import {
  CREATION_LINK_TTL_MS,
  createCreationToken,
  createHighEntropyToken,
  createSessionReference,
  decryptCredential,
  digestCreationToken,
  digestSessionReference,
  encryptCredential,
  getCreationTokenExpiresAt,
  isCreationTokenExpired,
  parseCredentialEncryptionKey,
  restoreConfirmationDraftValues,
  validateConfirmationDraftValues,
} from "./public-giveaway-security.js";

const TEST_KEY = Buffer.alloc(32, 0x2a).toString("base64");

describe("public giveaway bearer tokens", () => {
  it("creates independent 256-bit base64url tokens", () => {
    const first = createHighEntropyToken();
    const second = createHighEntropyToken();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(first, "base64url")).toHaveLength(32);
  });

  it("creates a persistence-safe digest without retaining the raw token", () => {
    const token = "organizer-only-creation-token";

    expect(digestCreationToken(token)).toBe(digestCreationToken(token));
    expect(digestCreationToken(token)).not.toBe(token);
    expect(digestCreationToken(token)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(digestCreationToken(`${token}-changed`)).not.toBe(
      digestCreationToken(token),
    );
  });

  it("uses the 48-hour default for a prepared creation token", () => {
    const createdAt = new Date("2026-07-18T04:30:00.000Z");

    expect(CREATION_LINK_TTL_MS).toBe(48 * 60 * 60 * 1_000);
    expect(getCreationTokenExpiresAt(createdAt)).toEqual(
      new Date("2026-07-20T04:30:00.000Z"),
    );
  });

  it("treats a creation link as expired at the exact expiry instant", () => {
    const expiresAt = new Date("2026-07-19T04:30:00.000Z");

    expect(
      isCreationTokenExpired(expiresAt, new Date("2026-07-19T04:29:59.999Z")),
    ).toBe(false);
    expect(isCreationTokenExpired(expiresAt, expiresAt)).toBe(true);
    expect(
      isCreationTokenExpired(expiresAt, new Date("2026-07-19T04:30:00.001Z")),
    ).toBe(true);
  });

  it("returns only the raw token once while preparing its digest and expiry", () => {
    const createdAt = new Date("2026-07-18T04:30:00.000Z");
    const result = createCreationToken(createdAt);

    expect(result.tokenDigest).toBe(digestCreationToken(result.token));
    expect(result.expiresAt).toEqual(getCreationTokenExpiresAt(createdAt));
    expect(JSON.stringify(result.tokenDigest)).not.toContain(result.token);
  });
});

describe("opaque session references", () => {
  it("creates an independent 256-bit reference for the browser cookie", () => {
    const first = createSessionReference();
    const second = createSessionReference();

    expect(first).not.toBe(second);
    expect(Buffer.from(first, "base64url")).toHaveLength(32);
  });

  it("uses a stable purpose-separated persistence digest", () => {
    const reference = "opaque-browser-session-reference";
    const digest = digestSessionReference(reference);

    expect(digest).toBe(digestSessionReference(reference));
    expect(digest).not.toBe(reference);
    expect(digest).not.toBe(digestCreationToken(reference));
    expect(digest).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe("credential encryption keys", () => {
  it("accepts only a canonical base64-encoded 32-byte key", () => {
    expect(parseCredentialEncryptionKey(TEST_KEY)).toEqual(
      Buffer.alloc(32, 0x2a),
    );

    const invalidKeys = [
      "",
      Buffer.alloc(31).toString("base64"),
      Buffer.alloc(33).toString("base64"),
      TEST_KEY.replace(/=$/, ""),
      Buffer.alloc(32, 0xff).toString("base64").replace(/\//g, "_"),
      ` ${TEST_KEY}`,
      `${TEST_KEY}\n`,
      `${TEST_KEY.slice(0, -1)}!`,
    ];

    for (const invalidKey of invalidKeys) {
      expect(() => parseCredentialEncryptionKey(invalidKey)).toThrow(
        "base64-encoded 32-byte value",
      );
    }
  });
});

describe("versioned credential envelopes", () => {
  it("round-trips a credential through a v1 AES-256-GCM envelope", () => {
    const credential = "mastodon-access-token-super-secret";
    const envelope = encryptCredential(credential, TEST_KEY);

    expect(envelope.version).toBe(1);
    expect(envelope.algorithm).toBe("aes-256-gcm");
    expect(Buffer.from(envelope.iv, "base64")).toHaveLength(12);
    expect(Buffer.from(envelope.authenticationTag, "base64")).toHaveLength(16);
    expect(JSON.stringify(envelope)).not.toContain(credential);
    expect(decryptCredential(envelope, TEST_KEY)).toBe(credential);
  });

  it("uses a fresh nonce for every encrypted envelope", () => {
    const first = encryptCredential("same-credential", TEST_KEY);
    const second = encryptCredential("same-credential", TEST_KEY);

    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("rejects ciphertext or authenticated metadata tampering", () => {
    const envelope = encryptCredential("sensitive-credential", TEST_KEY);
    const tamperedCiphertext = Buffer.from(envelope.ciphertext, "base64");
    tamperedCiphertext[0] ^= 1;

    expect(() =>
      decryptCredential(
        {
          ...envelope,
          ciphertext: tamperedCiphertext.toString("base64"),
        },
        TEST_KEY,
      ),
    ).toThrow();
    expect(() =>
      decryptCredential(
        { ...envelope, algorithm: "aes-256-cbc" } as never,
        TEST_KEY,
      ),
    ).toThrow("Unsupported credential envelope");
  });

  it("rejects decryption with a different valid key", () => {
    const envelope = encryptCredential("sensitive-credential", TEST_KEY);
    const differentKey = Buffer.alloc(32, 0x2b).toString("base64");

    expect(() => decryptCredential(envelope, differentKey)).toThrow();
  });
});

describe("confirmation draft values", () => {
  const values = {
    title: " 周末抽奖 ",
    deadline: "2026-07-30T20:00",
    displayTimezone: "Asia/Shanghai",
    winnerCount: "2",
    eligibilityRules: ["favorite", "reply"],
  };

  it("preserves every allowlisted value and canonical rule array exactly", () => {
    expect(validateConfirmationDraftValues(values)).toEqual(values);
    expect(
      validateConfirmationDraftValues({ ...values, eligibilityRules: [] }),
    ).toEqual({ ...values, eligibilityRules: [] });
  });

  it("rejects unknown, non-string, oversized, unknown, duplicate, and noncanonical fields", () => {
    expect(() =>
      validateConfirmationDraftValues({ ...values, hidden: "secret" }),
    ).toThrow("allowlisted");
    expect(() =>
      validateConfirmationDraftValues({ ...values, winnerCount: 2 }),
    ).toThrow("string");
    expect(() =>
      validateConfirmationDraftValues({ ...values, title: "x".repeat(2049) }),
    ).toThrow("size");
    for (const eligibilityRules of [
      ["favorite", "unknown"],
      ["favorite", "favorite"],
      ["reply", "favorite"],
      ["favorite", "boost", "reply", "favorite"],
      "favorite",
    ]) {
      expect(() =>
        validateConfirmationDraftValues({ ...values, eligibilityRules }),
      ).toThrow("eligibility");
    }
  });

  it("restores version-1 favorite-only drafts into schema version 2", () => {
    expect(
      restoreConfirmationDraftValues({
        schemaVersion: 1,
        title: values.title,
        deadline: values.deadline,
        displayTimezone: values.displayTimezone,
        winnerCount: values.winnerCount,
        eligibilityRule: "favorite_only",
      }),
    ).toEqual({ ...values, eligibilityRules: ["favorite"] });
  });
});
