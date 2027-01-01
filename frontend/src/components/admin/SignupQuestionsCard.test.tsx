import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { SignupQuestion, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifyError, notifySuccess } from "../../utils/notify";
import { SignupQuestionsCard } from "./SignupQuestionsCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const mockNotifySuccess = vi.mocked(notifySuccess);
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

const lockedEmailQuestion: SignupQuestion = {
  id: "q-email",
  system_key: "email",
  kind: "email",
  text_de: "Mailadresse",
  text_en: "Mail address",
  help_de: "Darüber erreicht dich die Turnierleitung.",
  help_en: "The organizers reach you.",
  required: true,
  options: [],
};

const lockedAmountQuestion: SignupQuestion = {
  id: "q-amount",
  system_key: "amount",
  kind: "text",
  text_de: "Beitrag",
  text_en: "Contribution",
  help_de: "",
  help_en: "",
  required: true,
  options: [],
};

const regularQuestion: SignupQuestion = { ...question, system_key: null };

const lockedTournament = {
  id: "t1",
  signup_questions: [lockedEmailQuestion, lockedAmountQuestion, regularQuestion],
} as unknown as TournamentDetail;

const sentQuestions = (call = 0): SignupQuestion[] => {
  const body = mockFetch.mock.calls[call][1]?.body;
  if (typeof body !== "string") throw new Error("expected request body");
  return (JSON.parse(body) as { questions: SignupQuestion[] }).questions;
};

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue([] as never);
  onRefetch.mockReset();
  onRefetch.mockResolvedValue(null);
  vi.mocked(notifyError).mockReset();
  mockNotifySuccess.mockReset();
});

