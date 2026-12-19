import { Alert, Button, ScrollArea, Stack, Table } from "@mantine/core";
import { IconDownload } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useApi } from "../../hooks/useApi";
import { csvBlob } from "../../utils/csv";
import { downloadBlob } from "../../utils/download";
import { pick } from "../../utils/signupQuestions";
import type { PlayerSignupAnswers, TournamentDetail } from "../../api/types";

/** The signup answers as a matrix: players as rows, questions as columns. */
export function SignupAnswersTable({ tournament }: { tournament: TournamentDetail }) {
  const { t, i18n } = useTranslation();
  const { data, error } = useApi<PlayerSignupAnswers[]>(
    `/tournaments/${tournament.id}/signup-answers`
  );
  const questions = tournament.signup_questions;
  const headers = questions.map((question) =>
    pick(question.text_de, question.text_en, i18n.language)
  );
  const answersByPlayer = new Map(
    (data ?? []).map((entry) => [
      entry.tournament_player_id,
      new Map(entry.answers.map((answer) => [answer.question_id, answer.text])),
    ])
  );
  const rows = tournament.players.map((player) => [
    player.username,
    ...questions.map((question) => answersByPlayer.get(player.id)?.get(question.id) ?? ""),
  ]);
  const exportCsv = () =>
    downloadBlob(csvBlob(["username", ...headers], rows), "signup-answers.csv");

  return (
    <Stack gap="md">
      {error && <Alert color="red">{error}</Alert>}
      <Button
        variant="light"
        leftSection={<IconDownload size={14} />}
        disabled={data === null}
        onClick={exportCsv}
      >
        {t("adminTournament.exportCsv")}
      </Button>
      <ScrollArea>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("common.players")}</Table.Th>
              {questions.map((question, index) => (
                <Table.Th key={question.id}>{headers[index]}</Table.Th>
              ))}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {tournament.players.map((player) => (
              <Table.Tr key={player.id} opacity={player.dropped ? 0.5 : 1}>
                <Table.Td fw={500}>{player.username}</Table.Td>
                {questions.map((question) => (
                  <Table.Td key={question.id}>
                    {answersByPlayer.get(player.id)?.get(question.id) ?? ""}
                  </Table.Td>
                ))}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}
