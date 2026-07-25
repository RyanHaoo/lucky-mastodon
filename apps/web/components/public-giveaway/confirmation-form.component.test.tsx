import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ConfirmationActionState,
  ConfirmationValues,
} from "@/app/[locale]/create/[token]/create-flow";
import type { TimezoneChoice } from "@/lib/timezones";
import {
  type AssistanceAction,
  type AssistanceCapability,
  type ConfirmationAction,
  ConfirmationForm,
} from "./confirmation-form";

const messages = getWebMessages("zh-CN").PublicGiveaway.confirmation;
const timezoneChoices: TimezoneChoice[] = [
  {
    id: "America/New_York",
    offsetMinutes: -240,
    cityLabel: "纽约",
    genericLabel: "北美东部时间",
    displayLabel: "UTC-04:00 · 纽约",
    searchText: "UTC-04:00 纽约 北美东部时间 America/New_York",
  },
  {
    id: "Asia/Shanghai",
    offsetMinutes: 480,
    cityLabel: "上海",
    genericLabel: "中国标准时间",
    displayLabel: "UTC+08:00 · 上海",
    searchText: "UTC+08:00 上海 中国标准时间 Asia/Shanghai",
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ConfirmationForm", () => {
  it("does not expose assistance controls for an already-used recovery link", () => {
    renderForm(undefined, { assistance: { state: "unavailable" } });

    expect(
      screen.queryByRole("button", { name: messages.ai.request }),
    ).not.toBeInTheDocument();
  });

  it("places the automatic setup action and disclosure in the post preview footer", async () => {
    const user = userEvent.setup();
    renderForm(undefined, { assistance: enabledAssistance() });

    const preview = screen.getByTestId("target-post-preview");
    const requestButton = screen.getByRole("button", {
      name: messages.ai.request,
    });
    const disclosureButton = screen.getByRole("button", {
      name: messages.ai.infoLabel,
    });

    expect(preview.parentElement).toContainElement(requestButton);
    expect(preview.parentElement).toContainElement(disclosureButton);
    expect(screen.getByText(messages.ai.usageSummary)).toBeVisible();
    expect(
      screen.queryByText(messages.ai.attemptsRemaining.replace("{count}", "5")),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(messages.ai.hostDeclaration),
    ).not.toBeInTheDocument();

    await user.click(disclosureButton);

    expect(screen.getByText(messages.ai.hostDeclaration)).toBeVisible();
  });

  it("starts with three unchecked accessible OR-rule checkboxes", async () => {
    const user = userEvent.setup();
    renderForm();

    expect(screen.getByRole("heading", { name: messages.title })).toBeVisible();
    expect(screen.getByLabelText(messages.fields.title)).toBeEnabled();
    expect(screen.getByLabelText(messages.fields.deadline)).toHaveValue("");
    expect(screen.getByLabelText(messages.fields.winnerCount)).toHaveValue(
      null,
    );
    const ruleGroup = screen.getByRole("group", {
      name: messages.fields.eligibilityRules,
    });
    const favorite = screen.getByRole("checkbox", {
      name: new RegExp(messages.fields.favorite),
    });
    const boost = screen.getByRole("checkbox", {
      name: new RegExp(messages.fields.boost),
    });
    const reply = screen.getByRole("checkbox", {
      name: new RegExp(messages.fields.reply),
    });
    expect(ruleGroup).toHaveAccessibleDescription(
      messages.fields.eligibilityAny,
    );
    expect(favorite).not.toBeChecked();
    expect(boost).not.toBeChecked();
    expect(reply).not.toBeChecked();
    expect(screen.getAllByRole("checkbox")).toHaveLength(3);

    favorite.focus();
    await user.keyboard(" ");
    await user.tab();
    await user.keyboard(" ");
    expect(favorite).toBeChecked();
    expect(boost).toBeChecked();
  });

  it("detects a supported browser timezone once and preserves organizer selection", async () => {
    const resolvedOptions = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({
        locale: "zh-CN",
        calendar: "gregory",
        numberingSystem: "latn",
        timeZone: "America/New_York",
      });
    const user = userEvent.setup();
    renderForm();

    expect(
      await screen.findByRole("combobox", {
        name: messages.fields.displayTimezone,
      }),
    ).toHaveTextContent("UTC-04:00 · 纽约");
    await user.click(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    );
    await user.click(screen.getByRole("option", { name: "UTC+08:00 · 上海" }));

    resolvedOptions.mockReturnValue({
      locale: "zh-CN",
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone: "America/New_York",
    });
    expect(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    ).toHaveTextContent("UTC+08:00 · 上海");
  });

  it("uses the Shanghai fallback for an unsupported browser zone", async () => {
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
      locale: "zh-CN",
      calendar: "gregory",
      numberingSystem: "latn",
      timeZone: "Etc/Unknown",
    });
    renderForm();

    expect(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    ).toHaveTextContent("UTC+08:00 · 上海");
  });

  it("does not render a separate deadline preview", async () => {
    renderForm();

    expect(screen.queryByText("截止时间预览")).not.toBeInTheDocument();
  });

  it("announces validation summary, focuses it, and preserves all input", async () => {
    const user = userEvent.setup();
    const action: ConfirmationAction = vi.fn(async (_state, formData) => ({
      status: "error" as const,
      code: "winner_count_out_of_range" as const,
      values: {
        title: String(formData.get("title")),
        deadline: String(formData.get("deadline")),
        displayTimezone: String(formData.get("displayTimezone")),
        winnerCount: String(formData.get("winnerCount")),
        eligibilityRules: formData
          .getAll("eligibilityRules")
          .map((value: FormDataEntryValue) => String(value)),
      },
      fieldErrors: {
        winnerCount: "winner_count_out_of_range" as const,
      },
    }));
    renderForm(action);

    await user.type(screen.getByLabelText(messages.fields.title), "周末抽奖");
    await user.type(
      screen.getByLabelText(messages.fields.deadline),
      "2026-07-20T12:30",
    );
    const winnerInput = screen.getByLabelText(messages.fields.winnerCount);
    await user.type(winnerInput, "21");
    await user.click(
      screen.getByRole("checkbox", {
        name: new RegExp(messages.fields.favorite),
      }),
    );
    await user.click(screen.getByRole("button", { name: messages.submit }));

    const summary = await screen.findByRole("alert");
    expect(summary).toHaveFocus();
    expect(summary).toHaveTextContent(messages.errors.winnerCountOutOfRange);
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "周末抽奖",
    );
    expect(winnerInput).toHaveValue(21);
    expect(winnerInput).toHaveAttribute("aria-invalid", "true");
  });

  it("restores every persisted raw value with its original labels", async () => {
    renderForm(undefined, {
      initialValues: {
        title: " 周末抽奖 ",
        deadline: "2026-07-20T12:30",
        displayTimezone: "Asia/Shanghai",
        winnerCount: "02",
        eligibilityRules: ["favorite", "reply"],
      },
    });

    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      " 周末抽奖 ",
    );
    expect(screen.getByLabelText(messages.fields.deadline)).toHaveValue(
      "2026-07-20T12:30",
    );
    expect(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    ).toHaveTextContent("UTC+08:00 · 上海");
    expect(screen.getByLabelText(messages.fields.winnerCount)).toHaveValue(2);
    expect(
      screen.getByRole("checkbox", {
        name: new RegExp(messages.fields.favorite),
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", {
        name: new RegExp(messages.fields.reply),
      }),
    ).toBeChecked();
  });

  it("focuses temporary feedback and offers semantic reauthorization without losing values", async () => {
    const user = userEvent.setup();
    const action: ConfirmationAction = vi.fn(async (_state, formData) => ({
      status: "error" as const,
      code: "reauthorization_required" as const,
      values: {
        title: String(formData.get("title")),
        deadline: String(formData.get("deadline")),
        displayTimezone: String(formData.get("displayTimezone")),
        winnerCount: String(formData.get("winnerCount")),
        eligibilityRules: formData
          .getAll("eligibilityRules")
          .map((value: FormDataEntryValue) => String(value)),
      },
    }));
    renderForm(action);
    await fillRequiredFields(user);
    await user.type(screen.getByLabelText(messages.fields.title), "保留的标题");

    await user.click(screen.getByRole("button", { name: messages.submit }));

    const feedback = await screen.findByRole("alert");
    expect(feedback).toHaveFocus();
    expect(feedback).toHaveTextContent(messages.errors.reauthorizationRequired);
    expect(
      screen.getByRole("link", { name: messages.reauthorize }),
    ).toHaveAttribute("href", "/api/auth/mastodon/start?creationToken=token-1");
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "保留的标题",
    );
  });

  it("shows confirmation pending feedback immediately and scopes it to confirmation", async () => {
    const user = userEvent.setup();
    let resolveAction: ((value: ConfirmationActionState) => void) | undefined;
    const action: ConfirmationAction = vi.fn(
      () =>
        new Promise<ConfirmationActionState>((resolve) => {
          resolveAction = resolve;
        }),
    );
    renderForm(action);
    await fillRequiredFields(user);

    await user.click(screen.getByRole("button", { name: messages.submit }));

    expect(
      await screen.findByRole("button", { name: messages.submitting }),
    ).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(messages.submitting);

    resolveAction?.({
      status: "success",
      kind: "created",
      publicId: "public-1",
      publicUrl: "/zh-CN/giveaways/public-1",
    });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        messages.success.created,
      ),
    );
  });

  it.each([
    ["created", messages.success.created],
    ["already_created", messages.success.alreadyCreated],
  ] as const)(
    "links %s success to the same public destination",
    async (kind, copy) => {
      const user = userEvent.setup();
      const action: ConfirmationAction = vi.fn(async () => ({
        status: "success" as const,
        kind,
        publicId: "public-1",
        publicUrl: "/zh-CN/giveaways/public-1",
      }));
      renderForm(action);
      await fillRequiredFields(user);

      await user.click(screen.getByRole("button", { name: messages.submit }));

      expect(await screen.findByRole("status")).toHaveTextContent(copy);
      expect(
        screen.getByRole("link", { name: messages.success.view }),
      ).toHaveAttribute("href", "/zh-CN/giveaways/public-1");
      expect(screen.getByText(messages.success.redirecting)).toBeVisible();
    },
  );

  it("gates transmission on disclosure and merges only non-organizer fields without field markers", async () => {
    const user = userEvent.setup();
    const confirmationAction: ConfirmationAction = vi.fn();
    const assistanceAction: AssistanceAction = vi.fn(async (request) => ({
      kind: "full" as const,
      requestId: request.requestId,
      attemptsRemaining: 4,
      snapshot: {
        selectedTimezone: request.selectedTimezone,
        fields: request.fields,
      },
      proposals: {
        title: "AI 标题",
        deadline: "2026-07-21T12:30",
        winnerCount: 2,
        timezone: "America/New_York",
        eligibilityRules: ["favorite"] as ("favorite" | "boost" | "reply")[],
      },
      omissions: {},
    }));
    renderForm(confirmationAction, {
      assistance: enabledAssistance(),
      assistanceAction,
    });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", {
          name: messages.fields.displayTimezone,
        }),
      ).toHaveTextContent("UTC+08:00 · 上海"),
    );
    await user.type(screen.getByLabelText(messages.fields.title), "我的标题");
    const boostRule = screen.getByRole("checkbox", {
      name: new RegExp(messages.fields.boost),
    });
    await user.click(boostRule);

    const requestButton = screen.getByRole("button", {
      name: messages.ai.request,
    });
    expect(requestButton).toBeEnabled();
    expect(assistanceAction).not.toHaveBeenCalled();
    await user.click(requestButton);

    await waitFor(() => expect(assistanceAction).toHaveBeenCalledOnce());
    expect(assistanceAction).toHaveBeenCalledWith({
      requestId: 1,
      disclosureAccepted: true,
      selectedTimezone: "Asia/Shanghai",
      fields: {
        title: { revision: 4, provenance: "organizer" },
        deadline: { revision: 0, provenance: "empty" },
        winnerCount: { revision: 0, provenance: "empty" },
        displayTimezone: { revision: 1, provenance: "automatic" },
        eligibilityRules: { revision: 1, provenance: "organizer" },
      },
    });
    expect(boostRule).toBeChecked();
    await screen.findByText(messages.ai.full);
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "我的标题",
    );
    expect(screen.getByLabelText(messages.fields.deadline)).toHaveValue(
      "2026-07-21T12:30",
    );
    expect(screen.getByLabelText(messages.fields.winnerCount)).toHaveValue(2);
    expect(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    ).toHaveTextContent("UTC-04:00 · 纽约");
    expect(screen.queryByText(/AI\s*建议/)).not.toBeInTheDocument();
    expect(confirmationAction).not.toHaveBeenCalled();
  });

  it("selects explicit AI criteria only while the eligibility group is untouched", async () => {
    const user = userEvent.setup();
    const assistanceAction: AssistanceAction = vi.fn(async (request) => ({
      kind: "partial" as const,
      requestId: request.requestId,
      attemptsRemaining: 4,
      snapshot: {
        selectedTimezone: request.selectedTimezone,
        fields: request.fields,
      },
      proposals: {
        eligibilityRules: ["favorite", "reply"] as (
          | "favorite"
          | "boost"
          | "reply"
        )[],
      },
      omissions: {
        title: "absent" as const,
        deadline: "absent" as const,
        winnerCount: "absent" as const,
        timezone: "absent" as const,
      },
    }));
    renderForm(undefined, {
      assistance: enabledAssistance(),
      assistanceAction,
    });

    await user.click(screen.getByRole("button", { name: messages.ai.request }));

    await screen.findByText(messages.ai.partial);
    expect(
      screen.getByRole("checkbox", {
        name: new RegExp(messages.fields.favorite),
      }),
    ).toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: new RegExp(messages.fields.boost) }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: new RegExp(messages.fields.reply) }),
    ).toBeChecked();
  });

  it("keeps fields editable during AI pending and rejects a stale timezone/deadline pair", async () => {
    const user = userEvent.setup();
    let resolveAssistance:
      | ((value: Awaited<ReturnType<AssistanceAction>>) => void)
      | undefined;
    let capturedRequest: Parameters<AssistanceAction>[0] | undefined;
    const assistanceAction: AssistanceAction = vi.fn(
      (request) =>
        new Promise<Awaited<ReturnType<AssistanceAction>>>((resolve) => {
          capturedRequest = request;
          resolveAssistance = resolve;
        }),
    );
    renderForm(undefined, {
      assistance: enabledAssistance(),
      assistanceAction,
    });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", {
          name: messages.fields.displayTimezone,
        }),
      ).toHaveTextContent("UTC+08:00 · 上海"),
    );
    await user.click(screen.getByRole("button", { name: messages.ai.request }));
    expect(
      await screen.findByRole("button", { name: messages.ai.requesting }),
    ).toBeDisabled();

    await user.type(
      screen.getByLabelText(messages.fields.deadline),
      "2026-07-22T09:00",
    );
    if (!capturedRequest) throw new Error("Expected an assistance request");
    resolveAssistance?.({
      kind: "full",
      requestId: capturedRequest.requestId,
      attemptsRemaining: 4,
      snapshot: {
        selectedTimezone: capturedRequest.selectedTimezone,
        fields: capturedRequest.fields,
      },
      proposals: {
        title: "AI 标题",
        deadline: "2026-07-21T12:30",
        winnerCount: 2,
        timezone: "America/New_York",
        eligibilityRules: ["favorite"],
      },
      omissions: {},
    });

    await screen.findByText(messages.ai.full);
    expect(screen.getByLabelText(messages.fields.deadline)).toHaveValue(
      "2026-07-22T09:00",
    );
    expect(
      screen.getByRole("combobox", { name: messages.fields.displayTimezone }),
    ).toHaveTextContent("UTC+08:00 · 上海");
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue("AI 标题");
    expect(screen.getByLabelText(messages.fields.winnerCount)).toHaveValue(2);
  });

  it("times out client-side and suppresses a late response without changing the draft", async () => {
    const user = userEvent.setup();
    let resolveAssistance:
      | ((value: Awaited<ReturnType<AssistanceAction>>) => void)
      | undefined;
    let capturedRequest: Parameters<AssistanceAction>[0] | undefined;
    const assistanceAction: AssistanceAction = vi.fn(
      (request) =>
        new Promise<Awaited<ReturnType<AssistanceAction>>>((resolve) => {
          capturedRequest = request;
          resolveAssistance = resolve;
        }),
    );
    renderForm(undefined, {
      assistance: { ...enabledAssistance(), timeoutMs: 20 },
      assistanceAction,
    });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", {
          name: messages.fields.displayTimezone,
        }),
      ).toHaveTextContent("UTC+08:00 · 上海"),
    );
    await user.click(screen.getByRole("button", { name: messages.ai.request }));

    expect(await screen.findByText(messages.ai.timeout)).toBeVisible();
    if (!capturedRequest) throw new Error("Expected an assistance request");
    resolveAssistance?.({
      kind: "partial",
      requestId: capturedRequest.requestId,
      attemptsRemaining: 4,
      snapshot: {
        selectedTimezone: capturedRequest.selectedTimezone,
        fields: capturedRequest.fields,
      },
      proposals: { title: "迟到的标题" },
      omissions: {
        deadline: "absent",
        winnerCount: "absent",
        timezone: "absent",
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByLabelText(messages.fields.title)).toHaveValue("");
    expect(screen.queryByText(/AI\s*建议/)).not.toBeInTheDocument();
  });

  it("accepts a repeated request after timeout and ignores the superseded first result", async () => {
    const user = userEvent.setup();
    let resolveFirst:
      | ((value: Awaited<ReturnType<AssistanceAction>>) => void)
      | undefined;
    const requests: Parameters<AssistanceAction>[0][] = [];
    const assistanceAction: AssistanceAction = vi.fn((request) => {
      requests.push(request);
      if (requests.length === 1) {
        return new Promise<Awaited<ReturnType<AssistanceAction>>>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({
        kind: "partial",
        requestId: request.requestId,
        attemptsRemaining: 3,
        snapshot: {
          selectedTimezone: request.selectedTimezone,
          fields: request.fields,
        },
        proposals: { title: "第二次结果" },
        omissions: {
          deadline: "absent",
          winnerCount: "absent",
          timezone: "absent",
        },
      } as Awaited<ReturnType<AssistanceAction>>);
    });
    renderForm(undefined, {
      assistance: { ...enabledAssistance(), timeoutMs: 20 },
      assistanceAction,
    });
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", {
          name: messages.fields.displayTimezone,
        }),
      ).toHaveTextContent("UTC+08:00 · 上海"),
    );
    await user.click(screen.getByRole("button", { name: messages.ai.request }));
    await screen.findByText(messages.ai.timeout);
    await user.click(screen.getByRole("button", { name: messages.ai.retry }));

    expect(await screen.findByText(messages.ai.partial)).toBeVisible();
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "第二次结果",
    );
    const first = requests[0];
    if (!first) throw new Error("Expected the first request");
    resolveFirst?.({
      kind: "partial",
      requestId: first.requestId,
      attemptsRemaining: 4,
      snapshot: {
        selectedTimezone: first.selectedTimezone,
        fields: first.fields,
      },
      proposals: { title: "第一次迟到结果" },
      omissions: {
        deadline: "absent",
        winnerCount: "absent",
        timezone: "absent",
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "第二次结果",
    );
    expect(requests.map((request) => request.requestId)).toEqual([1, 2]);
  });
});

function renderForm(
  action: ConfirmationAction | undefined = vi.fn(),
  options: {
    assistance?: AssistanceCapability;
    assistanceAction?: AssistanceAction;
    initialValues?: ConfirmationValues;
  } = {},
) {
  return render(
    <ConfirmationForm
      action={action ?? vi.fn()}
      assistance={options.assistance ?? { state: "not_configured" }}
      assistanceAction={options.assistanceAction ?? vi.fn()}
      initialValues={options.initialValues}
      messages={messages}
      reauthorizationUrl="/api/auth/mastodon/start?creationToken=token-1"
      targetPostPreview={<div data-testid="target-post-preview" />}
      timezoneChoices={timezoneChoices}
    />,
  );
}

function enabledAssistance(): Extract<
  AssistanceCapability,
  { state: "enabled" }
> {
  return { state: "enabled", remainingAttempts: 5, timeoutMs: 15_000 };
}

async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByLabelText(messages.fields.deadline),
    "2026-07-20T12:30",
  );
  await user.type(screen.getByLabelText(messages.fields.winnerCount), "1");
  await user.click(
    screen.getByRole("checkbox", {
      name: new RegExp(messages.fields.favorite),
    }),
  );
}
