import commonZhCN from "../messages/zh-CN/common.json";
import webZhCN from "../messages/zh-CN/web.json";
import type { Locale } from "./index";

export {
  getZhCnTimezoneExemplarCity,
  zhCnTimezoneExemplarCities,
} from "./timezones/zh-CN-exemplar-cities";

const catalogs = {
  "zh-CN": {
    ...commonZhCN,
    ...webZhCN,
  },
} satisfies Record<Locale, object>;

export type WebMessages = (typeof catalogs)[Locale];
export type PublicGiveawayWebMessages = WebMessages["PublicGiveaway"];
export type PublicGiveawayConfirmationMessages =
  PublicGiveawayWebMessages["confirmation"];
export type PublicGiveawayFailureMessages =
  PublicGiveawayWebMessages["failures"];

export function getWebMessages(locale: Locale): WebMessages {
  return catalogs[locale];
}
