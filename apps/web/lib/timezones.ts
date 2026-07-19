import {
  getZhCnTimezoneExemplarCity,
  zhCnTimezoneExemplarCities,
} from "@lucky-mastodon/i18n/web";
import { DateTime } from "luxon";

export const TIMEZONE_FALLBACK_ID = "Asia/Shanghai";

const timezoneIds = Object.keys(zhCnTimezoneExemplarCities).filter(
  (id) => id.includes("/") && !id.startsWith("Etc/") && isValidIanaZone(id),
);

export const SUPPORTED_TIMEZONE_IDS: readonly string[] =
  Object.freeze(timezoneIds);

const supportedTimezoneSet = new Set(SUPPORTED_TIMEZONE_IDS);
const cityCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export interface TimezoneChoice {
  id: string;
  offsetMinutes: number;
  cityLabel: string;
  genericLabel?: string;
  displayLabel: string;
  searchText: string;
}

export type WallTimeFailureReason =
  | "unsupported_timezone"
  | "invalid_format"
  | "invalid_calendar"
  | "nonexistent_time"
  | "ambiguous_time";

export type WallTimeResolution =
  | { ok: true; instant: Date; offsetMinutes: number }
  | { ok: false; reason: WallTimeFailureReason };

export type DeadlineValidation =
  | Extract<WallTimeResolution, { ok: true }>
  | { ok: false; reason: WallTimeFailureReason | "too_soon" };

export function isSupportedTimezone(id: string): boolean {
  return supportedTimezoneSet.has(id);
}

export function getInitialTimezone(reported?: string | null): {
  id: string;
  usedFallback: boolean;
} {
  if (reported && isSupportedTimezone(reported)) {
    return { id: reported, usedFallback: false };
  }

  return { id: TIMEZONE_FALLBACK_ID, usedFallback: true };
}

export function formatUtcOffset(offsetMinutes: number): string {
  const sign = offsetMinutes < 0 ? "-" : "+";
  const absolute = Math.abs(offsetMinutes);
  const hours = Math.floor(absolute / 60)
    .toString()
    .padStart(2, "0");
  const minutes = (absolute % 60).toString().padStart(2, "0");
  return `UTC${sign}${hours}:${minutes}`;
}

export function buildTimezoneChoices(
  referenceInstant: Date = new Date(),
): TimezoneChoice[] {
  const reference = DateTime.fromJSDate(referenceInstant);

  return SUPPORTED_TIMEZONE_IDS.map((id) => {
    const zoned = reference.setZone(id);
    const offsetLabel = formatUtcOffset(zoned.offset);
    const cityLabel = getZhCnTimezoneExemplarCity(id);
    const genericLabel = getGenericTimezoneName(id, referenceInstant);
    const searchText = [offsetLabel, cityLabel, genericLabel, id]
      .filter((part): part is string => Boolean(part))
      .join(" ");

    return {
      id,
      offsetMinutes: zoned.offset,
      cityLabel,
      ...(genericLabel ? { genericLabel } : {}),
      displayLabel: `${offsetLabel} · ${cityLabel}`,
      searchText,
    };
  }).sort(
    (left, right) =>
      left.offsetMinutes - right.offsetMinutes ||
      cityCollator.compare(left.cityLabel, right.cityLabel) ||
      left.id.localeCompare(right.id),
  );
}

export function resolveWallTime(
  localDateTime: string,
  timeZone: string,
): WallTimeResolution {
  if (!isSupportedTimezone(timeZone)) {
    return { ok: false, reason: "unsupported_timezone" };
  }

  const match =
    /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})T(?<hour>\d{2}):(?<minute>\d{2})$/.exec(
      localDateTime,
    );
  if (!match?.groups) return { ok: false, reason: "invalid_format" };

  const components = {
    year: Number(match.groups.year),
    month: Number(match.groups.month),
    day: Number(match.groups.day),
    hour: Number(match.groups.hour),
    minute: Number(match.groups.minute),
    second: 0,
    millisecond: 0,
  };
  const zoned = DateTime.fromObject(components, { zone: timeZone });
  if (!zoned.isValid) return { ok: false, reason: "invalid_calendar" };

  const roundTrips =
    zoned.year === components.year &&
    zoned.month === components.month &&
    zoned.day === components.day &&
    zoned.hour === components.hour &&
    zoned.minute === components.minute;
  if (!roundTrips) return { ok: false, reason: "nonexistent_time" };

  const possibleOffsets = zoned.getPossibleOffsets();
  if (possibleOffsets.length !== 1) {
    return { ok: false, reason: "ambiguous_time" };
  }

  const resolved = possibleOffsets[0];
  if (!resolved) return { ok: false, reason: "invalid_calendar" };
  return {
    ok: true,
    instant: resolved.toJSDate(),
    offsetMinutes: resolved.offset,
  };
}

export function validateDeadline(
  localDateTime: string,
  timeZone: string,
  now: Date,
  minimumLeadMinutes = 5,
): DeadlineValidation {
  const resolution = resolveWallTime(localDateTime, timeZone);
  if (!resolution.ok) return resolution;

  const earliest = now.getTime() + minimumLeadMinutes * 60_000;
  if (resolution.instant.getTime() < earliest) {
    return { ok: false, reason: "too_soon" };
  }
  return resolution;
}

function isValidIanaZone(id: string): boolean {
  return DateTime.now().setZone(id).isValid;
}

function getGenericTimezoneName(
  timeZone: string,
  referenceInstant: Date,
): string | undefined {
  try {
    const value = new Intl.DateTimeFormat("zh-CN", {
      timeZone,
      timeZoneName: "longGeneric",
    })
      .formatToParts(referenceInstant)
      .find(({ type }) => type === "timeZoneName")?.value;
    return value && value !== timeZone ? value : undefined;
  } catch {
    return undefined;
  }
}
