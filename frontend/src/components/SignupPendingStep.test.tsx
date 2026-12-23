import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import i18n from "../i18n";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { SignupPendingStep } from "./SignupPendingStep";

function renderStep() {
  return renderWithProviders(
    <SignupPendingStep
      email="anna@example.com"
      expiresAt="2026-12-29T17:04:00Z"
      onResend={() => {}}
      loading={false}
      error=""
    />
  );
}

describe("SignupPendingStep", () => {
  it("shows the address, the deadline and the resend button", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T17:04:00Z"));
    renderStep();

    expect(screen.getByText(/Mail an anna@example.com geschickt/)).toBeInTheDocument();
    expect(screen.getByText(/29.12.2026, 18:04/)).toBeInTheDocument();
    expect(screen.getByText(/innerhalb von 48h/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("shows the pending hints without a dialog or token wording", () => {
    renderStep();

    expect(screen.getByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSpam)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingWrongMail.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingResendHint)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText(/token/i)).toBeNull();
  });

  it("keeps the German deadline format in English", async () => {
    await i18n.changeLanguage("en");
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-27T17:04:00Z"));
    renderStep();

    expect(screen.getByText(/Mail sent to anna@example.com/)).toBeInTheDocument();
    expect(screen.getByText(/within 48h \(until 29.12.2026, 18:04\)/)).toBeInTheDocument();
    vi.useRealTimers();
  });
});
