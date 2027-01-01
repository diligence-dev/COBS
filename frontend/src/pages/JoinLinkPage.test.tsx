import { MantineProvider } from "@mantine/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { ApiError, apiFetch } from "../api/client";
import type { JoinLinkInfo, SignupQuestion } from "../api/types";
import type { AuthUser } from "../hooks/useAuth";
import de from "../i18n/de.json";
import i18n from "../i18n";
import { makeAuthUser } from "../test/authUser";
import { JoinLinkPage } from "./JoinLinkPage";

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
const mockFetch = vi.mocked(apiFetch);

let authUser: AuthUser | null = null;
const setToken = vi.fn();
const logout = vi.fn();
// Logging out clears the user and re-renders, like the real provider.
vi.mock("../hooks/useAuth", async () => {
  const { useReducer } = await import("react");
  return {
    useAuth: () => {
      const [, rerender] = useReducer((n: number) => n + 1, 0);
      return {
        user: authUser, setToken, loading: false,
        logout: () => { logout(); authUser = null; rerender(); },
      };
    },
  };
});

const casualInfo: JoinLinkInfo = {
  tournament_id: "t1",
  tournament_name: "Cube Night",
  status: "SETUP",
  is_casual: true,
  registration_open: true,
  guests: [{ tournament_player_id: "tp1", username: "Anna" }],
  signup_questions: [],
  email_required: false,
  capacity: null,
};
let info: JoinLinkInfo | Error;
/** Answers for POSTs by path; anything else fails the test. */
let posts: Record<string, unknown | Error>;

const signupQuestion: SignupQuestion = {
  id: "q1",
  kind: "text",
  text_de: "Womit spielst du?",
  text_en: "What do you play?",
  help_de: "",
  help_en: "",
  required: true,
  options: [],
  system_key: null,
};

function TournamentStub() {
  const { id } = useParams();
  return <p>Turnier {id}</p>;
}

function renderPage() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MantineProvider>
        <MemoryRouter initialEntries={["/join/tok1"]}>
          <Routes>
            <Route path="/join/:token" element={<JoinLinkPage />} />
            <Route path="/tournament/:id" element={<TournamentStub />} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </I18nextProvider>
  );
}

function postBody(path: string) {
  const call = mockFetch.mock.calls.find(([p]) => p === path);
  expect(call?.[1]?.method).toBe("POST");
  return call?.[1]?.body ? JSON.parse(call[1].body as string) : undefined;
}

beforeEach(() => {
  authUser = null;
  info = casualInfo;
  posts = {};
  setToken.mockReset();
  setToken.mockResolvedValue(undefined);
  logout.mockReset();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, options?: RequestInit) => {
    const answer = options?.method === "POST" ? posts[path] : path === "/join-links/tok1" ? info : undefined;
    if (answer === undefined) throw new Error(`unexpected request ${options?.method ?? "GET"} ${path}`);
    if (answer instanceof Error) throw answer;
    return answer as never;
  });
});

