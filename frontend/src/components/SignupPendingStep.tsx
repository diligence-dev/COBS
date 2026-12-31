import { Alert, Button, Stack, Text, Title } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

/** The success screen of a staged signup: check your mail, or send it again. */
export function SignupPendingStep({
  email,
  onResend,
  onEdit,
  loading,
  error,
}: {
  email: string;
  expiresAt: string | null;
  onResend: () => void;
  /** Back to the form with everything typed, to correct the address. */
  onEdit?: () => void;
  loading: boolean;
  error: string;
}) {
  const { t } = useTranslation();

  return (
    <Stack>
      <Title order={2}>{t("join.pendingTitle")}</Title>
      <Text>{t("join.pendingSent", { email })}</Text>
      <Text size="sm" c="dimmed">{t("join.pendingSpam")}</Text>
      <Text size="sm">{t("join.pendingWrongMail", { email })}</Text>
      {onEdit && (
        <Button fullWidth variant="default" disabled={loading} onClick={onEdit}>{t("join.pendingEdit")}</Button>
      )}
      <Text size="sm">{t("join.pendingResendHint")}</Text>
      <Button fullWidth loading={loading} onClick={onResend}>{t("join.pendingResend")}</Button>
      {error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>}
    </Stack>
  );
}
