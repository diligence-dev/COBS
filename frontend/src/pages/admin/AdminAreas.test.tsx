import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { Area, AreaMember, UserSummary } from "../../api/types";
import type { AuthUser } from "../../hooks/useAuth";
import de from "../../i18n/de.json";
import { makeAuthUser } from "../../test/authUser";
import { renderWithProviders } from "../../test/render";
import { notifyError } from "../../utils/notify";
import { AdminAreas } from "./AdminAreas";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));
let authUser: AuthUser;
const refreshUser = vi.fn();
vi.mock("../../hooks/useAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useAuth")>();
  return { ...actual, useAuth: () => ({ user: authUser, refreshUser }) };
});
vi.mock("../../hooks/useIsMobile", () => ({ useIsMobile: () => false }));

const mockFetch = vi.mocked(apiFetch);
const mockNotifyError = vi.mocked(notifyError);

const ANNA: UserSummary = { id: "u1", username: "anna", first_name: "Anna", last_name: "Alt" };
const BEN: UserSummary = { id: "u2", username: "ben", first_name: "Ben", last_name: "Bau" };
const BERLIN: Area = { id: "a1", name: "Berlin", is_default: true, tournament_count: 3, my_role: null };
const HAMBURG: Area = { id: "a2", name: "Hamburg", is_default: false, tournament_count: 2, my_role: null };
const KOELN: Area = { id: "a3", name: "Köln", is_default: false, tournament_count: 0, my_role: null };

const SYSADMIN = makeAuthUser({ id: "u1", username: "anna", is_sysadmin: true, is_staff: true, can_create_tournaments: true });
/** Lead of Berlin, TO of Hamburg. */
const LEAD = makeAuthUser({
  id: "u1", username: "anna", is_staff: true, can_create_tournaments: true,
  area_roles: [
    { area_id: "a1", area_name: "Berlin", role: "LEAD" },
    { area_id: "a2", area_name: "Hamburg", role: "TO" },
  ],
});

/** The server's state; a "METHOD path" mapped to an Error rejects with it. */
let sysadmins: UserSummary[];
let areas: Area[];
let members: Record<string, AreaMember[]>;
let failures: Record<string, Error>;

function member(u: UserSummary, role: "LEAD" | "TO"): AreaMember {
  return { user_id: u.id, username: u.username, first_name: u.first_name, last_name: u.last_name, role };
}

beforeEach(() => {
  mockFetch.mockReset();
  mockNotifyError.mockReset();
  refreshUser.mockReset();
  refreshUser.mockResolvedValue(undefined);
  authUser = SYSADMIN;
  sysadmins = [ANNA, BEN];
  areas = [BERLIN, HAMBURG, KOELN];
  members = { a1: [member(ANNA, "LEAD")], a2: [], a3: [] };
  failures = {};
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const key = `${method} ${path}`;
    if (key in failures) throw failures[key];
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path.startsWith("/users?q=")) return [BEN] as never;
    if (key === "GET /sysadmins") return sysadmins as never;
    if (key === "GET /areas") return areas as never;
    if (key === "POST /areas") {
      const area: Area = { id: "a9", name: body.name, is_default: false, tournament_count: 0, my_role: null };
      areas = [...areas, area];
      return area as never;
    }
    let m = path.match(/^\/areas\/([^/]+)$/);
    if (m && method === "PATCH") {
      areas = areas.map((a) => (a.id === m![1] ? { ...a, name: body.name } : a));
      return areas.find((a) => a.id === m![1]) as never;
    }
    if (m && method === "DELETE") {
      areas = areas.filter((a) => a.id !== m![1]);
      return undefined as never;
    }
    m = path.match(/^\/areas\/([^/]+)\/members$/);
    if (m) return members[m[1]] as never;
    m = path.match(/^\/areas\/([^/]+)\/members\/([^/]+)$/);
    if (m && method === "PUT") {
      const added = member(BEN, body.role);
      members[m[1]] = [...members[m[1]].filter((x) => x.user_id !== m![2]), added];
      return added as never;
    }
    if (m && method === "DELETE") {
      members[m[1]] = members[m[1]].filter((x) => x.user_id !== m![2]);
      return undefined as never;
    }
    m = path.match(/^\/users\/([^/]+)\/sysadmin$/);
    if (m) {
      sysadmins = body.is_sysadmin ? [...sysadmins, BEN] : sysadmins.filter((u) => u.id !== m![1]);
      return { ...BEN, is_sysadmin: body.is_sysadmin } as never;
    }
    throw new Error(`unexpected ${key}`);
  });
});

function calls(method: string, path: string) {
  return mockFetch.mock.calls.filter(([p, init]) => p === path && (init?.method ?? "GET") === method);
}

function sysadminRow(username: string) {
  return within(screen.getByTestId("sysadmins")).getByText(username, { exact: true }).closest("tr")!;
}

async function openArea(name: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
  const panel = await screen.findByTestId(`area-${name}`);
  // The panel opens with a transition; until then its buttons are hidden.
  await waitFor(() => expect(panel).toBeVisible());
  return panel;
}

