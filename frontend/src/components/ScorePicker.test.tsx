import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { isValidScore, ScorePicker, type Score } from "./ScorePicker";

function renderPicker(value: Score | null, extra: { disabled?: boolean } = {}) {
  const onChange = vi.fn();
  const onPick = vi.fn();
  const ui = (v: Score | null) => (
    <ScorePicker
      leftLabel="Ich gewinne"
      rightLabel="eva gewinnt"
      leftCounterLabel="Meine Wins"
      rightCounterLabel="Gegner Wins"
      value={v}
      onChange={onChange}
      onPick={onPick}
      disabled={extra.disabled}
    />
  );
  const result = renderWithProviders(ui(value));
  return {
    onChange,
    onPick,
    user: userEvent.setup(),
    rerender: (v: Score | null) => result.rerender(ui(v)),
  };
}

function button(name: string) {
  return screen.getByRole("button", { name });
}

/** The counter's current value, next to its buttons. */
function counterValue(label: string) {
  return within(button(`${label} erhöhen`).parentElement!).getByText(/^\d+$/).textContent;
}

describe("ScorePicker", () => {
  it("reports a quick result through onChange and onPick", async () => {
    const { onChange, onPick, user } = renderPicker(null);

    await user.click(button("2 : 1"));
    expect(onChange).toHaveBeenLastCalledWith({ left: 2, right: 1 });
    expect(onPick).toHaveBeenLastCalledWith({ left: 2, right: 1 });

    await user.click(button("0 : 2"));
    expect(onChange).toHaveBeenLastCalledWith({ left: 0, right: 2 });
    expect(onPick).toHaveBeenLastCalledWith({ left: 0, right: 2 });
  });

  it("marks the button that matches the value", () => {
    renderPicker({ left: 1, right: 2 });

    expect(button("1 : 2")).toHaveAttribute("aria-pressed", "true");
    expect(button("2 : 0")).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps the counters closed for a quick result and for no result", () => {
    const { rerender } = renderPicker({ left: 2, right: 0 });
    expect(screen.queryByRole("button", { name: "Meine Wins erhöhen" })).not.toBeInTheDocument();
    expect(button(de.scorePicker.other)).toHaveAttribute("aria-expanded", "false");

    rerender(null);
    expect(screen.queryByRole("button", { name: "Meine Wins erhöhen" })).not.toBeInTheDocument();
  });

  it("opens the counters for a rare result", () => {
    renderPicker({ left: 1, right: 1 });

    expect(button(de.scorePicker.other)).toHaveAttribute("aria-expanded", "true");
    expect(counterValue("Meine Wins")).toBe("1");
    expect(counterValue("Gegner Wins")).toBe("1");
  });

  it("selects 0-0 when the counters are opened without a value", async () => {
    const { onChange, onPick, user } = renderPicker(null);

    await user.click(button(de.scorePicker.other));
    expect(onChange).toHaveBeenCalledWith({ left: 0, right: 0 });
    expect(onPick).not.toHaveBeenCalled();
    expect(counterValue("Meine Wins")).toBe("0");
    expect(counterValue("Gegner Wins")).toBe("0");
  });

  it("changes one side through the counters without calling onPick", async () => {
    // 1-0 is a rare result, so the counters are already open.
    const { onChange, onPick, user } = renderPicker({ left: 1, right: 0 });

    await user.click(button("Gegner Wins erhöhen"));
    expect(onChange).toHaveBeenLastCalledWith({ left: 1, right: 1 });
    expect(onPick).not.toHaveBeenCalled();
  });

  it("does not let a counter leave 0 to 2", async () => {
    const { user } = renderPicker({ left: 2, right: 0 });

    await user.click(button(de.scorePicker.other));
    expect(button("Meine Wins erhöhen")).toBeDisabled();
    expect(button("Gegner Wins verringern")).toBeDisabled();
  });

  it("keeps the counters open while a rare result is selected", async () => {
    const { user } = renderPicker({ left: 1, right: 1 });

    await user.click(button(de.scorePicker.other));
    expect(button(de.scorePicker.other)).toHaveAttribute("aria-expanded", "true");
    expect(counterValue("Meine Wins")).toBe("1");
    expect(counterValue("Gegner Wins")).toBe("1");
  });

  it("can close the counters again once a quick result is selected", async () => {
    const { user, rerender } = renderPicker(null);
    await user.click(button(de.scorePicker.other));
    expect(button("Meine Wins erhöhen")).toBeInTheDocument();

    rerender({ left: 2, right: 0 });
    await user.click(button(de.scorePicker.other));
    expect(screen.queryByRole("button", { name: "Meine Wins erhöhen" })).not.toBeInTheDocument();
    expect(button(de.scorePicker.other)).toHaveAttribute("aria-expanded", "false");
  });

  it("groups the quick buttons under their column heading", () => {
    renderPicker(null);

    expect(within(screen.getByRole("group", { name: "eva gewinnt" })).getByRole("button", { name: "0 : 2" }))
      .toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Ich gewinne" })).getByRole("button", { name: "2 : 0" }))
      .toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "eva gewinnt" })).queryByRole("button", { name: "2 : 0" }))
      .not.toBeInTheDocument();
  });

  it("shows a long column heading on one line with the full name as its title", () => {
    renderPicker(null);

    const heading = screen.getByText("eva gewinnt");
    expect(heading).toHaveAttribute("title", "eva gewinnt");
  });

  it("closes the counters again when the value is cleared", () => {
    const { rerender } = renderPicker({ left: 1, right: 1 });
    expect(button("Meine Wins erhöhen")).toBeInTheDocument();

    rerender(null);
    expect(screen.queryByRole("button", { name: "Meine Wins erhöhen" })).not.toBeInTheDocument();
    expect(button(de.scorePicker.other)).toHaveAttribute("aria-expanded", "false");
  });

  it("locks everything when disabled", () => {
    renderPicker({ left: 1, right: 1 }, { disabled: true });

    for (const name of ["2 : 0", "2 : 1", "0 : 2", "1 : 2", de.scorePicker.other]) {
      expect(button(name)).toBeDisabled();
    }
    expect(button("Meine Wins erhöhen")).toBeDisabled();
    expect(button("Meine Wins verringern")).toBeDisabled();
    expect(button("Gegner Wins erhöhen")).toBeDisabled();
    expect(button("Gegner Wins verringern")).toBeDisabled();
  });

  it("isValidScore accepts 0-0 and 1-1 and rejects 2-2, 3-0, -1-0 and 1.5-0", () => {
    expect(isValidScore(0, 0)).toBe(true);
    expect(isValidScore(1, 1)).toBe(true);
    expect(isValidScore(2, 1)).toBe(true);
    expect(isValidScore(2, 2)).toBe(false);
    expect(isValidScore(3, 0)).toBe(false);
    expect(isValidScore(-1, 0)).toBe(false);
    expect(isValidScore(1.5, 0)).toBe(false);
  });
});
