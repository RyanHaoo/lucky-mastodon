import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TimezoneChoice } from "@/lib/timezones";
import { TimezoneCombobox } from "./timezone-combobox";

const choices: TimezoneChoice[] = [
  {
    id: "America/New_York",
    offsetMinutes: -240,
    cityLabel: "纽约",
    genericLabel: "纽约时间",
    displayLabel: "UTC-04:00 · 纽约",
    searchText: "UTC-04:00 纽约 纽约时间 America/New_York",
  },
  {
    id: "Asia/Shanghai",
    offsetMinutes: 480,
    cityLabel: "上海",
    genericLabel: "中国时间",
    displayLabel: "UTC+08:00 · 上海",
    searchText: "UTC+08:00 上海 中国时间 Asia/Shanghai",
  },
];

const messages = {
  label: "显示时区",
  placeholder: "选择时区",
  searchPlaceholder: "搜索时区",
  empty: "没有匹配的时区",
  resultCount: (count: number) => `${count} 个结果`,
};

describe("TimezoneCombobox", () => {
  it("is controlled and submits only a selected catalog identifier", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const { rerender } = render(
      <TimezoneCombobox
        choices={choices}
        messages={messages}
        name="displayTimezone"
        onValueChange={onValueChange}
        value="Asia/Shanghai"
      />,
    );

    expect(
      screen.getByRole("combobox", { name: messages.label }),
    ).toHaveTextContent("UTC+08:00 · 上海");
    expect(screen.getByDisplayValue("Asia/Shanghai")).toHaveAttribute(
      "name",
      "displayTimezone",
    );

    await user.click(screen.getByRole("combobox", { name: messages.label }));
    await user.click(screen.getByRole("option", { name: /纽约/ }));
    expect(onValueChange).toHaveBeenCalledWith("America/New_York");

    rerender(
      <TimezoneCombobox
        choices={choices}
        messages={messages}
        name="displayTimezone"
        onValueChange={onValueChange}
        value="America/New_York"
      />,
    );
    expect(screen.getByDisplayValue("America/New_York")).toBeInTheDocument();
  });

  it("filters by offset, localized place, generic name, and IANA identifier", async () => {
    const user = userEvent.setup();
    renderSelector();
    await user.click(screen.getByRole("combobox", { name: messages.label }));
    const search = screen.getByRole("searchbox", {
      name: messages.searchPlaceholder,
    });

    for (const query of ["+08:00", "上海", "中国时间", "Asia/Shanghai"]) {
      await user.clear(search);
      await user.type(search, query);
      expect(screen.getByRole("option", { name: /上海/ })).toBeVisible();
      expect(screen.queryByRole("option", { name: /纽约/ })).toBeNull();
    }
  });

  it("supports keyboard navigation, selection, escape, and focus return", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    renderSelector({ onValueChange });
    const trigger = screen.getByRole("combobox", { name: messages.label });

    trigger.focus();
    await user.keyboard("{ArrowDown}");
    expect(
      screen.getByRole("searchbox", { name: messages.searchPlaceholder }),
    ).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(onValueChange).toHaveBeenCalledWith("America/New_York");
    expect(trigger).toHaveFocus();

    await user.keyboard("{ArrowDown}{Escape}");
    expect(trigger).toHaveFocus();
  });

  it("announces result counts, invalid state, and keeps the popover in the viewport", async () => {
    const user = userEvent.setup();
    renderSelector({ invalid: true, describedBy: "timezone-help" });
    const trigger = screen.getByRole("combobox", { name: messages.label });
    expect(trigger).toHaveAttribute("aria-invalid", "true");
    expect(trigger).toHaveAttribute("aria-describedby", "timezone-help");

    await user.click(trigger);
    const listbox = screen.getByRole("listbox");
    expect(within(listbox).getAllByRole("option")).toHaveLength(2);
    expect(screen.getByRole("status")).toHaveTextContent("2 个结果");
    expect(listbox.parentElement).toHaveClass("max-w-[calc(100vw-2rem)]");
  });

  it("rejects arbitrary controlled text", () => {
    renderSelector({ value: "Mars/Olympus" });
    expect(
      screen.getByRole("combobox", { name: messages.label }),
    ).toHaveTextContent(messages.placeholder);
    expect(screen.getByDisplayValue("")).toHaveAttribute(
      "name",
      "displayTimezone",
    );
  });

  it("preserves the controlled selection when deadline offsets reorder choices", () => {
    const { rerender } = renderSelector();

    rerender(
      <TimezoneCombobox
        choices={[choices[1] as TimezoneChoice, choices[0] as TimezoneChoice]}
        messages={messages}
        name="displayTimezone"
        onValueChange={vi.fn()}
        value="Asia/Shanghai"
      />,
    );

    expect(screen.getByDisplayValue("Asia/Shanghai")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: messages.label }),
    ).toHaveTextContent("UTC+08:00 · 上海");
  });
});

function renderSelector(
  overrides: Partial<React.ComponentProps<typeof TimezoneCombobox>> = {},
) {
  return render(
    <TimezoneCombobox
      choices={choices}
      messages={messages}
      name="displayTimezone"
      onValueChange={vi.fn()}
      value="Asia/Shanghai"
      {...overrides}
    />,
  );
}