/** Types a search into the picker in `scope`, lets the pause pass and picks the option. */
async function pick(scope: HTMLElement, option: string) {
  const input = within(scope).getByRole("textbox", { name: de.areas.pick });
  fireEvent.focus(input);
  fireEvent.click(input);
  fireEvent.change(input, { target: { value: "be" } });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  fireEvent.click(await screen.findByRole("option", { name: option, hidden: true }));
}

describe("AdminAreas", () => {
  it("shows sysadmins and all areas to a sysadmin", async () => {
    renderWithProviders(<AdminAreas />);

    expect(await screen.findByRole("heading", { name: de.areas.sysadmins })).toBeInTheDocument();
    await waitFor(() => expect(within(screen.getByTestId("sysadmins")).getByText("anna")).toBeInTheDocument());
    expect(within(sysadminRow("anna")).getByText("Anna Alt")).toBeInTheDocument();
    expect(within(screen.getByTestId("sysadmins")).getByText("ben")).toBeInTheDocument();
    const berlin = await screen.findByRole("button", { name: /^Berlin/ });
    expect(within(berlin).getByText(de.areas.isDefault)).toBeInTheDocument();
    expect(within(berlin).getByText("3 Turniere")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Hamburg/ })).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /^Köln/ })).getByText("0 Turniere")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: de.areas.newArea })).toBeInTheDocument();
  });

  it("creates an area", async () => {
    renderWithProviders(<AdminAreas />);
    fireEvent.click(await screen.findByRole("button", { name: de.areas.newArea }));
    const dialog = await screen.findByRole("dialog");
    const save = within(dialog).getByRole("button", { name: de.common.save });
    // Nothing typed yet.
    expect(save).toBeDisabled();
    const input = within(dialog).getByRole("textbox", { name: de.common.name });
    expect(input).toBeRequired();
    fireEvent.change(input, { target: { value: " Hannover " } });
    fireEvent.click(save);

    expect(await screen.findByRole("button", { name: /^Hannover/ })).toBeInTheDocument();
    const [post] = calls("POST", "/areas");
    expect(JSON.parse(String(post[1]?.body))).toEqual({ name: "Hannover" });
    // The list was loaded again after the change.
    expect(calls("GET", "/areas")).toHaveLength(2);
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("renames an area", async () => {
    renderWithProviders(<AdminAreas />);
    const panel = await openArea("Köln");
    fireEvent.click(within(panel).getByRole("button", { name: de.areas.rename }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByRole("textbox", { name: de.common.name });
    expect(input).toHaveValue("Köln");
    expect(input).toBeRequired();
    fireEvent.change(input, { target: { value: "Cologne" } });
    fireEvent.click(within(dialog).getByRole("button", { name: de.common.save }));

    expect(await screen.findByRole("button", { name: /^Cologne/ })).toBeInTheDocument();
    const [patch] = calls("PATCH", "/areas/a3");
    expect(JSON.parse(String(patch[1]?.body))).toEqual({ name: "Cologne" });
  });

  it("shows a server 409 when the name is taken", async () => {
    failures["POST /areas"] = new ApiError(409, "Bereich gibt es schon");
    renderWithProviders(<AdminAreas />);
    fireEvent.click(await screen.findByRole("button", { name: de.areas.newArea }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name: de.common.name }), { target: { value: "Berlin" } });
    fireEvent.click(within(dialog).getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith(de.errors.server.areaExists));
    // The dialog stays open to fix the name.
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("locks deleting the default area and areas with tournaments", async () => {
    renderWithProviders(<AdminAreas />);
    const berlin = await openArea("Berlin");
    expect(within(berlin).getByRole("button", { name: de.common.delete })).toBeDisabled();
    const hamburg = await openArea("Hamburg");
    expect(within(hamburg).getByRole("button", { name: de.common.delete })).toBeDisabled();
    const koeln = await openArea("Köln");
    fireEvent.click(within(koeln).getByRole("button", { name: de.common.delete }));

    // Asked first; nothing deleted yet.
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Köln");
    expect(calls("DELETE", "/areas/a3")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: de.common.delete }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /^Köln/ })).not.toBeInTheDocument());
    expect(calls("DELETE", "/areas/a3")).toHaveLength(1);
  });

  it("locks removing the last sysadmin and shows a server 409", async () => {
    sysadmins = [ANNA];
    const { unmount } = renderWithProviders(<AdminAreas />);
    await waitFor(() => expect(within(screen.getByTestId("sysadmins")).getByText("anna")).toBeInTheDocument());
    expect(within(sysadminRow("anna")).getByRole("button", { name: de.areas.remove })).toBeDisabled();
    expect(screen.getByText(de.areas.lastSysadmin)).toBeInTheDocument();
    unmount();

    // Two on screen, but the other one lost the role meanwhile: the server refuses.
    sysadmins = [ANNA, BEN];
    failures["PUT /users/u2/sysadmin"] = new ApiError(409, "Es muss mindestens einen Sysadmin geben");
    renderWithProviders(<AdminAreas />);
    await waitFor(() => expect(within(screen.getByTestId("sysadmins")).getByText("ben")).toBeInTheDocument());
    fireEvent.click(within(sysadminRow("ben")).getByRole("button", { name: de.areas.remove }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: de.areas.remove }));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith(de.errors.server.lastSysadmin));
    const [put] = calls("PUT", "/users/u2/sysadmin");
    expect(JSON.parse(String(put[1]?.body))).toEqual({ is_sysadmin: false });
  });

  it("removes a sysadmin after asking", async () => {
    renderWithProviders(<AdminAreas />);
    await waitFor(() => expect(within(screen.getByTestId("sysadmins")).getByText("ben")).toBeInTheDocument());
    fireEvent.click(within(sysadminRow("ben")).getByRole("button", { name: de.areas.remove }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: de.areas.remove }));

    await waitFor(() => expect(within(screen.getByTestId("sysadmins")).queryByText("ben")).not.toBeInTheDocument());
    expect(calls("GET", "/sysadmins")).toHaveLength(2);
    // Someone else lost the role: the own rights are unchanged.
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("adds a sysadmin", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    sysadmins = [ANNA];
    renderWithProviders(<AdminAreas />);
    const section = screen.getByTestId("sysadmins");
    await waitFor(() => expect(within(section).getByText("anna")).toBeInTheDocument());
    await pick(section, "ben (Ben Bau)");
    fireEvent.click(within(section).getByRole("button", { name: de.areas.add }));

    await waitFor(() => expect(within(section).getByText("ben")).toBeInTheDocument());
    const [put] = calls("PUT", "/users/u2/sysadmin");
    expect(JSON.parse(String(put[1]?.body))).toEqual({ is_sysadmin: true });
  });

  it("appoints a TO in an area", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderWithProviders(<AdminAreas />);
    const panel = await openArea("Berlin");
    await waitFor(() => expect(within(panel).getByText("anna")).toBeInTheDocument());
    const appoint = within(panel).getByRole("button", { name: de.areas.appoint });
    expect(appoint).toBeDisabled();
    await pick(panel, "ben (Ben Bau)");
    // TO is the preselected role.
    expect(within(panel).getByRole("textbox", { name: de.areas.role })).toHaveValue(de.areas.roleTO);
    fireEvent.click(appoint);

    await waitFor(() => expect(within(panel).getByText("ben")).toBeInTheDocument());
    const [put] = calls("PUT", "/areas/a1/members/u2");
    expect(JSON.parse(String(put[1]?.body))).toEqual({ role: "TO" });
    const benRow = within(panel).getByText("ben").closest("tr")!;
    expect(within(benRow).getByText(de.areas.roleTO)).toBeInTheDocument();
    expect(calls("GET", "/areas/a1/members")).toHaveLength(2);
  });

  it("removes a member after asking", async () => {
    members.a1 = [member(ANNA, "LEAD"), member(BEN, "TO")];
    renderWithProviders(<AdminAreas />);
    const panel = await openArea("Berlin");
    await waitFor(() => expect(within(panel).getByText("ben")).toBeInTheDocument());
    const benRow = within(panel).getByText("ben").closest("tr")!;
    fireEvent.click(within(benRow).getByRole("button", { name: de.areas.remove }));
    const dialog = await screen.findByRole("dialog");
    expect(calls("DELETE", "/areas/a1/members/u2")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: de.areas.remove }));

    await waitFor(() => expect(within(panel).queryByText("ben")).not.toBeInTheDocument());
    expect(calls("DELETE", "/areas/a1/members/u2")).toHaveLength(1);
  });

  it("offers a lead only the TO role and own areas", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    authUser = LEAD;
    // The server lists the areas with an own role, here also the TO area Hamburg.
    areas = [{ ...BERLIN, my_role: "LEAD" }, { ...HAMBURG, my_role: "TO" }];
    members.a1 = [member(ANNA, "LEAD"), member(BEN, "TO")];
    renderWithProviders(<AdminAreas />);

    const panel = await openArea("Berlin");
    expect(screen.queryByRole("heading", { name: de.areas.sysadmins })).not.toBeInTheDocument();
    expect(calls("GET", "/sysadmins")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /^Hamburg/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: de.areas.newArea })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: de.areas.rename })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: de.common.delete })).not.toBeInTheDocument();

    await waitFor(() => expect(within(panel).getByText("ben")).toBeInTheDocument());
    const annaRow = within(panel).getByText("anna").closest("tr")!;
    const benRow = within(panel).getByText("ben").closest("tr")!;
    expect(within(annaRow).getByText(de.areas.roleLEAD)).toBeInTheDocument();
    expect(within(annaRow).queryByRole("button", { name: de.areas.remove })).not.toBeInTheDocument();
    expect(within(benRow).getByRole("button", { name: de.areas.remove })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("textbox", { name: de.areas.role }));
    expect(await screen.findByRole("option", { name: de.areas.roleTO, hidden: true })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: de.areas.roleLEAD, hidden: true })).not.toBeInTheDocument();
  });

  it("reports areas that cannot be loaded", async () => {
    failures["GET /areas"] = new TypeError("Failed to fetch");
    renderWithProviders(<AdminAreas />);

    expect(await screen.findByText(de.errors.noConnection)).toBeInTheDocument();
  });
});
