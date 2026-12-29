import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { OptimizerValues, Tournament, TournamentOptimizerConfig } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifySuccess } from "../../utils/notify";
import { ApplyOptimizerConfigModal } from "./ApplyOptimizerConfigModal";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const mockNotifySuccess = vi.mocked(notifySuccess);

const texts = de.optimizerConfig;

const defaults: OptimizerValues = {
  score_want: 5, score_avoid: -200, score_neutral: 0, early_round_bonus: 3,
  lower_standing_bonus: 0.3, repeat_avoid_multiplier: 2, avoid_penalty_scaling: 1, avoid_penalty_formula: "arccot_norm",
};

function config(values: Partial<OptimizerValues> = {}, isDefault = false): TournamentOptimizerConfig {
  return { values: { ...defaults, ...values }, is_default: isDefault, defaults };
}

function tournament(id: string, name: string, extra: Partial<Tournament> = {}): Tournament {
  return {
    id, name, status: "VOTING", join_code: "ABC", max_rounds: 3, is_test: false, is_casual: false,
    seed: null, player_count: 8, cube_count: 1, area_id: "a1", area_name: "Berlin",
    require_email: false, confirm_expiry_hours: 48, capacity: null, payment_enabled: false, ...extra,
  };
}

const tournaments = [tournament("t1", "Turnier A"), tournament("t2", "Turnier B")];

/** Answers per "METHOD path"; an Error rejects, a missing key fails loudly. */
let responses: Record<string, unknown>;

