import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../api/client";
import de from "../i18n/de.json";
import type { AuthUser } from "../hooks/useAuth";
import { makeAuthUser } from "../test/authUser";
import { renderWithProviders } from "../test/render";
import { JoinPage } from "./JoinPage";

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

beforeEach(() => {
  authUser = null;
  mockFetch.mockReset();
  setToken.mockReset();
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
    mockFetch.mockResolvedValueOnce([]);
    mockFetch.mockResolvedValueOnce({ access_token: "tok" });
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm(" Max ", "geheim");

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/join", expect.anything()));
    const body = JSON.parse(mockFetch.mock.calls[1][1]!.body as string);
    expect(body).toEqual({ join_code: "ABCD1234", username: " Max ", password: "geheim", answers: [] });
    expect(setToken).toHaveBeenCalledWith("tok");
  });

  it("asks the signup questions of the join code and sends the answers", async () => {
    mockFetch.mockImplementation(async (path: string) =>
      path.startsWith("/tournaments/join-questions")
        ? [{ id: "q1", text: "Womit spielst du?" }]
        : { access_token: "tok" }
    );
    renderWithProviders(<JoinPage />);

    await userEvent.type(screen.getByLabelText(de.join.joinCode, { exact: false }), "abcd1234");
    await userEvent.type(await screen.findByLabelText("Womit spielst du?", { exact: false }), "Burn");
    await userEvent.type(screen.getByLabelText(de.join.username, { exact: false }), "neu");
    await userEvent.type(screen.getByLabelText(de.join.password, { exact: false }), "geheim123");
    await userEvent.click(screen.getByRole("button", { name: de.join.joinButton }));

    await waitFor(() => expect(setToken).toHaveBeenCalledWith("tok"));
    const call = mockFetch.mock.calls.find(([path]) => path === "/tournaments/join");
    const body = JSON.parse(call![1]!.body as string);
    expect(body.answers).toEqual([{ question_id: "q1", text: "Burn" }]);
  });

  it("shows the server message with the form's field label when the input is rejected", async () => {
    mockFetch.mockResolvedValueOnce([]);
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
      path.startsWith("/tournaments/join-questions") ? [] : { access_token: "tok" }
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
    mockFetch.mockResolvedValueOnce([]);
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
    mockFetch.mockResolvedValueOnce([]);
    mockFetch.mockRejectedValueOnce(new ApiError(422, "first_name: Field required; last_name: Field required"));
    renderWithProviders(<JoinPage />);

    await fillAnonymousForm("Neu", "geheim123");

    expect(await screen.findByText("Vorname: fehlt; Nachname: fehlt")).toBeInTheDocument();
    expect(setToken).not.toHaveBeenCalled();
  });
});
