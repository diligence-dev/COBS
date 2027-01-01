import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../api/client";
import de from "../i18n/de.json";
import type { AuthUser } from "../hooks/useAuth";
import { makeAuthUser } from "../test/authUser";
import { renderWithProviders } from "../test/render";
import { JoinPage } from "./JoinPage";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});

let authUser: AuthUser | null = null;
const setToken = vi.fn();
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ user: authUser, setToken }),
}));

const mockFetch = vi.mocked(apiFetch);
const htmlName = "<img src=x onerror=alert(1)>";
const consentQuestion = {
  id: "q1",
  kind: "checkboxes" as const,
  text_de: "Datenverarbeitung",
  text_en: "Data processing",
  help_de: "",
  help_en: "",
  required: true,
  options: [{ de: "Ich stimme zu", en: "I consent" }],
  system_key: null,
};

beforeEach(() => {
  authUser = null;
  mockFetch.mockReset();
  setToken.mockReset();
  mockNavigate.mockReset();
});

async function fillAnonymousForm(username: string, password: string, names?: { first: string; last: string }) {
  await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
  await userEvent.type(screen.getByLabelText(de.join.username, { exact: false }), username);
  await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), password);
  if (names) {
    await userEvent.type(screen.getByLabelText(de.profile.firstName, { exact: false }), names.first);
    await userEvent.type(screen.getByLabelText(de.profile.lastName, { exact: false }), names.last);
  }
  await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));
}

