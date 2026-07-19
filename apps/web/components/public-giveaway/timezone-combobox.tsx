"use client";

import { Combobox } from "@/components/ui/combobox";
import type { TimezoneChoice } from "@/lib/timezones";

export interface TimezoneComboboxMessages {
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  empty: string;
  resultCount: (count: number) => string;
}

export interface TimezoneComboboxProps {
  choices: readonly TimezoneChoice[];
  value: string;
  onValueChange: (value: string) => void;
  messages: TimezoneComboboxMessages;
  name?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
}

export function TimezoneCombobox({
  choices,
  value,
  onValueChange,
  messages,
  name,
  disabled,
  invalid,
  describedBy,
}: TimezoneComboboxProps) {
  return (
    <Combobox
      describedBy={describedBy}
      disabled={disabled}
      emptyMessage={messages.empty}
      invalid={invalid}
      label={messages.label}
      name={name}
      onValueChange={onValueChange}
      options={choices.map((choice) => ({
        value: choice.id,
        label: choice.displayLabel,
        searchText: choice.searchText,
      }))}
      placeholder={messages.placeholder}
      resultCount={messages.resultCount}
      searchPlaceholder={messages.searchPlaceholder}
      value={value}
    />
  );
}
