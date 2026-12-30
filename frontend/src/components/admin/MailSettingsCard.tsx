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
  const [host, setHost] = useState("");
  const [port, setPort] = useState<number | string>(465);
  const [password, setPassword] = useState("");
  const [requireEmail, setRequireEmail] = useState(tournament.require_email);
  const [expiryHours, setExpiryHours] = useState<number | string>(tournament.confirm_expiry_hours);
  const [capacity, setCapacity] = useState<number | string>(tournament.capacity ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!data) return;
    setPort(data.port ?? 465);
    setAddress(data.address ?? "");
    setHost(data.host ?? "");
    setPassword("");
  }, [data]);

  const trimmedAddress = address.trim();
  const trimmedHost = host.trim();
  const addressParts = trimmedAddress.split("@");
  const validAddress = addressParts.length === 2 && addressParts[0] !== "" && addressParts[1] !== "";
  const validHost = trimmedHost !== "" && !trimmedHost.includes("://")
    && !trimmedHost.includes("/") && !/\s/.test(trimmedHost);
  const emptyPort = typeof port === "string" && port.trim() === "";
  const numericPort = typeof port === "number" ? port : Number(port);
  const validPort = !emptyPort && Number.isInteger(numericPort)
    && numericPort >= 1 && numericPort <= 65535;
  const complete = data !== null && validAddress && validHost && validPort
    && (password !== "" || Boolean(data.password_set));

  // Nothing typed and nothing stored: there is no account to save.
  const accountEmpty = trimmedAddress === "" && trimmedHost === "" && password === ""
    && !data?.host;

  const saveSwitch = () => apiFetch(`/tournaments/${tournament.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      require_email: requireEmail,
      confirm_expiry_hours:
        typeof expiryHours === "number" ? expiryHours : tournament.confirm_expiry_hours,
      capacity: typeof capacity === "number" ? capacity : null,
    }),
  });

  const saveAccount = async () => {
    if (accountEmpty) return;
    await apiFetch<MailSettings>(`/tournaments/${tournament.id}/mail-settings`, {
      method: "PUT",
      body: JSON.stringify({
        address: trimmedAddress || null,
        host: trimmedHost || null,
        port: emptyPort ? null : validPort ? numericPort : port,
        ...(password ? { password } : {}),
      }),
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      // The server refuses the requirement without an account and refuses to
      // drop the account while the requirement is on: switching on saves the
      // account first, switching off saves the switch first.
      if (requireEmail) {
        await saveAccount();
        await saveSwitch();
      } else {
        await saveSwitch();
        await saveAccount();
      }
      setPassword("");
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
          placeholder="turnier@example.com"
          value={address}
          onChange={(e) => setAddress(e.currentTarget.value)}
          required
        />
        <TextInput
          label={t("adminTournament.mailHost")}
          placeholder="smtp.example.com"
          value={host}
          onChange={(e) => setHost(e.currentTarget.value)}
          required
        />
        <NumberInput
          label={t("adminTournament.mailPort")}
          description={t("adminTournament.mailPortHint")}
          value={port}
          onChange={setPort}
          min={1}
          max={65535}
          allowDecimal={false}
          required
        />
        <TextInput
          label={t("adminTournament.mailPassword")}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          description={data?.password_set ? t("adminTournament.mailPasswordSet") : undefined}
          required={data !== null && !data.password_set}
        />
        <Switch
          label={t("adminTournament.mailRequire")}
          checked={requireEmail}
          disabled={!complete && !requireEmail}
          onChange={(e) => setRequireEmail(e.currentTarget.checked)}
        />
        {data !== null && !complete && (
          <Text size="xs" c="dimmed">{t("adminTournament.mailRequireHint")}</Text>
        )}
        <Group align="flex-start" gap="sm" grow>
          <NumberInput
            label={t("adminTournament.mailExpiryHours")}
            value={expiryHours}
            onChange={setExpiryHours}
            min={1}
            max={720}
          />
          <NumberInput
            label={t("adminTournament.capacity")}
            description={t("adminTournament.capacityHint")}
            value={capacity}
            onChange={setCapacity}
            min={1}
            allowDecimal={false}
          />
        </Group>
        <Group gap="sm">
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
