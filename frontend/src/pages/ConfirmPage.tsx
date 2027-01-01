import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Container, Paper, Stack, Text, Title } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ApiError, apiFetch } from "../api/client";
import type { ConfirmResponse } from "../api/types";
import { useAuth } from "../hooks/useAuth";
import { describeFailure } from "../utils/errors";
import { notifySuccess } from "../utils/notify";

/** The page behind a confirmation mail: confirms only when the button is clicked. */
export function ConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setToken } = useAuth();
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [completed, setCompleted] = useState<{ email: string; tournamentId: string } | null>(null);

  const confirm = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ConfirmResponse>(`/signup-confirmations/${token}`, { method: "POST" });
      await setToken(res.access_token);
      if (res.completion_mail_sent && res.email) {
        setCompleted({ email: res.email, tournamentId: res.tournament_id });
        setLoading(false);
        return;
      }
      navigate(`/tournament/${res.tournament_id}`);
      notifySuccess(t("join.confirmSuccessTitle"));
    } catch (err: unknown) {
      if (err instanceof ApiError && (err.status === 404 || err.status === 410)) {
        setMessage(t("join.confirmInvalid"));
      } else if (err instanceof ApiError && err.status === 400) {
        setMessage(t("join.confirmClosed"));
      } else if (err instanceof ApiError && err.status === 409) {
        setMessage(t("join.confirmNameTaken"));
      } else {
        setMessage(t("errors.unknown"));
      }
      setLoading(false);
    }
  };

  const resend = async () => {
    if (!completed) return;
    setError("");
    setLoading(true);
    try {
      await apiFetch(`/tournaments/${completed.tournamentId}/players/me/resend-completion`, { method: "POST" });
    } catch (err: unknown) {
      setError(describeFailure(err, t("join.mailResendFailed"), t));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Container size={420} py="xl">
      <Paper withBorder p="md" radius="md">
        {completed ? (
          <Stack>
            <Title order={2}>{t("join.confirmSuccessTitle")}</Title>
            <Text>{t("join.pendingSent", { email: completed.email })}</Text>
            <Text size="sm" c="dimmed">{t("join.pendingSpam")}</Text>
            <Text size="sm">{t("join.pendingResendHint")}</Text>
            <Button fullWidth loading={loading} onClick={() => void resend()}>
              {t("join.pendingResend")}
            </Button>
            <Button fullWidth variant="default" disabled={loading}
              onClick={() => navigate(`/tournament/${completed.tournamentId}`)}>
              {t("join.confirmGoToTournament")}
            </Button>
            {error && (
              <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>
            )}
          </Stack>
        ) : (
          <Stack>
            <Title order={2}>{t("join.confirmTitle")}</Title>
            {message && (
              <Alert color="red" icon={<IconAlertCircle size={16} />}>{message}</Alert>
            )}
            <Button fullWidth size="md" loading={loading} onClick={() => void confirm()}>
              {t("join.confirmButton")}
            </Button>
          </Stack>
        )}
      </Paper>
    </Container>
  );
}
