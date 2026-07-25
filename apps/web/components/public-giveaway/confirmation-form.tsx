"use client";

import {
  ELIGIBILITY_RULES,
  type EligibilityRule,
} from "@lucky-mastodon/domain";
import type { PublicGiveawayConfirmationMessages } from "@lucky-mastodon/i18n/web";
import {
  ArrowUpRight,
  Check,
  Gift,
  Heart,
  LoaderCircle,
  MessageCircle,
  Repeat2,
  Sparkles,
} from "lucide-react";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import type {
  AssistanceActionResult,
  AssistanceFieldSnapshot,
  AssistanceRequestInput,
  ConfirmationActionState,
  ConfirmationErrorCode,
  ConfirmationValues,
  DraftProvenance,
} from "@/app/[locale]/create/[token]/create-flow";
import { TimezoneCombobox } from "@/components/public-giveaway/timezone-combobox";
import { Button } from "@/components/ui/button";
import {
  buildTimezoneChoices,
  getInitialTimezone,
  resolveWallTime,
  type TimezoneChoice,
} from "@/lib/timezones";

export type ConfirmationMessages = PublicGiveawayConfirmationMessages;

export type ConfirmationAction = (
  state: ConfirmationActionState,
  formData: FormData,
) => Promise<ConfirmationActionState>;

export type AssistanceAction = (
  request: AssistanceRequestInput,
) => Promise<AssistanceActionResult>;

export type AssistanceCapability =
  | { state: "not_configured" | "invalid_configuration" | "unavailable" }
  | {
      state: "enabled";
      remainingAttempts: number;
      timeoutMs: number;
    };

type AssistanceUiStatus =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: AssistanceActionResult["kind"]; code?: string };

interface DraftField {
  value: string;
  provenance: DraftProvenance;
  revision: number;
}

type DraftTextField = Exclude<keyof ConfirmationValues, "eligibilityRules">;
type Draft = Record<DraftTextField, DraftField>;

interface ConfirmationContext {
  organizerAcct: string;
  targetPostUrl: string;
  visibility: "public" | "unlisted";
}

interface ConfirmationFormProps {
  action: ConfirmationAction;
  assistanceAction: AssistanceAction;
  assistance: AssistanceCapability;
  context: ConfirmationContext;
  initialValues?: ConfirmationValues | null;
  messages: ConfirmationMessages;
  reauthorizationUrl: string;
  timezoneChoices: readonly TimezoneChoice[];
}

const initialValues: ConfirmationValues = {
  title: "",
  deadline: "",
  displayTimezone: "",
  winnerCount: "",
  eligibilityRules: [],
};

const initialActionState = {
  status: "idle",
  values: initialValues,
} satisfies ConfirmationActionState;

const errorMessageKeys = {
  title_too_long: "titleTooLong",
  deadline_required: "deadlineRequired",
  timezone_required: "timezoneRequired",
  invalid_timezone: "invalidTimezone",
  winner_count_required: "winnerCountRequired",
  eligibility_required: "eligibilityRequired",
  eligibility_invalid: "eligibilityInvalid",
  eligibility_rule_unavailable: "eligibilityRuleUnavailable",
  deadline_too_soon: "deadlineTooSoon",
  invalid_deadline: "invalidDeadline",
  winner_count_out_of_range: "winnerCountOutOfRange",
  unauthorized: "unauthorized",
  invalid_link: "invalidLink",
  integrity_failure: "integrityFailure",
  authorization_invalid: "authorizationInvalid",
  confirmation_temporarily_unavailable: "confirmationTemporarilyUnavailable",
  reauthorization_required: "reauthorizationRequired",
  unsupported_input: "unsupportedInput",
  submission_failed: "submissionFailed",
} as const satisfies Record<
  ConfirmationErrorCode,
  keyof ConfirmationMessages["errors"]
>;

