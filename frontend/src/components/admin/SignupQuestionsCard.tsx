import { useState } from "react";
import {
  ActionIcon, Button, Card, Group, Modal, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { SignupQuestion, SignupQuestionKind, SignupQuestionOption, TournamentDetail } from "../../api/types";
import { useIsMobile } from "../../hooks/useIsMobile";
import { describeFailure } from "../../utils/errors";
import { questionProblem } from "../../utils/signupQuestions";
import { notifyError, notifySuccess } from "../../utils/notify";

/** One question while editing; `id` is missing until the server has saved it. */
type QuestionDraft = Omit<SignupQuestion, "id"> & { id?: string };

const KINDS: SignupQuestionKind[] = ["text", "email", "checkboxes"];

const KIND_LABELS: Record<SignupQuestionKind, string> = {
  text: "adminTournament.signupQuestionKindText",
  email: "adminTournament.signupQuestionKindEmail",
  checkboxes: "adminTournament.signupQuestionKindCheckboxes",
};

const newQuestion = (): QuestionDraft => ({
  kind: "text",
  text_de: "",
  text_en: "",
  help_de: "",
  help_en: "",
  required: true,
  options: [],
});

const isLocked = (question: QuestionDraft): boolean => question.system_key != null;

/** Locked rows first (email, then amount), regular questions keep their order. */
const lockRank = (question: QuestionDraft): number => {
  if (question.system_key === "email") return 0;
  if (question.system_key === "amount") return 1;
  return 2;
};

const sortQuestions = (questions: QuestionDraft[]): QuestionDraft[] =>
  [...questions].sort((a, b) => lockRank(a) - lockRank(b));

/** The questions every new player sees; saving keeps known questions by id and drops the rest. */
export function SignupQuestionsCard({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [questions, setQuestions] = useState<QuestionDraft[]>(
    () => sortQuestions(tournament.signup_questions)
  );
  // The ids the server has; one missing from the draft would be deleted with its answers.
  const [savedIds, setSavedIds] = useState<string[]>(
    tournament.signup_questions.map((question) => question.id)
  );
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Problems show from the first blocked save on and follow every edit after it.
  const [showProblems, setShowProblems] = useState(false);

  const update = (index: number, patch: Partial<QuestionDraft>) =>
    setQuestions((current) => current.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  const updateOption = (index: number, optionIndex: number, patch: Partial<SignupQuestionOption>) =>
    setQuestions((current) => current.map((q, i) => (i === index
      ? { ...q, options: q.options.map((o, j) => (j === optionIndex ? { ...o, ...patch } : o)) }
      : q)));

  const save = () => {
    if (questions.some((question) => questionProblem(question))) {
      setShowProblems(true);
      return;
    }
    const kept = new Set(questions.map((question) => question.id));
    if (savedIds.some((id) => !kept.has(id))) {
      setConfirmOpen(true);
      return;
    }
    void send(false);
  };

  const send = async (deleteAnswered: boolean) => {
    setSaving(true);
    try {
      const saved = await apiFetch<SignupQuestion[]>(`/tournaments/${tournament.id}/signup-questions`, {
        method: "PUT",
        body: JSON.stringify(deleteAnswered ? { questions, delete_answered: true } : { questions }),
      });
      // The server's ids, so the next save updates these questions instead of creating them again.
      setQuestions(saved);
      setSavedIds(saved.map((question) => question.id));
      setShowProblems(false);
      notifySuccess(t("adminTournament.signupQuestionsSaved"));
      onRefetch();
    } catch (e) {
      notifyError(describeFailure(e, t("adminTournament.saveSignupQuestionsFailed"), t));
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  };

  const closeConfirm = () => {
    if (!saving) setConfirmOpen(false);
  };

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={4}>{t("adminTournament.signupQuestions")}</Title>
        <Text size="sm" c="dimmed">{t("adminTournament.signupQuestionsHint")}</Text>
        <Text size="sm" c="dimmed">{t("adminTournament.signupQuestionsDeleteHint")}</Text>
        {questions.map((question, index) => {
          const problem = showProblems ? questionProblem(question) : null;
          const locked = isLocked(question);
          return (
            <Card key={index} withBorder padding="sm">
              <Stack gap="sm">
                <Group justify="space-between">
                  <Group gap="md">
                    <Text fw={500}>{t("adminTournament.signupQuestion", { number: index + 1 })}</Text>
                    {locked ? (
                      <Text size="sm" c="dimmed">{t("adminTournament.signupQuestionLocked")}</Text>
                    ) : (
                      <Switch
                        size="sm"
                        label={t("adminTournament.signupQuestionRequired")}
                        checked={question.required}
                        onChange={(e) => update(index, { required: e.currentTarget.checked })}
                      />
                    )}
                  </Group>
                  {!locked && (
                    <ActionIcon color="red" variant="subtle" aria-label={t("common.delete")}
                      onClick={() => setQuestions(questions.filter((_, i) => i !== index))}>
                      <IconTrash size={16} />
                    </ActionIcon>
                  )}
                </Group>
                {!locked && (
                  <Select
                    label={t("adminTournament.signupQuestionKind")}
                    data={KINDS.map((kind) => ({ value: kind, label: t(KIND_LABELS[kind]) }))}
                    value={question.kind}
                    onChange={(kind) => kind && update(index, { kind: kind as SignupQuestionKind })}
                    allowDeselect={false}
                    w={220}
                  />
                )}
                <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                  <Textarea
                    label={t("adminTournament.signupQuestionTextDe")}
                    maxLength={200}
                    autosize
                    minRows={1}
                    value={question.text_de}
                    onChange={(e) => update(index, { text_de: e.currentTarget.value.replace(/\s*\n\s*/g, " ") })}
                    required
                  />
                  <Textarea
                    label={t("adminTournament.signupQuestionTextEn")}
                    maxLength={200}
                    autosize
                    minRows={1}
                    value={question.text_en}
                    onChange={(e) => update(index, { text_en: e.currentTarget.value.replace(/\s*\n\s*/g, " ") })}
                    required
                  />
                  <Textarea
                    label={t("adminTournament.signupQuestionHelpDe")}
                    maxLength={2000}
                    autosize
                    minRows={3}
                    value={question.help_de}
                    onChange={(e) => update(index, { help_de: e.currentTarget.value })}
                  />
                  <Textarea
                    label={t("adminTournament.signupQuestionHelpEn")}
                    maxLength={2000}
                    autosize
                    minRows={3}
                    value={question.help_en}
                    onChange={(e) => update(index, { help_en: e.currentTarget.value })}
                  />
                </SimpleGrid>
                {question.system_key === "amount" && (
                  <TextInput
                    label={t("adminTournament.signupQuestionPrefill")}
                    maxLength={200}
                    value={question.prefill ?? ""}
                    onChange={(e) => update(index, {
                      prefill: e.currentTarget.value === "" ? null : e.currentTarget.value,
                    })}
                  />
                )}
                {!locked && question.kind === "checkboxes" && (
                  <Stack gap="xs">
                    <Text size="sm" fw={500}>{t("adminTournament.signupQuestionOptions")}</Text>
                    {question.options.map((option, optionIndex) => (
                      <Group key={optionIndex} gap="xs" wrap="nowrap" align="flex-end">
                        <TextInput
                          style={{ flex: 1 }}
                          label={t("adminTournament.signupQuestionOptionDe", { number: optionIndex + 1 })}
                          maxLength={200}
                          value={option.de}
                          onChange={(e) => updateOption(index, optionIndex, { de: e.currentTarget.value })}
                          required
                        />
                        <TextInput
                          style={{ flex: 1 }}
                          label={t("adminTournament.signupQuestionOptionEn", { number: optionIndex + 1 })}
                          maxLength={200}
                          value={option.en}
                          onChange={(e) => updateOption(index, optionIndex, { en: e.currentTarget.value })}
                          required
                        />
                        <ActionIcon color="red" variant="subtle"
                          aria-label={t("adminTournament.deleteSignupQuestionOption")}
                          onClick={() => update(index, {
                            options: question.options.filter((_, i) => i !== optionIndex),
                          })}>
                          <IconTrash size={16} />
                        </ActionIcon>
                      </Group>
                    ))}
                    <Button variant="light" leftSection={<IconPlus size={14} />}
                      onClick={() => update(index, { options: [...question.options, { de: "", en: "" }] })}>
                      {t("adminTournament.addSignupQuestionOption")}
                    </Button>
                  </Stack>
                )}
                {problem && (
                  <Text size="sm" c="red">{t(`adminTournament.signupQuestionProblem.${problem}`)}</Text>
                )}
              </Stack>
            </Card>
          );
        })}
        <Group gap="sm">
          <Button variant="light" leftSection={<IconPlus size={14} />}
            onClick={() => setQuestions([...questions, newQuestion()])}>
            {t("adminTournament.addSignupQuestion")}
          </Button>
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>

      <Modal opened={confirmOpen} onClose={closeConfirm}
        title={t("adminTournament.signupQuestionsDeleteConfirmTitle")} fullScreen={isMobile}>
        <Stack>
          <Text>{t("adminTournament.signupQuestionsDeleteConfirmText")}</Text>
          <Group justify="flex-end" wrap="wrap">
            <Button variant="default" onClick={closeConfirm} disabled={saving}>
              {t("common.cancel")}
            </Button>
            <Button color="red" onClick={() => void send(true)} loading={saving}>
              {t("common.delete")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}
