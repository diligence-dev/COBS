import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { Route, Routes, MemoryRouter } from "react-router-dom";
import { ApiError, apiFetch, apiUpload } from "../../api/client";
import type { Draft, Match, TournamentDetail } from "../../api/types";
import type { WSEvent } from "../../hooks/useWebSocket";
import i18n from "../../i18n";
import de from "../../i18n/de.json";
import { notifyError } from "../../utils/notify";
import { DraftPage } from "./DraftPage";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn(), apiUpload: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));
vi.mock("../../hooks/useAuth", async () => {
  const { makeAuthUser } = await import("../../test/authUser");
  const user = makeAuthUser({ id: "u1", username: "max" });
  return { useAuth: () => ({ user }) };
});
// The page's live event handler, so a test can send events.
let sendEvent: (event: WSEvent) => void = () => {};
vi.mock("../../hooks/useWebSocket", () => ({
  useWebSocket: (_id: string | undefined, onEvent: (event: WSEvent) => void) => {
    sendEvent = onEvent;
  },
}));

const TOURNAMENT = {
  id: "t1", name: "T", status: "DRAFTING", join_code: "X", max_rounds: 3, is_test: true,
  seed: null, player_count: 1, cube_count: 1,
  players: [{ id: "tp1", user_id: "u1", username: "max", match_points: 0, game_wins: 0, game_losses: 0, dropped: false }],
  cubes: [],
} as unknown as TournamentDetail;
// Replaced to simulate a reloaded tournament.
let tournament = TOURNAMENT;

const DRAFTS: Draft[] = [{
  id: "d1", round_number: 1, status: "ACTIVE",
  pods: [{
    id: "p1", pod_number: 1, pod_size: 8, cube_name: "Cube", cube_id: "c1", timer_ends_at: null, timer_paused_remaining: null,
    players: [{ tournament_player_id: "tp1", username: "max", seat_number: 1, vote: null, match_points: 0 }],
  }],
}];

// Replaced by a fresh copy to simulate a live event that refetches the drafts.
let drafts = DRAFTS;

// The draft's matches; empty unless a test needs one, null while "loading".
let matches: Match[] | null = [];

// One refetch spy per path, kept across renders.
const refetch: Record<string, ReturnType<typeof vi.fn>> = {};

const STANDINGS_PATH = "/tournaments/t1/drafts/d1/standings";
// Off: the pod table gets an empty list. On: it loads for real through apiFetch.
let realStandings = false;

vi.mock("../../hooks/useApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useApi")>();
  return {
    useApi: (path: string | null) => {
      // Called for every path, so the number of hooks stays the same.
      const real = actual.useApi(realStandings && path === STANDINGS_PATH ? path : null);
      if (realStandings && path === STANDINGS_PATH) return real;
      const data = path === "/tournaments/t1" ? tournament
        : path === "/tournaments/t1/drafts" ? drafts
        : path === "/tournaments/t1/drafts/d1/matches" ? matches
        : path ? [] : null;
      // Like useApi's refetch: resolves to null (no error).
      refetch[String(path)] ??= vi.fn(async () => null);
      return { data, error: null, loading: false, refetch: refetch[String(path)] };
    },
  };
});

const mockFetch = vi.mocked(apiFetch);
const mockUpload = vi.mocked(apiUpload);

const NO_PHOTOS = { POOL: [], DECK: [], RETURNED: [] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Like renderWithProviders, but the router starts on the draft route.
function renderPage() {
  return render(pageTree());
}

function pageTree() {
  return (
    <I18nextProvider i18n={i18n}>
      <MantineProvider>
        <MemoryRouter initialEntries={["/tournament/t1/draft/1"]}>
          <Routes>
            <Route path="/tournament/:id/draft/:round" element={<DraftPage />} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </I18nextProvider>
  );
}

/** Loaders in the photo area; the "waiting for pairings" card has its own. */
function photoLoaders(container: HTMLElement) {
  return container.querySelectorAll(".mantine-Loader-root").length - 1;
}

function fileInputs(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLInputElement>('input[type="file"]'));
}

function photo(name: string) {
  return new File(["x"], name, { type: "image/jpeg" });
}

beforeEach(() => {
  drafts = DRAFTS;
  tournament = TOURNAMENT;
  matches = [];
  realStandings = false;
  for (const key of Object.keys(refetch)) delete refetch[key];
  sendEvent = () => {};
  mockFetch.mockReset();
  mockUpload.mockReset();
  vi.mocked(notifyError).mockReset();
});

