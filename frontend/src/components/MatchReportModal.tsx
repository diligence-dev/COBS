import { useRef, useState } from "react";
import { Modal, Stack, Text, Group, Button, Alert } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { describeFailure } from "../utils/errors";
import { ScorePicker, isValidScore, type Score } from "./ScorePicker";

/** A failed report whose message is meant for the player as it is. */
export class ReportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReportError";
  }
}

interface Props {
  opened: boolean;
  onClose: () => void;
  opponentName: string;
  /** Sends the report; rejects with the error if it did not go through. */
  onSubmit: (myWins: number, oppWins: number) => Promise<void>;
}

export function MatchReportModal({ opened, onClose, opponentName, onSubmit }: Props) {
  const { t } = useTranslation();
  // Left is the own side, right the opponent's.
  const [score, setScore] = useState<Score | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Guards against a second send before the disabled button re-renders.
  const busy = useRef(false);

  const reset = () => { setScore(null); setConfirming(false); setError(null); };

  // The page may close the dialog itself (e.g. the match shows up as
  // reported); whatever was entered or shown then belongs to the old match.
  const [wasOpened, setWasOpened] = useState(opened);
  if (opened !== wasOpened) {
    setWasOpened(opened);
    if (opened) reset();
  }

  const handleClose = () => {
    // A report in flight decides itself whether the dialog closes.
    if (busy.current) return;
    reset();
    onClose();
  };

  const submit = async () => {
    if (busy.current || score === null) return;
    busy.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit(score.left, score.right);
    } catch (err) {
      setError(err instanceof ReportError ? err.message : describeFailure(err, t("matchReport.failed"), t));
      return;
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
    handleClose();
  };

  const canSubmit = score !== null && isValidScore(score.left, score.right);

  return (
    <Modal opened={opened} onClose={handleClose} title={t("matchReport.title")} centered>
      {!confirming ? (
        <Stack>
          <Text size="sm" c="dimmed">vs. {opponentName}</Text>
          <ScorePicker
            leftLabel={t("matchReport.iWin")}
            rightLabel={t("scorePicker.wins", { player: opponentName })}
            leftCounterLabel={t("matchReport.myWins")}
            rightCounterLabel={t("matchReport.opponentWins")}
            value={score}
            onChange={setScore}
            onPick={() => setConfirming(true)}
          />
          <Button fullWidth onClick={() => setConfirming(true)} disabled={!canSubmit}>
            {t("matchReport.next")}
          </Button>
        </Stack>
      ) : (
        <Stack>
          <Text ta="center" fw={600} size="lg">{score?.left} - {score?.right}</Text>
          {score !== null && score.left === score.right && (
            <Text ta="center" size="sm">{t("matchReport.draw")}</Text>
          )}
          <Text ta="center" size="sm" c="dimmed">vs. {opponentName}</Text>
          <Text ta="center" size="sm" c="dimmed">{t("matchReport.areYouSure")}</Text>
          {error && (
            <Alert color="red" icon={<IconAlertCircle size={20} />}>{error}</Alert>
          )}
          <Group grow>
            <Button variant="light" disabled={submitting}
              onClick={() => { setError(null); setConfirming(false); }}>
              {t("matchReport.back")}
            </Button>
            <Button color="green" loading={submitting} disabled={!canSubmit} onClick={submit}>
              {t("matchReport.confirm")}
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}
