import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SignupQuestion } from "../api/types";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { SignupQuestionsStep } from "./SignupQuestionsStep";

const required: SignupQuestion = {
  id: "r", kind: "text", required: true,
  text_de: "Womit spielst du?", text_en: "What do you play?",
  help_de: "", help_en: "", options: [], system_key: null,
};
const emailQuestion: SignupQuestion = {
  id: "e", kind: "email", required: false,
  text_de: "E-Mail", text_en: "E-mail",
  help_de: "", help_en: "", options: [], system_key: null,
};
const lockedEmail: SignupQuestion = {
  id: "le", kind: "email", required: true,
  text_de: "Mailadresse X", text_en: "Mail address X",
  help_de: "HX", help_en: "HX", options: [], system_key: "email",
};
const lockedAmount: SignupQuestion = {
  id: "la", kind: "text", required: true,
  text_de: "Beitrag", text_en: "Contribution",
  help_de: "Help", help_en: "Help", options: [], system_key: "amount",
};

function renderStep(emailRequired: boolean, capacity: number | null, email = "anna@example.com") {
  return renderWithProviders(
    <SignupQuestionsStep
      questions={[required]}
      answers={{}}
      missingIds={[]}
      invalidIds={[]}
      error=""
      loading={false}
      submitLabel="Join"
      emailRequired={emailRequired}
      capacity={capacity}
      email={email}
      onEmailChange={() => {}}
      onAnswersChange={() => {}}
      onBack={() => {}}
      onSubmit={() => {}}
    />
  );
}

describe("SignupQuestionsStep", () => {
  it("asks for the mail address before the organizer's questions", () => {
    renderStep(true, null);

    const field = screen.getByLabelText(de.join.emailLabel, { exact: false });
    expect(field).toHaveValue("anna@example.com");
    expect(screen.getByText(de.join.emailHint)).toBeInTheDocument();
    const question = screen.getByLabelText(required.text_de, { exact: false });
    expect(field.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides the mail field when the event does not require one", () => {
    renderStep(false, null);

    expect(screen.queryByLabelText(de.join.emailLabel, { exact: false })).toBeNull();
    expect(screen.getByLabelText(required.text_de, { exact: false })).toBeInTheDocument();
  });

  it("marks missing answers and malformed emails each under their field", () => {
    renderWithProviders(
      <SignupQuestionsStep questions={[required, emailQuestion]} answers={{ e: "max@" }}
        missingIds={["r"]} invalidIds={["e"]} error="" loading={false} submitLabel="Beitreten"
        emailRequired={false} email="" onEmailChange={vi.fn()}
        onAnswersChange={vi.fn()} onBack={vi.fn()} onSubmit={vi.fn()} />,
    );

    const missing = screen.getByText(de.join.answerRequired);
    const invalid = screen.getByText(de.join.emailInvalid);
    expect(screen.getByRole("textbox", { name: required.text_de }).getAttribute("aria-describedby"))
      .toContain(missing.id);
    expect(screen.getByRole("textbox", { name: emailQuestion.text_de }).getAttribute("aria-describedby"))
      .toContain(invalid.id);
  });

  it("renders the locked email question as the dedicated email field and amount as a question", () => {
    renderWithProviders(
      <SignupQuestionsStep questions={[lockedEmail, lockedAmount]} answers={{}}
        missingIds={[]} invalidIds={[]} error="" loading={false} submitLabel="Join"
        emailRequired email="anna@example.com" onEmailChange={vi.fn()}
        onAnswersChange={vi.fn()} onBack={vi.fn()} onSubmit={vi.fn()} />,
    );

    const email = screen.getByLabelText("Mailadresse X", { exact: false });
    expect(email).toHaveValue("anna@example.com");
    expect(email).toHaveAttribute("type", "email");
    expect(email).toHaveAccessibleDescription("HX");
    expect(screen.getAllByRole("textbox").filter((field) => field.getAttribute("type") === "email"))
      .toHaveLength(1);
    const amount = screen.getByRole("textbox", { name: "Beitrag" });
    expect(amount).toBeRequired();
    expect(amount).toHaveAccessibleDescription("Help");
    expect(email.compareDocumentPosition(amount) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the capacity note when a capacity is set and the flow is on", () => {
    renderStep(true, 16);

    expect(screen.getByText(de.join.capacityNote.replace("{{capacity}}", "16"))).toBeInTheDocument();
  });

  it("hides the capacity note without a capacity or without the flow", () => {
    const { unmount } = renderStep(true, null);
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    renderStep(false, 16);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("falls back to the join hint when the locked email help is empty", () => {
    const noHelp: SignupQuestion = { ...lockedEmail, help_de: "", help_en: "" };
    renderWithProviders(
      <SignupQuestionsStep questions={[noHelp]} answers={{}}
        missingIds={[]} invalidIds={[]} error="" loading={false} submitLabel="Join"
        emailRequired email="" onEmailChange={vi.fn()}
        onAnswersChange={vi.fn()} onBack={vi.fn()} onSubmit={vi.fn()} />,
    );

    const email = screen.getByLabelText("Mailadresse X", { exact: false });
    expect(email).toHaveAccessibleDescription(de.join.emailHint);
  });
});
