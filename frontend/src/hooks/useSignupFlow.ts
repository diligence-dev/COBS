import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SignupQuestion } from "../api/types";
import type { SignupAnswers } from "../components/SignupQuestionFields";
import { describeFailure } from "../utils/errors";
import { localizedQuestion, missingRequired } from "../utils/signupQuestions";

/** Two-step joining, shared by the join code page and the join link page:
 * the identity form first, the tournament's signup questions second. */
export function useSignupFlow(failureText: string) {
  const { t, i18n } = useTranslation();
  const [questions, setQuestions] = useState<SignupQuestion[]>([]);
  const [step, setStep] = useState<"form" | "questions">("form");
  const [answers, setAnswers] = useState<SignupAnswers>({});
  // The questions the last submit found unanswered, marked under their field.
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  /** Shows the questions step when the tournament asks any; true when it took over. */
  const begin = (loaded: SignupQuestion[]): boolean => {
    if (loaded.length === 0) return false;
    setQuestions(loaded);
    setAnswers({});
    setMissingIds([]);
    setError("");
    setStep("questions");
    return true;
  };

  /** Back to the form; the typed answers stay until begin resets them. */
  const back = () => {
    setMissingIds([]);
    setError("");
    setStep("form");
  };

  /** Editing an answer clears the marks of the failed attempt. */
  const changeAnswers = (next: SignupAnswers) => {
    setAnswers(next);
    setMissingIds([]);
    setError("");
  };

  /** True when every required question is answered; otherwise names and marks them. */
  const complete = (): boolean => {
    const missing = missingRequired(questions, answers);
    setMissingIds(missing.map((question) => question.id));
    if (missing.length === 0) return true;
    const names = missing.map((question) => localizedQuestion(question, i18n.language).text);
    setError(t("join.answersMissing", { questions: names.join(", ") }));
    return false;
  };

  /** Runs one join; its failure appears below the button that was clicked. */
  const run = async (join: () => Promise<void>) => {
    setError("");
    setLoading(true);
    try {
      await join();
    } catch (err) {
      setError(describeFailure(err, failureText, t));
    } finally {
      setLoading(false);
    }
  };

  return {
    questions, step, answers, missingIds, error, loading,
    begin, back, changeAnswers, complete, run,
  };
}