describe("SignupQuestionsCard", () => {
  it("saves the edited question list", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    expect(screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })).toBeRequired();
    expect(screen.getByLabelText(de.adminTournament.signupQuestionTextEn, { exact: false })).toBeRequired();
    const first = screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false });
    await user.clear(first);
    await user.type(first, "Welchen Cube?");
    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.type(screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })[1], "Leihdeck?");
    await user.type(screen.getAllByLabelText(de.adminTournament.signupQuestionTextEn, { exact: false })[1], "Loan deck?");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({
        questions: [
          {
            id: "q1", kind: "text", text_de: "Welchen Cube?", text_en: "What do you play?",
            help_de: "", help_en: "", required: true, options: [],
          },
          {
            kind: "text", text_de: "Leihdeck?", text_en: "Loan deck?", help_de: "", help_en: "",
            required: true, options: [],
          },
        ],
      }),
    }));
    expect(onRefetch).toHaveBeenCalled();
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.signupQuestionsSaved);
  });

  it("asks before dropping a saved question and sends the flag once confirmed", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.common.delete }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.signupQuestionsDeleteConfirmTitle });
    expect(within(dialog).getByText(de.adminTournament.signupQuestionsDeleteConfirmText)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: de.common.delete }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({ questions: [], delete_answered: true }),
    }));
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.signupQuestionsSaved);
  });

  it("cancelling the question keeps the draft and sends nothing", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.common.delete }));
    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.type(screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false }), "Neu?");
    await user.type(screen.getByLabelText(de.adminTournament.signupQuestionTextEn, { exact: false }), "New?");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.signupQuestionsDeleteConfirmTitle });
    await user.click(within(dialog).getByRole("button", { name: de.common.cancel }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(mockFetch).not.toHaveBeenCalled();
    // Still without the removed question, and with the new one as typed.
    expect(screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false }).map((el) => (el as HTMLInputElement).value))
      .toEqual(["Neu?"]);
  });

  it("drops a question that was never saved without asking", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.click(screen.getAllByRole("button", { name: de.common.delete })[1]);
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({ questions: [question] }),
    }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the server's refusal and keeps the draft", async () => {
    const user = userEvent.setup();
    mockFetch.mockRejectedValue(new ApiError(409, "Frage mit Antworten würde gelöscht"));
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    const first = screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false });
    await user.clear(first);
    await user.type(first, "Geändert?");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(de.errors.server.signupQuestionAnswered));
    expect(screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })).toHaveValue("Geändert?");
    expect(onRefetch).not.toHaveBeenCalled();
  });

  it("caps the length of options and help texts", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("textbox", { name: de.adminTournament.signupQuestionKind }));
    await user.click(await screen.findByRole(
      "option", { name: de.adminTournament.signupQuestionKindCheckboxes, hidden: true }
    ));
    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestionOption }));

    expect(screen.getByLabelText("Option 1 (DE)", { exact: false })).toHaveAttribute("maxlength", "200");
    expect(screen.getByLabelText("Option 1 (EN)", { exact: false })).toHaveAttribute("maxlength", "200");
    expect(screen.getByLabelText(de.adminTournament.signupQuestionHelpDe)).toHaveAttribute("maxlength", "2000");
    expect(screen.getByLabelText(de.adminTournament.signupQuestionHelpEn)).toHaveAttribute("maxlength", "2000");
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
    expect(screen.getByLabelText("Option 1 (DE)", { exact: false })).toBeRequired();
    expect(screen.getByLabelText("Option 1 (EN)", { exact: false })).toBeRequired();
    await user.type(screen.getByLabelText("Option 1 (DE)", { exact: false }), "Modern");
    await user.type(screen.getByLabelText("Option 1 (EN)", { exact: false }), "Modern EDH");
    await user.type(screen.getByLabelText("Option 2 (DE)", { exact: false }), "Pauper");
    await user.type(screen.getByLabelText("Option 2 (EN)", { exact: false }), "Pauper EDH");

    // The first option goes; the second stays in the payload.
    await user.click(screen.getAllByRole("button", { name: de.adminTournament.deleteSignupQuestionOption })[0]);
    expect(screen.queryByLabelText("Option 2 (DE)", { exact: false })).toBeNull();
    expect(screen.getByLabelText("Option 1 (DE)", { exact: false })).toHaveValue("Pauper");

    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/signup-questions", {
      method: "PUT",
      body: JSON.stringify({
        questions: [{
          id: "q1",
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

  it("sends the ids of existing questions", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    const body = JSON.parse(mockFetch.mock.calls[0][1]!.body as string);
    expect(body.questions[0].id).toBe(question.id);
  });

  it("adopts the ids the server returns, so a second save sends them", async () => {
    const user = userEvent.setup();
    const empty = { ...tournament, signup_questions: [] } as TournamentDetail;
    renderWithProviders(<SignupQuestionsCard tournament={empty} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.type(screen.getByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false }), "Leihdeck?");
    await user.type(screen.getByLabelText(de.adminTournament.signupQuestionTextEn, { exact: false }), "Loan deck?");
    mockFetch.mockImplementation(async (_path, init) => {
      const { questions } = JSON.parse(init!.body as string);
      return questions.map((q: object, i: number) => ({ id: i === 0 ? "q-new" : `q-${i}`, ...q })) as never;
    });
    await user.click(screen.getByRole("button", { name: de.common.save }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(mockFetch.mock.calls[0][1]!.body as string).questions[0].id).toBeUndefined();

    await user.click(screen.getByRole("button", { name: de.common.save }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    const second = JSON.parse(mockFetch.mock.calls[1][1]!.body as string);
    expect(second.questions).toHaveLength(1);
    expect(second.questions[0].id).toBe("q-new");
  });

  it("does not save a question that has a problem and names it", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    await user.click(screen.getByRole("button", { name: de.adminTournament.addSignupQuestion }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    expect(await screen.findByText("Die Frage braucht einen Text in beiden Sprachen.")).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(onRefetch).not.toHaveBeenCalled();
  });

  it("warns that deleting a question deletes its answers", () => {
    renderWithProviders(<SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />);

    expect(screen.getByText(de.adminTournament.signupQuestionsDeleteHint)).toBeInTheDocument();
  });

  it("renders locked questions at the top without delete, required or kind controls", async () => {
    const user = userEvent.setup();
    renderWithProviders(<SignupQuestionsCard tournament={lockedTournament} onRefetch={onRefetch} />);

    expect(screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false }).map((el) => (el as HTMLInputElement).value))
      .toEqual(["Mailadresse", "Beitrag", "Womit spielst du?"]);
    expect(screen.getAllByText(de.adminTournament.signupQuestionLocked)).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: de.common.delete })).toHaveLength(1);
    expect(screen.getAllByRole("switch", { name: de.adminTournament.signupQuestionRequired })).toHaveLength(1);
    expect(screen.getAllByRole("textbox", { name: de.adminTournament.signupQuestionKind })).toHaveLength(1);

    const emailText = screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })[0];
    await user.clear(emailText);
    await user.type(emailText, "E-Mail-Adresse");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(mockFetch.mock.calls[0][0]).toBe("/tournaments/t1/signup-questions");
    expect(sentQuestions()).toEqual([
      { ...lockedEmailQuestion, text_de: "E-Mail-Adresse" },
      lockedAmountQuestion,
      regularQuestion,
    ]);
  });

  it("shows the locked amount prefill, saves edits and clears it to null", async () => {
    const user = userEvent.setup();
    const amountWithPrefill: SignupQuestion = { ...lockedAmountQuestion, prefill: "25€" };
    const prefillTournament = {
      id: "t1",
      signup_questions: [lockedEmailQuestion, amountWithPrefill, regularQuestion],
    } as unknown as TournamentDetail;
    mockFetch.mockImplementation(async (_path, init) => {
      const body = init?.body;
      if (typeof body !== "string") throw new Error("expected request body");
      return (JSON.parse(body) as { questions: SignupQuestion[] }).questions as never;
    });
    renderWithProviders(<SignupQuestionsCard tournament={prefillTournament} onRefetch={onRefetch} />);

    const prefills = screen.getAllByLabelText(de.adminTournament.signupQuestionPrefill);
    expect(prefills).toHaveLength(1);
    const prefill = prefills[0];
    expect(prefill).toHaveValue("25€");
    expect(prefill).toHaveAttribute("maxlength", "200");
    const amountCard = prefill.closest(".mantine-Card-root") as HTMLElement;
    expect(within(amountCard).getByText("Beitrag")).toBeInTheDocument();
    const emailCard = screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })[0]
      .closest(".mantine-Card-root") as HTMLElement;
    const regularCard = screen.getAllByLabelText(de.adminTournament.signupQuestionTextDe, { exact: false })[2]
      .closest(".mantine-Card-root") as HTMLElement;
    expect(within(emailCard).queryByLabelText(de.adminTournament.signupQuestionPrefill)).not.toBeInTheDocument();
    expect(within(regularCard).queryByLabelText(de.adminTournament.signupQuestionPrefill)).not.toBeInTheDocument();

    await user.clear(prefill);
    await user.type(prefill, "30 €");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(sentQuestions()[1]).toEqual({ ...amountWithPrefill, prefill: "30 €" });
    expect(sentQuestions()[0]).not.toHaveProperty("prefill");
    expect(sentQuestions()[2]).not.toHaveProperty("prefill");

    await user.clear(screen.getByLabelText(de.adminTournament.signupQuestionPrefill));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(sentQuestions(1)[1].prefill).toBeNull();
  });

  it("sends locked rows and preserves them after saving", async () => {
    const user = userEvent.setup();
    mockFetch.mockImplementation(async (_path, init) => {
      const body = init?.body;
      if (typeof body !== "string") throw new Error("expected request body");
      const { questions } = JSON.parse(body) as { questions: SignupQuestion[] };
      return questions.map((question) =>
        question.id === "q-amount" ? { ...question, help_de: "Vom Server" } : question
      ) as never;
    });
    renderWithProviders(<SignupQuestionsCard tournament={lockedTournament} onRefetch={onRefetch} />);

    const amountHelp = screen.getAllByLabelText(de.adminTournament.signupQuestionHelpDe)[1];
    await user.type(amountHelp, "Zahlbar in Bar.");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1));
    expect(sentQuestions().map((q) => q.id)).toEqual(["q-email", "q-amount", "q1"]);
    expect(sentQuestions()[1].help_de).toBe("Zahlbar in Bar.");

    await waitFor(() =>
      expect(screen.getAllByLabelText(de.adminTournament.signupQuestionHelpDe)[1]).toHaveValue("Vom Server")
    );
    await user.click(screen.getByRole("button", { name: de.common.save }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(sentQuestions(1).map((q) => q.id)).toEqual(["q-email", "q-amount", "q1"]);
    expect(sentQuestions(1)[1].help_de).toBe("Vom Server");
  });
});
