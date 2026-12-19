import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Container, Paper, Title, TextInput, PasswordInput, Button, Text, Stack, Center, Alert, Group } from "@mantine/core";
import { IconCube, IconAlertCircle } from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import { apiFetch } from "../api/client";
import type { SignupQuestion } from "../api/types";
import { SignupQuestionFields, toSignupAnswers, type SignupAnswers } from "../components/SignupQuestionFields";
import { useAuth } from "../hooks/useAuth";
import { TRANS_PLAIN_VALUES } from "../i18n/trans";
import { describeFailure } from "../utils/errors";
import { localizedQuestion, missingRequired } from "../utils/signupQuestions";

export function JoinPage() {
  const { t, i18n } = useTranslation();
  const [joinCode, setJoinCode] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [answers, setAnswers] = useState<SignupAnswers>({});
  const [questions, setQuestions] = useState<SignupQuestion[]>([]);
  // The questions the last submit found unanswered, marked under their field.
  const [missingIds, setMissingIds] = useState<string[]>([]);
  // The second step asks the tournament's questions before the player is added.
  const [step, setStep] = useState<"form" | "questions">("form");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { user, setToken } = useAuth();
  const navigate = useNavigate();

  const joinAuthenticated = async () => {
    const res = await apiFetch<{ ok: boolean; tournament_id: string }>("/tournaments/join-by-code", {
      method: "POST",
      body: JSON.stringify({ join_code: joinCode, answers: toSignupAnswers(answers) }),
    });
    navigate(`/tournament/${res.tournament_id}`);
  };

  /** The account fields as the server wants them; names only when filled. */
  const accountBody = () => ({
    join_code: joinCode, username, password,
    ...(firstName.trim() ? { first_name: firstName } : {}),
    ...(lastName.trim() ? { last_name: lastName } : {}),
  });

  const joinAnonymous = async () => {
    const res = await apiFetch<{ access_token: string }>("/tournaments/join", {
      method: "POST",
      body: JSON.stringify({ ...accountBody(), answers: toSignupAnswers(answers) }),
    });
    await setToken(res.access_token);
    navigate("/");
  };

  /** The form first loads the questions; only the question step joins. */
  const submit = async (join: () => Promise<void>) => {
    setError("");
    if (step === "questions") {
      const missing = missingRequired(questions, answers);
      if (missing.length > 0) {
        setMissingIds(missing.map((question) => question.id));
        const names = missing.map((question) => localizedQuestion(question, i18n.language).text);
        setError(t("join.answersMissing", { questions: names.join(", ") }));
        return;
      }
    }
    setLoading(true);
    try {
      if (step === "form") {
        const loaded = await apiFetch<SignupQuestion[]>(
          `/tournaments/join-questions?join_code=${joinCode}`
        );
        if (loaded.length > 0) {
          // A bad password belongs on the page it was typed on, not on the
          // questions page. The check writes nothing.
          if (!user) {
            await apiFetch("/tournaments/join-check", {
              method: "POST",
              body: JSON.stringify(accountBody()),
            });
          }
          setQuestions(loaded);
          setAnswers({});
          setMissingIds([]);
          setStep("questions");
          return;
        }
      }
      await join();
    } catch (err) {
      setError(describeFailure(err, t("join.joinFailed"), t));
    } finally {
      setLoading(false);
    }
  };

  /** Editing an answer clears the marks of the failed attempt. */
  const changeAnswers = (next: SignupAnswers) => {
    setAnswers(next);
    setMissingIds([]);
    setError("");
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
          <form onSubmit={onSubmit}>
            <Stack>
              {step === "questions" ? (
                <>
                  <Stack gap={4}>
                    <Text fw={500}>{t("join.questionsTitle")}</Text>
                    <Text size="sm" c="dimmed">{t("join.questionsHint")}</Text>
                  </Stack>
                  <SignupQuestionFields questions={questions} answers={answers} onChange={changeAnswers}
                    errors={Object.fromEntries(missingIds.map((id) => [id, t("join.answerRequired")]))} />
                  <Group grow>
                    <Button type="button" variant="default" disabled={loading}
                      onClick={() => { setError(""); setMissingIds([]); setStep("form"); }}>
                      {t("common.back")}
                    </Button>
                    <Button type="submit" loading={loading}>{t("join.joinButton")}</Button>
                  </Group>
                </>
              ) : (
                <>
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
                  <Button type="submit" fullWidth loading={loading}>{t("join.joinButton")}</Button>
                </>
              )}
              {/* Below the button that was clicked, so it is in view. */}
              {error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>}
            </Stack>
          </form>
          {!user && (
            <Text size="sm" c="dimmed" ta="center" mt="md">
              {t("join.alreadyHaveAccount")} <Text component="a" href="/login" c="blue" inherit>{t("join.loginLink")}</Text>
            </Text>
          )}
        </Paper>
      </Container>
    </Center>
  );
}
