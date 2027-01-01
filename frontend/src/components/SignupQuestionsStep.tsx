import { Alert, Button, Group, Stack, Text, TextInput } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { SignupQuestion } from "../api/types";
import { answerableQuestions, localizedQuestion } from "../utils/signupQuestions";
import { SignupQuestionFields, type SignupAnswers } from "./SignupQuestionFields";

/** The second step of a join: the mail address, the tournament's questions, then the join itself. */
export function SignupQuestionsStep({
  questions,
  answers,
  missingIds,
  invalidIds,
  error,
  loading,
  submitLabel,
  emailRequired,
  capacity = null,
  email,
  emailInvalid = false,
  onEmailChange,
  onAnswersChange,
  onBack,
  onSubmit,
}: {
  questions: SignupQuestion[];
  answers: SignupAnswers;
  /** The questions the last submit found unanswered, marked under their field. */
  missingIds: string[];
  /** The e-mail questions the last submit found malformed, marked under their field. */
  invalidIds: string[];
  error: string;
  loading: boolean;
  submitLabel: string;
  emailRequired: boolean;
  capacity?: number | null;
  email: string;
  /** The last submit found the mail address missing or malformed. */
  emailInvalid?: boolean;
  onEmailChange: (email: string) => void;
  onAnswersChange: (answers: SignupAnswers) => void;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const { t, i18n } = useTranslation();
  const emailQuestion = questions.find((question) => question.system_key === "email");
  const emailCopy = emailQuestion ? localizedQuestion(emailQuestion, i18n.language) : null;
  const emailLabel = emailCopy?.text || t("join.emailLabel");
  const emailHint = emailCopy?.help || t("join.emailHint");

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <Stack>
        {emailRequired && (
          <TextInput label={emailLabel} description={emailHint} required
            type="email" autoComplete="email" maxLength={254} value={email}
            error={emailInvalid ? t("join.emailInvalid") : undefined}
            onChange={(e) => onEmailChange(e.target.value)} />
        )}
        <Stack gap={4}>
          <Text fw={500}>{t("join.questionsTitle")}</Text>
          <Text size="sm" c="dimmed">{t("join.questionsHint")}</Text>
        </Stack>
        {capacity !== null && emailRequired && (
          <Alert color="blue" variant="light">{t("join.capacityNote", { capacity })}</Alert>
        )}
        <SignupQuestionFields questions={answerableQuestions(questions)} answers={answers} onChange={onAnswersChange}
          errors={Object.fromEntries([
            ...missingIds.map((id) => [id, t("join.answerRequired")]),
            ...invalidIds.map((id) => [id, t("join.emailInvalid")]),
          ])} />
        <Group grow>
          <Button type="button" variant="default" disabled={loading} onClick={onBack}>
            {t("common.back")}
          </Button>
          <Button type="submit" loading={loading}>{submitLabel}</Button>
        </Group>
        {/* Below the buttons that were clicked, so it is in view. */}
        {error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>}
      </Stack>
    </form>
  );
}
