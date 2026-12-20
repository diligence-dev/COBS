import { Alert, Button, Group, Stack, Text } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import type { SignupQuestion } from "../api/types";
import { SignupQuestionFields, type SignupAnswers } from "./SignupQuestionFields";

/** The second step of a join: the tournament's questions, then the join itself. */
export function SignupQuestionsStep({
  questions,
  answers,
  missingIds,
  error,
  loading,
  submitLabel,
  onAnswersChange,
  onBack,
  onSubmit,
}: {
  questions: SignupQuestion[];
  answers: SignupAnswers;
  /** The questions the last submit found unanswered, marked under their field. */
  missingIds: string[];
  error: string;
  loading: boolean;
  submitLabel: string;
  onAnswersChange: (answers: SignupAnswers) => void;
  onBack: () => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
      <Stack>
        <Stack gap={4}>
          <Text fw={500}>{t("join.questionsTitle")}</Text>
          <Text size="sm" c="dimmed">{t("join.questionsHint")}</Text>
        </Stack>
        <SignupQuestionFields questions={questions} answers={answers} onChange={onAnswersChange}
          errors={Object.fromEntries(missingIds.map((id) => [id, t("join.answerRequired")]))} />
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
