import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { SignupQuestionsCard } from "./SignupQuestionsCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const onRefetch = vi.fn();

const question = {
  id: "q1",
  kind: "text" as const,
  text_de: "Womit spielst du?",
  text_en: "What do you play?",
  help_de: "",
  help_en: "",
  required: true,
  options: [],
};

const tournament = {
  id: "t1",
  signup_questions: [question],
} as unknown as TournamentDetail;

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue([] as never);
  onRefetch.mockReset();
  onRefetch.mockResolvedValue(null);
});

describe("SignupQuestionsCard", () => {
  it("saves the edited question list", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    const first = screen.getByLabelText(de.adminTournament.signupQuestionTextDe);
    await user.clear(first);
    await user.type(first, "Welchen Cube?");
    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.type(screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe)[1], "Leihdeck?");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({
        questions: [
          {
            kind: "text", text_de: "Welchen Cube?", text_en: "What do you play?",
            help_de: "", help_en: "", required: true, options: [],
          },
          {
            kind: "text", text_de: "Leihdeck?", text_en: "", help_de: "", help_en: "",
            required: true, options: [],
          },
        ],
      }),
    }));
    expect(onRefetch).toHaveBeenCalled();
  });

  it("drops a question from the list", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.common.delete }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({ questions: [] }),
    }));
  });

  it("saves kind, required flag and checkbox options", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("textbox", { name: de.adminTournament.signupQuestionKind }));
    await user.click(await screen.findByRole(
      "option", { name: de.adminTournament.signupQuestionKindCheckboxes, hidden: true }
    ));
    await user.click(screen.getByRole("switch", { name: de.adminTournament.signupQuestionRequired }));

    const addOption = () => screen.getByRole("button", { name: de.adminTournament.addSignupQuestionOption });
    await user.click(addOption());
    await user.click(addOption());
    await user.type(screen.getByLabelText("Option 1 (DE)"), "Modern");
    await user.type(screen.getByLabelText("Option 1 (EN)"), "Modern EDH");
    await user.type(screen.getByLabelText("Option 2 (DE)"), "Pauper");
    await user.type(screen.getByLabelText("Option 2 (EN)"), "Pauper EDH");

    // The first option goes; the second stays in the payload.
    await user.click(screen.getAllByRole("button", { name: de.adminTournament.deleteSignupQuestionOption })[0]);
    expect(screen.queryByLabelText("Option 2 (DE)")).toBeNull();
    expect(screen.getByLabelText("Option 1 (DE)")).toHaveValue("Pauper");

    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({
        questions: [{
          kind: "checkboxes",
          text_de: question.text_de,
          text_en: question.text_en,
          help_de: "",
          help_en: "",
          required: false,
          options: [{ de: "Pauper", en: "Pauper EDH" }],
        }],
      }),
    }));
  });
});
