import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Container, Paper, Title, TextInput, PasswordInput, Button, Text, Stack, Center, Alert } from "@mantine/core";
import { IconCube, IconAlertCircle } from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import { apiFetch } from "../api/client";
import type {
  JoinByCodeResponse, JoinCheck, JoinQuestions, JoinTokenResponse, PendingSignupResponse, SignupAnswerInput,
} from "../api/types";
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
  const [capacity, setCapacity] = useState<number | null>(null);
  const { user, setToken } = useAuth();
  const signup = useSignupFlow(t("join.joinFailed"), user?.email ?? "");
  const navigate = useNavigate();

  /** The mail address, only when one was typed or is known from the account. */
  const mailBody = () => (signup.email ? { email: signup.email } : {});

  const joinAuthenticated = async (answers: SignupAnswerInput[]) => {
    const res = await apiFetch<JoinByCodeResponse | PendingSignupResponse>(
      "/tournaments/join-by-code",
      {
        method: "POST",
        body: JSON.stringify({ join_code: joinCode, answers, ...mailBody() }),
      }
    );
    if ("expires_at" in res) {
      signup.showPending(res);
      return;
    }
    if (res.completion_mail_sent) {
      signup.showJoined(signup.email, res.tournament_id);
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

  const joinAnonymous = async (answers: SignupAnswerInput[]) => {
    const res = await apiFetch<JoinTokenResponse | PendingSignupResponse>("/tournaments/join", {
      method: "POST",
      body: JSON.stringify({ ...accountBody(), answers, ...mailBody() }),
    });
    if ("expires_at" in res) {
      signup.showPending(res);
      return;
    }
    await setToken(res.access_token);
    if (res.completion_mail_sent) {
      signup.showJoined(signup.email, res.tournament_id);
      return;
    }
    navigate("/");
  };

  /** The form first loads the questions; only the questions step joins with answers. */
  const submit = async (join: (answers: SignupAnswerInput[]) => Promise<void>) => {
    if (signup.step === "questions") {
      if (signup.complete()) await signup.run(() => join(toSignupAnswers(signup.answers, signup.questions)));
      return;
    }
    await signup.run(async () => {
      const loaded = await apiFetch<JoinQuestions>(
        `/tournaments/join-questions?join_code=${encodeURIComponent(joinCode)}`
      );
      if (!loaded.questions.length && !loaded.email_required) {
        await join([]);
        return;
      }
      // A bad password or a closed registration belongs on the page it was
      // typed on, not on the questions page. The check writes nothing.
      const check = await apiFetch<JoinCheck>(user ? "/tournaments/join-by-code-check" : "/tournaments/join-check", {
        method: "POST",
        body: JSON.stringify(user ? { join_code: joinCode } : accountBody()),
      });
      // A player of the tournament already answered (or joined before there were questions).
      if (check.already_joined) {
        await join([]);
        return;
      }
      if (check.email) signup.setEmail(check.email);
      setCapacity(loaded.capacity);
      signup.begin(loaded.questions, loaded.email_required);
    });
  };

  const pendingMail = signup.pending ? {
    email: signup.pending.email,
    expiresAt: signup.pending.expires_at,
    onResend: () => void signup.run(
      () => (user ? joinAuthenticated : joinAnonymous)(toSignupAnswers(signup.answers, signup.questions))),
    onEdit: signup.editPending,
  } : signup.joined ? {
    email: signup.joined.email,
    expiresAt: null,
    onResend: () => void signup.resend(),
    onEdit: undefined,
  } : null;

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
          {pendingMail ? (
            <SignupPendingStep email={pendingMail.email} expiresAt={pendingMail.expiresAt}
              onResend={pendingMail.onResend}
              onEdit={pendingMail.onEdit}
              loading={signup.loading} error={signup.error} />
          ) : signup.step === "questions" ? (
            <SignupQuestionsStep questions={signup.questions} answers={signup.answers}
              missingIds={signup.missingIds} invalidIds={signup.invalidIds} error={signup.error} loading={signup.loading}
              submitLabel={t("join.joinButton")} emailRequired={signup.emailRequired}
              capacity={capacity}
              email={signup.email} emailInvalid={signup.emailInvalid} onEmailChange={signup.setEmail}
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
          {!user && !signup.pending && !signup.joined && (
            <Text size="sm" c="dimmed" ta="center" mt="md">
              {t("join.alreadyHaveAccount")} <Text component="a" href="/login" c="blue" inherit>{t("join.loginLink")}</Text>
            </Text>
          )}
        </Paper>
      </Container>
    </Center>
  );
}
