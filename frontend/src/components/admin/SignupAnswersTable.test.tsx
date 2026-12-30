import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { PlayerSignupAnswers, SignupQuestion, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { SignupAnswersTable } from "./SignupAnswersTable";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});

const mockFetch = vi.mocked(apiFetch);

const question = (id: string, text_de: string, text_en: string): SignupQuestion => ({
  id,
  kind: "text",
  text_de,
  text_en,
  help_de: "",
  help_en: "",
  required: true,
  options: [],
});

const tournament = {
  id: "t1",
  players: [
    { id: "tp1", username: "max" },
    { id: "tp2", username: "eva" },
    { id: "tp3", username: "gast" },
  ],
  signup_questions: [question("q1", "Womit spielst du?", "What do you play?"), question("q2", "Leihdeck?", "Loan deck?")],
} as unknown as TournamentDetail;

const emailQuestion: SignupQuestion = {
  ...question("q-email", "Mailadresse", "Mail address"),
  kind: "email",
  system_key: "email",
};

const amountQuestion: SignupQuestion = {
  ...question("q-amount", "Beitrag", "Contribution"),
  system_key: "amount",
};

const lockedTournament = {
  id: "t1",
  signup_flow_enabled: false,
  players: [{ id: "tp1", username: "max" }],
  signup_questions: [emailQuestion, amountQuestion, question("q1", "Womit spielst du?", "What do you play?")],
} as unknown as TournamentDetail;

const lockedAnswers: PlayerSignupAnswers[] = [
  {
    tournament_player_id: "tp1",
    username: "max",
    answers: [
      { question_id: "q-amount", question_de: "Beitrag", question_en: "Contribution", text: "15 €" },
      { question_id: "q1", question_de: "Womit spielst du?", question_en: "What do you play?", text: "Burn" },
    ],
  },
];

const answers: PlayerSignupAnswers[] = [
  {
    tournament_player_id: "tp1",
    username: "max",
    answers: [{ question_id: "q1", question_de: "Womit spielst du?", question_en: "What do you play?", text: "Burn" }],
  },
  {
    tournament_player_id: "tp2",
    username: "eva",
    answers: [
      { question_id: "q1", question_de: "Womit spielst du?", question_en: "What do you play?", text: "Storm" },
      { question_id: "q2", question_de: "Leihdeck?", question_en: "Loan deck?", text: "Ja" },
    ],
  },
];

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(answers as never);
});

