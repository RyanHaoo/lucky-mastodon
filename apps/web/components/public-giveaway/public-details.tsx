import type {
  PublicGiveawayTimeline,
  PublicGiveawayTimelineEntry,
} from "@lucky-mastodon/db";
import { formatEligibilityRuleSummary } from "@lucky-mastodon/i18n";
import parse from "html-react-parser";
import {
  Ban,
  Check,
  ChevronDown,
  CircleAlert,
  Clock3,
  ExternalLink,
} from "lucide-react";
import sanitizeHtml from "sanitize-html";

export interface PublicDetailsMessages {
  defaultTitle: string;
  targetPost: string;
  timelineDescription: string;
  complete: string;
  fields: {
    title: string;
    targetAuthor: string;
    targetPost: string;
    startedAt: string;
    deadline: string;
    timezone: string;
    winnerCount: string;
    eligibility: string;
    visibility: string;
    targetSnapshot: string;
    freezeStartedAt: string;
    freezeBlockedAt: string;
    freezeRecoveryExpiresAt: string;
    freezeCompletedAt: string;
    candidateCount: string;
    candidates: string;
    snapshotDigest: string;
    outcome: string;
    winners: string;
    drawRuleVersion: string;
    randomnessRound: string;
    randomnessValue: string;
    publishedAt: string;
    resultPost: string;
  };
  eligibility: {
    favorite: string;
    boost: string;
    reply: string;
    anyOf: string;
    separator: string;
  };
  values: {
    public: string;
    unlisted: string;
    noWinner: string;
    everyoneWins: string;
    selectedWinners: string;
    randomnessNotRequired: string;
    failure: string;
    freezeUnavailable: string;
    publicationFailed: string;
    canceled: string;
  };
  stages: Record<
    | "eventStart"
    | "eventUpdate"
    | "ongoing"
    | "drawing"
    | "drawingDelayed"
    | "frozen"
    | "result"
    | "published"
    | "publicationFailed"
    | "failed"
    | "canceled",
    string
  >;
  ongoingDescription: string;
  drawingDescription: string;
  drawingDelayedDescription: string;
  publishedDescription: string;
}

interface PublicGiveawayDetailsProps {
  locale: string;
  messages: PublicDetailsMessages;
  timeline: PublicGiveawayTimeline;
}

const stageMessageKeys = {
  "event-start": "eventStart",
  "event-update": "eventUpdate",
  ongoing: "ongoing",
  drawing: "drawing",
  "drawing-delayed": "drawingDelayed",
  frozen: "frozen",
  result: "result",
  published: "published",
  "publication-failed": "publicationFailed",
  failed: "failed",
  canceled: "canceled",
} as const;

