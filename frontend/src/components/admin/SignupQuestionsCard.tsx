import { useState } from "react";
import {
  ActionIcon, Button, Card, Group, Select, SimpleGrid, Stack, Switch, Text, Textarea, TextInput, Title,
} from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { SignupQuestion, SignupQuestionKind, SignupQuestionOption, TournamentDetail } from "../../api/types";
import { describeFailure } from "../../utils/errors";
import { notifyError } from "../../utils/notify";

/** One question while editing; a save sends the whole list and gets new ids back. */
type QuestionDraft = Omit<SignupQuestion, "id">;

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

/** The questions every new player sees; saving replaces the whole list. */
export function SignupQuestionsCard({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const [questions, setQuestions] = useState<QuestionDraft[]>(
    tournament.signup_questions.map(({ id, ...draft }) => draft)
  );
  const [saving, setSaving] = useState(false);

  const update = (index: number, patch: Partial<QuestionDraft>) =>
    setQuestions((current) => current.map((q, i) => (i === index ? { ...q, ...patch } : q)));

  const updateOption = (index: number, optionIndex: number, patch: Partial<SignupQuestionOption>) =>
    setQuestions((current) => current.map((q, i) => (i === index
      ? { ...q, options: q.options.map((o, j) => (j === optionIndex ? { ...o, ...patch } : o)) }
      : q)));

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch(`/tournaments/${tournament.id}/signup-questions`, {
        method: "PUT",
        body: JSON.stringify({ questions }),
      });
      onRefetch();
    } catch (e) {
      notifyError(describeFailure(e, t("adminTournament.saveSignupQuestionsFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={4}>{t("adminTournament.signupQuestions")}</Title>
        <Text size="sm" c="dimmed">{t("adminTournament.signupQuestionsHint")}</Text>
        {questions.map((question, index) => (
          <Card key={index} withBorder padding="sm">
            <Stack gap="sm">
              <Group justify="space-between">
                <Group gap="md">
                  <Text fw={500}>{t("adminTournament.signupQuestion", { number: index + 1 })}</Text>
                  <Switch
                    size="sm"
                    label={t("adminTournament.signupQuestionRequired")}
                    checked={question.required}
                    onChange={(e) => update(index, { required: e.currentTarget.checked })}
                  />
                </Group>
                <ActionIcon color="red" variant="subtle" aria-label={t("common.delete")}
                  onClick={() => setQuestions(questions.filter((_, i) => i !== index))}>
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
              <Select
                label={t("adminTournament.signupQuestionKind")}
                data={KINDS.map((kind) => ({ value: kind, label: t(KIND_LABELS[kind]) }))}
                value={question.kind}
                onChange={(kind) => kind && update(index, { kind: kind as SignupQuestionKind })}
                allowDeselect={false}
                w={220}
              />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label={t("adminTournament.signupQuestionTextDe")}
                  maxLength={200}
                  value={question.text_de}
                  onChange={(e) => update(index, { text_de: e.currentTarget.value })}
                />
                <TextInput
                  label={t("adminTournament.signupQuestionTextEn")}
                  maxLength={200}
                  value={question.text_en}
                  onChange={(e) => update(index, { text_en: e.currentTarget.value })}
                />
                <Textarea
                  label={t("adminTournament.signupQuestionHelpDe")}
                  autosize
                  minRows={1}
                  value={question.help_de}
                  onChange={(e) => update(index, { help_de: e.currentTarget.value })}
                />
                <Textarea
                  label={t("adminTournament.signupQuestionHelpEn")}
                  autosize
                  minRows={1}
                  value={question.help_en}
                  onChange={(e) => update(index, { help_en: e.currentTarget.value })}
                />
              </SimpleGrid>
              {question.kind === "checkboxes" && (
                <Stack gap="xs">
                  <Text size="sm" fw={500}>{t("adminTournament.signupQuestionOptions")}</Text>
                  {question.options.map((option, optionIndex) => (
                    <Group key={optionIndex} gap="xs" wrap="nowrap" align="flex-end">
                      <TextInput
                        style={{ flex: 1 }}
                        label={t("adminTournament.signupQuestionOptionDe", { number: optionIndex + 1 })}
                        value={option.de}
                        onChange={(e) => updateOption(index, optionIndex, { de: e.currentTarget.value })}
                      />
                      <TextInput
                        style={{ flex: 1 }}
                        label={t("adminTournament.signupQuestionOptionEn", { number: optionIndex + 1 })}
                        value={option.en}
                        onChange={(e) => updateOption(index, optionIndex, { en: e.currentTarget.value })}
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
            </Stack>
          </Card>
        ))}
        <Group gap="sm">
          <Button variant="light" leftSection={<IconPlus size={14} />}
            onClick={() => setQuestions([...questions, newQuestion()])}>
            {t("adminTournament.addSignupQuestion")}
          </Button>
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
