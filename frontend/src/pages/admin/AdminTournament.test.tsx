import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ApiError, apiFetch } from "../../api/client";
import type {
  Area, Draft, DraftPhotoStatus, Match, OptimizerValues, PaymentStatusEntry, PendingSignupInfo,
  PlayerSignupAnswers, PodStandings, SignupQuestion, SignupSettings, StandingsEntry, TeamMember,
  TournamentDetail, TournamentOptimizerConfig, WaitlistEntry,
} from "../../api/types";
import type { AuthUser } from "../../hooks/useAuth";
import { makeAuthUser } from "../../test/authUser";
import type { WSEvent } from "../../hooks/useWebSocket";
import i18n from "../../i18n";
import de from "../../i18n/de.json";
import { notifyError } from "../../utils/notify";
import { AdminTournament } from "./AdminTournament";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));
/** A TO in the tournament's team by default; no sysadmin. */
let authUser: AuthUser;
const TO = makeAuthUser({
  is_staff: true, can_create_tournaments: true,
  area_roles: [{ area_id: "a1", area_name: "Berlin", role: "TO" }],
});
const SYSADMIN = makeAuthUser({ is_sysadmin: true, is_staff: true, can_create_tournaments: true });
vi.mock("../../hooks/useAuth", () => ({
  useAuth: () => ({ token: "admin", setToken: vi.fn(), user: authUser }),
}));
// Every mounted live event handler (page and open tab), so a test can send events.
const eventHandlers = new Set<{ current: (event: WSEvent) => void }>();
const sendEvent = (event: WSEvent) => {
  for (const handler of [...eventHandlers]) handler.current(event);
};
vi.mock("../../hooks/useWebSocket", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    useWebSocket: (_id: string | undefined, onEvent: (event: WSEvent) => void) => {
      const handler = useRef(onEvent);
      handler.current = onEvent;
      useEffect(() => {
        eventHandlers.add(handler);
        return () => {
          eventHandlers.delete(handler);
        };
      }, []);
    },
  };
});

const mockFetch = vi.mocked(apiFetch);
const mockNotifyError = vi.mocked(notifyError);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tournamentBase = {
  id: "t1", name: "Cube Night", status: "DRAFTING", join_code: "X", max_rounds: 3, is_test: false,
  seed: null, player_count: 2, cube_count: 1, area_id: "a1", area_name: "Berlin",
  signup_flow_enabled: false, confirm_expiry_hours: 48, capacity: null,
  signup_questions: [],
  players: [
    { id: "tp1", user_id: "u1", username: "max", match_points: 0, game_wins: 0, game_losses: 0, dropped: false },
    { id: "tp2", user_id: "u2", username: "eva", match_points: 0, game_wins: 0, game_losses: 0, dropped: false },
  ],
  cubes: [],
} as unknown as TournamentDetail;

const regularQuestion: SignupQuestion = {
  id: "q1", kind: "text", text_de: "Womit spielst du?", text_en: "What do you play?",
  help_de: "", help_en: "", required: true, options: [], system_key: null,
};

const lockedEmailQuestion: SignupQuestion = {
  id: "q-email", kind: "email", text_de: "Mailadresse", text_en: "Mail address",
  help_de: "", help_en: "", required: true, options: [], system_key: "email",
};

const lockedAmountQuestion: SignupQuestion = {
  id: "q-amount", kind: "text", text_de: "Beitrag", text_en: "Contribution",
  help_de: "", help_en: "", required: true, options: [], system_key: "amount",
};

const makeSignupSettings = (overrides: Partial<SignupSettings> = {}): SignupSettings => ({
  enabled: false,
  mail_address: null,
  mail_host: null,
  mail_port: null,
  password_set: false,
  confirm_expiry_hours: 48,
  capacity: null,
  payment_deadline_hours: null,
  last_chance_hours: 6,
  subject: "{event} - Anmeldung vollständig",
  body: "Hallo {name},\nBank: Test",
  ...overrides,
});

function draft(id: string, round: number): Draft {
  return {
    id, round_number: round, status: "ACTIVE",
    pods: [{
      id: `${id}-p1`, pod_number: 1, pod_size: 2, cube_name: "Vintage", cube_id: "c1", timer_ends_at: null, timer_paused_remaining: null,
      players: [
        { tournament_player_id: "tp1", username: "max", seat_number: 1, vote: null, match_points: 0 },
        { tournament_player_id: "tp2", username: "eva", seat_number: 2, vote: null, match_points: 0 },
      ],
    }],
  };
}

function match(draftId: string): Match {
  return {
    id: "m1", pod_id: `${draftId}-p1`, swiss_round: 1, table_number: 1,
    player1_id: "tp1", player1_username: "max", player2_id: "tp2", player2_username: "eva",
    player1_wins: 0, player2_wins: 0, is_bye: false, reported: false, has_conflict: false, editable: true,
    p1_reported_p1_wins: null, p1_reported_p2_wins: null, p2_reported_p1_wins: null, p2_reported_p2_wins: null,
  };
}

const STANDINGS: StandingsEntry[] = [{
  player_id: "tp1", username: "max", match_points: 3, match_wins: 1, match_losses: 0, match_draws: 0,
  game_wins: 2, game_losses: 0, omw_percent: 0.33, gw_percent: 1, ogw_percent: 0.33, dropped: false,
}];
const POD_STANDINGS: PodStandings[] = [
  { pod_id: "d2-p1", pod_number: 1, cube_name: "Vintage", entries: [{ ...STANDINGS[0], rank: 1 }] },
];

const OPTIMIZER_DEFAULTS: OptimizerValues = {
  score_want: 5, score_avoid: -200, score_neutral: 0, early_round_bonus: 3,
  lower_standing_bonus: 0.3, repeat_avoid_multiplier: 2, avoid_penalty_scaling: 1, avoid_penalty_formula: "arccot_norm",
};
const OPTIMIZER_CONFIG: TournamentOptimizerConfig = {
  values: OPTIMIZER_DEFAULTS, is_default: true, defaults: OPTIMIZER_DEFAULTS,
};

const NO_PHOTOS: DraftPhotoStatus = { total_players: 2, pool_deck_ready: 0, returned_ready: 0, players: [] };

const TEAM: TeamMember[] = [{ user_id: "u9", username: "orga", first_name: "Olga", last_name: "Orga" }];
const AREAS: Area[] = [
  { id: "a1", name: "Berlin", is_default: true, tournament_count: 1, my_role: null },
  { id: "a2", name: "Hamburg", is_default: false, tournament_count: 0, my_role: null },
];

/** Server state; answers come from here unless a test holds a request. */
let tournament: TournamentDetail;
let drafts: Draft[];
let matches: Record<string, Match[]>;
let signupAnswers: PlayerSignupAnswers[];
let pendingRows: PendingSignupInfo[];
let waitlistRows: WaitlistEntry[];
let signupSettings: SignupSettings;
let paymentStatus: PaymentStatusEntry[];
/** Requests a test answers by hand, keyed "METHOD path"; each entry is used once. */
let held: Record<string, ReturnType<typeof deferred<unknown>>[]>;

function hold(key: string) {
  const d = deferred<unknown>();
  (held[key] ??= []).push(d);
  return d;
}

function calls(key: string) {
  return mockFetch.mock.calls.filter(([path, init]) => `${init?.method ?? "GET"} ${path}` === key).length;
}

