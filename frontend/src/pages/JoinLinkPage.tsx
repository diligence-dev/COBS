import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Alert, Badge, Button, Center, Container, Divider, Loader, Paper, PasswordInput, Stack, Text, TextInput, Title,
} from "@mantine/core";
import { IconAlertCircle, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ApiError, apiFetch } from "../api/client";
import type { JoinLinkInfo } from "../api/types";
import { SignupQuestionFields, toSignupAnswers, type SignupAnswers } from "../components/SignupQuestionFields";
import { useAuth } from "../hooks/useAuth";
import { describeFailure } from "../utils/errors";

const STATUS_COLORS: Record<string, string> = {
  SETUP: "gray",
  VOTING: "blue",
  DRAFTING: "orange",
  FINISHED: "green",
};

interface TokenResponse {
  access_token: string;
}

type Loaded =
  | { state: "loading" }
  | { state: "ok"; info: JoinLinkInfo }
  /** The text to show instead of the page (invalid link, finished, load failure). */
  | { state: "error"; message: string };

/**
 * The page behind a tournament's join link (QR code), made for phones: guests
 * join with a name or find their name again, accounts join with a password
 * or, when logged in, with one tap.
 */
export function JoinLinkPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, setToken, logout, loading: authLoading } = useAuth();
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [guestName, setGuestName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [answers, setAnswers] = useState<SignupAnswers>({});
  const [accountOpen, setAccountOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoaded({ state: "loading" });
    apiFetch<JoinLinkInfo>(`/join-links/${token}`)
      .then((info) => { if (!cancelled) setLoaded({ state: "ok", info }); })
      .catch((err: unknown) => {
        if (cancelled) return;
        let message: string;
        if (err instanceof ApiError && err.status === 404) message = t("joinLink.invalid");
        else if (err instanceof ApiError && err.status === 410) message = t("joinLink.finished");
        else message = describeFailure(err, t("joinLink.loadFailed"), t);
        setLoaded({ state: "error", message });
      });
    return () => { cancelled = true; };
  }, [token, t]);

  if (loaded.state === "loading" || authLoading) {
    return <Center h="100vh" bg="var(--mantine-color-body)"><Loader /></Center>;
  }

  if (loaded.state === "error") {
    return (
      <Container size={420} py="xl">
        <Alert color="red" icon={<IconAlertCircle size={16} />}>{loaded.message}</Alert>
      </Container>
    );
  }

  const { info } = loaded;
  const base = `/join-links/${token}`;
  // A guest of another tournament is treated as logged out; joining here replaces their token.
  const ownGuest = user?.is_guest && user.guest_tournament_id === info.tournament_id ? user : null;
  const account = user && !user.is_guest ? user : null;
  const loggedOut = !ownGuest && !account;
  // A signed-in account only gets its one-tap button (and a way out).
  const accountFormShown = !account && (!info.is_casual || accountOpen);

  /** Runs one way of joining; a token from the server becomes the session. */
  const join = async (request: () => Promise<string | null>) => {
    setError("");
    setBusy(true);
    try {
      const newToken = await request();
      if (newToken) await setToken(newToken);
      navigate(`/tournament/${info.tournament_id}`);
    } catch (err) {
      setError(describeFailure(err, t("joinLink.failed"), t));
    } finally {
      setBusy(false);
    }
  };

  const post = async (path: string, body?: unknown) =>
    apiFetch<TokenResponse>(`${base}${path}`, {
      method: "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const joinAsGuest = (e: React.FormEvent) => {
    e.preventDefault();
    void join(async () =>
      (await post("/guests", { username: guestName, answers: toSignupAnswers(answers) })).access_token
    );
  };

  const joinWithAccount = (e: React.FormEvent) => {
    e.preventDefault();
    // Names are only needed for a new account; empty ones are left out.
    const body = {
      username, password,
      answers: toSignupAnswers(answers),
      ...(firstName.trim() ? { first_name: firstName } : {}),
      ...(lastName.trim() ? { last_name: lastName } : {}),
    };
    void join(async () => (await post("/account", body)).access_token);
  };

  return (
    <Container size={420} py="xl">
      <Stack>
        <Stack gap={4} align="center" ta="center">
          <Title order={2} style={{ overflowWrap: "anywhere" }}>{info.tournament_name}</Title>
          <Badge color={STATUS_COLORS[info.status]}>{info.status}</Badge>
          {info.is_casual && <Text size="sm" c="dimmed">{t("joinLink.casualHint")}</Text>}
        </Stack>

        {error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{error}</Alert>}

        {ownGuest && (
          <Button fullWidth size="md" loading={busy}
            onClick={() => navigate(`/tournament/${info.tournament_id}`)}>
            {t("joinLink.continueAs", { name: ownGuest.username })}
          </Button>
        )}

        {account && info.signup_questions.length > 0 && (
          <SignupQuestionFields questions={info.signup_questions} answers={answers} onChange={setAnswers} />
        )}
        {account && (
          <Button fullWidth size="md" loading={busy}
            onClick={() => void join(async () => {
              await post("/me", { answers: toSignupAnswers(answers) });
              return null;
            })}>
            {t("joinLink.joinAs", { name: account.username })}
          </Button>
        )}
        {account && (
          <Button variant="subtle" size="sm" onClick={logout} disabled={busy}>{t("joinLink.notYou")}</Button>
        )}

        {loggedOut && info.is_casual && (info.registration_open ? (
          <Paper withBorder p="md" radius="md">
            <form onSubmit={joinAsGuest}>
              <Stack>
                <TextInput label={t("joinLink.yourName")} size="md" required maxLength={50}
                  value={guestName} onChange={(e) => setGuestName(e.target.value)} />
                <SignupQuestionFields questions={info.signup_questions} answers={answers} onChange={setAnswers} />
                <Button type="submit" fullWidth size="md" loading={busy}>{t("joinLink.joinAsGuest")}</Button>
              </Stack>
            </form>
          </Paper>
        ) : (
          <Text>{t("joinLink.closed")}</Text>
        ))}

        {!account && info.is_casual && info.guests.length > 0 && (
          <Stack gap="xs">
            <Divider label={t("joinLink.alreadyIn")} labelPosition="center" />
            <Text size="sm" c="dimmed" ta="center">{t("joinLink.ownNameOnly")}</Text>
            {info.guests.map((guest) => (
              <Button key={guest.tournament_player_id} fullWidth size="md" variant="light" disabled={busy}
                onClick={() => void join(async () =>
                  (await post(`/guests/${guest.tournament_player_id}/session`)).access_token)}>
                {guest.username}
              </Button>
            ))}
          </Stack>
        )}

        {!account && info.is_casual && (
          <Button fullWidth size="md" variant="subtle" onClick={() => setAccountOpen((open) => !open)}
            rightSection={accountOpen ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
            aria-expanded={accountOpen}>
            {t("joinLink.haveAccount")}
          </Button>
        )}

        {accountFormShown && (
          <Paper withBorder p="md" radius="md">
            <form onSubmit={joinWithAccount}>
              <Stack>
                <TextInput label={t("join.username")} size="md" required maxLength={50}
                  value={username} onChange={(e) => setUsername(e.target.value)} />
                <PasswordInput label={t("join.password")} description={t("join.passwordDescription")} size="md"
                  required value={password} onChange={(e) => setPassword(e.target.value)} />
                <TextInput label={t("profile.firstName")} description={t("join.namesOnlyNew")} size="md"
                  autoComplete="given-name" maxLength={100}
                  value={firstName} onChange={(e) => setFirstName(e.target.value)} />
                <TextInput label={t("profile.lastName")} description={t("join.namesOnlyNew")} size="md"
                  autoComplete="family-name" maxLength={100}
                  value={lastName} onChange={(e) => setLastName(e.target.value)} />
                <SignupQuestionFields questions={info.signup_questions} answers={answers} onChange={setAnswers} />
                <Button type="submit" fullWidth size="md" loading={busy}>{t("joinLink.joinWithAccount")}</Button>
              </Stack>
            </form>
          </Paper>
        )}
      </Stack>
    </Container>
  );
}
