export const locales = ["zh-CN"] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = "zh-CN";

export const eligibilityRuleNames = ["favorite", "boost", "reply"] as const;

export type EligibilityRuleName = (typeof eligibilityRuleNames)[number];

export interface EligibilityRuleMessages {
  readonly favorite: string;
  readonly boost: string;
  readonly reply: string;
  readonly anyOf: string;
  readonly separator: string;
}

export function formatEligibilityRuleSummary(
  rules: readonly EligibilityRuleName[],
  messages: EligibilityRuleMessages,
): string {
  if (rules.length === 0) {
    throw new Error("Eligibility rule summary requires at least one rule.");
  }
  const labels = rules.map((rule) => messages[rule]);
  return labels.length === 1
    ? (labels[0] as string)
    : messages.anyOf.replace("{rules}", labels.join(messages.separator));
}
