import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import {
  buildTimezoneChoices,
  formatUtcOffset,
  getInitialTimezone,
  isSupportedTimezone,
  resolveWallTime,
  SUPPORTED_TIMEZONE_IDS,
  TIMEZONE_FALLBACK_ID,
  validateDeadline,
} from "./timezones";

describe("supported timezone catalog", () => {
  it("contains the complete region-aware runtime catalog without fixed or obsolete aliases", () => {
    const runtimeZones = Intl.supportedValuesOf("timeZone").filter((id) =>
      id.includes("/"),
    );
    expect(SUPPORTED_TIMEZONE_IDS.length).toBeGreaterThan(400);
    expect(new Set(SUPPORTED_TIMEZONE_IDS)).toEqual(new Set(runtimeZones));
    expect(SUPPORTED_TIMEZONE_IDS).toContain("Asia/Shanghai");
    expect(SUPPORTED_TIMEZONE_IDS).toContain("America/New_York");
    expect(SUPPORTED_TIMEZONE_IDS).not.toContain("UTC");
    expect(SUPPORTED_TIMEZONE_IDS).not.toContain("US/Eastern");
    expect(new Set(SUPPORTED_TIMEZONE_IDS).size).toBe(
      SUPPORTED_TIMEZONE_IDS.length,
    );
    expect(SUPPORTED_TIMEZONE_IDS.every(isSupportedTimezone)).toBe(true);
  });

  it("uses a supported browser zone and otherwise discloses the Shanghai fallback", () => {
    expect(getInitialTimezone("Europe/Paris")).toEqual({
      id: "Europe/Paris",
      usedFallback: false,
    });
    expect(getInitialTimezone("UTC")).toEqual({
      id: TIMEZONE_FALLBACK_ID,
      usedFallback: true,
    });
    expect(getInitialTimezone(undefined)).toEqual({
      id: TIMEZONE_FALLBACK_ID,
      usedFallback: true,
    });
  });

  it("formats whole-hour, half-hour, and quarter-hour offsets", () => {
    expect(formatUtcOffset(480)).toBe("UTC+08:00");
    expect(formatUtcOffset(-210)).toBe("UTC-03:30");
    expect(formatUtcOffset(345)).toBe("UTC+05:45");
    expect(formatUtcOffset(765)).toBe("UTC+12:45");
  });

  it("builds offset-first searchable choices in deterministic order", () => {
    const instant = new Date("2026-07-19T00:00:00.000Z");
    const first = buildTimezoneChoices(instant);
    const second = buildTimezoneChoices(instant);
    const shanghai = first.find(({ id }) => id === "Asia/Shanghai");

    expect(second).toEqual(first);
    expect(shanghai).toMatchObject({
      cityLabel: "上海",
      displayLabel: "UTC+08:00 · 上海",
      offsetMinutes: 480,
    });
    expect(shanghai?.genericLabel).toContain("中国");
    expect(shanghai?.searchText).toContain("Asia/Shanghai");
    expect(shanghai?.searchText).toContain("上海");
    expect(shanghai?.searchText).toContain(shanghai?.genericLabel);
    expect(shanghai?.searchText).toContain("UTC+08:00");

    for (let index = 1; index < first.length; index += 1) {
      expect(first[index - 1]?.offsetMinutes).toBeLessThanOrEqual(
        first[index]?.offsetMinutes ?? Number.POSITIVE_INFINITY,
      );
    }
  });

  it("uses the offset that applies at the supplied deadline instant", () => {
    const winter = buildTimezoneChoices(
      new Date("2026-01-15T12:00:00.000Z"),
    ).find(({ id }) => id === "America/New_York");
    const summer = buildTimezoneChoices(
      new Date("2026-07-15T12:00:00.000Z"),
    ).find(({ id }) => id === "America/New_York");

    expect(winter?.displayLabel).toMatch(/^UTC-05:00/);
    expect(summer?.displayLabel).toMatch(/^UTC-04:00/);
  });
});

describe("strict wall-time resolution", () => {
  it("resolves one valid civil time and preserves its exact components", () => {
    const result = resolveWallTime("2026-07-19T12:34", "Asia/Shanghai");

    expect(result).toEqual({
      ok: true,
      instant: new Date("2026-07-19T04:34:00.000Z"),
      offsetMinutes: 480,
    });
  });

  it.each([
    ["2026-02-29T12:00", "Asia/Shanghai", "invalid_calendar"],
    ["2026-07-19 12:00", "Asia/Shanghai", "invalid_format"],
    ["2026-07-19T12:00", "UTC", "unsupported_timezone"],
    ["2026-03-08T02:30", "America/New_York", "nonexistent_time"],
    ["2026-11-01T01:30", "America/New_York", "ambiguous_time"],
  ] as const)("rejects %s in %s", (value, zone, reason) => {
    expect(resolveWallTime(value, zone)).toEqual({ ok: false, reason });
  });

  it("accepts exactly the five-minute lead boundary and rejects less", () => {
    const now = new Date("2026-07-19T04:00:00.000Z");
    expect(validateDeadline("2026-07-19T12:04", "Asia/Shanghai", now)).toEqual({
      ok: false,
      reason: "too_soon",
    });
    expect(
      validateDeadline("2026-07-19T12:05", "Asia/Shanghai", now),
    ).toMatchObject({ ok: true });
  });

  it("agrees with Luxon for half-hour and quarter-hour regions", () => {
    for (const zone of ["Asia/Calcutta", "Asia/Katmandu", "Pacific/Chatham"]) {
      const result = resolveWallTime("2026-07-19T12:00", zone);
      const expected = DateTime.fromISO("2026-07-19T12:00", { zone });
      expect(result).toMatchObject({
        ok: true,
        offsetMinutes: expected.offset,
      });
    }
  });
});
