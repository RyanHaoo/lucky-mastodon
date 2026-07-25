import { describe, expect, it } from "vitest";
import {
  defaultLocale,
  formatEligibilityRuleSummary,
  type Locale,
  locales,
} from "./index";
import {
  getWebMessages,
  getZhCnTimezoneExemplarCity,
  zhCnTimezoneExemplarCities,
} from "./web";
import { getWorkerMessages } from "./worker";

function keysOf(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof child === "object" && child !== null
      ? keysOf(child, path)
      : [path];
  });
}

describe("locale registration", () => {
  it("registers the default locale as a supported locale", () => {
    expect(locales).toContain(defaultLocale);
    expect(defaultLocale).toBe("zh-CN");
  });
});

describe("catalog accessors", () => {
  it.each(locales)("returns the required web namespaces for %s", (locale) => {
    expect(getWebMessages(locale)).toMatchObject({
      Common: expect.any(Object),
      HomePage: expect.any(Object),
      Metadata: expect.any(Object),
      PublicGiveaway: expect.any(Object),
    });
  });

  it.each(locales)(
    "returns common messages in the Worker catalog for %s",
    (locale) => {
      expect(getWorkerMessages(locale)).toMatchObject({
        Common: expect.any(Object),
        PublicGiveaway: expect.any(Object),
      });
    },
  );

  it("keeps web and Worker catalog keys aligned across locales", () => {
    const baselineLocale: Locale = defaultLocale;
    const baselineWebKeys = keysOf(getWebMessages(baselineLocale));
    const baselineWorkerKeys = keysOf(getWorkerMessages(baselineLocale));

    for (const locale of locales) {
      expect(keysOf(getWebMessages(locale))).toEqual(baselineWebKeys);
      expect(keysOf(getWorkerMessages(locale))).toEqual(baselineWorkerKeys);
    }
  });

  it("exposes the complete manual and assisted giveaway-creation copy", () => {
    expect(getWebMessages("zh-CN").PublicGiveaway.confirmation).toMatchObject({
      context: {
        targetPost: expect.any(String),
        contentWarning: expect.any(String),
        public: expect.any(String),
        unlisted: expect.any(String),
      },
      fields: {
        title: expect.any(String),
        deadline: expect.any(String),
        displayTimezone: expect.any(String),
        winnerCount: expect.any(String),
        eligibilityRules: expect.any(String),
        favorite: expect.any(String),
        boost: expect.any(String),
        reply: expect.any(String),
      },
      timezone: {
        searchPlaceholder: expect.any(String),
        results: expect.stringContaining("{count}"),
      },
      ai: {
        infoLabel: expect.any(String),
        infoTitle: expect.any(String),
        usageSummary: expect.any(String),
        hostDeclaration: expect.any(String),
        limitReached: expect.any(String),
        timeout: expect.any(String),
        providerUnavailable: expect.any(String),
        request: expect.any(String),
      },
      success: {
        created: expect.any(String),
        alreadyCreated: expect.any(String),
        redirecting: expect.any(String),
        view: expect.any(String),
      },
      reauthorize: expect.any(String),
      errors: {
        eligibilityRequired: expect.any(String),
        invalidTimezone: expect.any(String),
        integrityFailure: expect.any(String),
        confirmationTemporarilyUnavailable: expect.any(String),
        reauthorizationRequired: expect.any(String),
      },
    });
    expect(getWebMessages("zh-CN").PublicGiveaway.failures).toMatchObject({
      expiredLink: expect.any(String),
      instanceTemporarilyUnavailable: expect.any(String),
      authorizationTemporarilyUnavailable: expect.any(String),
    });
    expect(getWebMessages("zh-CN").PublicGiveaway.details).toMatchObject({
      drawingDelayedDescription: expect.any(String),
      fields: {
        freezeBlockedAt: expect.any(String),
        freezeRecoveryExpiresAt: expect.any(String),
      },
      eligibility: {
        favorite: expect.any(String),
        boost: expect.any(String),
        reply: expect.any(String),
        anyOf: expect.stringContaining("{rules}"),
        separator: expect.any(String),
      },
      stages: { drawingDelayed: expect.any(String) },
      values: { freezeUnavailable: expect.any(String) },
    });
    expect(getWorkerMessages("zh-CN").PublicGiveaway).toMatchObject({
      freezeFailure: expect.any(String),
      eligibility: {
        favorite: expect.any(String),
        boost: expect.any(String),
        reply: expect.any(String),
        anyOf: expect.stringContaining("{rules}"),
        separator: expect.any(String),
      },
    });
  });

  it.each([
    [["favorite"], "点赞", "点赞"],
    [["boost"], "转发", "转发"],
    [["reply"], "公开回复", "公开回复"],
    [
      ["favorite", "boost"],
      "满足以下任意一项即可参与：点赞、转发",
      "点赞或转发",
    ],
    [
      ["favorite", "reply"],
      "满足以下任意一项即可参与：点赞、公开回复",
      "点赞或公开回复",
    ],
    [
      ["boost", "reply"],
      "满足以下任意一项即可参与：转发、公开回复",
      "转发或公开回复",
    ],
    [
      ["favorite", "boost", "reply"],
      "满足以下任意一项即可参与：点赞、转发、公开回复",
      "点赞或转发或公开回复",
    ],
  ] as const)(
    "formats canonical rule set %j for web and Worker contexts",
    (rules, webExpected, workerExpected) => {
      const web = getWebMessages("zh-CN").PublicGiveaway.details.eligibility;
      const worker = getWorkerMessages("zh-CN").PublicGiveaway.eligibility;

      expect(formatEligibilityRuleSummary(rules, web)).toBe(webExpected);
      expect(formatEligibilityRuleSummary(rules, worker)).toBe(workerExpected);
    },
  );
});

describe("zh-CN timezone exemplar cities", () => {
  it("covers the supported region-aware IANA catalog with localized cities", () => {
    const supported = Intl.supportedValuesOf("timeZone").filter((timeZone) =>
      timeZone.includes("/"),
    );

    expect(Object.keys(zhCnTimezoneExemplarCities).length).toBeGreaterThan(400);
    for (const timeZone of supported) {
      expect(getZhCnTimezoneExemplarCity(timeZone)).not.toBeNull();
    }
    expect(getZhCnTimezoneExemplarCity("Asia/Shanghai")).toBe("上海");
    expect(getZhCnTimezoneExemplarCity("America/New_York")).toBe("纽约");
  });

  it("uses a deterministic identifier fallback outside the pinned catalog", () => {
    expect(getZhCnTimezoneExemplarCity("Example/North_Test_City")).toBe(
      "North Test City",
    );
    expect(getZhCnTimezoneExemplarCity("UTC")).toBe("UTC");
  });
});
