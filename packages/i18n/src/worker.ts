import commonZhCN from "../messages/zh-CN/common.json" with { type: "json" };
import workerZhCN from "../messages/zh-CN/worker.json" with { type: "json" };
import type { Locale } from "./index.js";

const catalogs = {
  "zh-CN": {
    ...commonZhCN,
    ...workerZhCN,
  },
} satisfies Record<Locale, object>;

export type WorkerMessages = (typeof catalogs)[Locale];
export type PublicGiveawayWorkerMessages = WorkerMessages["PublicGiveaway"];
export type PublicGiveawayWorkerMessageKey = {
  [Key in keyof PublicGiveawayWorkerMessages]: PublicGiveawayWorkerMessages[Key] extends string
    ? Key
    : never;
}[keyof PublicGiveawayWorkerMessages];

export function getWorkerMessages(locale: Locale): WorkerMessages {
  return catalogs[locale];
}

export function formatPublicGiveawayWorkerMessage(
  locale: Locale,
  key: PublicGiveawayWorkerMessageKey,
  values: Readonly<Record<string, string>> = {},
): string {
  const template = getWorkerMessages(locale).PublicGiveaway[key];

  return template.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (placeholder, name) =>
    Object.hasOwn(values, name) ? values[name] : placeholder,
  );
}
