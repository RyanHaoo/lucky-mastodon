import { describe, expect, it } from "vitest";
import { defaultLocale, type Locale, locales } from "./index";
import { getWebMessages } from "./web";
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
});
