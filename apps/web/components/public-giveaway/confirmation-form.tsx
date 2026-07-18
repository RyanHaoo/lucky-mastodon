"use client";

import type { PublicGiveawayConfirmationMessages } from "@lucky-mastodon/i18n/web";
import { Gift, LoaderCircle } from "lucide-react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type {
  ConfirmationActionState,
  ConfirmationErrorCode,
} from "@/app/[locale]/create/[token]/create-flow";
import { Button } from "@/components/ui/button";

export type ConfirmationMessages = PublicGiveawayConfirmationMessages;

export type ConfirmationAction = (
  state: ConfirmationActionState,
  formData: FormData,
) => Promise<ConfirmationActionState>;

interface ConfirmationFormProps {
  action: ConfirmationAction;
  messages: ConfirmationMessages;
  timezoneSuggestions: readonly string[];
}

const initialState = {
  status: "idle",
  values: {
    title: "",
    deadline: "",
    displayTimezone: "",
    winnerCount: "1",
  },
} satisfies ConfirmationActionState;

const errorMessageKeys = {
  deadline_too_soon: "deadlineTooSoon",
  invalid_deadline: "invalidDeadline",
  winner_count_out_of_range: "winnerCountOutOfRange",
  unauthorized: "unauthorized",
  invalid_link: "invalidLink",
  unsupported_input: "unsupportedInput",
  submission_failed: "submissionFailed",
} as const satisfies Record<
  ConfirmationErrorCode,
  keyof ConfirmationMessages["errors"]
>;

export function ConfirmationForm({
  action,
  messages,
  timezoneSuggestions,
}: ConfirmationFormProps) {
  const [state, formAction] = useActionState(action, initialState);
  const values = "values" in state ? state.values : initialState.values;
  const winnerError =
    state.status === "error" && state.code === "winner_count_out_of_range";
  const deadlineError =
    state.status === "error" &&
    (state.code === "deadline_too_soon" || state.code === "invalid_deadline");

  if (state.status === "success") {
    return (
      <output className="block space-y-4 rounded-md border p-6">
        <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Gift aria-hidden="true" className="size-5" />
        </div>
        <p className="text-lg font-medium">{messages.success}</p>
      </output>
    );
  }

  return (
    <form action={formAction} className="space-y-7" noValidate>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{messages.title}</h1>
        <p className="leading-7 text-muted-foreground">
          {messages.description}
        </p>
      </header>

      {state.status === "error" ? (
        <p
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          id="confirmation-error"
          role="alert"
        >
          {messages.errors[errorMessageKeys[state.code]]}
        </p>
      ) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          className="sm:col-span-2"
          label={messages.fields.title}
          name="title"
        >
          <input
            className={inputClassName}
            defaultValue={values.title}
            id="title"
            maxLength={200}
            name="title"
            type="text"
          />
        </Field>

        <Field label={messages.fields.deadline} name="deadline">
          <input
            aria-describedby={deadlineError ? "confirmation-error" : undefined}
            aria-invalid={deadlineError || undefined}
            className={inputClassName}
            defaultValue={values.deadline}
            id="deadline"
            name="deadline"
            required
            type="datetime-local"
          />
        </Field>

        <Field label={messages.fields.displayTimezone} name="displayTimezone">
          <input
            aria-describedby={deadlineError ? "confirmation-error" : undefined}
            aria-invalid={deadlineError || undefined}
            className={inputClassName}
            defaultValue={values.displayTimezone}
            id="displayTimezone"
            list="timezone-suggestions"
            name="displayTimezone"
            required
            type="text"
          />
          <datalist id="timezone-suggestions">
            {timezoneSuggestions.map((timezone) => (
              <option key={timezone} value={timezone} />
            ))}
          </datalist>
        </Field>

        <Field label={messages.fields.winnerCount} name="winnerCount">
          <input
            aria-describedby={winnerError ? "confirmation-error" : undefined}
            aria-invalid={winnerError || undefined}
            className={inputClassName}
            defaultValue={values.winnerCount}
            id="winnerCount"
            inputMode="numeric"
            max={20}
            min={1}
            name="winnerCount"
            required
            step={1}
            type="number"
          />
        </Field>

        <div className="space-y-2">
          <span className="block text-sm font-medium">
            {messages.fields.eligibilityRule}
          </span>
          <p className="flex h-10 items-center rounded-md border bg-muted/40 px-3 text-sm">
            {messages.fields.favoriteOnly}
          </p>
          <input name="eligibilityRule" type="hidden" value="favorite_only" />
        </div>
      </div>

      <SubmitButton messages={messages} />
    </form>
  );
}

function Field({
  children,
  className,
  label,
  name,
}: {
  children: React.ReactNode;
  className?: string;
  label: string;
  name: string;
}) {
  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      <label className="block text-sm font-medium" htmlFor={name}>
        {label}
      </label>
      {children}
    </div>
  );
}

function SubmitButton({ messages }: { messages: ConfirmationMessages }) {
  const { pending } = useFormStatus();
  return (
    <>
      {pending ? (
        <output className="sr-only">{messages.submitting}</output>
      ) : null}
      <Button disabled={pending} size="lg" type="submit">
        {pending ? (
          <LoaderCircle aria-hidden="true" className="animate-spin" />
        ) : (
          <Gift aria-hidden="true" />
        )}
        {pending ? messages.submitting : messages.submit}
      </Button>
    </>
  );
}

const inputClassName =
  "h-10 w-full rounded-md border bg-background px-3 text-sm outline-none transition-shadow focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20";