describe("JoinPage", () => {
  it("renders a username containing HTML as text", () => {
    authUser = makeAuthUser({ username: htmlName });
    renderWithProviders(<JoinPage />);

    expect(document.querySelector('img[src="x"]')).toBeNull();
    const name = screen.getByText(htmlName);
    // The translation's <strong> still makes the name bold.
    expect(name.tagName).toBe("STRONG");
    expect(name.parentElement).toHaveTextContent(`Angemeldet als ${htmlName}`);
  });

  it("sends the username exactly as typed", async () => {
    mockFetch.mockResolvedValueOnce({ questions: [], email_required: false, capacity: null });
    mockFetch.mockResolvedValueOnce({ access_token: "tok" });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm(" Max ", "geheim");

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/join", expect.anything()));
    const body = JSON.parse(mockFetch.mock.calls[1][1]!.body as string);
    expect(body).toEqual({ join_code: "ABCD1234", username: " Max ", password: "geheim", answers: [] });
    expect(setToken).toHaveBeenCalledWith("tok");
  });

  it("asks the signup questions in a second step and sends the answers", async () => {
    mockFetch.mockImplementation(async (path: string) =>
      path.startsWith("/tournaments/join-questions")
        ? { questions: [{
          id: "q1",
          kind: "text",
          text_de: "Womit spielst du?",
          text_en: "What do you play?",
          help_de: "",
          help_en: "",
          required: true,
          options: [],
          system_key: null,
        }], email_required: false, capacity: null }
        : path === "/tournaments/join-check" ? { already_joined: false } : { access_token: "tok" }
    );
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.type(screen.getByLabelText(de.join.username, { exact: false }), "neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    // Nothing is fetched while typing: the questions only come with the submit.
    expect(mockFetch).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    // The first submit only loads the questions; the player is not added yet.
    const question = await screen.findByLabelText("Womit spielst du?", { exact: false });
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);

    await userEvent.type(question, "Burn");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    const body = JSON.parse(call![1]!.body as string);
    expect(body.answers).toEqual([{ question_id: "q1", text: "Burn" }]);
  });

  it("shows the capacity note on the questions step", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) {
        return { questions: [], email_required: true, capacity: 16 };
      }
      if (path === "/tournaments/join-check") return { already_joined: false };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");

    expect(await screen.findByText(de.join.capacityNote.replace("{{capacity}}", "16"))).toBeInTheDocument();
  });

  it("checks the password before it shows the signup questions", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) {
        return { questions: [{
          id: "q1",
          kind: "text",
          text_de: "Womit spielst du?",
          text_en: "What do you play?",
          help_de: "",
          help_en: "",
          required: true,
          options: [],
          system_key: null,
        }], email_required: false, capacity: null };
      }
      if (path === "/tournaments/join-check") throw new ApiError(422, "password: mindestens 8 Zeichen");
      return { access_token: "tok" };
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Neu", "kurz");

    // The error belongs to the form page the password was typed on.
    expect(await screen.findByText("Passwort: mindestens 8 Zeichen")).toBeInTheDocument();
    expect(screen.queryByLabelText("Womit spielst du?", { exact: false })).toBeNull();
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);
  });

  it("goes back to the form without losing the typed values", async () => {
    mockFetch.mockImplementation(async (path: string) =>
      path.startsWith("/tournaments/join-questions")
        ? { questions: [{
          id: "q1",
          kind: "text",
          text_de: "Womit spielst du?",
          text_en: "What do you play?",
          help_de: "",
          help_en: "",
          required: true,
          options: [],
          system_key: null,
        }], email_required: false, capacity: null }
        : path === "/tournaments/join-check" ? { already_joined: false } : { access_token: "tok" }
    );
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    await screen.findByLabelText("Womit spielst du?", { exact: false });

    await userEvent.click(screen.getByRole("button", { name: de.common.back }));

    expect(screen.getByLabelText(de.join.joinCode, { exact: false })).toHaveValue("ABCD1234");
    expect(screen.getByLabelText(de.join.username, { exact: false })).toHaveValue("neu");
    expect(screen.queryByLabelText("Womit spielst du?", { exact: false })).toBeNull();
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);
  });

  it("names the unanswered question below the join button and marks its field", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") return { access_token: "tok" };
      return undefined;
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    const consent = await screen.findByRole("checkbox", { name: "Ich stimme zu" });
    const joinButton = screen.getByRole("button", { name: de.join.joinButton });
    await userEvent.click(joinButton);

    // The message is right below the button that was clicked, not above the fields.
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(de.join.answersMissing.replace("{{questions}}", consentQuestion.text_de));
    expect(joinButton.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(de.join.answerRequired)).toBeInTheDocument();
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);

    await userEvent.click(consent);
    await userEvent.click(joinButton);

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the server message with the form's field label when the input is rejected", async () => {
    mockFetch.mockResolvedValueOnce({ questions: [], email_required: false, capacity: null });
    mockFetch.mockRejectedValueOnce(new ApiError(422, "password: mindestens 8 Zeichen"));
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Neu", "kurz");

    expect(await screen.findByText("Passwort: mindestens 8 Zeichen")).toBeInTheDocument();
    expect(setToken).not.toHaveBeenCalled();
  });

  it("says below the password that only new accounts need 8 characters", () => {
    renderWithProviders(<JoinPage />);
    const hint = screen.getByText(de.join.passwordDescription);
    expect(hint).toHaveTextContent("mindestens 8 Zeichen");
    expect(hint).toHaveTextContent("bisheriges Passwort");
    // It is the password field's description.
    const field = screen.getByLabelText(de.join.password, { exact: false });
    expect(field.getAttribute("aria-describedby")).toContain(hint.id);
  });

  it("limits the username but not the password length", () => {
    // Existing accounts may have shorter passwords and must still be able to join.
    renderWithProviders(<JoinPage />);
    expect(screen.getByLabelText(de.join.username, { exact: false })).toHaveAttribute("maxlength", "50");
    expect(screen.getByLabelText(de.join.password, { exact: false })).not.toHaveAttribute("minlength");
  });

  it("sends names only when filled", async () => {
    mockFetch.mockImplementation(async (path: string) =>
      path.startsWith("/tournaments/join-questions") ? { questions: [], email_required: false, capacity: null } : { access_token: "tok" }
    );
    const { unmount } = renderWithProviders(<JoinPage />);
    await fillAnonymousForm("Max", "geheim123");
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(mockFetch.mock.calls[1][1]!.body as string))
      .toEqual({ join_code: "ABCD1234", username: "Max", password: "geheim123", answers: [] });
    unmount();

    renderWithProviders(<JoinPage />);
    await fillAnonymousForm("Neu", "geheim123", { first: "Erika", last: "Muster" });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(4));
    expect(JSON.parse(mockFetch.mock.calls[3][1]!.body as string)).toEqual({
      join_code: "ABCD1234", username: "Neu", password: "geheim123", answers: [],
      first_name: "Erika", last_name: "Muster",
    });
  });

  it("leaves out names of only spaces", async () => {
    mockFetch.mockResolvedValueOnce({ questions: [], email_required: false, capacity: null });
    mockFetch.mockResolvedValueOnce({ access_token: "tok" });
    renderWithProviders(<JoinPage />);
    await fillAnonymousForm("Max", "geheim123", { first: "   ", last: " " });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(JSON.parse(mockFetch.mock.calls[1][1]!.body as string))
      .toEqual({ join_code: "ABCD1234", username: "Max", password: "geheim123", answers: [] });
  });

  it("says the names are only needed for a new account", () => {
    renderWithProviders(<JoinPage />);
    const first = screen.getByLabelText(de.profile.firstName, { exact: false });
    const last = screen.getByLabelText(de.profile.lastName, { exact: false });
    for (const field of [first, last]) {
      expect(field).toHaveAttribute("maxlength", "100");
      expect(field).not.toBeRequired();
    }
    expect(screen.getAllByText(de.join.namesOnlyNew).length).toBeGreaterThan(0);
  });

  it("explains a missing name for a new account", async () => {
    mockFetch.mockResolvedValueOnce({ questions: [], email_required: false, capacity: null });
    mockFetch.mockRejectedValueOnce(new ApiError(422, "first_name: Field required; last_name: Field required"));
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Neu", "geheim123");

    expect(await screen.findByText("Vorname: fehlt; Nachname: fehlt")).toBeInTheDocument();
    expect(setToken).not.toHaveBeenCalled();
  });
  it("logged-in player who already joined skips the questions", async () => {
    authUser = makeAuthUser({ username: "Chris" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-by-code-check") return { already_joined: true };
      if (path === "/tournaments/join-by-code") return { ok: true, tournament_id: "t7" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/tournament/t7"));
    const check = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join-by-code-check");
    expect(check![1]!.method).toBe("POST");
    expect(JSON.parse(check![1]!.body as string)).toEqual({ join_code: "ABCD1234" });
    const join = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join-by-code");
    expect(JSON.parse(join![1]!.body as string)).toEqual({ join_code: "ABCD1234", answers: [] });
    expect(screen.queryByRole("checkbox", { name: "Ich stimme zu" })).toBeNull();
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join-check")).toBe(false);
  });

  it("encodes the join code in the questions URL", async () => {
    authUser = makeAuthUser({ username: "Chris" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: false, capacity: null };
      if (path === "/tournaments/join-by-code") return { ok: true, tournament_id: "t7" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "AB&C#1");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/tournament/t7"));
    expect(mockFetch.mock.calls[0][0]).toContain("join_code=AB%26C%231");
  });

  it("logged-in user sees a closed registration before any question", async () => {
    authUser = makeAuthUser({ username: "Chris" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-by-code-check") throw new ApiError(400, "Anmeldung ist geschlossen");
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.errors.server.registrationClosed)).toBeInTheDocument();
    // Still the form step: the code field is there, the question never was.
    expect(screen.getByLabelText(de.join.joinCode, { exact: false })).toHaveValue("ABCD1234");
    expect(screen.queryByRole("checkbox", { name: "Ich stimme zu" })).toBeNull();
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join-by-code")).toBe(false);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("new account goes on to the questions after the check", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Neu", "geheim123");

    expect(await screen.findByRole("checkbox", { name: "Ich stimme zu" })).toBeInTheDocument();
    const check = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join-check");
    expect(JSON.parse(check![1]!.body as string))
      .toEqual({ join_code: "ABCD1234", username: "Neu", password: "geheim123" });
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);
    expect(setToken).not.toHaveBeenCalled();
  });

  it("existing account that already joined skips the questions", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: true };
      if (path === "/tournaments/join") return { access_token: "tok" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Chris", "geheim123");

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/"));
    expect(setToken).toHaveBeenCalledWith("tok");
    const join = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    expect(JSON.parse(join![1]!.body as string))
      .toEqual({ join_code: "ABCD1234", username: "Chris", password: "geheim123", answers: [] });
    expect(screen.queryByRole("checkbox", { name: "Ich stimme zu" })).toBeNull();
  });

  it("shows a failed direct join after the check on the form", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [consentQuestion], email_required: false, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: true };
      if (path === "/tournaments/join") throw new ApiError(400, "Anmeldung ist geschlossen");
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Chris", "geheim123");

    expect(await screen.findByText(de.errors.server.registrationClosed)).toBeInTheDocument();
    expect(screen.getByLabelText(de.join.username, { exact: false })).toHaveValue("Chris");
    expect(screen.queryByRole("checkbox", { name: "Ich stimme zu" })).toBeNull();
    expect(setToken).not.toHaveBeenCalled();
  });

  it("without questions no check is sent", async () => {
    authUser = makeAuthUser({ username: "Chris" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: false, capacity: null };
      if (path === "/tournaments/join-by-code") return { ok: true, tournament_id: "t7" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/tournament/t7"));
    expect(mockFetch.mock.calls.map(([path]) => path))
      .toEqual(["/tournaments/join-questions?join_code=ABCD1234", "/tournaments/join-by-code"]);
  });

  it("pre-fills a logged-in account's mail address and joins without questions", async () => {
    authUser = makeAuthUser({ email: "anna@example.com" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-by-code-check") return { already_joined: false };
      if (path === "/tournaments/join-by-code") return { ok: true, tournament_id: "t1" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    expect(email).toHaveValue("anna@example.com");
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join-by-code")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(mockFetch.mock.calls.some(
      ([path]) => path === "/tournaments/join-by-code"
    )).toBe(true));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join-by-code");
    expect(call?.[1]?.body).toBeDefined();
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({ join_code: "ABCD1234", email: "anna@example.com", answers: [] });
    expect(setToken).not.toHaveBeenCalled();
  });

  it("uses the locked email and amount questions from the event", async () => {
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
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) {
        return { questions: [lockedEmail, lockedAmount], email_required: true, capacity: null };
      }
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") return { access_token: "tok" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    const email = await screen.findByLabelText("Turniermail", { exact: false });
    expect(email).toHaveAccessibleDescription("Kontakt");
    await userEvent.type(email, "anna@example.com");
    const amount = screen.getByRole("textbox", { name: "Beitrag" });
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect((await screen.findAllByText(de.join.answerRequired)).length).toBeGreaterThan(0);
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);

    await userEvent.type(amount, "10 €");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({
      join_code: "ABCD1234", username: "neu", password: "geheim123",
      answers: [{ question_id: "la", text: "10 €" }], email: "anna@example.com",
    });
  });

  it("asks an anonymous player for a mail address when the event requires one", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") return { access_token: "tok" };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");

    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    expect(email).toHaveValue("");
    await userEvent.type(email, "anna@example.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    expect(call?.[1]?.body).toBeDefined();
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({
      join_code: "ABCD1234", username: "neu", password: "geheim123", answers: [], email: "anna@example.com",
    });
  });

  it("shows the staging screen on a 202 and resends the same join", async () => {
    const pending = { email: "anna@example.com", expires_at: "2026-12-29T17:04:00Z" };
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") return pending;
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    await userEvent.type(email, "anna@example.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(setToken).not.toHaveBeenCalled();

    const joinBodies = () => mockFetch.mock.calls
      .filter(([path]) => path === "/tournaments/join")
      .map(([, options]) => JSON.parse(String(options?.body)));
    expect(joinBodies()).toEqual([{
      join_code: "ABCD1234", username: "neu", password: "geheim123", answers: [], email: "anna@example.com",
    }]);

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(joinBodies()).toHaveLength(2));
    expect(joinBodies()[1]).toEqual(joinBodies()[0]);
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(setToken).not.toHaveBeenCalled();
  });

  it("stages a logged-in join-by-code without navigating", async () => {
    authUser = makeAuthUser({ email: "anna@example.com" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-by-code-check") return { already_joined: false };
      if (path === "/tournaments/join-by-code") {
        return { email: "anna@example.com", expires_at: "2026-12-29T17:04:00Z" };
      }
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));
    await screen.findByLabelText(de.join.emailLabel, { exact: false });
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: de.join.joinButton })).toBeNull();
  });

  it("shows the localised text when the mail could not be sent", async () => {
    mockFetch.mockResolvedValueOnce({ questions: [], email_required: false, capacity: null });
    mockFetch.mockRejectedValueOnce(new ApiError(502, "Mail server down"));
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");

    expect(await screen.findByText(de.join.confirmMailFailed)).toBeInTheDocument();
    expect(screen.queryByText("Mail server down")).toBeNull();
    expect(setToken).not.toHaveBeenCalled();
  });

  it("asks for a valid mail address before it sends the join", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect((await screen.findAllByText(de.join.emailInvalid)).length).toBeGreaterThan(0);
    await userEvent.type(email, "a@x.de, b@y.de");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect((await screen.findAllByText(de.join.emailInvalid)).length).toBeGreaterThan(0);
    expect(mockFetch.mock.calls.some(([path]) => path === "/tournaments/join")).toBe(false);
  });

  it("goes back from the staging screen to correct the mail address", async () => {
    mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") {
        return { email: JSON.parse(String(init?.body)).email, expires_at: "2026-12-29T17:04:00Z" };
      }
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    await userEvent.type(await screen.findByLabelText(de.join.emailLabel, { exact: false }), "anna@exmaple.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));
    expect(await screen.findByText(de.join.pendingSent.replace("{{email}}", "anna@exmaple.com"))).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingEdit }));

    const email = await screen.findByLabelText(de.join.emailLabel, { exact: false });
    expect(email).toHaveValue("anna@exmaple.com");
    await userEvent.clear(email);
    await userEvent.type(email, "anna@example.com");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    const bodies = mockFetch.mock.calls
      .filter(([path]) => path === "/tournaments/join")
      .map(([, options]) => JSON.parse(String(options?.body)));
    expect(bodies.map((body) => [body.username, body.email]))
      .toEqual([["neu", "anna@exmaple.com"], ["neu", "anna@example.com"]]);
  });

  it("shows the mail-sent screen after a logged-in instant join and resends", async () => {
    authUser = makeAuthUser({ username: "Chris", email: "chris@example.com" });
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: false, capacity: null };
      if (path === "/tournaments/join-by-code") {
        return { ok: true, tournament_id: "t7", completion_mail_sent: true };
      }
      if (path === "/tournaments/t7/players/me/resend-completion") return undefined;
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "chris@example.com"))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.join.pendingEdit })).toBeNull();
    expect(mockNavigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(
      "/tournaments/t7/players/me/resend-completion", { method: "POST" }
    ));
  });

  it("shows the mail-sent screen after an anonymous instant join and sets the token", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: true, capacity: null };
      if (path === "/tournaments/join-check") return { already_joined: false };
      if (path === "/tournaments/join") {
        return { access_token: "tok", user_id: "u1", tournament_id: "t7", completion_mail_sent: true };
      }
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");
    await userEvent.type(
      await screen.findByLabelText(de.join.emailLabel, { exact: false }), "anna@example.com"
    );
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    expect(await screen.findByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(setToken).toHaveBeenCalledWith("tok");
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: de.join.pendingEdit })).toBeNull();
  });

  it("navigates after a join without a completion mail", async () => {
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) return { questions: [], email_required: false, capacity: null };
      if (path === "/tournaments/join") {
        return { access_token: "tok", user_id: "u1", tournament_id: "t7", completion_mail_sent: false };
      }
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("neu", "geheim123");

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/"));
    expect(screen.queryByText(de.join.pendingTitle)).toBeNull();
  });

  it("prefills the confirmed returning mail address and the amount question", async () => {
    const lockedEmail = {
      id: "le", kind: "email" as const, required: true,
      text_de: "Turniermail", text_en: "Event mail",
      help_de: "Kontakt", help_en: "Contact", options: [], system_key: "email" as const,
    };
    const lockedAmount = {
      id: "la", kind: "text" as const, required: true,
      text_de: "Beitrag", text_en: "Contribution",
      help_de: "", help_en: "", options: [], system_key: "amount" as const, prefill: "25€",
    };
    mockFetch.mockImplementation(async (path: string) => {
      if (path.startsWith("/tournaments/join-questions")) {
        return { questions: [lockedEmail, lockedAmount], email_required: true, capacity: null };
      }
      if (path === "/tournaments/join-check") return { already_joined: false, email: "clara@example.com" };
      if (path === "/tournaments/join") {
        return { access_token: "tok", user_id: "u1", tournament_id: "t7", completion_mail_sent: false };
      }
      throw new Error(`unexpected request ${path}`);
    });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Clara", "geheim123");
    const email = await screen.findByLabelText("Turniermail", { exact: false });
    expect(email).toHaveValue("clara@example.com");
    const amount = screen.getByRole("textbox", { name: "Beitrag" });
    expect(amount).toHaveValue("25€");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    const body = JSON.parse(String(call?.[1]?.body));
    expect(body).toEqual({
      join_code: "ABCD1234", username: "Clara", password: "geheim123",
      answers: [{ question_id: "la", text: "25€" }], email: "clara@example.com",
    });
  });
});
