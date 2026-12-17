import { useState } from "react";
import { ActionIcon, Button, Card, Group, Stack, Text, TextInput, Title } from "@mantine/core";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { TournamentDetail } from "../../api/types";
import { describeFailure } from "../../utils/errors";
import { notifyError } from "../../utils/notify";

/** The questions every new player must answer; saving replaces the whole list. */
export function SignupQuestionsCard({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const [texts, setTexts] = useState(tournament.signup_questions.map((q) => q.text));
  const [saving, setSaving] = useState(false);

  const setText = (index: number, text: string) =>
    setTexts((current) => current.map((value, i) => (i === index ? text : value)));

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch(`/tournaments/${tournament.id}/signup-questions`, {
        method: "PUT",
        body: JSON.stringify({ questions: texts }),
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
        {texts.map((text, index) => (
          <Group key={index} gap="xs" wrap="nowrap">
            <TextInput
              style={{ flex: 1 }}
              label={t("adminTournament.signupQuestion", { number: index + 1 })}
              maxLength={200}
              value={text}
              onChange={(e) => setText(index, e.target.value)}
            />
            <ActionIcon color="red" variant="subtle" aria-label={t("common.delete")}
              onClick={() => setTexts(texts.filter((_, i) => i !== index))}>
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        ))}
        <Group gap="sm">
          <Button variant="light" leftSection={<IconPlus size={14} />}
            onClick={() => setTexts([...texts, ""])}>
            {t("adminTournament.addSignupQuestion")}
          </Button>
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
