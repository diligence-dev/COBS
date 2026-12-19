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

/** The required questions that have no answer yet, in the order they are shown. */
export function missingRequired(
  questions: SignupQuestion[],
  answers: Record<string, string | string[] | undefined>,
): SignupQuestion[] {
  return questions.filter((question) => {
    if (!question.required) return false;
    const answer = answers[question.id];
    return Array.isArray(answer) ? answer.length === 0 : !answer?.trim();
  });
}
