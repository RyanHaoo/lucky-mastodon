import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "./button";

describe("Button", () => {
  it("renders a button with an accessible name", () => {
    render(<Button>Start giveaway</Button>);

    expect(
      screen.getByRole("button", { name: "Start giveaway" }),
    ).toBeInTheDocument();
  });

  it("does not invoke its action while disabled", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Start giveaway
      </Button>,
    );

    await user.click(screen.getByRole("button", { name: "Start giveaway" }));

    expect(onClick).not.toHaveBeenCalled();
  });

  it("can pass button behavior and styling to a child link", () => {
    render(
      <Button asChild>
        <a href="/giveaways">View giveaways</a>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "View giveaways" });
    expect(link).toHaveAttribute("href", "/giveaways");
    expect(link).toHaveAttribute("data-slot", "button");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
