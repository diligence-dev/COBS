import { Alert, Button, Stack, Text, Title } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { formatDeadline, hoursUntil } from "../utils/deadline";

/** The success screen of a staged signup: check your mail, or send it again. */
export function SignupPendingStep({
  email,
  expiresAt,
  onResend,
  loading,
  error,
}: {
  email: string;
  expiresAt: string;
  onResend: () => void;
  loading: boolean;
  error: string;
}) {
  const { t } = useTranslation();

  return (
    <Stack>
      <Title order={2}>{t("join.pendingTitle")}</Title>
      <Text>
        {t("join.pendingSent", {
          email,
          hours: hoursUntil(expiresAt),
          when: formatDeadline(expiresAt),
        })}
      </Text>
      <Text size="sm" c="dimmed">{t("join.pendingSpam")}</Text>
      <Text size="sm">{t("join.pendingWrongMail", { email })}</Text>
      <Text size="sm">{t("join.pendingResendHint")}</Text>
      <Button fullWidth loading={loading} onClick={onResend}>{t("join.pendingResend")}</Button>
      {error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>}
    </Stack>
  );
}
