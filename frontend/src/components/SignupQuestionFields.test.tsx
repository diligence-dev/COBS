import { useState } from "react";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import i18n from "../i18n";
import { renderWithProviders } from "../test/render";
import {
  SignupQuestionFields, toSignupAnswers, type SignupAnswers,
} from "./SignupQuestionFields";

const textQuestion: SignupQuestion = {
  id: "q1",
  kind: "text",
  text_de: "Womit spielst du?",
  text_en: "What do you play?",
  help_de: "Kurz und knapp.\nGern mit Edition.",
  help_en: "Keep it short.\nEdition welcome.",
  required: true,
  options: [],
};

const emailQuestion: SignupQuestion = {
  id: "q2",
  kind: "email",
  text_de: "E-Mail",
  text_en: "E-mail",
  help_de: "",
  help_en: "",
  required: false,
  options: [],
};

const checkboxQuestion: SignupQuestion = {
  id: "q3",
  kind: "checkboxes",
  text_de: "Formate",
  text_en: "Formats",
  help_de: "",
  help_en: "",
  required: false,
  options: [
    { de: "Modern", en: "Modern" },
    { de: "Pauper", en: "Pauper EDH" },
  ],
};

/** Keeps the answers and shows what a signup would submit. */
function Harness({ questions, errors }: { questions: SignupQuestion[]; errors?: Record<string, string> }) {
  const [answers, setAnswers] = useState<SignupAnswers>({});
  return (
    <>
      <SignupQuestionFields questions={questions} answers={answers} onChange={setAnswers} errors={errors} />
      <output data-testid="payload">{JSON.stringify(toSignupAnswers(answers))}</output>
    </>
  );
}

const payload = () => JSON.parse(screen.getByTestId("payload").textContent ?? "[]");

describe("SignupQuestionFields", () => {
  it("submits what was typed into a text question", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness questions={[textQuestion]} />);

    await user.type(screen.getByRole("textbox", { name: textQuestion.text_de }), "Burn");

    expect(payload()).toEqual([{ question_id: "q1", text: "Burn" }]);
  });

  it("uses an e-mail field for e-mail questions", () => {
    renderWithProviders(<Harness questions={[emailQuestion]} />);

    expect(screen.getByRole("textbox", { name: emailQuestion.text_de })).toHaveAttribute("type", "email");
  });

  it("shows the help with its line breaks and skips empty help", () => {
    renderWithProviders(<Harness questions={[textQuestion, emailQuestion]} />);

    expect(screen.getByText("Kurz und knapp. Gern mit Edition.")).toHaveStyle({ whiteSpace: "pre-line" });
    expect(screen.getByRole("textbox", { name: emailQuestion.text_de })).not.toHaveAccessibleDescription();
  });

  it("submits the English labels of checked options joined with a comma", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness questions={[checkboxQuestion]} />);

    await user.click(screen.getByRole("checkbox", { name: "Modern" }));
    await user.click(screen.getByRole("checkbox", { name: "Pauper" }));

    expect(payload()).toEqual([{ question_id: "q3", text: "Modern, Pauper EDH" }]);
  });

  it("marks only required questions", () => {
    renderWithProviders(<Harness questions={[textQuestion, emailQuestion]} />);

    expect(screen.getByRole("textbox", { name: textQuestion.text_de })).toBeRequired();
    expect(screen.getByRole("textbox", { name: emailQuestion.text_de })).not.toBeRequired();
  });

  it("shows each question in the app's language", async () => {
    await i18n.changeLanguage("en");
    renderWithProviders(<Harness questions={[textQuestion, checkboxQuestion]} />);

    expect(screen.getByRole("textbox", { name: "What do you play?" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Pauper EDH" })).toBeInTheDocument();
  });

  it("shows an error under the question it belongs to", () => {
    renderWithProviders(<Harness questions={[textQuestion]} errors={{ q1: "Bitte beantworten" }} />);

    const error = screen.getByText("Bitte beantworten");
    const field = screen.getByRole("textbox", { name: textQuestion.text_de });
    expect(field.getAttribute("aria-describedby")).toContain(error.id);
  });

  it("passes plain strings through toSignupAnswers", () => {
    expect(toSignupAnswers({ a: "Burn", b: ["Modern", "Pauper"] })).toEqual([
      { question_id: "a", text: "Burn" },
      { question_id: "b", text: "Modern, Pauper" },
    ]);
  });
});
