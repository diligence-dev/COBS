import {
  Alert, Button, Card, Group, NumberInput, Stack, Switch, Text, Textarea, Title,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { PaymentSettings, TournamentDetail } from "../../api/types";
import { useApi } from "../../hooks/useApi";
import { describeFailure } from "../../utils/errors";
import { notifyError, notifySuccess } from "../../utils/notify";

/** The event's payment switch, deadline and payment texts. */
export function PaymentSettingsCard({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const { data, error, refetch } = useApi<PaymentSettings>(
    `/tournaments/${tournament.id}/payment-settings`
  );
  const [enabled, setEnabled] = useState(tournament.payment_enabled);
  const [deadlineDays, setDeadlineDays] = useState<number | string>("");
  const [infoDe, setInfoDe] = useState("");
  const [infoEn, setInfoEn] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setDeadlineDays(data.deadline_days ?? "");
    setInfoDe(data.info_de ?? "");
    setInfoEn(data.info_en ?? "");
  }, [data]);

  const deadline = typeof deadlineDays === "number" && Number.isInteger(deadlineDays) && deadlineDays >= 1
    ? deadlineDays
    : null;
  const complete = data !== null && deadline !== null
    && infoDe.trim() !== "" && infoEn.trim() !== "";

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch<PaymentSettings>(`/tournaments/${tournament.id}/payment-settings`, {
        method: "PUT",
        body: JSON.stringify({
          enabled,
          deadline_days: deadline,
          info_de: infoDe.trim() === "" ? null : infoDe,
          info_en: infoEn.trim() === "" ? null : infoEn,
        }),
      });
      await refetch();
      onRefetch();
      notifySuccess(t("adminTournament.paymentSaved"));
    } catch (e) {
      notifyError(describeFailure(e, t("adminTournament.paymentSaveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={4}>{t("adminTournament.paymentTitle")}</Title>
        {error && <Alert color="red">{error}</Alert>}
        <Switch
          label={t("adminTournament.paymentEnabled")}
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
        {data !== null && !complete && (
          <Text size="xs" c="dimmed">{t("adminTournament.paymentEnabledHint")}</Text>
        )}
        <NumberInput
          label={t("adminTournament.paymentDeadlineDays")}
          value={deadlineDays}
          onChange={setDeadlineDays}
          min={1}
          allowDecimal={false}
        />
        <Textarea
          label={t("adminTournament.paymentInfoDe")}
          autosize
          minRows={3}
          value={infoDe}
          onChange={(e) => setInfoDe(e.currentTarget.value)}
        />
        <Textarea
          label={t("adminTournament.paymentInfoEn")}
          autosize
          minRows={3}
          value={infoEn}
          onChange={(e) => setInfoEn(e.currentTarget.value)}
        />
        <Group gap="sm">
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