beforeEach(() => {
  mockFetch.mockReset();
  mockNotifySuccess.mockReset();
  responses = {
    "GET /tournaments/t1/optimizer-config": config(),
    "GET /tournaments/t2/optimizer-config": config(),
    "PUT /tournaments/t1/optimizer-config": config({ score_want: 7 }),
  };
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${path}`;
    if (!(key in responses)) throw new Error(`unexpected ${key}`);
    const response = await responses[key];
    if (response instanceof Error) throw response;
    return response as never;
  });
});

function calls(key: string) {
  return mockFetch.mock.calls.filter(([path, init]) => `${init?.method ?? "GET"} ${path}` === key);
}

function renderModal(props: Partial<Parameters<typeof ApplyOptimizerConfigModal>[0]> = {}) {
  const onClose = vi.fn();
  const user = userEvent.setup();
  renderWithProviders(
    <ApplyOptimizerConfigModal
      opened
      values={{ ...defaults, score_want: 7 }}
      tournaments={tournaments}
      initialTournamentId="t1"
      onClose={onClose}
      {...props}
    />,
  );
  return { user, onClose };
}

function confirmButton() {
  return screen.getByRole("button", { name: texts.applyConfirm });
}

/** The comparison line under a field's name. */
function row(key: string) {
  return screen.getByText(key).nextElementSibling as HTMLElement;
}

async function openTargets(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("textbox", { name: texts.applyTarget }));
}

describe("ApplyOptimizerConfigModal", () => {
  it("compares current and new values of the chosen tournament", async () => {
    renderModal();

    expect(await screen.findByText("score_want")).toBeInTheDocument();
    expect(screen.getByText(texts.applyTitle)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: texts.applyTarget })).toHaveValue("Turnier A");
    expect(row("score_want")).toHaveTextContent("5 → 7");
    expect(row("score_want")).toHaveStyle({ fontWeight: "700" });
    expect(row("score_avoid")).toHaveTextContent("-200 → -200");
    expect(row("score_avoid").style.color).toBe("var(--mantine-color-dimmed)");
    expect(row("score_avoid")).not.toHaveStyle({ fontWeight: "700" });
    expect(row("avoid_penalty_formula")).toHaveTextContent("arccot_norm → arccot_norm");
    expect(screen.queryByText(texts.applyWasDefault)).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();
  });

  it("says when the tournament uses defaults", async () => {
    responses["GET /tournaments/t1/optimizer-config"] = config({}, true);
    renderModal();

    expect(await screen.findByText("Das Turnier nutzt bisher die Standardwerte.")).toBeInTheDocument();
  });

  it("applies after confirming", async () => {
    const values = { ...defaults, score_want: 7 };
    const { user, onClose } = renderModal({ values });
    await screen.findByText("score_want");

    await user.click(confirmButton());

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    const put = calls("PUT /tournaments/t1/optimizer-config");
    expect(put).toHaveLength(1);
    expect(JSON.parse(put[0][1]!.body as string)).toEqual(values);
    expect(mockNotifySuccess).toHaveBeenCalledWith("Werte in „Turnier A“ übernommen");
  });

  it("keeps the dialog open on a failed apply and does not retry", async () => {
    responses["PUT /tournaments/t1/optimizer-config"] = new ApiError(404, "Tournament not found");
    const { user, onClose } = renderModal();
    await screen.findByText("score_want");

    await user.click(confirmButton());

    expect(await screen.findByText("Tournament not found")).toBeInTheDocument();
    expect(calls("PUT /tournaments/t1/optimizer-config")).toHaveLength(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(mockNotifySuccess).not.toHaveBeenCalled();
    expect(screen.getByText("score_want")).toBeInTheDocument();
  });

  it("blocks applying without a choice or while loading", async () => {
    let answer!: (value: unknown) => void;
    responses["GET /tournaments/t2/optimizer-config"] = new Promise((resolve) => { answer = resolve; });
    const { user } = renderModal({ initialTournamentId: null });

    expect(confirmButton()).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();

    await openTargets(user);
    await user.click(await screen.findByRole("option", { name: "Turnier B", hidden: true }));
    expect(await screen.findByTestId("apply-loading")).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();

    answer(config());
    await waitFor(() => expect(confirmButton()).toBeEnabled());
  });

  it("drops a late answer for a previous choice", async () => {
    let answerT1!: (value: unknown) => void;
    const t1Answer = new Promise((resolve) => { answerT1 = resolve; });
    responses["GET /tournaments/t1/optimizer-config"] = t1Answer;
    responses["GET /tournaments/t2/optimizer-config"] = config({ score_want: 4 });
    const { user } = renderModal();

    await openTargets(user);
    await user.click(await screen.findByRole("option", { name: "Turnier B", hidden: true }));
    await waitFor(() => expect(row("score_want")).toHaveTextContent("4 → 7"));

    answerT1(config({ score_want: 9 }));
    await t1Answer;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(row("score_want")).toHaveTextContent("4 → 7");
  });

  it("shows a failed load and blocks applying", async () => {
    responses["GET /tournaments/t1/optimizer-config"] = new TypeError("Failed to fetch");
    renderModal();

    expect(await screen.findByText(`${texts.loadFailed}: ${de.errors.noConnection}`)).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
  });

  it("does not preselect a casual tournament", async () => {
    renderModal({
      tournaments: [tournament("t1", "Turnier A"), tournament("t3", "Spieleabend", { is_casual: true })],
      initialTournamentId: "t3",
    });

    expect(await screen.findByRole("textbox", { name: texts.applyTarget })).toHaveValue("");
    expect(confirmButton()).toBeDisabled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("marks finished tournaments", async () => {
    const { user } = renderModal({
      tournaments: [tournament("t1", "Turnier A"), tournament("t2", "Turnier B", { status: "FINISHED" })],
    });
    await openTargets(user);

    expect(await screen.findByRole("option", { name: "Turnier B (beendet)", hidden: true })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Turnier A", hidden: true })).toBeInTheDocument();
  });

  it("does not offer casual tournaments", async () => {
    const { user } = renderModal({
      tournaments: [tournament("t1", "Turnier A"), tournament("t3", "Spieleabend", { is_casual: true })],
    });
    await openTargets(user);

    const listbox = await screen.findByRole("listbox", { hidden: true });
    expect(within(listbox).getByRole("option", { name: "Turnier A", hidden: true })).toBeInTheDocument();
    expect(within(listbox).queryByRole("option", { name: "Spieleabend", hidden: true })).not.toBeInTheDocument();
  });
});