describe("SignupAnswersTable", () => {
  it("shows questions as columns and players as rows", async () => {
    renderWithProviders(<SignupAnswersTable tournament={tournament} />);

    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: de.common.players })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Womit spielst du?" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Leihdeck?" })).toBeInTheDocument();

    const max = within(table).getByRole("row", { name: /^max/ });
    expect(within(max).getAllByRole("cell")[1]).toHaveTextContent("Burn");
    expect(within(max).getAllByRole("cell")[2]).toBeEmptyDOMElement();

    const eva = within(table).getByRole("row", { name: /^eva/ });
    expect(within(eva).getAllByRole("cell")[2]).toHaveTextContent("Ja");

    // A player without answers still has a row.
    const gast = within(table).getByRole("row", { name: /^gast/ });
    expect(within(gast).getAllByRole("cell")[1]).toBeEmptyDOMElement();
  });

  it("exports the table as CSV", async () => {
    const createObjectURL = vi.fn((_blob: Blob) => "blob:csv");
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const user = userEvent.setup();
    renderWithProviders(<SignupAnswersTable tournament={tournament} />);
    await user.click(await screen.findByRole("button", { name: de.adminTournament.exportCsv }));

    expect(click).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe(
      "username;Womit spielst du?;Leihdeck?\r\nmax;Burn;\r\neva;Storm;Ja\r\ngast;;\r\n"
    );

    click.mockRestore();
    delete (URL as { createObjectURL?: unknown }).createObjectURL;
    delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  });

  it("skips the locked email column in the answers table and CSV", async () => {
    mockFetch.mockResolvedValue(lockedAnswers as never);
    const createObjectURL = vi.fn((_blob: Blob) => "blob:csv");
    Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    const user = userEvent.setup();
    renderWithProviders(<SignupAnswersTable tournament={lockedTournament} />);

    const table = await screen.findByRole("table");
    expect(within(table).queryByRole("columnheader", { name: "Mailadresse" })).toBeNull();
    expect(within(table).getByRole("columnheader", { name: "Beitrag" })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: "Womit spielst du?" })).toBeInTheDocument();

    await screen.findByText("15 €");
    const max = within(table).getByRole("row", { name: /^max/ });
    const cells = within(max).getAllByRole("cell");
    expect(cells[1]).toHaveTextContent("15 €");
    expect(cells[2]).toHaveTextContent("Burn");

    await user.click(screen.getByRole("button", { name: de.adminTournament.exportCsv }));
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe("username;Beitrag;Womit spielst du?\r\nmax;15 €;Burn\r\n");

    click.mockRestore();
    delete (URL as { createObjectURL?: unknown }).createObjectURL;
    delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  });

  it("does not load answers when the only question is the locked email", () => {
    const emailOnly = { ...lockedTournament, signup_questions: [emailQuestion] } as unknown as TournamentDetail;
    renderWithProviders(<SignupAnswersTable tournament={emailOnly} />);

    expect(mockFetch).not.toHaveBeenCalled();
  });

  describe("when a player joins", () => {
    const onePlayer = {
      ...tournament,
      players: [{ id: "tp1", username: "max" }],
    } as unknown as TournamentDetail;
    const twoPlayers = {
      ...tournament,
      players: [
        { id: "tp1", username: "max" },
        { id: "tp2", username: "eva" },
      ],
    } as unknown as TournamentDetail;

    beforeEach(() => {
      mockFetch.mockResolvedValue([answers[0]] as never);
    });

    it("does not load twice on the first render", async () => {
      renderWithProviders(<SignupAnswersTable tournament={onePlayer} />);

      const table = await screen.findByRole("table");
      const max = within(table).getByRole("row", { name: /^max/ });
      await waitFor(() => expect(within(max).getAllByRole("cell")[1]).toHaveTextContent("Burn"));
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-answers");
    });

    it("reloads the answers when a player joins", async () => {
      const { rerender } = renderWithProviders(<SignupAnswersTable tournament={onePlayer} />);
      const table = await screen.findByRole("table");
      await waitFor(() =>
        expect(within(within(table).getByRole("row", { name: /^max/ })).getAllByRole("cell")[1]).toHaveTextContent("Burn")
      );
      expect(mockFetch).toHaveBeenCalledTimes(1);

      mockFetch.mockResolvedValue(answers as never);
      rerender(<SignupAnswersTable tournament={twoPlayers} />);

      await waitFor(() =>
        expect(within(within(table).getByRole("row", { name: /^eva/ })).getAllByRole("cell")[1]).toHaveTextContent("Storm")
      );
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("exports the reloaded answers", async () => {
      const createObjectURL = vi.fn((_blob: Blob) => "blob:csv");
      Object.defineProperty(URL, "createObjectURL", { value: createObjectURL, configurable: true });
      Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

      const user = userEvent.setup();
      const { rerender } = renderWithProviders(<SignupAnswersTable tournament={onePlayer} />);
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
      await screen.findByText("Burn");

      mockFetch.mockResolvedValue(answers as never);
      rerender(<SignupAnswersTable tournament={twoPlayers} />);
      await screen.findByText("Storm");

      await user.click(screen.getByRole("button", { name: de.adminTournament.exportCsv }));
      const blob = createObjectURL.mock.calls[0][0] as Blob;
      expect(await blob.text()).toBe(
        "username;Womit spielst du?;Leihdeck?\r\nmax;Burn;\r\neva;Storm;Ja\r\n"
      );

      click.mockRestore();
      delete (URL as { createObjectURL?: unknown }).createObjectURL;
      delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
    });
  });
});
