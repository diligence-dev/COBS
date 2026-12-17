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

const tournament = {
  id: "t1",
  signup_questions: [{ id: "q1", text: "Womit spielst du?" }],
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

    const first = screen.getByLabelText("Frage 1");
    await user.clear(first);
    await user.type(first, "Welchen Cube?");
    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.type(screen.getByLabelText("Frage 2"), "Leihdeck?");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({ questions: ["Welchen Cube?", "Leihdeck?"] }),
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
});
