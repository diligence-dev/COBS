import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { SignupQuestionsStep } from "./SignupQuestionsStep";

const textQuestion: SignupQuestion = {
  id: "q1",
  kind: "text",
  text_de: "Womit spielst du?",
  text_en: "What do you play?",
  help_de: "",
  help_en: "",
  required: true,
  options: [],
};

function renderStep(emailRequired: boolean, email = "anna@example.com") {
  return renderWithProviders(
    <SignupQuestionsStep
      questions={[textQuestion]}
      answers={{}}
      missingIds={[]}
      error=""
      loading={false}
      submitLabel="Join"
      emailRequired={emailRequired}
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
    renderStep(true);

    const field = screen.getByLabelText(de.join.emailLabel);
    expect(field).toHaveValue("anna@example.com");
    expect(screen.getByText(de.join.emailHint)).toBeInTheDocument();
    const question = screen.getByLabelText(textQuestion.text_de, { exact: false });
    expect(field.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("hides the mail field when the event does not require one", () => {
    renderStep(false);

    expect(screen.queryByLabelText(de.join.emailLabel)).toBeNull();
    expect(screen.getByLabelText(textQuestion.text_de, { exact: false })).toBeInTheDocument();
  });
});