beforeEach(() => {
  mockFetch.mockReset();
  mockNotifyError.mockReset();
  authUser = TO;
  tournament = tournamentBase;
  drafts = [];
  matches = {};
  signupAnswers = [];
  pendingRows = [];
  waitlistRows = [];
  signupSettings = makeSignupSettings();
  paymentStatus = [];
  held = {};
  eventHandlers.clear();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${path}`;
    const waiting = held[key]?.shift();
    if (waiting) return waiting.promise as never;
    const paid = path.match(/^\/tournaments\/t1\/players\/([^/]+)\/paid$/);
    if (paid && init?.method === "PATCH") {
      const body = JSON.parse(String(init.body)) as { paid: boolean };
      paymentStatus = paymentStatus.map((entry) => (
        entry.tp_id === paid[1]
          ? { ...entry, paid: body.paid, overdue: entry.overdue && !body.paid, overoverdue: entry.overoverdue && !body.paid }
          : entry
      ));
      return { paid: body.paid } as never;
    }
    const pendingDelete = path.match(/^\/tournaments\/t1\/pending-signups\/([^/]+)$/);
    if (pendingDelete && init?.method === "DELETE") {
      const deletedId = pendingDelete[1];
      pendingRows = pendingRows.filter((entry) => entry.id !== deletedId);
      waitlistRows = waitlistRows.filter((entry) => entry.id !== deletedId);
      return {} as never;
    }
    if (init?.method && init.method !== "GET") return {} as never;
    if (path === "/tournaments/t1") return tournament as never;
    if (path === "/tournaments/t1/team") return TEAM as never;
    if (path === "/areas") return AREAS as never;
    if (path === "/tournaments/t1/drafts") return drafts as never;
    if (path === "/tournaments/t1/join-link") return { join_token: "tok1" } as never;
    if (path === "/tournaments/t1/signup-answers") return signupAnswers as never;
    if (path === "/tournaments/t1/signup-settings") return signupSettings as never;
    if (path === "/tournaments/t1/payment-status") return paymentStatus as never;
    if (path === "/tournaments/t1/pending-signups") return pendingRows as never;
    if (path === "/tournaments/t1/waitlist") return waitlistRows as never;
    if (path === "/tournaments/t1/optimizer-config") return OPTIMIZER_CONFIG as never;
    if (path === "/cubes" || path.endsWith("/votes/summary")) return [] as never;
    if (path === "/tournaments/t1/standings") return STANDINGS as never;
    if (/^\/tournaments\/t1\/drafts\/[^/]+\/standings$/.test(path)) return POD_STANDINGS as never;
    const m = path.match(/\/drafts\/([^/]+)\/(photos\/status|matches)$/);
    if (m) return (m[2] === "matches" ? matches[m[1]] ?? [] : NO_PHOTOS) as never;
    throw new Error(`unexpected ${key}`);
  });
});

function renderPage() {
  return render(
    <I18nextProvider i18n={i18n}>
      <MantineProvider>
        <MemoryRouter initialEntries={["/admin/tournament/t1"]}>
          <Routes>
            <Route path="/admin/tournament/:id" element={<AdminTournament />} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </I18nextProvider>,
  );
}

async function openDraftsTab() {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole("tab", { name: de.adminTournament.drafts }));
  return user;
}

/**
 * The visible input of the status select (Mantine adds a hidden one with the same value).
 * It is the only text box in the overview table (for a non-sysadmin); the team and
 * optimizer cards below have more.
 */
function statusSelect() {
  return within(screen.getAllByRole("table")[0]).getByRole("textbox");
}

function draftControl(round: number) {
  return screen.getByRole("button", { name: new RegExp(`^Draft ${round}\\b`) });
}

describe("AdminTournament", () => {
  it("the status select shows the new status only after it is saved and does not flip back", async () => {
    tournament = { ...tournamentBase, status: "VOTING" };
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(statusSelect()).toHaveValue("VOTING"));
    const select = statusSelect();

    const patch = hold("PATCH /tournaments/t1");
    await user.click(select);
    await user.click(await screen.findByRole("option", { name: "DRAFTING", hidden: true }));
    expect(calls("PATCH /tournaments/t1")).toBe(1);

    // Saved, but the reloaded tournament has not arrived yet: still locked.
    const reload = hold("GET /tournaments/t1");
    tournament = { ...tournamentBase, status: "DRAFTING" };
    await act(async () => patch.resolve({}));
    expect(calls("GET /tournaments/t1")).toBe(2);
    expect(statusSelect()).toHaveValue("VOTING");
    expect(statusSelect()).toBeDisabled();

    await act(async () => reload.resolve(tournament));
    expect(statusSelect()).toHaveValue("DRAFTING");
    expect(statusSelect()).toBeEnabled();
  });

  it("generate draft stays disabled until the refreshed drafts arrive", async () => {
    await openDraftsTab();
    const button = await screen.findByRole("button", { name: de.adminTournament.generateDraft });

    const post = hold("POST /tournaments/t1/drafts");
    const reload = hold("GET /tournaments/t1/drafts");
    fireEvent.click(button);
    await act(async () => post.resolve({}));

    // The draft exists, the list showing it has not arrived yet.
    expect(calls("GET /tournaments/t1/drafts")).toBe(2);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(calls("POST /tournaments/t1/drafts")).toBe(1);

    drafts = [draft("d1", 1)];
    await act(async () => reload.resolve(drafts));
    expect(button).toBeEnabled();
    expect(draftControl(1)).toBeInTheDocument();
  });

  it("a failed reload after generating a draft unlocks the button and is reported", async () => {
    await openDraftsTab();
    const button = await screen.findByRole("button", { name: de.adminTournament.generateDraft });

    const post = hold("POST /tournaments/t1/drafts");
    const reload = hold("GET /tournaments/t1/drafts");
    fireEvent.click(button);
    await act(async () => post.resolve({}));
    expect(button).toBeDisabled();

    await act(async () => reload.reject(new Error("Gateway Timeout")));
    expect(button).toBeEnabled();
    expect(mockNotifyError).toHaveBeenCalledTimes(1);
    expect(mockNotifyError.mock.calls[0][0]).toContain("Gateway Timeout");
  });

  it("generate pairings stays disabled until the refreshed data arrives", async () => {
    drafts = [draft("d1", 1)];
    await openDraftsTab();
    const button = await screen.findByRole("button", { name: de.adminTournament.pairings });

    const post = hold("POST /tournaments/t1/drafts/d1/pods/d1-p1/pairings");
    const reloadMatches = hold("GET /tournaments/t1/drafts/d1/matches");
    fireEvent.click(button);
    matches = { d1: [match("d1")] };
    await act(async () => post.resolve({}));

    // Pairings exist on the server, the matches have not arrived yet.
    expect(calls("GET /tournaments/t1/drafts/d1/matches")).toBe(2);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(calls("POST /tournaments/t1/drafts/d1/pods/d1-p1/pairings")).toBe(1);

    await act(async () => reloadMatches.resolve(matches.d1));
    await waitFor(() => expect(screen.getByText("Swiss 1")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: de.adminTournament.pairings })).not.toBeInTheDocument();
  });

  it("a newly generated draft is expanded", async () => {
    drafts = [draft("d1", 1)];
    await openDraftsTab();
    await waitFor(() => expect(draftControl(1)).toHaveAttribute("aria-expanded", "true"));

    drafts = [draft("d1", 1), draft("d2", 2)];
    fireEvent.click(screen.getByRole("button", { name: de.adminTournament.generateDraft }));

    await waitFor(() => expect(draftControl(2)).toHaveAttribute("aria-expanded", "true"));
    // What the admin had open stays open.
    expect(draftControl(1)).toHaveAttribute("aria-expanded", "true");
  });
  it("the resolve dialog cannot submit until a result is chosen, and never 2-2", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("⏳"));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    const submit = within(dialog).getByRole("button", { name: de.adminTournament.setResult });
    // No result and no report: nothing is chosen, so nothing can be set by accident.
    expect(submit).toBeDisabled();
    expect(within(dialog).queryAllByRole("button", { pressed: true })).toHaveLength(0);

    await user.click(within(dialog).getByRole("button", { name: "2 : 1" }));
    expect(submit).toBeEnabled();

    await user.click(within(dialog).getByRole("button", { name: de.scorePicker.other }));
    await user.click(within(dialog).getByRole("button", { name: "Siege eva erhöhen" }));
    expect(submit).toBeDisabled();
    await user.click(submit);
    expect(calls("POST /tournaments/t1/drafts/d1/matches/m1/resolve")).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Siege eva verringern" }));
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const bodies = mockFetch.mock.calls
      .filter(([path, init]) => init?.method === "POST" && path === "/tournaments/t1/drafts/d1/matches/m1/resolve")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toEqual([{ player1_wins: 2, player2_wins: 1 }]);
  });

  it("the resolve dialog can set 0-0", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("⏳"));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    await user.click(within(dialog).getByRole("button", { name: de.scorePicker.other }));
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.setResult }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const bodies = mockFetch.mock.calls
      .filter(([path, init]) => init?.method === "POST" && path === "/tournaments/t1/drafts/d1/matches/m1/resolve")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toEqual([{ player1_wins: 0, player2_wins: 0 }]);
  });

  it("the resolve dialog preselects the current result", async () => {
    const d = draft("d1", 1);
    d.pods[0].pod_size = 4;
    drafts = [d];
    matches = {
      d1: [
        { ...match("d1"), reported: true, player1_wins: 2, player2_wins: 0 },
        {
          ...match("d1"), id: "m2", table_number: 2, reported: true, player1_wins: 1, player2_wins: 1,
          player1_id: "tp5", player1_username: "ina", player2_id: "tp6", player2_username: "ole",
        },
      ],
    };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));

    await user.click(screen.getByText("2–0"));
    const first = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(first).getByRole("button", { name: "2 : 0" })).toHaveAttribute("aria-pressed", "true");
    expect(within(first).getByRole("button", { name: de.scorePicker.other })).toHaveAttribute("aria-expanded", "false");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    // A rare result is only visible in the counters, so they open by themselves.
    await user.click(screen.getByText("1–1"));
    const second = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(second).getByRole("button", { name: de.scorePicker.other })).toHaveAttribute("aria-expanded", "true");
    expect(within(second).queryAllByRole("button", { pressed: true })).toHaveLength(0);
    const counterValue = (label: string) =>
      within(within(second).getByRole("button", { name: `${label} erhöhen` }).parentElement!).getByText(/^\d+$/).textContent;
    expect(counterValue("Siege ina")).toBe("1");
    expect(counterValue("Siege ole")).toBe("1");
  });

  it("the resolve dialog keeps 0-0 visible when 'other result' is tapped twice", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("⏳"));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    const other = within(dialog).getByRole("button", { name: de.scorePicker.other });
    await user.click(other);
    await user.click(other);

    // 0-0 is chosen and can be set, so it must stay on screen.
    expect(other).toHaveAttribute("aria-expanded", "true");
    const counterValue = (label: string) =>
      within(within(dialog).getByRole("button", { name: `${label} erhöhen` }).parentElement!).getByText(/^\d+$/).textContent;
    expect(counterValue("Siege max")).toBe("0");
    expect(counterValue("Siege eva")).toBe("0");
  });

  it("the resolve dialog preselects player 1's report in a conflict and shows both reports", async () => {
    drafts = [draft("d1", 1)];
    matches = {
      d1: [{
        ...match("d1"), has_conflict: true,
        p1_reported_p1_wins: 2, p1_reported_p2_wins: 1, p2_reported_p1_wins: 1, p2_reported_p2_wins: 2,
      }],
    };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText(de.adminTournament.resolve));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.resolveConflict });
    expect(within(dialog).getByRole("button", { name: "2 : 1" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getAllByRole("button", { pressed: true })).toHaveLength(1);
    expect(within(dialog).getByText(`${de.adminTournament.reportedByP1}: 2 – 1`)).toBeInTheDocument();
    expect(within(dialog).getByText(`${de.adminTournament.reportedByP2}: 1 – 2`)).toBeInTheDocument();
  });

  it("the resolve dialog preselects player 2's report when only player 2 has reported", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [{ ...match("d1"), p2_reported_p1_wins: 0, p2_reported_p2_wins: 2 }] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("1/2"));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(dialog).getByRole("button", { name: "0 : 2" })).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getAllByRole("button", { pressed: true })).toHaveLength(1);
  });

  it("shows the stored table number regardless of list order", async () => {
    const d = draft("d1", 1);
    d.pods[0].pod_size = 4;
    // Listed in reverse: counting the list would put max/eva at T1 and ina/ole at T2.
    matches = {
      d1: [
        { ...match("d1"), table_number: 2 },
        {
          ...match("d1"), id: "m2", table_number: 1,
          player1_id: "tp5", player1_username: "ina", player2_id: "tp6", player2_username: "ole",
        },
      ],
    };
    drafts = [d];
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));

    expect(screen.getByText("T2").parentElement).toHaveTextContent("max");
    expect(screen.getByText("T1").parentElement).toHaveTextContent("ina");
  });

  it("the timer inputs do not accept more than 600 minutes", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await waitFor(() => expect(screen.getAllByDisplayValue("50m")).toHaveLength(2));

    // One input per pod, one for all pods.
    for (const input of screen.getAllByDisplayValue("50m")) {
      await user.clear(input);
      await user.type(input, "999");
      await user.tab();
      expect(input).toHaveValue("600m");
    }

    for (const button of screen.getAllByRole("button", { name: de.adminTournament.timer })) {
      await user.click(button);
      await waitFor(() => expect(button).toBeEnabled());
    }
    const bodies = mockFetch.mock.calls
      .filter(([path, init]) => init?.method === "POST" && path === "/tournaments/t1/pods/d1-p1/timer")
      .map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies).toEqual([{ minutes: 600 }, { minutes: 600 }]);
  });
  it("the resolve dialog shows the server message and stays open when the correction is rejected", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("\u23F3"));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    const twoZero = within(dialog).getByRole("button", { name: "2 : 0" });
    await user.click(twoZero);

    const resolve = hold("POST /tournaments/t1/drafts/d1/matches/m1/resolve");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.setResult }));
    await act(async () => resolve.reject(new Error("Match gehört nicht zu diesem Draft")));

    expect(within(dialog).getByText("Match gehört nicht zu diesem Draft")).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: de.adminTournament.editMatch })).toBeInTheDocument();
    expect(twoZero).toHaveAttribute("aria-pressed", "true");
    expect(within(dialog).getByRole("button", { name: de.adminTournament.setResult })).toBeEnabled();

    // Closed and opened again: the old message is gone.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await user.click(screen.getByText("\u23F3"));
    const reopened = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(reopened).queryByText("Match gehört nicht zu diesem Draft")).not.toBeInTheDocument();
  });

  it("keeps a locked result read-only until 'Trotzdem korrigieren'", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [{ ...match("d1"), reported: true, player1_wins: 2, player2_wins: 0, editable: false }] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("2–0"));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(dialog).getByText(de.adminTournament.matchReadonly)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "2 : 0" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: de.scorePicker.other })).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: de.adminTournament.setResult })).not.toBeInTheDocument();
    expect(within(dialog).queryByText(de.adminTournament.correctionHint)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.correctAnyway }));
    expect(within(dialog).getByRole("button", { name: "2 : 0" })).toBeEnabled();
    expect(within(dialog).getByRole("button", { name: de.scorePicker.other })).toBeEnabled();
  });

  it("sends force after 'Trotzdem korrigieren'", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [{ ...match("d1"), reported: true, player1_wins: 2, player2_wins: 0, editable: false }] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("2–0"));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.correctAnyway }));
    expect(within(dialog).getByText(/Bereits erzeugte Pairings späterer Runden bleiben unverändert\./)).toBeInTheDocument();
    expect(within(dialog).queryByText(de.adminTournament.matchReadonly)).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "0 : 2" }));
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.setResult }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const bodies = mockFetch.mock.calls
      .filter(([path, init]) => init?.method === "POST" && path === "/tournaments/t1/drafts/d1/matches/m1/resolve")
      .map(([, init]) => String(init?.body));
    expect(bodies).toEqual(['{"player1_wins":0,"player2_wins":2,"force":true}']);
  });

  it("does not send force for an editable match", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: /Swiss 1/ }));
    await user.click(screen.getByText("⏳"));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.editMatch });
    expect(within(dialog).queryByRole("button", { name: de.adminTournament.correctAnyway })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "2 : 0" }));
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.setResult }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const bodies = mockFetch.mock.calls
      .filter(([path, init]) => init?.method === "POST" && path === "/tournaments/t1/drafts/d1/matches/m1/resolve")
      .map(([, init]) => String(init?.body));
    expect(bodies).toEqual(['{"player1_wins":2,"player2_wins":0}']);
  });

  it("keeps a paused timer: its controls stay and no new pod timer is offered", async () => {
    const d1 = draft("d1", 1);
    d1.pods[0] = { ...d1.pods[0], timer_ends_at: null, timer_paused_remaining: -125 };
    drafts = [d1];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();

    expect(await screen.findByText("-2:05")).toBeInTheDocument();
    expect(screen.getByText(de.timer.paused)).toBeInTheDocument();
    // Only the input for all pods is left; the pod's own is hidden.
    expect(screen.getAllByDisplayValue("50m")).toHaveLength(1);

    const draftsLoads = calls("GET /tournaments/t1/drafts");
    await user.click(screen.getByRole("button", { name: de.timer.resume }));
    await waitFor(() => expect(calls("GET /tournaments/t1/drafts")).toBe(draftsLoads + 1));
    expect(calls("POST /tournaments/t1/pods/d1-p1/timer/resume")).toBe(1);

    await user.click(screen.getByRole("button", { name: de.common.cancel }));
    expect(await screen.findByRole("dialog", { name: de.adminTournament.cancelTimer })).toBeInTheDocument();
  });

  it("the timer for all pods leaves pods with a timer alone", async () => {
    const d1 = draft("d1", 1);
    d1.pods = [
      { ...d1.pods[0], timer_ends_at: null, timer_paused_remaining: 300 },
      { ...d1.pods[0], id: "d1-p2", pod_number: 2, timer_ends_at: null, timer_paused_remaining: null },
    ];
    drafts = [d1];
    matches = { d1: [match("d1"), { ...match("d1"), id: "m2", pod_id: "d1-p2" }] };
    const user = await openDraftsTab();
    await screen.findByText(de.timer.paused);

    // The pod without a timer offers its own input; the last button is the one for all pods.
    const buttons = await screen.findAllByRole("button", { name: de.adminTournament.timer });
    await user.click(buttons[buttons.length - 1]);

    await waitFor(() => expect(calls("POST /tournaments/t1/pods/d1-p2/timer")).toBe(1));
    expect(calls("POST /tournaments/t1/pods/d1-p1/timer")).toBe(0);
  });

  it("the timer for all pods is disabled once every pod has a timer", async () => {
    const d1 = draft("d1", 1);
    d1.pods[0] = { ...d1.pods[0], timer_ends_at: null, timer_paused_remaining: 300 };
    drafts = [d1];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await screen.findByText(de.timer.paused);

    const button = screen.getByRole("button", { name: de.adminTournament.timer });
    expect(button).toBeDisabled();
    await user.click(button);
    expect(calls("POST /tournaments/t1/pods/d1-p1/timer")).toBe(0);
  });

  it("the timer buttons are disabled while the minutes field is empty", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await waitFor(() => expect(screen.getAllByDisplayValue("50m")).toHaveLength(2));
    const inputs = screen.getAllByDisplayValue("50m");
    const buttons = screen.getAllByRole("button", { name: de.adminTournament.timer });

    for (const [i, input] of inputs.entries()) {
      await user.clear(input);
      await user.tab();
      expect(buttons[i]).toBeDisabled();
      await user.click(buttons[i]);
    }
    expect(calls("POST /tournaments/t1/pods/d1-p1/timer")).toBe(0);

    await user.type(inputs[0], "30");
    expect(buttons[0]).toBeEnabled();
  });
});

async function openPlayersTab() {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole("tab", { name: new RegExp(`^${de.adminTournament.players}`) }));
  return user;
}

/** The row of a player in the players table. */
function playerRow(name: string) {
  return screen.getByRole("cell", { name: new RegExp(`^${name}`) }).closest("tr")!;
}

describe("AdminTournament players", () => {
  it("asks before dropping a player", async () => {
    const user = await openPlayersTab();
    await user.click(within(playerRow("eva")).getByRole("button", { name: "Drop" }));

    const dialog = await screen.findByRole("dialog", { name: "eva austragen?" });
    expect(within(dialog).getByText("Alle Karten sind beim Admin abzugeben, und das wird geprüft.")).toBeInTheDocument();
    expect(calls("PATCH /tournaments/t1/players/tp2/drop")).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Austragen" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls("PATCH /tournaments/t1/players/tp2/drop")).toBe(1);
    expect(calls("PATCH /tournaments/t1/players/tp1/drop")).toBe(0);
  });

  it("the drop button is large enough to tap", async () => {
    await openPlayersTab();
    const button = await waitFor(() => within(playerRow("eva")).getByRole("button", { name: "Drop" }));
    expect(button).toHaveAttribute("data-size", "sm");
  });

  it("shows a failed drop in the dialog", async () => {
    const user = await openPlayersTab();
    await user.click(within(playerRow("max")).getByRole("button", { name: "Drop" }));
    const dialog = await screen.findByRole("dialog", { name: "max austragen?" });

    const drop = hold("PATCH /tournaments/t1/players/tp1/drop");
    await user.click(within(dialog).getByRole("button", { name: "Austragen" }));
    await act(async () => drop.reject(new ApiError(400, null)));

    expect(within(dialog).getByText(/^Austragen fehlgeschlagen: /)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "max austragen?" })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Austragen" })).toBeEnabled();
  });

  it("shows a player's signup answers", async () => {
    tournament = {
      ...tournamentBase,
      signup_questions: [{
        id: "q1",
        kind: "text",
        text_de: "Womit spielst du?",
        text_en: "What do you play?",
        help_de: "",
        help_en: "",
        required: true,
        options: [],
      }],
    };
    signupAnswers = [{
      tournament_player_id: "tp1",
      username: "max",
      answers: [{
        question_id: "q1", question_de: "Womit spielst du?", question_en: "What do you play?", text: "Burn",
      }],
    }];
    const user = await openPlayersTab();
    await user.click(await screen.findByRole("button", { name: de.adminTournament.showAnswers }));

    expect(await screen.findByText("Burn")).toBeInTheDocument();
    expect(screen.getByText("Womit spielst du?")).toBeInTheDocument();
    // The player without answers shows a dash instead of a button.
    expect(within(playerRow("eva")).queryByRole("button", { name: de.adminTournament.showAnswers })).toBeNull();
  });

  it("reloads the players on player_dropped", async () => {
    await openPlayersTab();
    await screen.findByRole("cell", { name: /^eva/ });
    const before = calls("GET /tournaments/t1");

    await act(async () => sendEvent({ event: "player_dropped", data: { tournament_player_id: "tp2" } }));
    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 1));

    await act(async () => sendEvent({ event: "reconnected", data: {} }));
    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 2));
  });

  it("reloads on player_joined", async () => {
    renderPage();
    await screen.findByText(`${window.location.origin}/join/tok1`);
    const before = calls("GET /tournaments/t1");

    tournament = { ...tournamentBase, player_count: 3 };
    await act(async () => sendEvent({ event: "player_joined", data: { tournament_player_id: "tp3" } }));
    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 1));
    expect(await screen.findByRole("tab", { name: `${de.adminTournament.players} (3)` })).toBeInTheDocument();
  });

  it("marks guests in the players tab", async () => {
    tournament = {
      ...tournamentBase,
      is_casual: true,
      players: tournamentBase.players.map((p) => ({ ...p, is_guest: p.id === "tp2" })),
    };
    await openPlayersTab();

    const eva = await waitFor(() => playerRow("eva"));
    expect(within(eva).getByText(de.adminTournament.guest)).toBeInTheDocument();
    expect(within(playerRow("max")).queryByText(de.adminTournament.guest)).not.toBeInTheDocument();
  });

  it("a drop while another tab is open shows up in the players tab", async () => {
    const user = await openDraftsTab();
    await screen.findByRole("button", { name: de.adminTournament.generateDraft });
    const before = calls("GET /tournaments/t1");

    tournament = {
      ...tournamentBase,
      players: tournamentBase.players.map((p) => (p.id === "tp2" ? { ...p, dropped: true } : p)),
    };
    await act(async () => sendEvent({ event: "player_dropped", data: { tournament_player_id: "tp2" } }));
    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 1));

    await user.click(screen.getByRole("tab", { name: new RegExp(`^${de.adminTournament.players}`) }));
    const row = await waitFor(() => playerRow("eva"));
    expect(within(row).getByText("Dropped")).toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Drop" })).not.toBeInTheDocument();
    expect(within(playerRow("max")).getByRole("button", { name: "Drop" })).toBeInTheDocument();
  });
});

describe("AdminTournament signup flow", () => {
  it("shows only the signup flow checkbox when the flag is off", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: false, signup_questions: [regularQuestion] };
    renderPage();

    const toggle = await screen.findByRole("switch", { name: de.adminTournament.signupFlowEnabled });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(de.adminTournament.signupFlowTitle)).toBeInTheDocument();
    expect(calls("GET /tournaments/t1/signup-settings")).toBe(1);
    expect(screen.queryByText(de.adminTournament.signupQuestions)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(de.adminTournament.mailAddress)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(de.adminTournament.mailHost)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(de.adminTournament.paymentDeadlineHours)).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: de.adminTournament.signupAnswers })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: de.adminTournament.pendingSignups })).not.toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: de.adminTournament.waitlist })).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/pending-signups")).toBe(0);
    expect(calls("GET /tournaments/t1/waitlist")).toBe(0);
  });

  it("shows questions card when the flag is on", async () => {
    tournament = {
      ...tournamentBase,
      signup_flow_enabled: true,
      signup_questions: [lockedEmailQuestion, lockedAmountQuestion, regularQuestion],
    };
    signupSettings = makeSignupSettings({ enabled: true });
    renderPage();

    const flowTitle = await screen.findByText(de.adminTournament.signupFlowTitle);
    const questionsTitle = screen.getByText(de.adminTournament.signupQuestions);
    expect(flowTitle.compareDocumentPosition(questionsTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText(de.adminTournament.signupQuestionLocked)).toHaveLength(2);
    expect(await screen.findByRole("tab", { name: `${de.adminTournament.pendingSignups} (0)` })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: `${de.adminTournament.waitlist} (0)` })).toBeInTheDocument();
  });

  it("shows the number of pending signups and waitlist entries on the tabs", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    pendingRows = [{
      id: "p1", username: "Anna", email: "anna@example.com", expires_at: "2026-12-29T17:04:00Z",
    }];
    waitlistRows = [{
      id: "w1", username: "Bea", email: "b@example.com", position: 1, created_at: "2026-12-28T17:04:00Z",
    }];
    renderPage();

    expect(await screen.findByRole("tab", { name: `${de.adminTournament.pendingSignups} (1)` })).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: `${de.adminTournament.waitlist} (1)` })).toBeInTheDocument();
  });

  it("updates the pending count after deleting an entry", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    pendingRows = [{
      id: "p1", username: "Anna", email: "anna@example.com", expires_at: "2026-12-29T17:04:00Z",
    }];
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: `${de.adminTournament.pendingSignups} (1)` }));

    const table = await screen.findByRole("table");
    const row = within(table).getByRole("row", { name: /Anna/ });
    await user.click(within(row).getByRole("button", { name: de.adminTournament.pendingDelete }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.pendingDelete }));

    expect(await screen.findByRole("tab", { name: `${de.adminTournament.pendingSignups} (0)` })).toBeInTheDocument();
  });

  it("updates the waitlist count after deleting an entry", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    waitlistRows = [{
      id: "w1", username: "Bea", email: "b@example.com", position: 1, created_at: "2026-12-28T17:04:00Z",
    }];
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: `${de.adminTournament.waitlist} (1)` }));

    const table = await screen.findByRole("table");
    const row = within(table).getByRole("row", { name: /Bea/ });
    await user.click(within(row).getByRole("button", { name: de.adminTournament.waitlistDelete }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.waitlistDelete }));

    expect(await screen.findByRole("tab", { name: `${de.adminTournament.waitlist} (0)` })).toBeInTheDocument();
  });
});

describe("AdminTournament payments", () => {
  const enabledSettings = makeSignupSettings({ enabled: true, payment_deadline_hours: 168 });

  it("toggles paid and marks overdue players", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: true, overoverdue: false, deadline: "2026-12-08T10:00:00Z",
      },
      {
        tp_id: "tp2", username: "eva", paid: true, confirmed_at: "2026-12-20T10:00:00Z",
        overdue: false, overoverdue: false, deadline: "2026-12-27T10:00:00Z",
      },
    ];
    const user = await openPlayersTab();

    expect(await screen.findByRole("columnheader", { name: de.adminTournament.playerPaid })).toBeInTheDocument();
    expect(calls("GET /tournaments/t1/payment-status")).toBe(1);
    const maxRow = await waitFor(() => playerRow("max"));
    const evaRow = playerRow("eva");
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent);
    const statusColumn = headers.indexOf("Status");
    const dueColumn = headers.indexOf(de.adminTournament.playerPaymentDue);
    const maxCells = within(maxRow).getAllByRole("cell");
    const evaCells = within(evaRow).getAllByRole("cell");
    expect(maxCells[statusColumn]).toHaveTextContent(de.common.active);
    expect(within(maxCells[statusColumn]).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
    expect(within(maxCells[0]).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
    const maxOverdueBadge = within(maxCells[dueColumn]).getByText(de.adminTournament.playerOverdue);
    const maxDueDate = within(maxCells[dueColumn]).getByText("08.12.2026, 11:00");
    expect(maxOverdueBadge.compareDocumentPosition(maxDueDate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(evaCells[statusColumn]).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
    expect(within(evaCells[dueColumn]).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
    const maxSwitch = within(maxRow).getByRole("switch", { name: de.adminTournament.playerPaid });
    const evaSwitch = within(evaRow).getByRole("switch", { name: de.adminTournament.playerPaid });
    expect(maxSwitch).not.toBeChecked();
    expect(evaSwitch).toBeChecked();

    await user.click(maxSwitch);

    await waitFor(() => expect(calls("PATCH /tournaments/t1/players/tp1/paid")).toBe(1));
    const patch = mockFetch.mock.calls.find(
      ([path, init]) => path === "/tournaments/t1/players/tp1/paid" && init?.method === "PATCH"
    );
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ paid: true });
    await waitFor(() => expect(calls("GET /tournaments/t1/payment-status")).toBe(2));
    await waitFor(() => expect(within(playerRow("max")).getByRole(
      "switch", { name: de.adminTournament.playerPaid }
    )).toBeChecked());
    const maxCellsAfter = within(playerRow("max")).getAllByRole("cell");
    expect(maxCellsAfter[statusColumn]).toHaveTextContent(de.common.active);
    expect(within(maxCellsAfter[dueColumn]).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
    expect(within(maxCellsAfter[dueColumn]).getByText("08.12.2026, 11:00")).toBeInTheDocument();
  });

  it("shows the payment due date from confirmation plus the deadline", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: true, overoverdue: false, deadline: "2026-12-08T10:00:00Z",
      },
      {
        tp_id: "tp2", username: "eva", paid: false, confirmed_at: "2026-12-20T10:00:00Z",
        overdue: false, overoverdue: false, deadline: "2026-12-27T10:00:00Z",
      },
    ];
    await openPlayersTab();

    expect(await screen.findByRole("columnheader", {
      name: de.adminTournament.playerPaymentDue,
    })).toBeInTheDocument();
    const maxRow = await waitFor(() => playerRow("max"));
    expect(within(maxRow).getByText("08.12.2026, 11:00")).toBeInTheDocument();
    expect(within(playerRow("eva")).getByText("27.12.2026, 11:00")).toBeInTheDocument();
  });

  it("shows the overoverdue badge with the latest deadline", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: true, overoverdue: true, deadline: "2026-12-05T11:00:00Z",
      },
    ];
    await openPlayersTab();

    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent);
    const dueColumn = headers.indexOf(de.adminTournament.playerPaymentDue);
    const maxRow = await waitFor(() => playerRow("max"));
    const dueCell = within(maxRow).getAllByRole("cell")[dueColumn];
    expect(within(dueCell).getByText(de.adminTournament.playerOveroverdue)).toBeInTheDocument();
    expect(within(dueCell).getByText("05.12.2026, 12:00")).toBeInTheDocument();
    expect(within(dueCell).queryByText(de.adminTournament.playerOverdue)).not.toBeInTheDocument();
  });

  it("sends the payment reminder to overdue players", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: true, overoverdue: false, deadline: "2026-12-08T10:00:00Z",
      },
      {
        tp_id: "tp2", username: "eva", paid: false, confirmed_at: "2026-12-20T10:00:00Z",
        overdue: false, overoverdue: false, deadline: "2026-12-27T10:00:00Z",
      },
    ];
    const user = await openPlayersTab();

    const input = await screen.findByLabelText(de.adminTournament.paymentReminderHours, { exact: false });
    expect(input).toHaveValue("48");
    await user.click(screen.getByRole("button", { name: de.adminTournament.paymentReminderSend }));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    expect(within(dialog).getByText(i18n.t("adminTournament.paymentReminderText", {
      count: 1,
      hours: 48,
    }))).toBeInTheDocument();

    const post = hold("POST /tournaments/t1/payment-reminder");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.paymentReminderSend }));
    await waitFor(() => expect(calls("POST /tournaments/t1/payment-reminder")).toBe(1));
    const request = mockFetch.mock.calls.find(
      ([path, init]) => path === "/tournaments/t1/payment-reminder" && init?.method === "POST"
    );
    expect(JSON.parse(String(request?.[1]?.body))).toEqual({ deadline_hours: 48 });

    const statusCalls = calls("GET /tournaments/t1/payment-status");
    await act(async () => post.resolve({ sent: 1, failed: [] }));
    expect(await within(dialog).findByText(i18n.t("adminTournament.paymentReminderSent", { count: 1 }))).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.paymentReminderClose }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    await waitFor(() => expect(calls("GET /tournaments/t1/payment-status")).toBeGreaterThan(statusCalls));
  });

  it("lists failed addresses in the reminder result", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: true, overoverdue: false, deadline: "2026-12-08T10:00:00Z",
      },
    ];
    const user = await openPlayersTab();
    await user.click(screen.getByRole("button", { name: de.adminTournament.paymentReminderSend }));

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    const post = hold("POST /tournaments/t1/payment-reminder");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.paymentReminderSend }));
    await act(async () => post.resolve({
      sent: 1,
      failed: [{ username: "eva", email: "eva@example.com" }],
    }));

    expect(await within(dialog).findByText(de.adminTournament.paymentReminderFailed)).toBeInTheDocument();
    expect(within(dialog).getByText("eva@example.com")).toBeInTheDocument();
  });

  it("disables the reminder button when no entry is overdue", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: true, confirmed_at: "2026-12-01T10:00:00Z",
        overdue: false, overoverdue: false, deadline: "2026-12-08T10:00:00Z",
      },
    ];
    await openPlayersTab();

    expect(await screen.findByRole("button", { name: de.adminTournament.paymentReminderSend })).toBeDisabled();
  });

  it("shows no payment due date without a confirmation date", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: true };
    signupSettings = enabledSettings;
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: null,
        overdue: false, overoverdue: false, deadline: null,
      },
    ];
    await openPlayersTab();

    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent);
    const dueColumn = headers.indexOf(de.adminTournament.playerPaymentDue);
    const maxRow = await waitFor(() => playerRow("max"));
    expect(within(maxRow).getAllByRole("cell")[dueColumn]).toHaveTextContent("—");
  });

  it("shows no paid switch for a dropped player", async () => {
    signupSettings = enabledSettings;
    tournament = {
      ...tournamentBase,
      signup_flow_enabled: true,
      players: tournamentBase.players.map((p) => (p.id === "tp2" ? { ...p, dropped: true } : p)),
    };
    paymentStatus = [
      {
        tp_id: "tp1", username: "max", paid: false, confirmed_at: null,
        overdue: false, overoverdue: false, deadline: null,
      },
      {
        tp_id: "tp2", username: "eva", paid: true, confirmed_at: null,
        overdue: false, overoverdue: false, deadline: null,
      },
    ];
    await openPlayersTab();

    const evaRow = await waitFor(() => playerRow("eva"));
    expect(within(evaRow).queryByRole("switch")).not.toBeInTheDocument();
    expect(within(playerRow("max")).getByRole(
      "switch", { name: de.adminTournament.playerPaid }
    )).toBeInTheDocument();
  });

  it("hides the paid column when the flag is off", async () => {
    tournament = { ...tournamentBase, signup_flow_enabled: false };
    signupSettings = makeSignupSettings({ payment_deadline_hours: 168 });
    await openPlayersTab();

    await screen.findByRole("cell", { name: /^max/ });
    expect(screen.queryByRole("columnheader", { name: de.adminTournament.playerPaid })).not.toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: de.adminTournament.playerPaid })).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/payment-status")).toBe(0);
  });
});

describe("AdminTournament signup answers", () => {
  const questions = [{
    id: "q1", kind: "text" as const, text_de: "Womit spielst du?", text_en: "What do you play?",
    help_de: "", help_en: "", required: true, options: [],
  }];

  it("only offers the answers tab when there are signup questions", async () => {
    renderPage();
    await screen.findByRole("tab", { name: de.adminTournament.overview });

    expect(screen.queryByRole("tab", { name: de.adminTournament.signupAnswers })).not.toBeInTheDocument();
  });

  it("shows players as rows and questions as columns", async () => {
    tournament = { ...tournamentBase, signup_questions: questions };
    signupAnswers = [{
      tournament_player_id: "tp1",
      username: "max",
      answers: [{
        question_id: "q1", question_de: "Womit spielst du?", question_en: "What do you play?", text: "Burn",
      }],
    }];
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.adminTournament.signupAnswers }));

    const header = await screen.findByRole("columnheader", { name: "Womit spielst du?" });
    const table = header.closest("table")!;
    expect(within(table).getByRole("row", { name: /^max/ })).toHaveTextContent("Burn");
    // No answer from eva, but she still has a row.
    expect(within(table).getByRole("row", { name: /^eva/ }).querySelectorAll("td")[1]).toBeEmptyDOMElement();
  });
});

describe("AdminTournament waiting list", () => {
  it("renders the waitlist tab", async () => {
    tournament = {
      ...tournamentBase,
      capacity: 1,
      signup_flow_enabled: true,
      confirm_expiry_hours: 48,
    } as TournamentDetail;
    waitlistRows = [{
      id: "w1",
      username: "Bea",
      email: "b@example.com",
      position: 1,
      created_at: "2026-12-28T17:04:00Z",
    }];
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("tab", { name: `${de.adminTournament.waitlist} (1)` }));

    expect(await screen.findByText("Bea")).toBeInTheDocument();
    expect(screen.getByText("b@example.com")).toBeInTheDocument();
    expect(calls("GET /tournaments/t1/waitlist")).toBe(1);
    expect(screen.getByRole("columnheader", { name: de.adminTournament.waitlistPosition })).toBeInTheDocument();
  });

  it("saves the capacity with the signup settings", async () => {
    tournament = {
      ...tournamentBase,
      capacity: null,
      signup_flow_enabled: true,
      confirm_expiry_hours: 48,
    } as TournamentDetail;
    signupSettings = makeSignupSettings({
      enabled: true,
      mail_address: "turnier@example.org",
      mail_host: "smtp.example.org",
      mail_port: 465,
      password_set: true,
      payment_deadline_hours: 168,
      subject: "Betreff",
      body: "Bank: Test",
    });
    const user = userEvent.setup();
    renderPage();

    await waitFor(() => expect(screen.getByLabelText(de.adminTournament.mailHost, { exact: false }))
      .toHaveValue("smtp.example.org"));
    const capacity = screen.getByLabelText(de.adminTournament.capacity);
    await user.clear(capacity);
    await user.type(capacity, "5");
    const card = capacity.closest(".mantine-Card-root") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(calls("PUT /tournaments/t1/signup-settings")).toBe(1));
    const put = mockFetch.mock.calls.find(
      ([path, init]) => path === "/tournaments/t1/signup-settings" && init?.method === "PUT"
    );
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      enabled: true,
      mail_address: "turnier@example.org",
      mail_host: "smtp.example.org",
      mail_port: 465,
      confirm_expiry_hours: 48,
      capacity: 5,
      payment_deadline_hours: 168,
      last_chance_hours: 6,
      subject: "Betreff",
      body: "Bank: Test",
    });
  });
});

describe("AdminTournament rescue", () => {
  // jsdom has no layout, so Mantine hides the menu dropdown as if its target
  // were off screen; its items are only found with `hidden: true`.
  const item = (name: string) => screen.findByRole("menuitem", { name, hidden: true });
  const noItem = (name: string) => screen.queryByRole("menuitem", { name, hidden: true });

  it("offers the round reset on the latest draft", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    matches = { d1: [match("d1")], d2: [match("d2")] };
    const user = await openDraftsTab();

    await user.click(await screen.findByRole("button", { name: de.rescue.podActions }));
    expect(await item(de.rescue.resetRound)).toBeInTheDocument();
    expect(await item(de.rescue.swapCube)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: de.rescue.resetDraft })).toHaveLength(1);
  });

  it("offers only the cube swap on an earlier draft", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    matches = { d1: [match("d1")], d2: [match("d2")] };
    const user = await openDraftsTab();
    // Close the latest draft and open the earlier one.
    await user.click(draftControl(2));
    await user.click(draftControl(1));
    await waitFor(() => expect(screen.getAllByRole("button", { name: de.rescue.podActions })).toHaveLength(1));

    await user.click(screen.getByRole("button", { name: de.rescue.podActions }));
    expect(await item(de.rescue.swapCube)).toBeInTheDocument();
    expect(noItem(de.rescue.resetRound)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.rescue.resetDraft })).not.toBeInTheDocument();
  });

  it("the draft reset and the pod menu are large enough to tap", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    await openDraftsTab();

    expect(await screen.findByRole("button", { name: de.rescue.resetDraft })).toHaveAttribute("data-size", "sm");
    expect(screen.getByRole("button", { name: de.rescue.podActions })).toHaveAttribute("data-size", "lg");
  });

  it("offers no reset once the tournament is finished", async () => {
    tournament = { ...tournamentBase, status: "FINISHED" } as TournamentDetail;
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();

    await user.click(await screen.findByRole("button", { name: de.rescue.podActions }));
    expect(await item(de.rescue.swapCube)).toBeInTheDocument();
    expect(noItem(de.rescue.resetRound)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.rescue.resetDraft })).not.toBeInTheDocument();
  });

  it("resets the latest draft and reloads the draft that is active again", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    matches = { d1: [match("d1")], d2: [match("d2")] };
    const user = await openDraftsTab();

    await user.click(await screen.findByRole("button", { name: de.rescue.resetDraft }));
    const dialog = await screen.findByRole("dialog", { name: de.rescue.resetDraftTitle });
    const d1Loads = calls("GET /tournaments/t1/drafts/d1/matches");
    drafts = [draft("d1", 1)];
    await user.click(within(dialog).getByRole("button", { name: de.rescue.reset }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls("POST /tournaments/t1/drafts/d2/reset")).toBe(1);
    expect(JSON.parse(String(mockFetch.mock.calls.find(([p]) => p === "/tournaments/t1/drafts/d2/reset")?.[1]?.body)))
      .toEqual({ force: false });
    expect(calls("GET /tournaments/t1/drafts/d1/matches")).toBe(d1Loads + 1);
    expect(screen.queryByRole("button", { name: /^Draft 2\b/ })).not.toBeInTheDocument();
  });

  it("shows the tournament status of the server after the first draft is reset", async () => {
    drafts = [draft("d1", 1)];
    const user = await openDraftsTab();
    expect(screen.getByText("DRAFTING")).toBeInTheDocument();

    await user.click(await screen.findByRole("button", { name: de.rescue.resetDraft }));
    const dialog = await screen.findByRole("dialog", { name: de.rescue.resetDraftTitle });
    drafts = [];
    tournament = { ...tournamentBase, status: "VOTING" } as TournamentDetail;
    await user.click(within(dialog).getByRole("button", { name: de.rescue.reset }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByText("VOTING")).toBeInTheDocument();
    expect(screen.queryByText("DRAFTING")).not.toBeInTheDocument();
  });

  it("offers no round reset for a pod whose round is gone", async () => {
    drafts = [draft("d1", 1)];
    matches = { d1: [match("d1")] };
    const user = await openDraftsTab();
    await user.click(await screen.findByRole("button", { name: de.rescue.podActions }));
    await user.click(await item(de.rescue.resetRound));
    expect(await screen.findByRole("dialog", { name: de.rescue.resetRoundTitle })).toBeInTheDocument();

    // Another window reset the round meanwhile.
    matches = { d1: [] };
    await act(async () => sendEvent({ event: "round_reset", data: { draft_id: "d1", pod_id: "d1-p1" } }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });
});

describe("AdminTournament standings", () => {
  async function openStandingsTab() {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.adminTournament.standings }));
    await screen.findByRole("cell", { name: /^max/ });
    return user;
  }

  it("standings tab offers the pod view", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    const user = await openStandingsTab();
    expect(screen.getByRole("button", { name: de.adminTournament.standingsPdf })).toBeInTheDocument();

    await user.click(screen.getByText(de.standings.modePods));

    expect(await screen.findByText("Pod 1 · Vintage")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.adminTournament.standingsPdf })).not.toBeInTheDocument();
    expect(screen.queryByText(de.podStandings.yourPod)).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/drafts/d2/standings")).toBe(1);
  });

  it("standings tab reloads via the page's connection", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    const user = await openStandingsTab();
    await user.click(screen.getByText(de.standings.modePods));
    await screen.findByText("Pod 1 · Vintage");
    // Only the main page listens; the tab opens no connection of its own.
    expect(eventHandlers.size).toBe(1);
    const standingsBefore = calls("GET /tournaments/t1/standings");
    const draftsBefore = calls("GET /tournaments/t1/drafts");
    const podsBefore = calls("GET /tournaments/t1/drafts/d2/standings");

    await act(async () => sendEvent({ event: "match_reported", data: {} }));

    await waitFor(() => expect(calls("GET /tournaments/t1/drafts/d2/standings")).toBe(podsBefore + 1));
    expect(calls("GET /tournaments/t1/standings")).toBe(standingsBefore + 1);
    expect(calls("GET /tournaments/t1/drafts")).toBe(draftsBefore + 1);
  });

  it("standings tab loads the drafts only once Pods is chosen", async () => {
    drafts = [draft("d1", 1), draft("d2", 2)];
    const user = await openStandingsTab();
    const draftsBefore = calls("GET /tournaments/t1/drafts");
    const standingsBefore = calls("GET /tournaments/t1/standings");

    await act(async () => sendEvent({ event: "match_reported", data: {} }));
    await waitFor(() => expect(calls("GET /tournaments/t1/standings")).toBe(standingsBefore + 1));
    expect(calls("GET /tournaments/t1/drafts")).toBe(draftsBefore);

    await user.click(screen.getByText(de.standings.modePods));
    await screen.findByText("Pod 1 · Vintage");
    expect(calls("GET /tournaments/t1/drafts")).toBe(draftsBefore + 1);
  });

  it("standings tab shows a failed first load, not an empty table", async () => {
    const failing = hold("GET /tournaments/t1/standings");
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.adminTournament.standings }));
    await act(async () => failing.reject(new ApiError(500, "boom")));

    expect(await screen.findByText(de.standings.loadFailed)).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();
    expect(screen.queryByText(de.adminTournament.noStandings)).not.toBeInTheDocument();
  });

  it("standings tab keeps the last table on a failed reload", async () => {
    await openStandingsTab();
    const failing = hold("GET /tournaments/t1/standings");

    await act(async () => sendEvent({ event: "match_reported", data: {} }));
    await act(async () => failing.reject(new ApiError(500, "boom")));

    expect(await screen.findByText(de.standings.loadFailed)).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: /^max/ })).toBeInTheDocument();
  });

  it("standings tab does not reload on events that do not touch the standings", async () => {
    await openStandingsTab();
    const before = calls("GET /tournaments/t1/standings");

    await act(async () => sendEvent({ event: "timer_update", data: {} }));

    expect(calls("GET /tournaments/t1/standings")).toBe(before);
  });
});

describe("AdminTournament casual", () => {
  const casual = { ...tournamentBase, status: "SETUP", is_casual: true } as TournamentDetail;
  const withCube = {
    ...casual,
    cubes: [{ id: "tc1", cube_id: "c1", cube_name: "Vintage", cube_description: null, max_players: null }],
  } as unknown as TournamentDetail;

  it("offers no VOTING status for casual", async () => {
    tournament = casual;
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(statusSelect()).toHaveValue("SETUP"));
    expect(screen.getByText(de.adminTournament.casual)).toBeInTheDocument();

    await user.click(statusSelect());
    expect(await screen.findByRole("option", { name: "DRAFTING", hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "VOTING", hidden: true })).not.toBeInTheDocument();
  });

  it("still offers VOTING and no type row for a normal tournament", async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(statusSelect()).toHaveValue("DRAFTING"));
    expect(screen.queryByText(de.adminTournament.casual)).not.toBeInTheDocument();

    await user.click(statusSelect());
    expect(await screen.findByRole("option", { name: "VOTING", hidden: true })).toBeInTheDocument();
  });

  it("shows the join link card on the overview", async () => {
    tournament = casual;
    renderPage();

    expect(await screen.findByText(`${window.location.origin}/join/tok1`)).toBeInTheDocument();
  });

  it("shows the optimizer card in the overview", async () => {
    renderPage();

    expect(await screen.findByText(de.optimizerConfig.title)).toBeInTheDocument();
    expect(await screen.findByRole("textbox", { name: "score_want" })).toHaveValue("5");
  });

  it("hides the optimizer card for a casual tournament", async () => {
    tournament = casual;
    renderPage();

    await waitFor(() => expect(statusSelect()).toHaveValue("SETUP"));
    expect(screen.queryByText(de.optimizerConfig.title)).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/optimizer-config")).toBe(0);
  });

  it("offers no second cube and no votes for a casual tournament with a cube", async () => {
    tournament = withCube;
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.common.cubes }));

    expect(await screen.findByText("Vintage")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText(de.admin.addCube)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.adminTournament.newCube })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: de.adminTournament.votes })).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/votes/summary")).toBe(0);
  });

  /** Photo status with max listed but without photos, so his badge would show a camera. */
  function withPlayerPhotoStatus() {
    const base = mockFetch.getMockImplementation()!;
    const status: DraftPhotoStatus = {
      ...NO_PHOTOS,
      players: [{ tournament_player_id: "tp1", user_id: "u1", username: "max", pool: [], deck: [], returned: [] }],
    };
    mockFetch.mockImplementation(async (path: string, init?: RequestInit) =>
      (path.endsWith("/photos/status") ? status : base(path, init)) as never);
  }

  it("casual drafts tab hides photo status", async () => {
    tournament = { ...casual, status: "DRAFTING", is_test: true } as TournamentDetail;
    drafts = [draft("d1", 1)];
    withPlayerPhotoStatus();
    const user = await openDraftsTab();

    expect(await screen.findByRole("button", { name: de.adminTournament.pairings })).toBeInTheDocument();
    await act(async () => {});
    expect(screen.queryByText(new RegExp(`${de.adminTournament.ready}$`))).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.adminTournament.simulatePhotos })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.adminTournament.simulatePhotosIncomplete })).not.toBeInTheDocument();
    expect(document.querySelector(".tabler-icon-camera, .tabler-icon-camera-off")).toBeNull();

    // The player badge opens no photo preview.
    await user.click(screen.getByText("max"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("normal drafts tab keeps the photo status", async () => {
    tournament = { ...tournamentBase, is_test: true } as TournamentDetail;
    drafts = [draft("d1", 1)];
    withPlayerPhotoStatus();
    const user = await openDraftsTab();

    expect(await screen.findByText(`0/2 ${de.adminTournament.ready}`)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: de.adminTournament.simulatePhotos })).toBeInTheDocument();
    expect(document.querySelector(".tabler-icon-camera-off")).not.toBeNull();

    await user.click(screen.getByText("max"));
    expect(await screen.findByRole("dialog", { name: "max" })).toBeInTheDocument();
  });

  it("casual drafts tab loads neither votes nor photo status", async () => {
    tournament = { ...casual, status: "DRAFTING" } as TournamentDetail;
    drafts = [draft("d1", 1)];
    await openDraftsTab();

    expect(await screen.findByRole("button", { name: de.adminTournament.pairings })).toBeInTheDocument();
    await waitFor(() => expect(calls("GET /tournaments/t1/drafts/d1/matches")).toBe(1));
    expect(calls("GET /tournaments/t1/votes/summary")).toBe(0);
    expect(calls("GET /tournaments/t1/drafts/d1/photos/status")).toBe(0);
  });

  it("generating a draft reloads the tournament, so its new status shows", async () => {
    tournament = casual;
    await openDraftsTab();
    const button = await screen.findByRole("button", { name: de.adminTournament.generateDraft });
    const before = calls("GET /tournaments/t1");

    drafts = [draft("d1", 1)];
    tournament = { ...casual, status: "DRAFTING" } as TournamentDetail;
    fireEvent.click(button);

    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 1));
    await waitFor(() => expect(button).toBeEnabled());
  });

  it("status_changed reloads the tournament", async () => {
    tournament = casual;
    renderPage();
    await screen.findByText(`${window.location.origin}/join/tok1`);
    const before = calls("GET /tournaments/t1");

    await act(async () => sendEvent({ event: "status_changed", data: { status: "DRAFTING" } }));

    await waitFor(() => expect(calls("GET /tournaments/t1")).toBe(before + 1));
  });

  it("casual players tab loads no votes and has no votes column", async () => {
    tournament = casual;
    await openPlayersTab();

    await waitFor(() => playerRow("eva"));
    expect(screen.queryByRole("columnheader", { name: de.adminTournament.votes })).not.toBeInTheDocument();
    expect(calls("GET /tournaments/t1/votes/summary")).toBe(0);
  });

  it("normal players tab keeps the votes column", async () => {
    await openPlayersTab();

    await waitFor(() => playerRow("eva"));
    expect(screen.getByRole("columnheader", { name: de.adminTournament.votes })).toBeInTheDocument();
  });

  it("still offers adding a cube to a normal tournament", async () => {
    tournament = { ...withCube, is_casual: false } as TournamentDetail;
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.common.cubes }));

    expect(await screen.findByPlaceholderText(de.admin.addCube)).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: de.adminTournament.votes })).toBeInTheDocument();
  });

  it("marks the new cube name as required", async () => {
    tournament = { ...withCube, is_casual: false } as TournamentDetail;
    const base = mockFetch.getMockImplementation();
    if (!base) throw new Error("expected mock implementation");
    mockFetch.mockImplementation(async (path: string, init?: RequestInit) => (
      path.startsWith("/cubes/cubecobra/")
        ? { name: "Vintage", image_url: null, artist: null, max_players: null }
        : base(path, init)
    ) as never);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("tab", { name: de.common.cubes }));
    await user.click(await screen.findByRole("button", { name: de.adminTournament.newCube }));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.createNewCube });
    await user.type(
      within(dialog).getByLabelText(de.adminTournament.cubeCobraId, { exact: false }),
      "abc",
    );
    await user.click(within(dialog).getByRole("button", { name: de.common.load }));
    expect(await within(dialog).findByLabelText(de.common.name, { exact: false })).toBeRequired();
  });
});

describe("AdminTournament access", () => {
  it("tells a non-manager they have no access", async () => {
    const denied = hold("GET /tournaments/t1/team");
    renderPage();
    await act(async () => denied.reject(new ApiError(403, "Kein Zugriff auf dieses Turnier")));

    expect(await screen.findByText(de.adminTournament.noAccess)).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
  });

  it("shows the team card in the overview", async () => {
    renderPage();

    expect(await screen.findByText("orga")).toBeInTheDocument();
    expect(screen.getByText("Olga Orga")).toBeInTheDocument();
    expect(screen.getByText(de.team.title)).toBeInTheDocument();
  });

  it("shows the area to a non-sysadmin without a way to move it", async () => {
    renderPage();
    await waitFor(() => expect(statusSelect()).toHaveValue("DRAFTING"));

    const areaRow = screen.getByRole("cell", { name: de.adminTournament.area }).closest("tr")!;
    expect(within(areaRow).getByText("Berlin")).toBeInTheDocument();
    expect(within(areaRow).queryByRole("textbox")).not.toBeInTheDocument();
    expect(calls("GET /areas")).toBe(0);
  });

  it("hides impersonation for non-sysadmins", async () => {
    await openPlayersTab();
    await waitFor(() => expect(playerRow("eva")).toBeInTheDocument());

    expect(screen.queryByRole("button", { name: de.adminTournament.impersonate })).not.toBeInTheDocument();
  });

  it("offers impersonation to a sysadmin", async () => {
    authUser = SYSADMIN;
    await openPlayersTab();

    expect(await within(playerRow("eva")).findByRole("button", { name: de.adminTournament.impersonate }))
      .toBeInTheDocument();
  });

  it("lets a sysadmin move the tournament", async () => {
    authUser = SYSADMIN;
    const user = userEvent.setup();
    renderPage();
    const areaSelect = await screen.findByRole("textbox", { name: de.adminTournament.area });
    await waitFor(() => expect(areaSelect).toHaveValue("Berlin"));

    await user.click(areaSelect);
    await user.click(await screen.findByRole("option", { name: "Hamburg", hidden: true }));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.moveTitle });
    // Nothing is sent before the question is answered.
    expect(calls("PATCH /tournaments/t1")).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.move }));

    await waitFor(() => expect(calls("PATCH /tournaments/t1")).toBe(1));
    const patch = mockFetch.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ area_id: "a2" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // The page reloads the tournament to show the new area.
    expect(calls("GET /tournaments/t1")).toBe(2);
  });

  it("does not move the tournament when the question is cancelled", async () => {
    authUser = SYSADMIN;
    const user = userEvent.setup();
    renderPage();
    const areaSelect = await screen.findByRole("textbox", { name: de.adminTournament.area });
    await waitFor(() => expect(areaSelect).toHaveValue("Berlin"));

    await user.click(areaSelect);
    await user.click(await screen.findByRole("option", { name: "Hamburg", hidden: true }));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.moveTitle });
    await user.click(within(dialog).getByRole("button", { name: de.common.cancel }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(calls("PATCH /tournaments/t1")).toBe(0);
    expect(areaSelect).toHaveValue("Berlin");
  });

  it("shows a failed move in the dialog", async () => {
    authUser = SYSADMIN;
    const user = userEvent.setup();
    renderPage();
    const areaSelect = await screen.findByRole("textbox", { name: de.adminTournament.area });
    await waitFor(() => expect(areaSelect).toHaveValue("Berlin"));
    await user.click(areaSelect);
    await user.click(await screen.findByRole("option", { name: "Hamburg", hidden: true }));
    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.moveTitle });

    const patch = hold("PATCH /tournaments/t1");
    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.move }));
    await act(async () => patch.reject(new ApiError(404, "Bereich nicht gefunden")));

    expect(await within(dialog).findByText(de.errors.server.areaNotFound)).toBeInTheDocument();
  });
});