export function ConfirmationForm({
  action,
  assistanceAction,
  assistance,
  context,
  initialValues: restoredValues,
  messages,
  reauthorizationUrl,
  timezoneChoices,
}: ConfirmationFormProps) {
  const [state, formAction] = useActionState(
    action,
    restoredValues
      ? ({ status: "idle", values: restoredValues } as const)
      : initialActionState,
  );
  const [draft, setDraft] = useState<Draft>(() =>
    createInitialDraft(restoredValues),
  );
  const [eligibilityRules, setEligibilityRules] = useState<EligibilityRule[]>(
    () => [...(restoredValues?.eligibilityRules ?? [])],
  );
  const [disclosureAccepted, setDisclosureAccepted] = useState(false);
  const [attemptsRemaining, setAttemptsRemaining] = useState(
    assistance.state === "enabled" ? assistance.remainingAttempts : 0,
  );
  const [assistanceStatus, setAssistanceStatus] = useState<AssistanceUiStatus>({
    kind: "idle",
  });
  const [timezoneOrigin, setTimezoneOrigin] = useState<
    "detected" | "fallback" | null
  >(null);
  const detectedTimezone = useRef(false);
  const validationSummary = useRef<HTMLDivElement>(null);
  const nextRequestId = useRef(0);
  const terminalConfirmation = useRef(false);
  const activeRequest = useRef<{
    requestId: number;
    deadline: number;
    timer: ReturnType<typeof setTimeout>;
  } | null>(null);

  useEffect(() => {
    if (detectedTimezone.current || state.status === "success") return;
    detectedTimezone.current = true;
    let reported: string | undefined;
    try {
      reported = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      reported = undefined;
    }
    const initial = getInitialTimezone(reported);
    setDraft((current) => {
      if (current.displayTimezone.provenance !== "empty") return current;
      return {
        ...current,
        displayTimezone: {
          value: initial.id,
          provenance: "automatic",
          revision: current.displayTimezone.revision + 1,
        },
      };
    });
    setTimezoneOrigin(initial.usedFallback ? "fallback" : "detected");
  }, [state.status]);

  useEffect(() => {
    if (state.status === "error") {
      setDraft(createInitialDraft(state.values));
      setEligibilityRules([...state.values.eligibilityRules]);
      validationSummary.current?.focus();
    }
    if (state.status === "success") {
      terminalConfirmation.current = true;
      if (activeRequest.current) clearTimeout(activeRequest.current.timer);
      activeRequest.current = null;
    }
  }, [state]);

  useEffect(
    () => () => {
      if (activeRequest.current) clearTimeout(activeRequest.current.timer);
    },
    [],
  );

  const wallTime = useMemo(
    () =>
      draft.deadline.value && draft.displayTimezone.value
        ? resolveWallTime(draft.deadline.value, draft.displayTimezone.value)
        : null,
    [draft.deadline.value, draft.displayTimezone.value],
  );
  const displayedTimezoneChoices = useMemo(
    () =>
      wallTime?.ok
        ? buildTimezoneChoices(wallTime.instant)
        : [...timezoneChoices],
    [timezoneChoices, wallTime],
  );

  function updateField(
    field: DraftTextField,
    value: string,
    provenance: DraftProvenance = "organizer",
  ) {
    setDraft((current) => ({
      ...current,
      [field]: {
        value,
        provenance,
        revision: current[field].revision + 1,
      },
    }));
  }

  async function requestAssistance() {
    if (
      assistance.state !== "enabled" ||
      !disclosureAccepted ||
      attemptsRemaining < 1 ||
      assistanceStatus.kind === "pending" ||
      terminalConfirmation.current
    ) {
      return;
    }

    const requestId = ++nextRequestId.current;
    const request: AssistanceRequestInput = {
      requestId,
      disclosureAccepted: true,
      selectedTimezone: draft.displayTimezone.value,
      fields: {
        title: snapshotField(draft.title),
        deadline: snapshotField(draft.deadline),
        winnerCount: snapshotField(draft.winnerCount),
        displayTimezone: snapshotField(draft.displayTimezone),
      },
    };
    const deadline = performance.now() + assistance.timeoutMs;
    const timer = setTimeout(() => {
      if (activeRequest.current?.requestId !== requestId) return;
      activeRequest.current = null;
      setAttemptsRemaining((current) => Math.max(0, current - 1));
      setAssistanceStatus({ kind: "failed", code: "timeout" });
    }, assistance.timeoutMs);
    activeRequest.current = { requestId, deadline, timer };
    setAssistanceStatus({ kind: "pending" });

    try {
      const result = await assistanceAction(request);
      const active = activeRequest.current;
      if (
        terminalConfirmation.current ||
        !active ||
        active.requestId !== requestId ||
        result.requestId !== requestId ||
        performance.now() >= active.deadline
      ) {
        return;
      }
      clearTimeout(active.timer);
      activeRequest.current = null;
      if ("attemptsRemaining" in result) {
        setAttemptsRemaining(result.attemptsRemaining);
      }
      if (
        result.kind === "full" ||
        result.kind === "partial" ||
        result.kind === "no_usable_value"
      ) {
        mergeAssistanceResult(result);
      }
      setAssistanceStatus({
        kind: result.kind,
        code: "code" in result ? result.code : undefined,
      });
    } catch {
      const active = activeRequest.current;
      if (!active || active.requestId !== requestId) return;
      clearTimeout(active.timer);
      activeRequest.current = null;
      setAssistanceStatus({ kind: "failed", code: "failed" });
    }
  }

  function mergeAssistanceResult(
    result: Extract<
      AssistanceActionResult,
      { kind: "full" | "partial" | "no_usable_value" }
    >,
  ) {
    setDraft((current) => {
      const next = { ...current };
      mergeIndependentField(next, "title", result.proposals.title, result);
      mergeIndependentField(
        next,
        "winnerCount",
        result.proposals.winnerCount?.toString(),
        result,
      );

      const timezoneMatches = fieldMatchesSnapshot(
        current.displayTimezone,
        result.snapshot.fields.displayTimezone,
      );
      const deadlineMatches = fieldMatchesSnapshot(
        current.deadline,
        result.snapshot.fields.deadline,
      );
      if (timezoneMatches && deadlineMatches) {
        const canApplyTimezone =
          result.proposals.timezone !== undefined &&
          current.displayTimezone.provenance !== "organizer" &&
          current.deadline.provenance !== "organizer";
        const canApplyDeadline =
          result.proposals.deadline !== undefined &&
          current.deadline.provenance !== "organizer" &&
          (result.proposals.timezone !== undefined ||
            current.displayTimezone.value === result.snapshot.selectedTimezone);
        if (canApplyTimezone) {
          next.displayTimezone = aiField(
            result.proposals.timezone as string,
            current.displayTimezone.revision,
          );
        }
        if (canApplyDeadline) {
          next.deadline = aiField(
            result.proposals.deadline as string,
            current.deadline.revision,
          );
        }
      }
      return next;
    });
  }

  if (state.status === "success") {
    const successMessage =
      state.kind === "created"
        ? messages.success.created
        : messages.success.alreadyCreated;
    return (
      <output className="block space-y-5 rounded-xl border bg-card p-6 shadow-sm">
        <div className="flex size-11 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Check aria-hidden="true" className="size-5" />
        </div>
        <div className="space-y-2">
          <p className="text-lg font-semibold">{successMessage}</p>
          <a
            className="inline-flex items-center gap-1 text-sm font-medium text-sky-700 underline underline-offset-4"
            href={state.publicUrl}
          >
            {messages.success.view}
            <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        </div>
      </output>
    );
  }

  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;
  const preview = createDeadlinePreview(
    draft.deadline.value,
    draft.displayTimezone.value,
    wallTime,
    displayedTimezoneChoices,
    messages,
  );

  return (
    <form action={formAction} className="space-y-8" noValidate>
      <header className="space-y-3">
        <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">
          {messages.eyebrow}
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">
          {messages.title}
        </h1>
        <p className="max-w-2xl leading-7 text-muted-foreground">
          {messages.description}
        </p>
      </header>

      <section className="grid gap-4 rounded-xl border bg-muted/30 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-3">
          <ContextRow
            label={messages.context.organizer}
            value={`@${context.organizerAcct}`}
          />
          <ContextRow
            label={messages.context.visibility}
            value={
              context.visibility === "public"
                ? messages.context.public
                : messages.context.unlisted
            }
          />
        </div>
        <a
          className="inline-flex h-fit items-center gap-1 text-sm font-medium text-sky-700 underline underline-offset-4"
          href={context.targetPostUrl}
        >
          {messages.context.targetPost}
          <ArrowUpRight aria-hidden="true" className="size-4" />
        </a>
      </section>

      <AssistancePanel
        capability={assistance}
        consent={disclosureAccepted}
        messages={messages}
        onConsentChange={setDisclosureAccepted}
        onRequest={requestAssistance}
        remaining={attemptsRemaining}
        status={assistanceStatus}
      />

      {state.status === "error" ? (
        <div
          className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm"
          ref={validationSummary}
          role="alert"
          tabIndex={-1}
        >
          <p className="font-semibold">{messages.validationSummary}</p>
          <ul className="list-disc space-y-1 pl-5">
            {Object.entries(fieldErrors ?? { form: state.code }).map(
              ([field, code]) => (
                <li key={field}>{messages.errors[errorMessageKeys[code]]}</li>
              ),
            )}
          </ul>
          {state.code === "reauthorization_required" ? (
            <Button asChild className="mt-2" variant="outline">
              <a href={reauthorizationUrl}>{messages.reauthorize}</a>
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          className="sm:col-span-2"
          description={messages.fields.titleDescription}
          error={
            fieldErrors?.title &&
            messages.errors[errorMessageKeys[fieldErrors.title]]
          }
          label={messages.fields.title}
          name="title"
        >
          <input
            aria-invalid={Boolean(fieldErrors?.title) || undefined}
            className={inputClassName}
            id="title"
            maxLength={200}
            name="title"
            onChange={(event) => updateField("title", event.target.value)}
            type="text"
            value={draft.title.value}
          />
          <ProvenanceMarker field={draft.title} messages={messages} />
        </Field>

        <Field
          description={messages.fields.deadlineDescription}
          error={
            fieldErrors?.deadline &&
            messages.errors[errorMessageKeys[fieldErrors.deadline]]
          }
          label={messages.fields.deadline}
          name="deadline"
        >
          <input
            aria-invalid={Boolean(fieldErrors?.deadline) || undefined}
            className={inputClassName}
            id="deadline"
            name="deadline"
            onChange={(event) => updateField("deadline", event.target.value)}
            required
            type="datetime-local"
            value={draft.deadline.value}
          />
          <ProvenanceMarker field={draft.deadline} messages={messages} />
        </Field>

        <Field
          description={messages.timezone.help}
          error={
            fieldErrors?.displayTimezone &&
            messages.errors[errorMessageKeys[fieldErrors.displayTimezone]]
          }
          label={messages.fields.displayTimezone}
          name="displayTimezone"
        >
          <TimezoneCombobox
            choices={displayedTimezoneChoices}
            invalid={Boolean(fieldErrors?.displayTimezone)}
            messages={{
              label: messages.fields.displayTimezone,
              placeholder: messages.timezone.placeholder,
              searchPlaceholder: messages.timezone.searchPlaceholder,
              empty: messages.timezone.noResults,
              resultCount: (count) =>
                messages.timezone.results.replace("{count}", String(count)),
            }}
            name="displayTimezone"
            onValueChange={(value) => updateField("displayTimezone", value)}
            value={draft.displayTimezone.value}
          />
          {timezoneOrigin &&
          draft.displayTimezone.provenance === "automatic" ? (
            <p className="text-xs text-muted-foreground">
              {messages.timezone[timezoneOrigin]}
            </p>
          ) : null}
          <ProvenanceMarker field={draft.displayTimezone} messages={messages} />
        </Field>

        <Field
          description={messages.fields.winnerCountDescription}
          error={
            fieldErrors?.winnerCount &&
            messages.errors[errorMessageKeys[fieldErrors.winnerCount]]
          }
          label={messages.fields.winnerCount}
          name="winnerCount"
        >
          <input
            aria-invalid={Boolean(fieldErrors?.winnerCount) || undefined}
            className={inputClassName}
            id="winnerCount"
            inputMode="numeric"
            max={20}
            min={1}
            name="winnerCount"
            onChange={(event) => updateField("winnerCount", event.target.value)}
            required
            step={1}
            type="number"
            value={draft.winnerCount.value}
          />
          <ProvenanceMarker field={draft.winnerCount} messages={messages} />
        </Field>

        <fieldset
          aria-describedby={
            fieldErrors?.eligibilityRules
              ? "eligibilityRules-description eligibilityRules-error"
              : "eligibilityRules-description"
          }
          className="space-y-3 sm:col-span-2"
        >
          <legend className="text-sm font-medium">
            {messages.fields.eligibilityRules}
          </legend>
          <p
            className="text-xs leading-5 text-muted-foreground"
            id="eligibilityRules-description"
          >
            {messages.fields.eligibilityAny}
          </p>
          {ELIGIBILITY_RULES.map((rule) => {
            const selected = eligibilityRules.includes(rule);
            const Icon =
              rule === "favorite"
                ? Heart
                : rule === "boost"
                  ? Repeat2
                  : MessageCircle;
            return (
              <label
                className="flex cursor-pointer gap-3 rounded-lg border bg-background p-4 transition-colors has-checked:border-foreground has-checked:bg-muted/40"
                key={rule}
              >
                <input
                  checked={selected}
                  className="mt-1 size-4 accent-current"
                  name="eligibilityRules"
                  onChange={(event) => {
                    setEligibilityRules((current) => {
                      const next = event.target.checked
                        ? [...current, rule]
                        : current.filter((candidate) => candidate !== rule);
                      return ELIGIBILITY_RULES.filter((candidate) =>
                        next.includes(candidate),
                      );
                    });
                  }}
                  type="checkbox"
                  value={rule}
                />
                <span className="space-y-1">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <Icon aria-hidden="true" className="size-4" />
                    {messages.fields[rule]}
                  </span>
                  <span className="block text-xs leading-5 text-muted-foreground">
                    {messages.fields[`${rule}Description`]}
                  </span>
                </span>
              </label>
            );
          })}
          {fieldErrors?.eligibilityRules ? (
            <p className="text-xs text-destructive" id="eligibilityRules-error">
              {messages.errors[errorMessageKeys[fieldErrors.eligibilityRules]]}
            </p>
          ) : null}
        </fieldset>
      </div>

      <section className="rounded-lg border-l-4 border-l-sky-600 bg-sky-50/60 p-4 dark:bg-sky-950/20">
        <p className="text-sm font-semibold">{messages.preview.title}</p>
        <p
          className="mt-1 text-sm leading-6 text-muted-foreground"
          aria-live="polite"
        >
          {preview}
        </p>
      </section>

      <SubmitButton messages={messages} />
    </form>
  );
}

function createInitialDraft(values: ConfirmationValues | null = null): Draft {
  const source = values ?? initialValues;
  const createField = (value: string): DraftField => ({
    value,
    provenance: values && value.length > 0 ? "organizer" : "empty",
    revision: 0,
  });
  return {
    title: createField(source.title),
    deadline: createField(source.deadline),
    displayTimezone: createField(source.displayTimezone),
    winnerCount: createField(source.winnerCount),
  };
}

function createDeadlinePreview(
  deadline: string,
  timezone: string,
  wallTime: ReturnType<typeof resolveWallTime> | null,
  choices: readonly TimezoneChoice[],
  messages: ConfirmationMessages,
): string {
  if (!deadline || !timezone) return messages.preview.empty;
  if (!wallTime?.ok) return messages.preview.invalid;
  const zone = choices.find((choice) => choice.id === timezone);
  const local = new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: timezone,
  }).format(wallTime.instant);
  return `${local} · ${zone?.displayLabel ?? timezone}`;
}

function ContextRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-3 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}

function AssistancePanel({
  capability,
  consent,
  messages,
  onConsentChange,
  onRequest,
  remaining,
  status,
}: {
  capability: AssistanceCapability;
  consent: boolean;
  messages: ConfirmationMessages;
  onConsentChange: (accepted: boolean) => void;
  onRequest: () => void;
  remaining: number;
  status: AssistanceUiStatus;
}) {
  const ai = messages.ai;
  if (capability.state === "unavailable") return null;
  if (capability.state !== "enabled") {
    return (
      <section className="space-y-2 rounded-xl border bg-muted/20 p-5">
        <div className="flex items-center gap-2">
          <Sparkles aria-hidden="true" className="size-4" />
          <h2 className="font-semibold">{ai.title}</h2>
        </div>
        <p className="text-sm leading-6 text-muted-foreground">
          {capability.state === "not_configured"
            ? ai.notConfigured
            : ai.invalidConfiguration}
        </p>
      </section>
    );
  }

  const feedback = assistanceFeedback(status, messages);
  const exhausted = remaining < 1;
  return (
    <section className="space-y-5 rounded-xl border bg-card p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200">
          <Sparkles aria-hidden="true" className="size-4" />
        </span>
        <div className="space-y-1">
          <h2 className="font-semibold">{ai.title}</h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {ai.description}
          </p>
        </div>
      </div>

      <div className="space-y-3 rounded-lg border bg-muted/25 p-4 text-sm">
        <p className="font-medium">{ai.disclosureTitle}</p>
        <p className="leading-6 text-muted-foreground">
          {ai.disclosureDescription}
        </p>
        <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
          <li>{ai.sentContentWarning}</li>
          <li>{ai.sentVisibleBody}</li>
          <li>{ai.excluded}</li>
          <li>{ai.purpose}</li>
        </ul>
        <p className="rounded-md border-l-2 border-l-sky-600 pl-3 leading-6">
          {ai.hostDeclaration}
        </p>
        <label className="flex cursor-pointer items-start gap-3 pt-1">
          <input
            checked={consent}
            className="mt-1 size-4 accent-current"
            onChange={(event) => onConsentChange(event.target.checked)}
            type="checkbox"
          />
          <span className="leading-6">{ai.consent}</span>
        </label>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">
          {ai.attemptsRemaining.replace("{count}", String(remaining))}
        </p>
        <Button
          disabled={!consent || exhausted || status.kind === "pending"}
          onClick={onRequest}
          type="button"
          variant="outline"
        >
          {status.kind === "pending" ? (
            <LoaderCircle aria-hidden="true" className="animate-spin" />
          ) : (
            <Sparkles aria-hidden="true" />
          )}
          {status.kind === "pending"
            ? ai.requesting
            : status.kind === "idle"
              ? ai.request
              : ai.retry}
        </Button>
      </div>
      {exhausted || feedback ? (
        <output className="block text-sm leading-6" aria-live="polite">
          {exhausted ? ai.limitReached : feedback}
        </output>
      ) : null}
    </section>
  );
}

function assistanceFeedback(
  status: AssistanceUiStatus,
  messages: ConfirmationMessages,
): string | null {
  const ai = messages.ai;
  if (status.kind === "idle") return null;
  if (status.kind === "pending") return ai.requesting;
  if (status.kind === "full") return ai.full;
  if (status.kind === "partial") return ai.partial;
  if (status.kind === "no_usable_value") return ai.noUsableValue;
  if (status.kind === "limit_reached") return ai.limitReached;
  if (status.kind === "no_source_content") return ai.noSourceContent;
  if (status.kind === "failed") {
    const key = {
      timeout: "timeout",
      rate_limited: "rateLimited",
      provider_auth_failed: "providerAuthFailed",
      provider_unavailable: "providerUnavailable",
      request_rejected: "requestRejected",
      invalid_output: "invalidOutput",
      failed: "failed",
    }[status.code ?? "failed"] as keyof typeof ai | undefined;
    return key ? ai[key] : ai.failed;
  }
  return ai.failed;
}

function ProvenanceMarker({
  field,
  messages,
}: {
  field: DraftField;
  messages: ConfirmationMessages;
}) {
  return field.provenance === "ai" ? (
    <p className="inline-flex items-center gap-1 text-xs font-medium text-sky-700">
      <Sparkles aria-hidden="true" className="size-3" />
      {messages.ai.provenance}
    </p>
  ) : null;
}

function snapshotField(field: DraftField): AssistanceFieldSnapshot {
  return { revision: field.revision, provenance: field.provenance };
}

function fieldMatchesSnapshot(
  field: DraftField,
  snapshot: AssistanceFieldSnapshot,
): boolean {
  return field.revision === snapshot.revision;
}

function aiField(value: string, currentRevision: number): DraftField {
  return { value, provenance: "ai", revision: currentRevision + 1 };
}

function mergeIndependentField(
  draft: Draft,
  field: "title" | "winnerCount",
  value: string | undefined,
  result: Extract<
    AssistanceActionResult,
    { kind: "full" | "partial" | "no_usable_value" }
  >,
) {
  if (value === undefined) return;
  const current = draft[field];
  if (
    current.provenance === "organizer" ||
    !fieldMatchesSnapshot(current, result.snapshot.fields[field])
  ) {
    return;
  }
  draft[field] = aiField(value, current.revision);
}

function Field({
  children,
  className,
  description,
  error,
  label,
  name,
}: {
  children: React.ReactNode;
  className?: string;
  description: string;
  error?: string | false;
  label: string;
  name: string;
}) {
  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      <label className="block text-sm font-medium" htmlFor={name}>
        {label}
      </label>
      <p
        className="text-xs leading-5 text-muted-foreground"
        id={`${name}-help`}
      >
        {description}
      </p>
      {children}
      {error ? (
        <p className="text-xs text-destructive" id={`${name}-error`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

function SubmitButton({ messages }: { messages: ConfirmationMessages }) {
  const { pending } = useFormStatus();
  return (
    <div className="flex flex-col-reverse items-stretch gap-3 border-t pt-6 sm:flex-row sm:items-center sm:justify-end">
      {pending ? <output>{messages.submitting}</output> : null}
      <Button disabled={pending} size="lg" type="submit">
        {pending ? (
          <LoaderCircle aria-hidden="true" className="animate-spin" />
        ) : (
          <Gift aria-hidden="true" />
        )}
        {pending ? messages.submitting : messages.submit}
      </Button>
    </div>
  );
}

const inputClassName =
  "h-10 w-full rounded-md border bg-background px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20";