describe("DraftPage timer", () => {
  it("shows a paused timer of the own pod", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    drafts = [{ ...DRAFTS[0], pods: [{ ...DRAFTS[0].pods[0], timer_paused_remaining: 300 }] }];
    renderPage();

    expect(await screen.findByText("5:00")).toBeInTheDocument();
    expect(screen.getByText(de.timer.paused)).toBeInTheDocument();
  });
});

describe("DraftPage missing draft", () => {
  it("says the draft is gone and links back to the tournament", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    drafts = [];
    renderPage();

    expect(await screen.findByText(de.draft.notFound)).toBeInTheDocument();
    expect(document.querySelector(".mantine-Loader-root")).toBeNull();
    const link = screen.getByRole("link", { name: de.draft.backToTournament });
    expect(link).toHaveAttribute("href", "/tournament/t1");
  });
});

describe("DraftPage photos", () => {
  it("shows no 'missing' hint until the own photos are loaded", async () => {
    const load = deferred<unknown>();
    mockFetch.mockReturnValueOnce(load.promise);
    renderPage();

    expect(screen.queryByText(de.common.missing)).not.toBeInTheDocument();
    expect(screen.queryByText(de.draft.uploadReminderTitle)).not.toBeInTheDocument();

    await act(async () => load.resolve(NO_PHOTOS));

    expect(screen.getAllByText(de.common.missing)).toHaveLength(3);
    expect(screen.getByText(de.draft.uploadReminderTitle)).toBeInTheDocument();
  });

  it("reports a failed first load of the photos", async () => {
    mockFetch.mockRejectedValueOnce(new ApiError(500, "boom"));
    renderPage();

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("boom"));
    expect(screen.queryByText(de.common.missing)).not.toBeInTheDocument();
  });

  it("shows a lasting retry hint instead of a spinner when loading fails", async () => {
    mockFetch.mockRejectedValueOnce(new ApiError(500, "boom"));
    const { container } = renderPage();

    expect(await screen.findByText(de.draft.photosLoadFailed)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: de.draft.photosRetry })).toBeInTheDocument();
    expect(photoLoaders(container)).toBe(0);
    expect(screen.queryByText(de.common.missing)).not.toBeInTheDocument();
  });

  it("loads again on retry and then shows the photos state", async () => {
    mockFetch.mockRejectedValueOnce(new ApiError(500, "boom"));
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(de.draft.photosLoadFailed);

    mockFetch.mockResolvedValueOnce({ POOL: [{ id: "ph1", url: "/uploads/a.jpg" }], DECK: [], RETURNED: [] });
    await user.click(screen.getByRole("button", { name: de.draft.photosRetry }));

    await waitFor(() => expect(screen.getAllByText(de.common.missing)).toHaveLength(2));
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.queryByText(de.draft.photosLoadFailed)).not.toBeInTheDocument();
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("does not repeat the notification when live refetches keep failing", async () => {
    mockFetch.mockRejectedValue(new ApiError(500, "boom"));
    const { rerender } = renderPage();
    await screen.findByText(de.draft.photosLoadFailed);

    for (let i = 0; i < 3; i++) {
      drafts = DRAFTS.map((d) => ({ ...d }));
      rerender(pageTree());
      await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(i + 2));
    }
    await act(async () => {});

    expect(notifyError).toHaveBeenCalledTimes(1);
    expect(screen.getByText(de.draft.photosLoadFailed)).toBeInTheDocument();
  });

  it("shows progress only on the uploading type and locks all inputs and deletes", async () => {
    mockFetch.mockResolvedValue({ POOL: [{ id: "ph1", url: "/uploads/a.jpg" }], DECK: [], RETURNED: [] });
    const first = deferred<unknown>();
    mockUpload.mockReturnValueOnce(first.promise);
    const user = userEvent.setup();
    const { container } = renderPage();
    await screen.findAllByText(de.common.missing);

    await user.upload(fileInputs(container)[1], [photo("a.jpg"), photo("b.jpg")]);

    expect(screen.getByText("1 von 2")).toBeInTheDocument();
    const deckCard = screen.getByText("DECK").closest<HTMLElement>(".mantine-Card-root")!;
    const poolCard = screen.getByText("POOL").closest<HTMLElement>(".mantine-Card-root")!;
    expect(within(deckCard).getByText("1 von 2")).toBeInTheDocument();
    expect(within(poolCard).queryByText(/von/)).not.toBeInTheDocument();
    for (const button of container.querySelectorAll("button.mantine-FileInput-input")) {
      expect(button).toBeDisabled();
    }
    expect(within(poolCard).getByRole("button", { name: de.common.delete })).toBeDisabled();

    mockUpload.mockResolvedValueOnce({});
    await act(async () => first.resolve({}));
    await waitFor(() => expect(screen.queryByText(/von 2/)).not.toBeInTheDocument());
    for (const button of container.querySelectorAll("button.mantine-FileInput-input")) {
      expect(button).toBeEnabled();
    }
    expect(within(poolCard).getByRole("button", { name: de.common.delete })).toBeEnabled();
  });

  it("lets the same file be chosen again right after a failed upload", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    mockUpload.mockRejectedValueOnce(new ApiError(400, "Invalid image file"));
    const user = userEvent.setup();
    const { container } = renderPage();
    await screen.findAllByText(de.common.missing);
    const same = photo("deck.jpg");

    await user.upload(fileInputs(container)[1], same);
    await waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(fileInputs(container)[1]).toBeEnabled());
    expect(fileInputs(container)[1].value).toBe("");

    mockUpload.mockResolvedValueOnce({});
    await user.upload(fileInputs(container)[1], same);
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(2));
  });
});

