import type { Locale } from "./index";
import commonZhCN from "../messages/zh-CN/common.json";
import webZhCN from "../messages/zh-CN/web.json";

const catalogs = {
  "zh-CN": {
    ...commonZhCN,
    ...webZhCN,
  },
} satisfies Record<Locale, object>;

export type WebMessages = (typeof catalogs)[Locale];

export function getWebMessages(locale: Locale): WebMessages {
  return catalogs[locale];
}
