"use client";

import { Check, ChevronsUpDown, Search } from "lucide-react";
import { Popover } from "radix-ui";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  label: string;
  searchText?: string;
  disabled?: boolean;
}

export interface ComboboxProps {
  options: readonly ComboboxOption[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
  resultCount: (count: number) => string;
  name?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  className?: string;
}

export function Combobox({
  options,
  value,
  onValueChange,
  label,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  resultCount,
  name,
  disabled = false,
  invalid = false,
  describedBy,
  className,
}: ComboboxProps) {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const listboxId = React.useId();
  const selected = options.find((option) => option.value === value);
  const normalizedQuery = normalizeSearch(query);
  const filteredOptions = options.filter((option) =>
    normalizeSearch(`${option.label} ${option.searchText ?? ""}`).includes(
      normalizedQuery,
    ),
  );

  function updateOpen(nextOpen: boolean) {
    setOpen(nextOpen);
    setActiveIndex(-1);
    if (!nextOpen) setQuery("");
  }

  function select(option: ComboboxOption) {
    if (option.disabled) return;
    onValueChange(option.value);
    updateOpen(false);
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }

  function moveActive(delta: number) {
    if (filteredOptions.length === 0) return;
    setActiveIndex((current) => {
      let candidate = current < 0 && delta < 0 ? 0 : current;
      for (let checked = 0; checked < filteredOptions.length; checked += 1) {
        candidate =
          (candidate + delta + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[candidate]?.disabled) return candidate;
      }
      return current;
    });
  }

  return (
    <Popover.Root onOpenChange={updateOpen} open={open}>
      {name ? (
        <input name={name} type="hidden" value={selected?.value ?? ""} />
      ) : null}
      <Popover.Trigger asChild>
        <Button
          aria-controls={listboxId}
          aria-describedby={describedBy}
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-invalid={invalid || undefined}
          aria-label={label}
          className={cn("w-full justify-between font-normal", className)}
          disabled={disabled}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              updateOpen(true);
            }
          }}
          ref={triggerRef}
          role="combobox"
          type="button"
          variant="outline"
        >
          <span
            className={cn("truncate", !selected && "text-muted-foreground")}
          >
            {selected?.label ?? placeholder}
          </span>
          <ChevronsUpDown aria-hidden="true" className="opacity-60" />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          className="z-50 w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-none"
          collisionPadding={16}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            searchRef.current?.focus();
          }}
          sideOffset={4}
        >
          <div className="flex items-center gap-2 border-b px-2">
            <Search aria-hidden="true" className="size-4 shrink-0 opacity-60" />
            <input
              aria-activedescendant={
                filteredOptions[activeIndex]
                  ? `${listboxId}-option-${activeIndex}`
                  : undefined
              }
              aria-controls={listboxId}
              aria-label={searchPlaceholder}
              autoComplete="off"
              className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setActiveIndex(-1);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  moveActive(1);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  moveActive(-1);
                } else if (event.key === "Enter") {
                  event.preventDefault();
                  const option = filteredOptions[activeIndex];
                  if (option) select(option);
                }
              }}
              placeholder={searchPlaceholder}
              ref={searchRef}
              type="search"
              value={query}
            />
          </div>
          <div
            aria-label={label}
            className="max-h-[min(20rem,50vh)] overflow-y-auto overscroll-contain p-1"
            id={listboxId}
            role="listbox"
          >
            {filteredOptions.length === 0 ? (
              <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                {emptyMessage}
              </p>
            ) : (
              filteredOptions.map((option, index) => (
                <button
                  aria-selected={option.value === selected?.value}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm outline-none",
                    index === activeIndex && "bg-accent text-accent-foreground",
                    option.disabled
                      ? "cursor-not-allowed opacity-50"
                      : "hover:bg-accent hover:text-accent-foreground",
                  )}
                  disabled={option.disabled}
                  id={`${listboxId}-option-${index}`}
                  key={option.value}
                  onClick={() => select(option)}
                  onMouseMove={() => setActiveIndex(index)}
                  role="option"
                  type="button"
                >
                  <Check
                    aria-hidden="true"
                    className={cn(
                      "size-4 shrink-0",
                      option.value !== selected?.value && "opacity-0",
                    )}
                  />
                  <span className="min-w-0 truncate">{option.label}</span>
                </button>
              ))
            )}
          </div>
          <output aria-live="polite" className="sr-only">
            {resultCount(filteredOptions.length)}
          </output>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function normalizeSearch(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("zh-CN").trim();
}
