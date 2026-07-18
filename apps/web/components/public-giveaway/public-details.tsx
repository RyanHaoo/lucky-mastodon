import type {
  PublicGiveawayTimeline,
  PublicGiveawayTimelineEntry,
} from "@lucky-mastodon/db";
import parse from "html-react-parser";
import {
  Ban,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  ExternalLink,
  Snowflake,
  Sparkles,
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
  values: {
    favoriteOnly: string;
    public: string;
    unlisted: string;
    noWinner: string;
    everyoneWins: string;
    selectedWinners: string;
    randomnessNotRequired: string;
    failure: string;
    canceled: string;
  };
  stages: Record<
    | "eventStart"
    | "eventUpdate"
    | "ongoing"
    | "drawing"
    | "frozen"
    | "result"
    | "published"
    | "failed"
    | "canceled",
    string
  >;
  ongoingDescription: string;
  drawingDescription: string;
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
  frozen: "frozen",
  result: "result",
  published: "published",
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
        <div className="border-b pb-6">
          <h1 className="text-3xl font-semibold leading-tight sm:text-4xl">
            {pageTitle}
          </h1>
          <p className="mt-3 max-w-2xl leading-7 text-muted-foreground">
            {messages.timelineDescription}
          </p>
        </div>

        <ol className="relative ml-4 border-l border-emerald-600/50 sm:ml-5">
          {timeline.entries.map((entry, index) => (
            <li
              className="relative pl-8 sm:pl-11"
              key={`${entry.kind}-${entry.occurredAt.toISOString()}-${index}`}
            >
              <span className="absolute -left-4 top-6 flex size-8 items-center justify-center rounded-full border border-emerald-600 bg-background text-xs font-semibold text-emerald-700 sm:-left-5 sm:size-10">
                {index + 1}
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
    <details className="group border-b py-5" open>
      <summary className="flex cursor-pointer list-none flex-col items-start justify-between gap-2 rounded-sm focus-visible:outline-2 sm:flex-row sm:gap-3 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 items-center gap-3">
          <StageIcon kind={entry.kind} />
          <span className="font-semibold leading-6">{title}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2 pl-8 text-xs text-muted-foreground sm:pl-0 sm:text-sm">
          <time dateTime={entry.occurredAt.toISOString()}>
            {formatDate(entry.occurredAt)}
          </time>
          <ChevronDown
            aria-hidden="true"
            className="size-4 transition-transform group-open:rotate-180"
          />
        </span>
      </summary>
      <div className="pt-5 text-sm leading-6 sm:pl-9">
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
  const className = "size-5 shrink-0";
  switch (kind) {
    case "failed":
      return (
        <CircleAlert
          aria-hidden="true"
          className={`${className} text-destructive`}
        />
      );
    case "canceled":
      return (
        <Ban
          aria-hidden="true"
          className={`${className} text-muted-foreground`}
        />
      );
    case "ongoing":
    case "drawing":
      return (
        <Clock3 aria-hidden="true" className={`${className} text-amber-600`} />
      );
    case "frozen":
      return (
        <Snowflake aria-hidden="true" className={`${className} text-sky-600`} />
      );
    case "result":
      return (
        <Sparkles
          aria-hidden="true"
          className={`${className} text-amber-600`}
        />
      );
    default:
      return (
        <CheckCircle2
          aria-hidden="true"
          className={`${className} text-emerald-700`}
        />
      );
  }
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
        <div className="space-y-5">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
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
              label={messages.fields.eligibility}
              value={messages.values.favoriteOnly}
            />
            <DataRow
              label={messages.fields.visibility}
              value={messages.values[entry.visibility]}
            />
          </dl>
          <section className="border-t pt-4">
            <h3 className="font-medium">{messages.fields.targetSnapshot}</h3>
            <div className="mt-2 space-y-2 break-words text-muted-foreground [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
              {parse(sanitizeTargetSnapshot(entry.targetPostContentHtml))}
            </div>
          </section>
        </div>
      );
    case "event-update":
      return (
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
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
        </dl>
      );
    case "ongoing":
      return (
        <p className="text-muted-foreground">{messages.ongoingDescription}</p>
      );
    case "drawing":
      return (
        <div className="space-y-3">
          <p className="text-muted-foreground">{messages.drawingDescription}</p>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <DataRow
              label={messages.fields.freezeStartedAt}
              value={formatDate(entry.collectionStartedAt)}
            />
          </dl>
        </div>
      );
    case "frozen":
      return (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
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
          </dl>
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
          <DataRow
            label={messages.fields.snapshotDigest}
            value={
              <code className="break-all font-mono text-xs">
                {entry.snapshotDigest}
              </code>
            }
          />
        </div>
      );
    case "result":
      return (
        <div className="space-y-4">
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
            <DataRow
              label={messages.fields.outcome}
              value={outcomeMessage(messages, entry.outcome)}
            />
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
          </dl>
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
        </div>
      );
    case "published":
      return (
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-[11rem_minmax(0,1fr)]">
          <DataRow
            label={messages.complete}
            value={messages.publishedDescription}
          />
          <DataRow
            label={messages.fields.publishedAt}
            value={formatDate(entry.occurredAt)}
          />
          <DataRow
            label={messages.fields.resultPost}
            value={
              <ExternalTextLink href={entry.resultTootUrl}>
                {messages.fields.resultPost}
              </ExternalTextLink>
            }
          />
        </dl>
      );
    case "failed":
      return <p className="text-destructive">{messages.values.failure}</p>;
    case "canceled":
      return (
        <p className="text-muted-foreground">{messages.values.canceled}</p>
      );
  }
}

function DataRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:contents">
      <dt className="font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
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
