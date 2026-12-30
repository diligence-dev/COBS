import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import i18n from "../i18n";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { SignupPendingStep } from "./SignupPendingStep";

function renderStep(expiresAt: string | null = "2026-12-29T17:04:00Z", email = "anna@example.com") {
  return renderWithProviders(
    <SignupPendingStep
      email={email}
      expiresAt={expiresAt}
      onResend={() => {}}
      onEdit={() => {}}
      loading={false}
      error=""
    />
  );
}

describe("SignupPendingStep", () => {
  it("shows the generic copy and the resend button without a deadline", () => {
    renderStep();

    expect(screen.getByText("Wir haben eine Mail an anna@example.com geschickt, bitte folge den Anweisungen darin.")).toBeInTheDocument();
    expect(screen.queryByText(/innerhalb von/)).not.toBeInTheDocument();
    expect(screen.queryByText(/29\.12\.2026/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeInTheDocument();
  });

  it("shows the generic copy and no deadline when the signup is waitlisted", () => {
    renderStep(null, "bea@example.com");

    expect(screen.getByText("Wir haben eine Mail an bea@example.com geschickt, bitte folge den Anweisungen darin.")).toBeInTheDocument();
    expect(screen.queryByText(/innerhalb von/)).not.toBeInTheDocument();
    expect(screen.queryByText(/29\.12\.2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/01\.01\.1970/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Bestätigungsmail erneut senden" })).toBeInTheDocument();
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

  it("shows the generic English copy", async () => {
    await i18n.changeLanguage("en");
    renderStep();

    expect(screen.getByText("We sent a mail to anna@example.com, please follow the instructions in it.")).toBeInTheDocument();
    expect(screen.queryByText(/within \d+h/)).not.toBeInTheDocument();
    expect(screen.queryByText(/29\.12\.2026/)).not.toBeInTheDocument();
  });
});