describe("DraftPage live events", () => {
  it("reloads matches, drafts and own photos after a reconnect", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    const { rerender } = renderPage();
    await screen.findAllByText(de.common.missing);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    act(() => sendEvent({ event: "reconnected", data: {} }));

    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1);
    expect(refetch["/tournaments/t1/drafts"]).toHaveBeenCalledTimes(1);
    // The refetched drafts arrive as a new list; the own photos follow them.
    drafts = DRAFTS.map((d) => ({ ...d }));
    rerender(pageTree());
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(mockFetch).toHaveBeenLastCalledWith("/tournaments/t1/drafts/d1/photos/mine");
  });

  it("reloads matches and drafts after a reset or a cube swap", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    renderPage();
    await screen.findAllByText(de.common.missing);

    for (const event of ["round_reset", "draft_reset", "pod_changed"]) {
      act(() => sendEvent({ event, data: { draft_id: "d1" } }));
    }

    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(3);
    expect(refetch["/tournaments/t1/drafts"]).toHaveBeenCalledTimes(3);
  });

  it("refetches the tournament when the status changes or after a reconnect", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    renderPage();
    await screen.findAllByText(de.common.missing);

    act(() => sendEvent({ event: "match_reported", data: {} }));
    expect(refetch["/tournaments/t1"]).not.toHaveBeenCalled();

    act(() => sendEvent({ event: "status_changed", data: {} }));
    expect(refetch["/tournaments/t1"]).toHaveBeenCalledTimes(1);
    act(() => sendEvent({ event: "reconnected", data: {} }));
    expect(refetch["/tournaments/t1"]).toHaveBeenCalledTimes(2);
  });

  it("refetches the tournament when a player drops", async () => {
    mockFetch.mockResolvedValue(NO_PHOTOS);
    renderPage();
    await screen.findAllByText(de.common.missing);

    act(() => sendEvent({ event: "player_dropped", data: { tournament_player_id: "tp9" } }));
    expect(refetch["/tournaments/t1"]).toHaveBeenCalledTimes(1);
  });
});

function openMatch(meAsPlayer: 1 | 2): Match {
  const me = { id: "tp1", username: "max" };
  const other = { id: "tp9", username: "eva" };
  const [p1, p2] = meAsPlayer === 1 ? [me, other] : [other, me];
  return {
    id: "m1", pod_id: "p1", swiss_round: 1, table_number: 1,
    player1_id: p1.id, player1_username: p1.username, player2_id: p2.id, player2_username: p2.username,
    player1_wins: 0, player2_wins: 0, is_bye: false, reported: false, has_conflict: false, editable: true,
    p1_reported_p1_wins: null, p1_reported_p2_wins: null, p2_reported_p1_wins: null, p2_reported_p2_wins: null,
  };
}

const REPORT_PATH = "/tournaments/t1/drafts/d1/matches/m1/report";

