import {
  Button, Card, Group, NumberInput, Stack, Switch, Text, Textarea, TextInput, Title,
} from "@mantine/core";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { SignupSettings, SignupSettingsUpdate, TournamentDetail } from "../../api/types";
import { describeFailure } from "../../utils/errors";
import { notifyError, notifySuccess } from "../../utils/notify";

/** The event's signup flow switch, mail account, limits and completion template. */
export function SignupFlowCard({
  tournament,
  settings,
  onRefetch,
}: {
  tournament: TournamentDetail;
  settings: SignupSettings | null;
  onRefetch: () => void;
}) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState(tournament.signup_flow_enabled);
  const [address, setAddress] = useState("");
  const [host, setHost] = useState("");
  const [port, setPort] = useState<number | string>(465);
  const [password, setPassword] = useState("");
  const [expiryHours, setExpiryHours] = useState<number | string>(tournament.confirm_expiry_hours);
  const [lastChanceHours, setLastChanceHours] = useState<number | string>("");
  const [capacity, setCapacity] = useState<number | string>("");
  const [deadlineHours, setDeadlineHours] = useState<number | string>("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setAddress(settings.mail_address ?? "");
    setHost(settings.mail_host ?? "");
    setPort(settings.mail_port ?? 465);
    setPassword("");
    setExpiryHours(settings.confirm_expiry_hours);
    setLastChanceHours(settings.last_chance_hours);
    setCapacity(settings.capacity ?? "");
    setDeadlineHours(settings.payment_deadline_hours ?? "");
    setSubject(settings.subject);
    setBody(settings.body);
  }, [settings]);

  const trimmedAddress = address.trim();
  const trimmedHost = host.trim();
  const emptyPort = typeof port === "string" && port.trim() === "";
  const numericPort = typeof port === "number" ? port : Number(port);
  const validPort = !emptyPort && Number.isInteger(numericPort)
    && numericPort >= 1 && numericPort <= 65535;

  const save = async () => {
    setSaving(true);
    try {
      const payload: SignupSettingsUpdate = enabled
        ? {
            enabled: true,
            mail_address: trimmedAddress || null,
            mail_host: trimmedHost || null,
            mail_port: emptyPort ? null : validPort ? numericPort : Number(port),
            ...(password ? { password } : {}),
            confirm_expiry_hours: typeof expiryHours === "number" ? expiryHours : null,
            last_chance_hours: typeof lastChanceHours === "number" ? lastChanceHours : null,
            capacity: typeof capacity === "number" ? capacity : null,
            payment_deadline_hours: typeof deadlineHours === "number" ? deadlineHours : null,
            subject,
            body,
          }
        : { enabled: false };
      await apiFetch<SignupSettings>(`/tournaments/${tournament.id}/signup-settings`, {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setPassword("");
      notifySuccess(t("adminTournament.signupFlowSaved"));
      onRefetch();
    } catch (e) {
      notifyError(describeFailure(e, t("adminTournament.signupFlowSaveFailed"), t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={4}>{t("adminTournament.signupFlowTitle")}</Title>
        <Switch
          label={t("adminTournament.signupFlowEnabled")}
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
        {enabled && (
          <>
            <TextInput
              label={t("adminTournament.mailAddress")}
              placeholder="club@example.com"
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
              description={settings?.password_set ? t("adminTournament.mailPasswordSet") : undefined}
              required={settings !== null && !settings.password_set}
            />
            <NumberInput
              label={t("adminTournament.mailExpiryHours")}
              value={expiryHours}
              onChange={setExpiryHours}
              min={1}
              max={720}
            />
            <NumberInput
              label={t("adminTournament.lastChanceHours")}
              value={lastChanceHours}
              onChange={setLastChanceHours}
              min={1}
              allowDecimal={false}
            />
            <NumberInput
              label={t("adminTournament.capacity")}
              description={t("adminTournament.capacityHint")}
              value={capacity}
              onChange={setCapacity}
              min={1}
              allowDecimal={false}
            />
            <NumberInput
              label={t("adminTournament.paymentDeadlineHours")}
              value={deadlineHours}
              onChange={setDeadlineHours}
              min={1}
              allowDecimal={false}
              required
            />
            <TextInput
              label={t("adminTournament.completionSubject")}
              value={subject}
              onChange={(e) => setSubject(e.currentTarget.value)}
              maxLength={200}
              required
            />
            <Textarea
              label={t("adminTournament.completionBody")}
              value={body}
              onChange={(e) => setBody(e.currentTarget.value)}
              maxLength={10000}
              autosize
              minRows={6}
              required
            />
            <Text size="xs" c="dimmed">{t("adminTournament.completionHint")}</Text>
          </>
        )}
        <Group gap="sm">
          <Button loading={saving} onClick={save}>{t("common.save")}</Button>
        </Group>
      </Stack>
    </Card>
  );
}