export function PublicGiveawayDetails({
  locale,
  messages,
  timeline,
}: PublicGiveawayDetailsProps) {
  const eventStart = timeline.entries.find(
    (entry) => entry.kind === "event-start",
  );
  const displayTimezone =
    eventStart?.kind === "event-start" ? eventStart.displayTimezone : undefined;
  const formatDate = createDateFormatter(locale, displayTimezone);
  const pageTitle = timeline.title ?? messages.defaultTitle;
  const eligibilitySummary = formatEligibilityRuleSummary(
    timeline.eligibilityRules,
    messages.eligibility,
  );

  return (
    <main className="min-h-full bg-background text-foreground">
      <header className="border-b bg-background">
        <div className="mx-auto flex min-h-16 w-full max-w-5xl items-center justify-between gap-4 px-5 sm:px-8">
          <p className="text-lg font-semibold">Lucky Mastodon</p>
          <a
            className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:rounded-sm focus-visible:outline-2"
            href={timeline.targetPostUrl}
            rel="noreferrer"
          >
            <span>{messages.targetPost}</span>
            <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          </a>
        </div>
      </header>

      <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8 sm:py-12">
        <div className="pb-6">
          <h1 className="text-3xl font-semibold leading-tight sm:text-4xl">
            {pageTitle}
          </h1>
        </div>

        <section
          aria-labelledby="eligibility-summary"
          className="mb-5 border-y border-border py-4"
        >
          <h2
            className="text-sm font-medium text-muted-foreground"
            id="eligibility-summary"
          >
            {messages.fields.eligibility}
          </h2>
          <p className="mt-1 text-base font-medium">{eligibilitySummary}</p>
        </section>

        <ol className="relative ml-4 border-l border-emerald-600/50 sm:ml-5">
          {timeline.entries.map((entry, index) => (
            <li
              className="relative pl-8 sm:pl-11"
              key={`${entry.kind}-${entry.occurredAt.toISOString()}-${index}`}
            >
              <span
                className={`absolute -left-4 top-6 flex size-8 items-center justify-center rounded-full border bg-background sm:-left-5 sm:size-10 ${stageMarkerClassName(entry.kind)}`}
              >
                <StageIcon kind={entry.kind} />
              </span>
              <TimelineDisclosure
                entry={entry}
                formatDate={formatDate}
                messages={messages}
              />
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}

function TimelineDisclosure({
  entry,
  formatDate,
  messages,
}: {
  entry: PublicGiveawayTimelineEntry;
  formatDate: (value: Date) => string;
  messages: PublicDetailsMessages;
}) {
  const title = messages.stages[stageMessageKeys[entry.kind]];

  return (
    <details className="group border-b py-5">
      <summary className="relative flex cursor-pointer list-none flex-col items-start gap-1 rounded-sm pr-8 focus-visible:outline-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 font-semibold leading-6">{title}</span>
        <span className="shrink-0 text-xs text-muted-foreground sm:text-sm">
          <time dateTime={entry.occurredAt.toISOString()}>
            {formatDate(entry.occurredAt)}
          </time>
        </span>
        <ChevronDown
          aria-hidden="true"
          className="absolute right-0 top-1/2 size-4 -translate-y-1/2 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="pt-5 text-sm leading-6">
        <StageContent
          entry={entry}
          formatDate={formatDate}
          messages={messages}
        />
      </div>
    </details>
  );
}

function StageIcon({ kind }: { kind: PublicGiveawayTimelineEntry["kind"] }) {
  const className = "size-4 shrink-0 sm:size-5";
  switch (kind) {
    case "failed":
    case "publication-failed":
      return <CircleAlert aria-hidden="true" className={className} />;
    case "canceled":
      return <Ban aria-hidden="true" className={className} />;
    case "ongoing":
    case "drawing":
    case "drawing-delayed":
      return <Clock3 aria-hidden="true" className={className} />;
    default:
      return <Check aria-hidden="true" className={className} />;
  }
}

function stageMarkerClassName(
  kind: PublicGiveawayTimelineEntry["kind"],
): string {
  if (kind === "failed" || kind === "publication-failed") {
    return "border-destructive text-destructive";
  }
  if (kind === "canceled") {
    return "border-muted-foreground/60 text-muted-foreground";
  }
  if (kind === "ongoing" || kind === "drawing" || kind === "drawing-delayed") {
    return "border-amber-600 text-amber-600";
  }
  return "border-emerald-600 text-emerald-700";
}

function StageContent({
  entry,
  formatDate,
  messages,
}: {
  entry: PublicGiveawayTimelineEntry;
  formatDate: (value: Date) => string;
  messages: PublicDetailsMessages;
}) {
  switch (entry.kind) {
    case "event-start":
      return (
        <div className="space-y-4">
          <section className="border-b pb-4">
            <h3 className="font-medium text-muted-foreground">
              {messages.fields.targetSnapshot}
            </h3>
            <div className="mt-2 space-y-2 break-words [&_a]:text-sky-700 [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
              {parse(sanitizeTargetSnapshot(entry.targetPostContentHtml))}
            </div>
          </section>
          <DetailsGrid>
            <DataRow label={messages.fields.title} value={entry.title} />
            <DataRow
              label={messages.fields.targetAuthor}
              value={`@${entry.targetAuthorAcct}`}
            />
            <DataRow
              label={messages.fields.targetPost}
              value={
                <ExternalTextLink href={entry.targetPostUrl}>
                  {entry.targetPostUrl}
                </ExternalTextLink>
              }
            />
            <DataRow
              label={messages.fields.startedAt}
              value={formatDate(entry.occurredAt)}
            />
            <DataRow
              label={messages.fields.deadline}
              value={formatDate(entry.deadlineAt)}
            />
            <DataRow
              label={messages.fields.timezone}
              value={entry.displayTimezone}
            />
            <DataRow
              label={messages.fields.winnerCount}
              value={String(entry.winnerCount)}
            />
            <DataRow
              label={messages.fields.visibility}
              value={messages.values[entry.visibility]}
            />
          </DetailsGrid>
        </div>
      );
    case "event-update":
      return (
        <DetailsGrid>
          <DataRow
            label={messages.fields.targetAuthor}
            value={`@${entry.actorAcct}`}
          />
          {Object.entries(entry.changes).map(([field, change]) => (
            <DataRow
              key={field}
              label={field}
              value={`${change.previousValue ?? "-"} → ${change.value ?? "-"}`}
            />
          ))}
        </DetailsGrid>
      );
    case "ongoing":
      return (
        <p className="text-muted-foreground">{messages.ongoingDescription}</p>
      );
    case "drawing":
      return (
        <div className="space-y-3">
          <p className="text-muted-foreground">{messages.drawingDescription}</p>
          <DetailsGrid>
            <DataRow
              label={messages.fields.freezeStartedAt}
              value={formatDate(entry.collectionStartedAt)}
            />
          </DetailsGrid>
        </div>
      );
    case "drawing-delayed":
      return (
        <output className="block space-y-3">
          <p className="text-muted-foreground">
            {messages.drawingDelayedDescription}
          </p>
          <DetailsGrid>
            <DataRow
              label={messages.fields.freezeStartedAt}
              value={formatDate(entry.collectionStartedAt)}
            />
            <DataRow
              label={messages.fields.freezeBlockedAt}
              value={formatDate(entry.freezeBlockedAt)}
            />
            <DataRow
              label={messages.fields.freezeRecoveryExpiresAt}
              value={formatDate(entry.freezeRecoveryExpiresAt)}
            />
          </DetailsGrid>
        </output>
      );
    case "frozen":
      return (
        <div className="space-y-4">
          <DetailsGrid>
            <DataRow
              label={messages.fields.freezeStartedAt}
              value={formatDate(entry.collectionStartedAt)}
            />
            <DataRow
              label={messages.fields.freezeCompletedAt}
              value={formatDate(entry.collectionCompletedAt)}
            />
            <DataRow
              label={messages.fields.candidateCount}
              value={String(entry.candidateCount)}
            />
          </DetailsGrid>
          <section aria-labelledby="candidate-list-heading">
            <h3 id="candidate-list-heading" className="font-medium">
              {messages.fields.candidates}
            </h3>
            <ol className="mt-2 divide-y rounded-md border">
              {entry.candidates.map((candidate) => (
                <li
                  className="grid grid-cols-[3.5rem_minmax(0,1fr)] px-3 py-1.5"
                  key={candidate.position}
                >
                  <span className="font-mono text-xs text-muted-foreground">
                    {candidate.position}
                  </span>
                  <span className="min-w-0 break-all">@{candidate.acct}</span>
                </li>
              ))}
            </ol>
          </section>
          <DetailsGrid>
            <DataRow
              label={messages.fields.snapshotDigest}
              value={
                <code className="break-all font-mono text-xs">
                  {entry.snapshotDigest}
                </code>
              }
            />
          </DetailsGrid>
        </div>
      );
    case "result":
      return (
        <div className="space-y-4">
          {entry.winners.length > 0 ? (
            <section>
              <h3 className="font-medium">{messages.fields.winners}</h3>
              <ol className="mt-2 space-y-1 text-emerald-700">
                {entry.winners.map((winner) => (
                  <li className="font-medium" key={winner.position}>
                    {`${winner.position}. @${winner.acct}`}
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
          <DetailsGrid>
            {entry.outcome === "selected_winners" ? null : (
              <DataRow
                label={messages.fields.outcome}
                value={outcomeMessage(messages, entry.outcome)}
              />
            )}
            <DataRow
              label={messages.fields.drawRuleVersion}
              value={entry.drawRuleVersion}
            />
            {entry.randomness ? (
              <>
                <DataRow
                  label={messages.fields.randomnessRound}
                  value={entry.randomness.round}
                />
                <DataRow
                  label={messages.fields.randomnessValue}
                  value={
                    <code className="break-all font-mono text-xs">
                      {entry.randomness.value}
                    </code>
                  }
                />
              </>
            ) : (
              <DataRow
                label={messages.fields.randomnessValue}
                value={messages.values.randomnessNotRequired}
              />
            )}
          </DetailsGrid>
        </div>
      );
    case "published":
      return (
        <ExternalTextLink href={entry.resultTootUrl}>
          {messages.fields.resultPost}
        </ExternalTextLink>
      );
    case "publication-failed":
      return (
        <p className="text-destructive" role="alert">
          {messages.values.publicationFailed}
        </p>
      );
    case "failed":
      return (
        <p className="text-destructive" role="alert">
          {entry.reason === "freeze_instance_unavailable"
            ? messages.values.freezeUnavailable
            : messages.values.failure}
        </p>
      );
    case "canceled":
      return (
        <p className="text-muted-foreground">{messages.values.canceled}</p>
      );
  }
}

function DataRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <>
      <dt className="font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </>
  );
}

function DetailsGrid({ children }: { children: React.ReactNode }) {
  return (
    <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-4 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-6">
      {children}
    </dl>
  );
}

function ExternalTextLink({
  children,
  href,
}: {
  children: React.ReactNode;
  href: string;
}) {
  return (
    <a
      className="inline-flex max-w-full items-center gap-1 break-all text-sky-700 underline underline-offset-4"
      href={href}
      rel="noreferrer"
    >
      <span className="min-w-0">{children}</span>
      <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
    </a>
  );
}

function createDateFormatter(locale: string, timeZone?: string) {
  const formatter = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "medium",
    timeZone,
  });
  return (value: Date) => formatter.format(value);
}

function sanitizeTargetSnapshot(value: string): string {
  return sanitizeHtml(value, {
    allowedTags: [
      "p",
      "br",
      "a",
      "strong",
      "em",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
    ],
    allowedAttributes: { a: ["href", "rel"] },
    allowedSchemes: ["http", "https"],
    transformTags: {
      a: (_tagName, attributes) => ({
        tagName: "a",
        attribs: { href: attributes.href ?? "", rel: "noreferrer" },
      }),
    },
  });
}

function outcomeMessage(
  messages: PublicDetailsMessages,
  outcome: "no_winner" | "everyone_wins" | "selected_winners",
) {
  if (outcome === "no_winner") return messages.values.noWinner;
  if (outcome === "everyone_wins") return messages.values.everyoneWins;
  return messages.values.selectedWinners;
}