/** Opens the report dialog and enters 2-1 for the own side, up to the confirm step. */
async function enterTwoOne() {
  const user = userEvent.setup();
  const view = renderPage();
  await user.click(await screen.findByRole("button", { name: de.match.report }));
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "2 : 1" }));
  return { ...view, user, dialog, confirm: within(dialog).getByRole("button", { name: de.matchReport.confirm }) };
}

/** Opens the report dialog, enters 2-1 for the own side and confirms. */
async function reportTwoOne() {
  const { user, dialog, confirm } = await enterTwoOne();
  await user.click(confirm);
  return dialog;
}

/** A report request that never answers on its own, only to an abort. */
function hangingReport(path: string, init?: RequestInit) {
  if (path !== REPORT_PATH) return Promise.resolve(NO_PHOTOS as never);
  return new Promise<never>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
}

function reportBodies() {
  return mockFetch.mock.calls
    .filter(([path]) => path === REPORT_PATH)
    .map(([, init]) => JSON.parse(String(init?.body)));
}

describe("DraftPage table number", () => {
  it("shows the stored table number regardless of list order", async () => {
    // Listed first, but at table 3: counting the list would put my match at table 2.
    const other: Match = {
      ...openMatch(1), id: "m2", table_number: 3,
      player1_id: "tp5", player1_username: "ina", player2_id: "tp6", player2_username: "ole",
    };
    matches = [other, { ...openMatch(1), table_number: 4 }];
    mockFetch.mockResolvedValue(NO_PHOTOS as never);

    renderPage();

    expect(await screen.findByText("T4")).toBeInTheDocument();
    expect(screen.queryByText("T2")).not.toBeInTheDocument();
  });
});

describe("DraftPage match report", () => {
  it.each([
    { role: "player 1", meAsPlayer: 1 as const, expected: { player1_wins: 2, player2_wins: 1 } },
    { role: "player 2", meAsPlayer: 2 as const, expected: { player1_wins: 1, player2_wins: 2 } },
  ])("sends the score from the reporting player's perspective (as $role)", async ({ meAsPlayer, expected }) => {
    matches = [openMatch(meAsPlayer)];
    mockFetch.mockImplementation(async (path: string) => (path === REPORT_PATH ? {} : NO_PHOTOS) as never);

    await reportTwoOne();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(reportBodies()).toEqual([expected]);
    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1);
  });

  it("keeps the dialog open with the server message when the report is rejected", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(async (path: string) => {
      if (path === REPORT_PATH) throw new ApiError(400, "Match ist bereits gemeldet");
      return NO_PHOTOS as never;
    });

    const dialog = await reportTwoOne();

    expect(await within(dialog).findByText("Match ist bereits gemeldet")).toBeInTheDocument();
    expect(within(dialog).getByText("2 - 1")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // The reload finds the match still open, so the dialog stays.
    await waitFor(() => expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("a rejected report reloads the matches and closes the dialog if the match is already reported", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(async (path: string) => {
      if (path === REPORT_PATH) throw new ApiError(400, "Match already finalized");
      return NO_PHOTOS as never;
    });
    // Meanwhile the match was settled (e.g. by the opponent or an admin).
    refetch["/tournaments/t1/drafts/d1/matches"] = vi.fn(async () => {
      matches = [{ ...openMatch(1), reported: true, player1_wins: 2, player2_wins: 0 }];
      return null;
    });
    const { user, confirm, rerender } = await enterTwoOne();

    await user.click(confirm);
    await waitFor(() => expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1));
    rerender(pageTree());

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
  it("closes as soon as the server confirms, without waiting for the reload", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(async (path: string) => (path === REPORT_PATH ? {} : NO_PHOTOS) as never);
    const reload = deferred<string | null>();
    refetch["/tournaments/t1/drafts/d1/matches"] = vi.fn(() => reload.promise);

    await reportTwoOne();

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1);

    // A failed reload in the background is still reported.
    await act(async () => reload.resolve("Gateway Timeout"));
    expect(notifyError).toHaveBeenCalledWith(
      i18n.t("matchReport.refreshFailed", { error: "Gateway Timeout" }),
    );
  });

  it("the report times out after 15 seconds, stays open and says the result may not have arrived", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(hangingReport);
    const { dialog, confirm } = await enterTwoOne();

    vi.useFakeTimers();
    fireEvent.click(confirm);
    await act(async () => vi.advanceTimersByTime(14_999));
    expect(confirm).toHaveAttribute("data-loading", "true");
    expect(within(dialog).queryByText(de.matchReport.timeout)).not.toBeInTheDocument();

    await act(async () => vi.advanceTimersByTime(1));
    expect(within(dialog).getByText(de.matchReport.timeout)).toBeInTheDocument();
    expect(within(dialog).getByText("2 - 1")).toBeInTheDocument();
    expect(confirm).toBeEnabled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // The page looks whether the result arrived after all.
    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1);
    const reportCall = mockFetch.mock.calls.find(([path]) => path === REPORT_PATH)!;
    expect(reportCall[1]?.signal?.aborted).toBe(true);
  });

  it("a report that did arrive despite the timeout closes the dialog once the matches are reloaded", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(hangingReport);
    const { confirm, rerender } = await enterTwoOne();

    vi.useFakeTimers();
    fireEvent.click(confirm);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.getByText(de.matchReport.timeout)).toBeInTheDocument();
    vi.useRealTimers();

    // The reload shows the own report as received.
    matches = [{ ...openMatch(1), p1_reported_p1_wins: 2, p1_reported_p2_wins: 1 }];
    rerender(pageTree());

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByRole("button", { name: de.match.report })).not.toBeInTheDocument();
    expect(screen.getByText(de.match.waitingForOpponent)).toBeInTheDocument();
  });

  it("does not close as if reported when there is nothing to send", async () => {
    matches = [openMatch(1)];
    mockFetch.mockImplementation(async (path: string) => (path === REPORT_PATH ? {} : NO_PHOTOS) as never);
    const { user, dialog, confirm, rerender } = await enterTwoOne();

    // The reloaded tournament no longer lists the own player.
    tournament = { ...TOURNAMENT, players: [] };
    rerender(pageTree());
    await user.click(confirm);

    expect(await within(dialog).findByText(de.matchReport.notSent)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(reportBodies()).toEqual([]);
  });
});

