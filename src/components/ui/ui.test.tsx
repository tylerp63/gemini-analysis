import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button, Checkbox, Dialog, Field, Input, Progress, Select, Tabs, ToastProvider, useToast } from ".";

afterEach(() => vi.useRealTimers());

describe("Field", () => {
  it("connects the label, hint and error to the control", () => {
    render(
      <Field label="Title" hint="Shown in your list." error="Enter a title." required>
        <Input />
      </Field>,
    );
    const input = screen.getByRole("textbox", { name: "Title" });
    expect(input).toBeInvalid();
    expect(input).toBeRequired();
    expect(input).toHaveAccessibleDescription("Enter a title. Shown in your list.");
  });

  it("works with a select", async () => {
    render(
      <Field label="Team">
        <Select defaultValue="a">
          <option value="a">Home</option>
          <option value="b">Away</option>
        </Select>
      </Field>,
    );
    const select = screen.getByRole("combobox", { name: "Team" });
    await userEvent.selectOptions(select, "b");
    expect(select).toHaveValue("b");
    expect(select).not.toHaveAttribute("aria-invalid");
  });
});

describe("Button", () => {
  it("ignores clicks and form submits while loading", async () => {
    const click = vi.fn();
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <Button type="submit" loading onClick={click}>
          Save
        </Button>
      </form>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(click).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });
});

it("Checkbox reports its error and toggles from the label", async () => {
  render(<Checkbox label="I agree" error="Required." />);
  const box = screen.getByRole("checkbox", { name: "I agree" });
  expect(box).toHaveAccessibleDescription("Required.");
  await userEvent.click(screen.getByText("I agree"));
  expect(box).toBeChecked();
});

it("Progress clamps its value and omits an unknown one", () => {
  const { rerender } = render(<Progress label="Upload" value={140} />);
  expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100");
  rerender(<Progress label="Upload" value={null} />);
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
});

describe("Tabs", () => {
  const items = ["one", "two", "three"].map((id) => ({ id, label: id, content: `panel ${id}` }));

  it("moves with the arrow, Home and End keys", async () => {
    const change = vi.fn();
    render(<Tabs label="Views" items={items} onChange={change} />);
    await userEvent.click(screen.getByRole("tab", { name: "one" }));
    await userEvent.keyboard("{ArrowLeft}");
    expect(screen.getByRole("tab", { name: "three" })).toHaveFocus();
    expect(screen.getByRole("tabpanel", { name: "three" })).toHaveTextContent("panel three");
    await userEvent.keyboard("{Home}{ArrowRight}");
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("two");
    expect(change).toHaveBeenLastCalledWith("two");
    expect(screen.getAllByRole("tab").filter((tab) => tab.tabIndex === 0)).toHaveLength(1);
  });
});

describe("Dialog", () => {
  function Example({ busy = false }: { busy?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Dialog open={open} onClose={() => setOpen(false)} title="Delete match" busy={busy}>
          Sure?
        </Dialog>
      </>
    );
  }

  it("opens with a name and closes from its button", async () => {
    render(<Example />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const dialog = screen.getByRole("dialog", { name: "Delete match" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("stays open while busy", async () => {
    render(<Example busy />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});

describe("Toast", () => {
  function Trigger({ action }: { action?: () => void }) {
    const { toast } = useToast();
    return (
      <button
        onClick={() => toast({ message: "Saved", action: action && { label: "Undo", onClick: action } })}
      >
        Save
      </button>
    );
  }

  it("announces politely, runs its action and goes away", async () => {
    const undo = vi.fn();
    render(
      <ToastProvider>
        <Trigger action={undo} />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Saved").closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(undo).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByText("Saved")).toBeNull());
  });

  it("dismisses itself after its duration", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    act(() => screen.getByRole("button", { name: "Save" }).click());
    expect(screen.getByText("Saved")).toBeVisible();
    act(() => vi.advanceTimersByTime(5_001));
    expect(screen.queryByText("Saved")).toBeNull();
  });
});
