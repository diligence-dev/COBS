import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Container, Paper, Stack, Title } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ApiError, apiFetch } from "../api/client";
import { useAuth } from "../hooks/useAuth";

interface ConfirmResponse {
  access_token: string;
  token_type: string;
  user_id: string;
  tournament_id: string;
}

/** The page behind a confirmation mail: confirms only when the button is clicked. */
export function ConfirmPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { setToken } = useAuth();
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const confirm = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ConfirmResponse>(`/signup-confirmations/${token}`, { method: "POST" });
      await setToken(res.access_token);
      navigate(`/tournament/${res.tournament_id}`);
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

  return (
    <Container size={420} py="xl">
      <Paper withBorder p="md" radius="md">
        <Stack>
          <Title order={2}>{t("join.confirmTitle")}</Title>
          {message && (
            <Alert color="red" icon={<IconAlertCircle size={16} />}>{message}</Alert>
          )}
          <Button fullWidth size="md" loading={loading} onClick={() => void confirm()}>
            {t("join.confirmButton")}
          </Button>
        </Stack>
      </Paper>
    </Container>
  );
}
