import type { SignupQuestion } from "../api/types";

/** The text in the app's language: English when it starts with "en", else German. */
export function pick(de: string, en: string, language: string): string {
  const [preferred, other] = language.startsWith("en") ? [en, de] : [de, en];
  return preferred || other;
}

/** A question as one player reads it; `options` keeps the order of the question. */
export function localizedQuestion(question: SignupQuestion, language: string) {
  return {
    text: pick(question.text_de, question.text_en, language),
    help: pick(question.help_de, question.help_en, language),
    options: question.options.map((option) => pick(option.de, option.en, language)),
  };
}

/** The questions a player answers; the locked email row only labels the dedicated field. */
export function answerableQuestions(questions: SignupQuestion[]): SignupQuestion[] {
  return questions.filter((question) => question.system_key !== "email");
}

/** The required questions that have no answer yet, in the order they are shown. */
export function missingRequired(
  questions: SignupQuestion[],
  answers: Record<string, string | string[] | undefined>,
): SignupQuestion[] {
  return answerableQuestions(questions).filter((question) => {
    if (!question.required) return false;
    const answer = answers[question.id];
    return Array.isArray(answer) ? answer.length === 0 : !answer?.trim();
  });
}

/** The same pattern the server checks e-mail answers against. */
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** True for exactly one plausible mail address, as the server accepts it. */
export function isMailAddress(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length <= 254 && !trimmed.includes(",") && EMAIL_PATTERN.test(trimmed);
}

/** The e-mail questions whose answer is filled in but not an address, in the order they are shown. */
export function invalidEmails(
  questions: SignupQuestion[],
  answers: Record<string, string | string[] | undefined>,
): SignupQuestion[] {
  return answerableQuestions(questions).filter((question) => {
    if (question.kind !== "email") return false;
    const answer = answers[question.id];
    // Trimmed, as the server checks it; only spaces count as empty.
    if (typeof answer !== "string") return false;
    const trimmed = answer.trim();
    return trimmed !== "" && !EMAIL_PATTERN.test(trimmed);
  });
}

/** Why nobody could answer a question, in the order the server checks it. */
export type QuestionProblem = "noText" | "noOptions" | "emptyOption" | "duplicateOption";

/** The first reason the server would reject this question, or null; options count only for checkboxes. */
export function questionProblem(question: Omit<SignupQuestion, "id">): QuestionProblem | null {
  if (!question.text_de.trim() || !question.text_en.trim()) return "noText";
  if (question.kind !== "checkboxes") return null;
  if (question.options.length === 0) return "noOptions";
  if (question.options.some((option) => !option.de.trim() || !option.en.trim())) return "emptyOption";
  // Same label as the server stores: English when it has text, else German.
  const labels = question.options.map((option) => option.en.trim() || option.de.trim());
  if (new Set(labels).size !== labels.length) return "duplicateOption";
  return null;
}
