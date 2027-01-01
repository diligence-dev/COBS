import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Alert, Badge, Button, Center, Container, Divider, Loader, Paper, PasswordInput, Stack, Text, TextInput, Title,
} from "@mantine/core";
import { IconAlertCircle, IconChevronDown, IconChevronUp } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { ApiError, apiFetch } from "../api/client";
import type {
  JoinCheck, JoinDone, JoinLinkInfo, JoinTokenResponse, PendingSignupResponse, SignupAnswerInput,
} from "../api/types";
import { SignupPendingStep } from "../components/SignupPendingStep";
import { SignupQuestionsStep } from "../components/SignupQuestionsStep";
import { toSignupAnswers } from "../components/SignupQuestionFields";
import { useAuth } from "../hooks/useAuth";
import { useSignupFlow } from "../hooks/useSignupFlow";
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

type JoinResponse =
  | TokenResponse
  | JoinTokenResponse
  | JoinDone
  | PendingSignupResponse;

/** The identity the player chose; the questions step then joins with it. */
type JoinKind = "guest" | "account" | "me";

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
  const signup = useSignupFlow(t("joinLink.failed"), user?.email ?? "");
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [guestName, setGuestName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [kind, setKind] = useState<JoinKind>("guest");
  const [accountOpen, setAccountOpen] = useState(false);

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

  /** Runs one way of joining; a token becomes the session, a staging answer shows
   * the pending screen, a sent completion mail the completed screen. */
  const join = async (request: () => Promise<JoinResponse>) => {
    const res = await request();
    if ("expires_at" in res) {
      signup.showPending(res);
      return;
    }
    if ("access_token" in res) await setToken(res.access_token);
    if ("completion_mail_sent" in res && res.completion_mail_sent) {
      signup.showJoined(signup.email, info.tournament_id);
      return;
    }
    navigate(`/tournament/${info.tournament_id}`);
  };

  const post = async <T,>(path: string, body?: unknown) =>
    apiFetch<T>(`${base}${path}`, {
      method: "POST",
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  /** The path of the chosen way of joining; its check is the same path plus `/check`. */
  const joinPath = (chosen: JoinKind) =>
    chosen === "guest" ? "/guests" : chosen === "me" ? "/me" : "/account";

  /** Who joins on the chosen way, without the answers; nothing for the signed-in account. */
  const identityBody = (chosen: JoinKind) => {
    if (chosen === "guest") return { username: guestName };
    if (chosen === "me") return {};
    // Names are only needed for a new account; empty ones are left out.
    return {
      username, password,
      ...(firstName.trim() ? { first_name: firstName } : {}),
      ...(lastName.trim() ? { last_name: lastName } : {}),
    };
  };

  /** Joins on the chosen way; the mail address goes along when there is one
   * (a guest never has one). */
  const joinWith = (chosen: JoinKind, answers: SignupAnswerInput[]) =>
    join(() => post<JoinResponse>(joinPath(chosen), {
      ...identityBody(chosen), answers,
      ...(chosen !== "guest" && signup.email ? { email: signup.email } : {}),
    }));

  /** Repeats the join request that produced the staging answer, with the form state intact. */
  const send = (chosen: JoinKind) => {
    void signup.run(() => joinWith(chosen, toSignupAnswers(signup.answers, signup.questions)));
  };

  /** The form first checks the join and shows the questions; only the questions
   * step joins with answers. A player of the tournament skips the questions. */
  const submit = (chosen: JoinKind) => {
    setKind(chosen);
    if (signup.step === "questions") {
      if (signup.complete()) send(chosen);
      return;
    }
    if (info.signup_questions.length === 0 && !info.email_required) {
      void signup.run(() => joinWith(chosen, []));
      return;
    }
    void signup.run(async () => {
      // A taken name or a wrong password belongs on the form it was typed on.
      // The check writes nothing.
      const check = await post<JoinCheck>(
        `${joinPath(chosen)}/check`, chosen === "me" ? undefined : identityBody(chosen)
      );
      if (check.already_joined) await joinWith(chosen, []);
      else {
        if (check.email) signup.setEmail(check.email);
        signup.begin(info.signup_questions, info.email_required);
      }
    });
  };

  const pendingMail = signup.pending ? {
    email: signup.pending.email,
    expiresAt: signup.pending.expires_at,
    onResend: () => send(kind),
    onEdit: signup.editPending,
  } : signup.joined ? {
    email: signup.joined.email,
    expiresAt: null,
    onResend: () => void signup.resend(),
    onEdit: undefined,
  } : null;

  return (
    <Container size={420} py="xl">
      <Stack>
        <Stack gap={4} align="center" ta="center">
          <Title order={2} style={{ overflowWrap: "anywhere" }}>{info.tournament_name}</Title>
          <Badge color={STATUS_COLORS[info.status]}>{info.status}</Badge>
          {info.is_casual && <Text size="sm" c="dimmed">{t("joinLink.casualHint")}</Text>}
        </Stack>

        {pendingMail ? (
          <Paper withBorder p="md" radius="md">
            <SignupPendingStep email={pendingMail.email} expiresAt={pendingMail.expiresAt}
              onResend={pendingMail.onResend} onEdit={pendingMail.onEdit}
              loading={signup.loading} error={signup.error} />
          </Paper>
        ) : signup.step === "questions" ? (
          <Paper withBorder p="md" radius="md">
            <SignupQuestionsStep questions={signup.questions} answers={signup.answers}
              missingIds={signup.missingIds} invalidIds={signup.invalidIds} error={signup.error} loading={signup.loading}
              submitLabel={t("join.joinButton")} emailRequired={signup.emailRequired}
              capacity={info.capacity}
              email={signup.email} emailInvalid={signup.emailInvalid} onEmailChange={signup.setEmail}
              onAnswersChange={signup.changeAnswers}
              onBack={signup.back} onSubmit={() => submit(kind)} />
          </Paper>
        ) : (
          <>
            {signup.error && <Alert color="red" icon={<IconAlertCircle size={16} />}>{signup.error}</Alert>}

            {ownGuest && (
              <Button fullWidth size="md" loading={signup.loading}
                onClick={() => navigate(`/tournament/${info.tournament_id}`)}>
                {t("joinLink.continueAs", { name: ownGuest.username })}
              </Button>
            )}

            {account && (
              <Button fullWidth size="md" loading={signup.loading} onClick={() => submit("me")}>
                {t("joinLink.joinAs", { name: account.username })}
              </Button>
            )}
            {account && (
              <Button variant="subtle" size="sm" onClick={logout} disabled={signup.loading}>{t("joinLink.notYou")}</Button>
            )}

            {loggedOut && info.is_casual && (info.registration_open ? (
              !info.email_required && (
                <Paper withBorder p="md" radius="md">
                  <form onSubmit={(e) => { e.preventDefault(); submit("guest"); }}>
                    <Stack>
                      <TextInput label={t("joinLink.yourName")} size="md" required maxLength={50}
                        value={guestName} onChange={(e) => setGuestName(e.target.value)} />
                      <Button type="submit" fullWidth size="md" loading={signup.loading}>{t("joinLink.joinAsGuest")}</Button>
                    </Stack>
                  </form>
                </Paper>
              )
            ) : (
              <Text>{t("joinLink.closed")}</Text>
            ))}

            {!account && info.is_casual && info.guests.length > 0 && (
              <Stack gap="xs">
                <Divider label={t("joinLink.alreadyIn")} labelPosition="center" />
                <Text size="sm" c="dimmed" ta="center">{t("joinLink.ownNameOnly")}</Text>
                {info.guests.map((guest) => (
                  <Button key={guest.tournament_player_id} fullWidth size="md" variant="light" disabled={signup.loading}
                    onClick={() => void signup.run(() => join(() =>
                      post<TokenResponse>(`/guests/${guest.tournament_player_id}/session`)))}>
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
                <form onSubmit={(e) => { e.preventDefault(); submit("account"); }}>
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
                    <Button type="submit" fullWidth size="md" loading={signup.loading}>{t("joinLink.joinWithAccount")}</Button>
                  </Stack>
                </form>
              </Paper>
            )}
          </>
        )}
      </Stack>
    </Container>
  );
}
