import commonZhCN from "../messages/zh-CN/common.json";
import workerZhCN from "../messages/zh-CN/worker.json";
import type { Locale } from "./index";

const catalogs = {
  "zh-CN": {
    ...commonZhCN,
    ...workerZhCN,
  },
} satisfies Record<Locale, object>;

export type WorkerMessages = (typeof catalogs)[Locale];
export type PublicGiveawayWorkerMessages = WorkerMessages["PublicGiveaway"];

export function getWorkerMessages(locale: Locale): WorkerMessages {
  return catalogs[locale];
}
