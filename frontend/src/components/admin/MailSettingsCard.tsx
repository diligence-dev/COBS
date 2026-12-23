import {
  Alert, Button, Card, Group, NumberInput, Stack, Switch, Text, TextInput, Title,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { MailSettings, TournamentDetail } from "../../api/types";
import { useApi } from "../../hooks/useApi";
import { describeFailure } from "../../utils/errors";
import { notifyError, notifySuccess } from "../../utils/notify";

/** The event's SMTP account and the mail confirmation switch. */
export function MailSettingsCard({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const { data, error, refetch } = useApi<MailSettings>(
    `/tournaments/${tournament.id}/mail-settings`
  );
  const [address, setAddress] = useState("");
  const [port, setPort] = useState<number | string>(465);
  const [password, setPassword] = useState("");
  const [requireEmail, setRequireEmail] = useState(tournament.require_email);
  const [expiryHours, setExpiryHours] = useState<number | string>(tournament.confirm_expiry_hours);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setPort(data.port ?? 465);
    setAddress(data.address ?? "");
    setPassword("");
  }, [data]);

  const hasAddress = address.trim() !== "";

  const save = async () => {
    setSaving(true);
    try {
      await apiFetch<MailSettings>(`/tournaments/${tournament.id}/mail-settings`, {
        method: "PUT",
        body: JSON.stringify({
          port: typeof port === "number" ? port : null,
          address: address.trim() || null,
          ...(password ? { password } : {}),
        }),
      });
      setPassword("");
      await apiFetch(`/tournaments/${tournament.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          require_email: requireEmail,
          confirm_expiry_hours:
            typeof expiryHours === "number" ? expiryHours : tournament.confirm_expiry_hours,
        }),
      });
      await refetch();
      onRefetch();
      notifySuccess(t("adminTournament.mailSaved"));
    } catch (e) {
      notifyError(describeFailure(e, t("adminTournament.mailSaveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={4}>{t("adminTournament.mailTitle")}</Title>
        {error && <Alert color="red">{error}</Alert>}
        <TextInput
          label={t("adminTournament.mailAddress")}
          value={address}
          onChange={(e) => setAddress(e.currentTarget.value)}
        />
        <NumberInput
          label={t("adminTournament.mailPort")}
          value={port}
          onChange={setPort}
          min={1}
          max={65535}
        />
        <TextInput
          label={t("adminTournament.mailPassword")}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          description={data?.password_set ? t("adminTournament.mailPasswordSet") : undefined}
        />
        <Switch
          label={t("adminTournament.mailRequire")}
          checked={requireEmail}
          onChange={(e) => setRequireEmail(e.currentTarget.checked)}
          disabled={!hasAddress}
        />
        {!hasAddress && (
          <Text size="xs" c="dimmed">{t("adminTournament.mailRequireHint")}</Text>
        )}
        <NumberInput
          label={t("adminTournament.mailExpiryHours")}
          value={expiryHours}
          onChange={setExpiryHours}
          min={1}
          max={720}
        />
        <Group gap="sm">
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
