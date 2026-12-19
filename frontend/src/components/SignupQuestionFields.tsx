import { Checkbox, Stack, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { SignupAnswerInput, SignupQuestion } from "../api/types";
import { localizedQuestion } from "../utils/signupQuestions";

/** The answers typed so far, keyed by question id. */
export type SignupAnswers = Record<string, string | string[]>;

/** One field per signup question; nothing when there are none. */
export function SignupQuestionFields({
  questions,
  answers,
  onChange,
  errors,
}: {
  questions: SignupQuestion[];
  answers: SignupAnswers;
  onChange: (answers: SignupAnswers) => void;
  /** Message per question id, shown under that question. */
  errors?: Record<string, string>;
}) {
  return (
    <Stack gap="xs">
      {questions.map((question) => (
        <SignupQuestionField key={question.id} question={question} answers={answers} onChange={onChange}
          error={errors?.[question.id]} />
      ))}
    </Stack>
  );
}

/** The field a question's kind asks for, in the player's language. */
function SignupQuestionField({
  question,
  answers,
  onChange,
  error,
}: {
  question: SignupQuestion;
  answers: SignupAnswers;
  onChange: (answers: SignupAnswers) => void;
  error?: string;
}) {
  const { i18n } = useTranslation();
  const { text, help, options } = localizedQuestion(question, i18n.language);
  // The help keeps its line breaks and is left out when empty.
  const description = help ? (
    <Text component="span" size="sm" c="dimmed" style={{ whiteSpace: "pre-line" }}>{help}</Text>
  ) : undefined;

  if (question.kind === "checkboxes") {
    return (
      <Checkbox.Group
        label={text}
        description={description}
        required={question.required}
        error={error}
        value={(answers[question.id] as string[] | undefined) ?? []}
        onChange={(selected) => onChange({ ...answers, [question.id]: selected })}
      >
        <Stack gap="xs" mt="xs">
          {options.map((label, index) => (
            <Checkbox key={index} value={question.options[index].en} label={label} />
          ))}
        </Stack>
      </Checkbox.Group>
    );
  }

  return (
    <TextInput
      label={text}
      description={description}
      required={question.required}
      error={error}
      type={question.kind === "email" ? "email" : "text"}
      value={(answers[question.id] as string | undefined) ?? ""}
      onChange={(e) => onChange({ ...answers, [question.id]: e.target.value })}
    />
  );
}

/** The typed answers as the request body expects them. */
export function toSignupAnswers(answers: SignupAnswers): SignupAnswerInput[] {
  return Object.entries(answers).map(([question_id, answer]) => ({
    question_id,
    text: Array.isArray(answer) ? answer.join(", ") : answer,
  }));
}
