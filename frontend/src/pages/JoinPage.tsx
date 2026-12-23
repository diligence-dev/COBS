import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Container, Paper, Title, TextInput, PasswordInput, Button, Text, Stack, Center, Alert } from "@mantine/core";
import { IconCube, IconAlertCircle } from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import { apiFetch } from "../api/client";
import type { JoinQuestions, PendingSignupResponse } from "../api/types";
import { SignupPendingStep } from "../components/SignupPendingStep";
import { SignupQuestionsStep } from "../components/SignupQuestionsStep";
import { toSignupAnswers } from "../components/SignupQuestionFields";
import { useAuth } from "../hooks/useAuth";
import { useSignupFlow } from "../hooks/useSignupFlow";
import { TRANS_PLAIN_VALUES } from "../i18n/trans";

export function JoinPage() {
  const { t } = useTranslation();
  const [joinCode, setJoinCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const { user, setToken } = useAuth();
  const signup = useSignupFlow(t("join.joinFailed"), user?.email ?? "");
  const navigate = useNavigate();

  const joinAuthenticated = async () => {
    const res = await apiFetch<{ ok: boolean; tournament_id: string } | PendingSignupResponse>(
      "/tournaments/join-by-code",
      {
        method: "POST",
        body: JSON.stringify({
          join_code: joinCode, answers: toSignupAnswers(signup.answers), email: signup.email,
        }),
      }
    );
    if ("expires_at" in res) {
      signup.showPending(res);
      return;
    }
    navigate(`/tournament/${res.tournament_id}`);
  };

  /** The account fields as the server wants them; names only when filled. */
  const accountBody = () => ({
    join_code: joinCode, username, password,
    ...(firstName.trim() ? { first_name: firstName } : {}),
    ...(lastName.trim() ? { last_name: lastName } : {}),
  });

  const joinAnonymous = async () => {
    const res = await apiFetch<{ access_token: string } | PendingSignupResponse>("/tournaments/join", {
      method: "POST",
      body: JSON.stringify({
        ...accountBody(), answers: toSignupAnswers(signup.answers), email: signup.email,
      }),
    });
    if ("expires_at" in res) {
      signup.showPending(res);
      return;
    }
    await setToken(res.access_token);
    navigate("/");
  };

  /** The form first loads the questions; only the questions step joins. */
  const submit = async (join: () => Promise<void>) => {
    if (signup.step === "questions") {
      if (signup.complete()) await signup.run(join);
      return;
    }
    await signup.run(async () => {
      const loaded = await apiFetch<JoinQuestions>(
        `/tournaments/join-questions?join_code=${joinCode}`
      );
      if (!loaded.questions.length && !loaded.email_required) {
        await join();
        return;
      }
      // A bad password belongs on the page it was typed on, not on the
      // questions page. The check writes nothing.
      if (!user) {
        await apiFetch("/tournaments/join-check", {
          method: "POST",
          body: JSON.stringify(accountBody()),
        });
      }
      signup.begin(loaded.questions, loaded.email_required);
    });
  };

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submit(user ? joinAuthenticated : joinAnonymous);
  };

  return (
    <Center mih="100vh" py="xl" bg="var(--mantine-color-body)">
      <Container size={420} w="100%">
        <Stack align="center" mb="xl">
          <IconCube size={48} color="var(--mantine-color-blue-6)" />
          <Title order={1}>{t("join.title")}</Title>
          {user && (
            <Text size="sm" c="dimmed">
              <Trans i18nKey="join.loggedInAs" values={{ username: user.username }} components={{ strong: <strong /> }}
                {...TRANS_PLAIN_VALUES} />
            </Text>
          )}
        </Stack>
        <Paper withBorder shadow="md" p="xl" radius="md">
          {signup.pending ? (
            <SignupPendingStep email={signup.pending.email} expiresAt={signup.pending.expires_at}
              onResend={() => void signup.run(user ? joinAuthenticated : joinAnonymous)}
              loading={signup.loading} error={signup.error} />
          ) : signup.step === "questions" ? (
            <SignupQuestionsStep questions={signup.questions} answers={signup.answers}
              missingIds={signup.missingIds} error={signup.error} loading={signup.loading}
              submitLabel={t("join.joinButton")} emailRequired={signup.emailRequired}
              email={signup.email} onEmailChange={signup.setEmail}
              onAnswersChange={signup.changeAnswers}
              onBack={signup.back} onSubmit={() => void submit(user ? joinAuthenticated : joinAnonymous)} />
          ) : (
            <form onSubmit={onSubmit}>
              <Stack>
                <TextInput label={t("join.joinCode")} placeholder={t("join.joinCodePlaceholder")} required value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())} maxLength={8} />
                {!user && (
                  <>
                    <TextInput label={t("join.username")} required value={username} onChange={(e) => setUsername(e.target.value)}
                      maxLength={50} />
                    <PasswordInput label={t("join.password")} description={t("join.passwordDescription")}
                      required value={password} onChange={(e) => setPassword(e.target.value)} />
                    <TextInput label={t("profile.firstName")} description={t("join.namesOnlyNew")} autoComplete="given-name"
                      value={firstName} onChange={(e) => setFirstName(e.target.value)} maxLength={100} />
                    <TextInput label={t("profile.lastName")} description={t("join.namesOnlyNew")} autoComplete="family-name"
                      value={lastName} onChange={(e) => setLastName(e.target.value)} maxLength={100} />
                  </>
                )}
                <Button type="submit" fullWidth loading={signup.loading}>{t("join.joinButton")}</Button>
                {/* Below the button that was clicked, so it is in view. */}
                {signup.error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{signup.error}</Alert>}
              </Stack>
            </form>
          )}
          {!user && !signup.pending && (
            <Text size="sm" c="dimmed" ta="center" mt="md">
              {t("join.alreadyHaveAccount")} <Text component="a" href="/login" c="blue" inherit>{t("join.loginLink")}</Text>
            </Text>
          )}
        </Paper>
      </Container>
    </Center>
  );
}
