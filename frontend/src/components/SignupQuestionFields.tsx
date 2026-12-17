import { Stack, TextInput } from "@mantine/core";
import type { SignupAnswerInput, SignupQuestion } from "../api/types";

/** The answers typed so far, keyed by question id. */
export type SignupAnswers = Record<string, string>;

/** One required text field per signup question; nothing when there are none. */
export function SignupQuestionFields({
  questions,
  answers,
  onChange,
}: {
  questions: SignupQuestion[];
  answers: SignupAnswers;
  onChange: (answers: SignupAnswers) => void;
}) {
  return (
    <Stack gap="xs">
      {questions.map((question) => (
        <TextInput
          key={question.id}
          label={question.text}
          required
          value={answers[question.id] ?? ""}
          onChange={(e) => onChange({ ...answers, [question.id]: e.target.value })}
        />
      ))}
    </Stack>
  );
}

/** The typed answers as the request body expects them. */
export function toSignupAnswers(answers: SignupAnswers): SignupAnswerInput[] {
  return Object.entries(answers).map(([question_id, text]) => ({ question_id, text }));
}
