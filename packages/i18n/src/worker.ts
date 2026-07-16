import type { Locale } from "./index";
import commonZhCN from "../messages/zh-CN/common.json";
import workerZhCN from "../messages/zh-CN/worker.json";

const catalogs = {
  "zh-CN": {
    ...commonZhCN,
    ...workerZhCN,
  },
} satisfies Record<Locale, object>;

export type WorkerMessages = (typeof catalogs)[Locale];

export function getWorkerMessages(locale: Locale): WorkerMessages {
  return catalogs[locale];
}