function standingsEntry(id: string, username: string, rank: number, points: number) {
  const played = points > 0;
  return {
    player_id: id, username, rank, match_points: points,
    match_wins: points / 3, match_losses: played ? 0 : 0, match_draws: 0,
    game_wins: played ? 2 : 0, game_losses: 0,
    omw_percent: 0.33, gw_percent: played ? 1 : 0.33, ogw_percent: 0.33, dropped: false,
  };
}

/** The pod tables of d1: max with `points`, eva with none. */
function podStandings(points: number) {
  return [{
    pod_id: "p1", pod_number: 1, cube_name: "Cube",
    entries: [standingsEntry("tp1", "max", 1, points), standingsEntry("tp9", "eva", points > 0 ? 2 : 1, 0)],
  }];
}

function standingsCalls() {
  return mockFetch.mock.calls.filter(([path]) => path === STANDINGS_PATH).length;
}

describe("DraftPage pod table", () => {
  let standings: unknown;

  beforeEach(() => {
    realStandings = true;
    standings = podStandings(3);
    mockFetch.mockImplementation(async (path: string) => {
      if (path !== STANDINGS_PATH) return NO_PHOTOS as never;
      if (standings instanceof Error) throw standings;
      return standings as never;
    });
  });

  it("shows the player's pod table", async () => {
    renderPage();

    expect(screen.getByText(de.podStandings.title)).toBeInTheDocument();
    const table = await screen.findByRole("table");
    const max = within(table).getByText("max").closest("tr")!;
    expect(within(max).getByText("3")).toBeInTheDocument();
    expect(max.getAttribute("style") ?? "").toContain("blue-light");
  });

  it("reloads the pod table after match_reported", async () => {
    matches = [openMatch(1)];
    standings = podStandings(0);
    const { rerender } = renderPage();
    await screen.findByRole("table");
    expect(standingsCalls()).toBe(1);

    act(() => sendEvent({ event: "match_reported", data: {} }));
    expect(refetch["/tournaments/t1/drafts/d1/matches"]).toHaveBeenCalledTimes(1);
    matches = [{ ...openMatch(1), reported: true, player1_wins: 2, player2_wins: 0 }];
    standings = podStandings(3);
    rerender(pageTree());

    await waitFor(() => expect(standingsCalls()).toBe(2));
    const max = (await within(screen.getByRole("table")).findByText("1-0-0")).closest("tr")!;
    expect(within(max).getByText("3")).toBeInTheDocument();
  });

  it("reloads the pod table after round_reset", async () => {
    matches = [{ ...openMatch(1), reported: true, player1_wins: 2, player2_wins: 0 }];
    const { rerender } = renderPage();
    await screen.findByRole("table");
    expect(standingsCalls()).toBe(1);

    act(() => sendEvent({ event: "round_reset", data: { draft_id: "d1" } }));
    matches = [];
    standings = podStandings(0);
    rerender(pageTree());

    await waitFor(() => expect(standingsCalls()).toBe(2));
    expect(await screen.findByText(de.podStandings.noResults)).toBeInTheDocument();
  });

  it("does not reload on an event that changes nothing", async () => {
    // The matches arrive after the pod table started loading.
    matches = null;
    const { rerender } = renderPage();
    await screen.findByRole("table");
    matches = [{ ...openMatch(1), reported: true, player1_wins: 2, player2_wins: 0 }];
    rerender(pageTree());
    await act(async () => {});
    expect(standingsCalls()).toBe(1);

    act(() => sendEvent({ event: "timer_update", data: {} }));
    matches = matches.map((m) => ({ ...m }));
    rerender(pageTree());
    await act(async () => {});

    expect(standingsCalls()).toBe(1);
  });

  it("shows a failed load", async () => {
    standings = new ApiError(500, "boom");
    renderPage();

    expect(await screen.findByText(de.podStandings.loadFailed)).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows no pod table to someone outside the pods", async () => {
    tournament = { ...TOURNAMENT, players: [{ ...TOURNAMENT.players[0], user_id: "u9" }] };
    renderPage();
    await screen.findAllByText(de.common.missing);

    expect(screen.queryByText(de.podStandings.title)).not.toBeInTheDocument();
    expect(standingsCalls()).toBe(0);
  });
});