describe("JoinLinkPage", () => {
  it("shows the tournament with its casual hint", async () => {
    renderPage();
    expect(await screen.findByText("Cube Night")).toBeInTheDocument();
    expect(screen.getByText("Casual · ohne Fotos")).toBeInTheDocument();
    expect(screen.getByText("SETUP")).toBeInTheDocument();
  });

  it("joins as a guest and opens the tournament", async () => {
    posts["/join-links/tok1/guests"] = { access_token: "guest-tok", user_id: "g1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "Anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/guests")).toEqual({ username: "Anna", answers: [] });
    expect(setToken).toHaveBeenCalledWith("guest-tok");
  });

  it("lets a guest pick their name again", async () => {
    posts["/join-links/tok1/guests/tp1/session"] = { access_token: "again", user_id: "g1" };
    renderPage();

    expect(await screen.findByText("Ich bin schon dabei")).toBeInTheDocument();
    expect(screen.getByText("Tippe nur auf deinen eigenen Namen.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Anna" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    postBody("/join-links/tok1/guests/tp1/session");
    expect(setToken).toHaveBeenCalledWith("again");
  });

  it("hides the guest option when the event requires a mail address", async () => {
    info = { ...casualInfo, email_required: true };
    renderPage();

    expect(await screen.findByText("Cube Night")).toBeInTheDocument();
    expect(screen.queryByLabelText("Dein Name", { exact: false })).toBeNull();
    expect(screen.queryByRole("button", { name: "Als Gast mitspielen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ich habe einen Account" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Ich habe einen Account" }));
    expect(screen.getByRole("button", { name: "Mit Account beitreten" })).toBeInTheDocument();
  });

  it("hides the name field when registration is closed", async () => {
    info = { ...casualInfo, registration_open: false };
    renderPage();

    expect(await screen.findByText(
      "Die Anmeldung ist geschlossen. Du kannst nur deinen Namen wiederfinden."
    )).toBeInTheDocument();
    expect(screen.queryByLabelText("Dein Name", { exact: false })).toBeNull();
    expect(screen.queryByRole("button", { name: "Als Gast mitspielen" })).toBeNull();
    expect(screen.getByRole("button", { name: "Anna" })).toBeInTheDocument();
  });

  it("shows the invalid link text on 404", async () => {
    info = new ApiError(404, "Link ungültig");
    renderPage();
    expect(await screen.findByText(
      "Dieser Link ist ungültig. Frag den Turnierleiter nach dem aktuellen Link."
    )).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Als Gast mitspielen" })).toBeNull();
  });

  it("shows the finished text on 410", async () => {
    info = new ApiError(410, "Turnier ist beendet");
    renderPage();
    expect(await screen.findByText("Das Turnier ist beendet.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Als Gast mitspielen" })).toBeNull();
  });

  it("names the failed load when the server cannot be reached", async () => {
    info = new TypeError("Failed to fetch");
    renderPage();
    expect(await screen.findByText(`${de.joinLink.loadFailed}: ${de.errors.noConnection}`)).toBeInTheDocument();
  });

  it("joins a logged-in account with one tap", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    posts["/join-links/tok1/me"] = { tournament_id: "t1" };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/me")).toEqual({ answers: [] });
    expect(setToken).not.toHaveBeenCalled();
    // An account does not get the guest name field.
    expect(screen.queryByLabelText("Dein Name", { exact: false })).toBeNull();
  });

  it("shows a signed-in account only its own button until it logs out", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    renderPage();

    expect(await screen.findByRole("button", { name: "Als Chris beitreten" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Anna" })).toBeNull();
    expect(screen.queryByText("Ich bin schon dabei")).toBeNull();
    expect(screen.queryByRole("button", { name: "Ich habe einen Account" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mit Account beitreten" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Nicht du? Abmelden" }));

    expect(logout).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Als Chris beitreten" })).toBeNull();
    expect(screen.getByLabelText("Dein Name", { exact: false })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anna" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ich habe einen Account" })).toBeInTheDocument();
  });

  it("non-casual link shows a signed-in account only its own button", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    info = { ...casualInfo, is_casual: false, guests: [] };
    renderPage();

    expect(await screen.findByRole("button", { name: "Als Chris beitreten" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mit Account beitreten" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Nicht du? Abmelden" }));
    expect(screen.getByRole("button", { name: "Mit Account beitreten" })).toBeVisible();
  });

  it("offers 'Weiter als' to a guest of this tournament", async () => {
    authUser = makeAuthUser({ id: "g1", username: "Anna", is_guest: true, guest_tournament_id: "t1" });
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Weiter als Anna" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(mockFetch.mock.calls.filter(([, o]) => o?.method === "POST")).toEqual([]);
    expect(setToken).not.toHaveBeenCalled();
  });

  it("treats a guest of another tournament as logged out", async () => {
    authUser = makeAuthUser({ id: "g2", username: "Bert", is_guest: true, guest_tournament_id: "t9" });
    renderPage();

    expect(await screen.findByLabelText("Dein Name", { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bert/ })).toBeNull();
  });

  it("shows the server's collision text", async () => {
    posts["/join-links/tok1/guests"] = new ApiError(409, "Name ist in diesem Turnier schon vergeben");
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(de.errors.server.nameTakenInTournament);
    expect(setToken).not.toHaveBeenCalled();
  });

  it("joins with an account from the folded section", async () => {
    posts["/join-links/tok1/account"] = { access_token: "acc-tok", user_id: "u1" };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Ich habe einen Account" }));
    await userEvent.type(screen.getByLabelText(de.join.username, { exact: false }), " Chris ");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account")).toEqual({
      username: " Chris ", password: "geheim123", answers: [],
    });
    expect(setToken).toHaveBeenCalledWith("acc-tok");
  });

  it("sends the names with an account join only when filled", async () => {
    posts["/join-links/tok1/account"] = { access_token: "acc-tok", user_id: "u1" };
    info = { ...casualInfo, is_casual: false, guests: [] };
    renderPage();

    const first = await screen.findByLabelText(de.profile.firstName, { exact: false });
    const last = screen.getByLabelText(de.profile.lastName, { exact: false });
    expect(first).toHaveAttribute("maxlength", "100");
    expect(last).toHaveAttribute("maxlength", "100");
    expect(screen.getAllByText(de.join.namesOnlyNew).length).toBeGreaterThan(0);

    await userEvent.type(screen.getByLabelText(de.join.username, { exact: false }), "Neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.type(first, "Erika");
    await userEvent.type(last, "Muster");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account")).toEqual({
      username: "Neu", password: "geheim123", answers: [],
      first_name: "Erika", last_name: "Muster",
    });
  });

  it("non-casual link shows only the account form", async () => {
    info = { ...casualInfo, is_casual: false, guests: [] };
    renderPage();

    expect(await screen.findByRole("button", { name: "Mit Account beitreten" })).toBeVisible();
    expect(screen.getByLabelText(de.join.username, { exact: false })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Als Gast mitspielen" })).toBeNull();
    expect(screen.queryByLabelText("Dein Name", { exact: false })).toBeNull();
    expect(screen.queryByText("Casual · ohne Fotos")).toBeNull();
    expect(screen.queryByText("Ich bin schon dabei")).toBeNull();
  });

  it("uses full-width buttons", async () => {
    renderPage();
    const button = await screen.findByRole("button", { name: "Als Gast mitspielen" });
    expect(button).toHaveAttribute("data-block");
  });

  it("asks the signup questions in a second step and sends the guest answers", async () => {
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/guests/check"] = { already_joined: false };
    posts["/join-links/tok1/guests"] = { access_token: "guest-tok", user_id: "g1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "Anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));

    // The first submit only shows the questions; nobody joined yet.
    await screen.findByLabelText("Womit spielst du?", { exact: false });
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/guests")).toBe(false);

    await userEvent.type(screen.getByLabelText("Womit spielst du?", { exact: false }), "Burn");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/guests")).toEqual({
      username: "Anna", answers: [{ question_id: "q1", text: "Burn" }],
    });
    expect(setToken).toHaveBeenCalledWith("guest-tok");
  });

  it("asks the signup questions in a second step and sends the account answers", async () => {
    info = { ...casualInfo, is_casual: false, guests: [], signup_questions: [signupQuestion] };
    posts["/join-links/tok1/account/check"] = { already_joined: false };
    posts["/join-links/tok1/account"] = { access_token: "acc-tok", user_id: "u1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    await screen.findByLabelText("Womit spielst du?", { exact: false });
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/account")).toBe(false);

    await userEvent.type(screen.getByLabelText("Womit spielst du?", { exact: false }), "Burn");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account")).toEqual({
      username: "Neu", password: "geheim123", answers: [{ question_id: "q1", text: "Burn" }],
    });
  });

  it("renders the locked email and amount questions for an account join", async () => {
    const lockedEmail = {
      id: "le", kind: "email" as const, required: true,
      text_de: "Turniermail", text_en: "Event mail",
      help_de: "Kontakt", help_en: "Contact", options: [], system_key: "email" as const,
    };
    const lockedAmount = {
      id: "la", kind: "text" as const, required: true,
      text_de: "Beitrag", text_en: "Contribution",
      help_de: "", help_en: "", options: [], system_key: "amount" as const,
    };
    info = {
      ...casualInfo, is_casual: false, guests: [], email_required: true,
      signup_questions: [lockedEmail, lockedAmount], capacity: 5,
    };
    posts["/join-links/tok1/account/check"] = { already_joined: false };
    posts["/join-links/tok1/account"] = { access_token: "acc-tok", user_id: "u1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    expect(await screen.findByText(de.join.capacityNote.replace("{{capacity}}", "5"))).toBeInTheDocument();
    const email = await screen.findByLabelText("Turniermail", { exact: false });
    await userEvent.type(email, "anna@example.com");
    await userEvent.type(screen.getByRole("textbox", { name: "Beitrag" }), "10 €");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account")).toEqual({
      username: "Neu", password: "geheim123",
      answers: [{ question_id: "la", text: "10 €" }], email: "anna@example.com",
    });
  });

  it("shows the staging screen on a 202 and resends the account join", async () => {
    info = { ...casualInfo, is_casual: false, guests: [], email_required: true };
    const pending = { email: "anna@example.com", expires_at: "2026-12-29T17:04:00Z" };
    posts["/join-links/tok1/account/check"] = { already_joined: false };
    posts["/join-links/tok1/account"] = pending;
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    expect(email).toHaveValue("");
    await userEvent.type(email, "anna@example.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setToken).not.toHaveBeenCalled();

    const bodies = () => mockFetch.mock.calls
      .filter(([path]) => path === "/join-links/tok1/account")
      .map(([, options]) => JSON.parse(String(options?.body)));
    expect(bodies()).toEqual([{
      username: "Neu", password: "geheim123", answers: [], email: "anna@example.com",
    }]);

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(bodies()).toHaveLength(2));
    expect(bodies()[1]).toEqual(bodies()[0]);
    expect(setToken).not.toHaveBeenCalled();
  });

  it("asks the signup questions in a second step to a signed-in account", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/me/check"] = { already_joined: false };
    posts["/join-links/tok1/me"] = { tournament_id: "t1" };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    await screen.findByLabelText("Womit spielst du?", { exact: false });
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/me")).toBe(false);

    await userEvent.type(screen.getByLabelText("Womit spielst du?", { exact: false }), "Burn");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/me")).toEqual({
      answers: [{ question_id: "q1", text: "Burn" }],
    });
  });

  it("names an unanswered question and does not join", async () => {
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/guests/check"] = { already_joined: false };
    posts["/join-links/tok1/guests"] = { access_token: "guest-tok" };
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "Anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));
    await userEvent.click(await screen.findByRole("button", { name: de.join.joinButton }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      de.join.answersMissing.replace("{{questions}}", signupQuestion.text_de)
    );
    expect(screen.getByText(de.join.answerRequired)).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/guests")).toBe(false);
  });

  it("goes back from the questions to the identity form with the typed values", async () => {
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/guests/check"] = { already_joined: false };
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "Anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));
    await screen.findByLabelText("Womit spielst du?", { exact: false });

    await userEvent.click(screen.getByRole("button", { name: de.common.back }));

    expect(screen.getByLabelText("Dein Name", { exact: false })).toHaveValue("Anna");
    expect(screen.queryByLabelText("Womit spielst du?", { exact: false })).toBeNull();
  });
  it("guest name taken shows on the name form, not after the questions", async () => {
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/guests/check"] = new ApiError(409, "Name ist in diesem Turnier schon vergeben");
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "anna");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(de.errors.server.nameTakenInTournament);
    expect(postBody("/join-links/tok1/guests/check")).toEqual({ username: "anna" });
    expect(screen.getByLabelText("Dein Name", { exact: false })).toHaveValue("anna");
    expect(screen.queryByLabelText("Womit spielst du?", { exact: false })).toBeNull();
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/guests")).toBe(false);
    expect(setToken).not.toHaveBeenCalled();
  });

  it("one-tap join of a player who is already in skips the questions", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/me/check"] = { already_joined: true };
    posts["/join-links/tok1/me"] = { tournament_id: "t1" };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/me/check")).toBeUndefined();
    expect(postBody("/join-links/tok1/me")).toEqual({ answers: [] });
    expect(setToken).not.toHaveBeenCalled();
  });

  it("shows a failed direct join after the check on the form", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/me/check"] = { already_joined: true };
    posts["/join-links/tok1/me"] = new ApiError(400, "Anmeldung ist geschlossen");
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(de.errors.server.registrationClosed);
    expect(screen.getByRole("button", { name: "Als Chris beitreten" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Womit spielst du?", { exact: false })).toBeNull();
  });

  it("account join checks first and then shows the questions", async () => {
    info = { ...casualInfo, is_casual: false, guests: [], signup_questions: [signupQuestion] };
    posts["/join-links/tok1/account/check"] = { already_joined: false };
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.type(screen.getByLabelText(de.profile.firstName, { exact: false }), "Erika");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    expect(await screen.findByLabelText("Womit spielst du?", { exact: false })).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account/check")).toEqual({
      username: "Neu", password: "geheim123", first_name: "Erika",
    });
    expect(mockFetch.mock.calls.some(([path]) => path === "/join-links/tok1/account")).toBe(false);
  });

  it("account join of a player who is already in skips the questions", async () => {
    info = { ...casualInfo, is_casual: false, guests: [], signup_questions: [signupQuestion] };
    posts["/join-links/tok1/account/check"] = { already_joined: true };
    posts["/join-links/tok1/account"] = { access_token: "acc-tok", user_id: "u1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Chris");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(postBody("/join-links/tok1/account")).toEqual({ username: "Chris", password: "geheim123", answers: [] });
    expect(setToken).toHaveBeenCalledWith("acc-tok");
  });

  it("without questions no check is sent", async () => {
    posts["/join-links/tok1/guests"] = { access_token: "guest-tok", user_id: "g1" };
    renderPage();

    await userEvent.type(await screen.findByLabelText("Dein Name", { exact: false }), "Bert");
    await userEvent.click(screen.getByRole("button", { name: "Als Gast mitspielen" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(mockFetch.mock.calls.filter(([, o]) => o?.method === "POST").map(([path]) => path))
      .toEqual(["/join-links/tok1/guests"]);
  });

  it("lets a guest pick their name again without a check, even with questions", async () => {
    info = { ...casualInfo, signup_questions: [signupQuestion] };
    posts["/join-links/tok1/guests/tp1/session"] = { access_token: "again", user_id: "g1" };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Anna" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
    expect(mockFetch.mock.calls.filter(([, o]) => o?.method === "POST").map(([path]) => path))
      .toEqual(["/join-links/tok1/guests/tp1/session"]);
  });

  it("shows the mail-sent screen after a one-tap join with a completion mail and resends", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris", email: "chris@example.com" });
    posts["/join-links/tok1/me"] = { tournament_id: "t1", completion_mail_sent: true };
    posts["/tournaments/t1/players/me/resend-completion"] = {};
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    expect(await screen.findByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "chris@example.com"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.join.pendingEdit })).toBeNull();
    expect(screen.queryByText("Turnier t1")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(mockFetch.mock.calls.some(
      ([path, options]) => path === "/tournaments/t1/players/me/resend-completion" && options?.method === "POST"
    )).toBe(true));
  });

  it("prefills a returning account's mail and shows the mail-sent screen after the join", async () => {
    const lockedEmail = {
      id: "le", kind: "email" as const, required: true,
      text_de: "Turniermail", text_en: "Event mail",
      help_de: "Kontakt", help_en: "Contact", options: [], system_key: "email" as const,
    };
    info = {
      ...casualInfo, is_casual: false, guests: [], email_required: true,
      signup_questions: [lockedEmail],
    };
    posts["/join-links/tok1/account/check"] = { already_joined: false, email: "clara@example.com" };
    posts["/join-links/tok1/account"] = {
      access_token: "acc-tok", user_id: "u1", tournament_id: "t1", completion_mail_sent: true,
    };
    posts["/tournaments/t1/players/me/resend-completion"] = {};
    renderPage();

    await userEvent.type(await screen.findByLabelText(de.join.username, { exact: false }), "Clara");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: "Mit Account beitreten" }));

    const email = await screen.findByLabelText("Turniermail", { exact: false });
    expect(email).toHaveValue("clara@example.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "clara@example.com"))).toBeInTheDocument();
    expect(setToken).toHaveBeenCalledWith("acc-tok");
    expect(screen.queryByText("Turnier t1")).toBeNull();
    expect(screen.queryByRole("button", { name: de.join.pendingEdit })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(mockFetch.mock.calls.some(
      ([path, options]) => path === "/tournaments/t1/players/me/resend-completion" && options?.method === "POST"
    )).toBe(true));
  });

  it("navigates after a one-tap join without a completion mail", async () => {
    authUser = makeAuthUser({ id: "u1", username: "Chris" });
    posts["/join-links/tok1/me"] = { tournament_id: "t1", completion_mail_sent: false };
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Als Chris beitreten" }));

    expect(await screen.findByText("Turnier t1")).toBeInTheDocument();
  });
});
