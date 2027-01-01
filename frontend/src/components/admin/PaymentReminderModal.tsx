import { Button, Group, Modal, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { PaymentReminderResult } from "../../api/types";
import { useIsMobile } from "../../hooks/useIsMobile";

interface Props {
  opened: boolean;
  count: number;
  hours: number;
  loading: boolean;
  result: PaymentReminderResult | null;
  onConfirm: () => void;
  onClose: () => void;
}

/** Asks before re-sending the payment mail and shows the send result. */
export function PaymentReminderModal({
  opened, count, hours, loading, result, onConfirm, onClose,
}: Props) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  // While the mails are on their way the dialog stays, so its outcome is seen.
  const close = () => {
    if (!loading) onClose();
  };

  return (
    <Modal
      opened={opened}
      onClose={close}
      title={t("adminTournament.paymentReminderTitle")}
      fullScreen={isMobile}
      centered
    >
      <Stack gap="md">
        {result === null ? (
          <>
            <Text>{t("adminTournament.paymentReminderText", { count, hours })}</Text>
            <Group justify="flex-end" gap="sm">
              <Button variant="default" disabled={loading} onClick={close}>
                {t("common.cancel")}
              </Button>
              <Button loading={loading} onClick={onConfirm}>
                {t("adminTournament.paymentReminderSend")}
              </Button>
            </Group>
          </>
        ) : (
          <>
            <Text>{t("adminTournament.paymentReminderSent", { count: result.sent })}</Text>
            {result.failed.length > 0 && (
              <>
                <Text fw={500}>{t("adminTournament.paymentReminderFailed")}</Text>
                {result.failed.map((failure) => (
                  <Text key={`${failure.username}-${failure.email}`}>
                    {failure.email || failure.username}
                  </Text>
                ))}
              </>
            )}
            <Group justify="flex-end" gap="sm">
              <Button onClick={close}>{t("adminTournament.paymentReminderClose")}</Button>
            </Group>
          </>
        )}
      </Stack>
    </Modal>
  );
}