describe("DraftPage casual", () => {
  const CASUAL = { ...TOURNAMENT, is_casual: true } as TournamentDetail;
  const photoCalls = () => mockFetch.mock.calls.filter(([path]) => String(path).includes("/photos"));
  const roundThree = (): Match => ({ ...openMatch(1), swiss_round: 3 });

  it("casual draft page shows no photo section and no photo hint", async () => {
    tournament = CASUAL;
    mockFetch.mockResolvedValue(NO_PHOTOS);
    const { container, rerender } = renderPage();

    expect(await screen.findByText(de.draft.waitingForPairings)).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByText(de.draft.photos)).not.toBeInTheDocument();
    expect(container.querySelector("#photos-section")).toBeNull();
    expect(screen.queryByText(de.draft.uploadReminderTitle)).not.toBeInTheDocument();
    expect(fileInputs(container)).toHaveLength(0);
    // Only the "waiting for pairings" card spins.
    expect(photoLoaders(container)).toBe(0);
    expect(photoCalls()).toEqual([]);

    // A live event reloads the drafts; still no photos are asked for.
    act(() => sendEvent({ event: "reconnected", data: {} }));
    drafts = DRAFTS.map((d) => ({ ...d }));
    tournament = { ...CASUAL };
    rerender(pageTree());
    await act(async () => {});
    expect(photoCalls()).toEqual([]);
  });

  it("casual match card does not ask for a checkout photo", async () => {
    tournament = CASUAL;
    matches = [roundThree()];
    mockFetch.mockResolvedValue(NO_PHOTOS);
    renderPage();

    expect(await screen.findByRole("button", { name: de.match.report })).toBeInTheDocument();
    expect(screen.queryByText(de.match.checkoutRequired)).not.toBeInTheDocument();
    expect(photoCalls()).toEqual([]);
  });

  it("normal tournament keeps all photo UI", async () => {
    matches = [roundThree()];
    mockFetch.mockResolvedValue(NO_PHOTOS);
    const { container } = renderPage();

    expect(await screen.findByText(de.match.checkoutRequired)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.match.report })).not.toBeInTheDocument();
    expect(screen.getByText(de.draft.photos)).toBeInTheDocument();
    expect(container.querySelector("#photos-section")).not.toBeNull();
    expect(fileInputs(container)).toHaveLength(3);
    expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/drafts/d1/photos/mine");
  });
});
