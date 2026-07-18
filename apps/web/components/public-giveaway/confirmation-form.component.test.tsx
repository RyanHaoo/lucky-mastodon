import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ConfirmationActionState } from "@/app/[locale]/create/[token]/create-flow";
import {
  type ConfirmationAction,
  ConfirmationForm,
  type ConfirmationMessages,
} from "./confirmation-form";

const messages: ConfirmationMessages = {
  title: "确认抽奖设置",
  description: "确认后将创建公开抽奖。",
  fields: {
    title: "抽奖标题（可选）",
    deadline: "截止时间",
    displayTimezone: "显示时区",
    winnerCount: "获奖人数",
    eligibilityRule: "参与方式",
    favoriteOnly: "收藏目标嘟文",
  },
  submit: "创建抽奖",
  submitting: "正在创建…",
  success: "抽奖已创建。",
  errors: {
    deadlineTooSoon: "截止时间必须至少比当前时间晚 5 分钟。",
    invalidDeadline: "请输入有效的截止时间和时区。",
    winnerCountOutOfRange: "获奖人数必须是 1 到 20 之间的整数。",
    unauthorized: "授权已失效，请重新授权。",
    invalidLink: "创建链接无效或已过期。",
    unsupportedInput: "提交内容包含暂不支持的设置。",
    submissionFailed: "暂时无法创建抽奖，请稍后重试。",
  },
};

describe("ConfirmationForm", () => {
  it("has programmatic labels, descriptions, and fixed favorite-only eligibility", () => {
    renderForm();

    expect(screen.getByRole("heading", { name: messages.title })).toBeVisible();
    expect(screen.getByLabelText(messages.fields.title)).toBeEnabled();
    expect(screen.getByLabelText(messages.fields.deadline)).toBeRequired();
    expect(
      screen.getByLabelText(messages.fields.displayTimezone),
    ).toBeRequired();
    expect(screen.getByLabelText(messages.fields.winnerCount)).toHaveAttribute(
      "min",
      "1",
    );
    expect(screen.getByText(messages.fields.favoriteOnly)).toBeVisible();
    expect(screen.getByDisplayValue("favorite_only")).toHaveAttribute(
      "type",
      "hidden",
    );
  });

  it("exposes only the supported manual confirmation controls", () => {
    const { container } = renderForm();

    const controlNames = [...container.querySelectorAll("[name]")].map(
      (control) => control.getAttribute("name"),
    );
    expect(controlNames).toEqual([
      "title",
      "deadline",
      "displayTimezone",
      "winnerCount",
      "eligibilityRule",
    ]);
    expect(screen.queryByRole("button", { name: /edit|cancel/i })).toBeNull();
  });

  it("disables submission and announces pending state", async () => {
    const user = userEvent.setup();
    let resolveAction:
      | ((value: { status: "success"; publicId: string }) => void)
      | undefined;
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

    resolveAction?.({ status: "success", publicId: "public-1" });
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(messages.success),
    );
  });

  it("announces validation errors and preserves submitted input", async () => {
    const user = userEvent.setup();
    const action: ConfirmationAction = vi.fn(async (_state, formData) => ({
      status: "error" as const,
      code: "winner_count_out_of_range" as const,
      values: {
        title: String(formData.get("title")),
        deadline: String(formData.get("deadline")),
        displayTimezone: String(formData.get("displayTimezone")),
        winnerCount: String(formData.get("winnerCount")),
      },
    }));
    renderForm(action);

    await fillRequiredFields(user);
    await user.type(screen.getByLabelText(messages.fields.title), "周末抽奖");
    const winnerInput = screen.getByLabelText(messages.fields.winnerCount);
    await user.clear(winnerInput);
    await user.type(winnerInput, "21");
    await user.click(screen.getByRole("button", { name: messages.submit }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      messages.errors.winnerCountOutOfRange,
    );
    expect(screen.getByLabelText(messages.fields.title)).toHaveValue(
      "周末抽奖",
    );
    expect(winnerInput).toHaveValue(21);
    expect(winnerInput).toHaveAttribute("aria-invalid", "true");
  });
});

function renderForm(action: ConfirmationAction = vi.fn()) {
  return render(
    <ConfirmationForm
      action={action}
      messages={messages}
      timezoneSuggestions={["Asia/Shanghai", "UTC"]}
    />,
  );
}

async function fillRequiredFields(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByLabelText(messages.fields.deadline),
    "2026-07-19T12:00",
  );
  await user.type(
    screen.getByLabelText(messages.fields.displayTimezone),
    "Asia/Shanghai",
  );
}
