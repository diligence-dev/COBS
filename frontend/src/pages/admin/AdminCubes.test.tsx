import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { Cube } from "../../api/types";
import type { AuthUser } from "../../hooks/useAuth";
import de from "../../i18n/de.json";
import { makeAuthUser } from "../../test/authUser";
import { renderWithProviders } from "../../test/render";
import { notifyError } from "../../utils/notify";
import { AdminCubes } from "./AdminCubes";

const htmlName = "<img src=x onerror=alert(1)>";
const cubes: Cube[] = [{
  id: "c1", cubecobra_id: null, name: htmlName, description: "", notes: "",
  image_url: null, artist: null, max_players: null, owner: null,
}, {
  id: "c2", cubecobra_id: null, name: "Pauper", description: "", notes: "",
  image_url: null, artist: null, max_players: null, owner: { id: "u2", username: "maxi" },
}];

const SYSADMIN = makeAuthUser({ is_sysadmin: true, is_staff: true, can_create_tournaments: true });
const ORGANIZER = makeAuthUser({ is_staff: true, can_create_tournaments: true });
let authUser: AuthUser;
vi.mock("../../hooks/useAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../hooks/useAuth")>();
  return { ...actual, useAuth: () => ({ user: authUser }) };
});

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));
const refetch = vi.fn();
const useApiPaths = vi.fn();
vi.mock("../../hooks/useApi", () => ({
  useApi: (path: string) => {
    useApiPaths(path);
    return { data: cubes, error: null, loading: false, refetch };
  },
}));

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

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue({} as never);
  mockNotifyError.mockReset();
  refetch.mockReset();
  refetch.mockResolvedValue(null);
  useApiPaths.mockReset();
  authUser = SYSADMIN;
});

/** The row's action buttons (the cube has no notes and no CubeCobra id). */
function rowButtons(name = htmlName) {
  const row = screen.getByText(name).closest("tr")!;
  return {
    edit: within(row).getByRole("button", { name: de.adminCubes.editCube }),
    remove: within(row).queryByRole("button", { name: de.common.delete }),
  };
}

async function openEdit() {
  const user = userEvent.setup();
  renderWithProviders(<AdminCubes />);
  await user.click(rowButtons().edit);
  const dialog = await screen.findByRole("dialog");
  return {
    user,
    dialog,
    name: within(dialog).getByLabelText(de.common.name, { exact: false }),
    save: within(dialog).getByRole("button", { name: de.common.save }),
  };
}

async function openDelete() {
  const user = userEvent.setup();
  renderWithProviders(<AdminCubes />);
  await user.click(rowButtons().remove!);
  const dialog = await screen.findByRole("dialog");
  return { user, dialog, confirm: within(dialog).getByRole("button", { name: de.common.delete }) };
}

describe("AdminCubes", () => {
  it("renders a cube name containing HTML as text in the delete dialog", async () => {
    const { dialog } = await openDelete();

    expect(document.querySelector('img[src="x"]')).toBeNull();
    // The translation's <strong> still makes the name bold.
    expect(within(dialog).getByText(htmlName).tagName).toBe("STRONG");
  });

  it("sends the trimmed cube name", async () => {
    const { user, name, save } = await openEdit();
    expect(name).toHaveAttribute("maxlength", "100");

    await user.clear(name);
    await user.type(name, "  Vintage  ");
    await user.click(save);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [path, init] = mockFetch.mock.calls[0];
    expect(path).toBe("/cubes/c1");
    expect(JSON.parse(String(init?.body)).name).toBe("Vintage");
  });

  it("marks the new cube name as required", async () => {
    const user = userEvent.setup();
    mockFetch.mockImplementation(async (path: string) => {
      if (path === "/cubes/cubecobra/abc") {
        return { name: "Vintage", image_url: null, artist: null, max_players: null } as never;
      }
      return {} as never;
    });
    renderWithProviders(<AdminCubes />);
    await user.click(screen.getByRole("button", { name: de.adminCubes.newCube }));
    const dialog = await screen.findByRole("dialog");
    await user.type(
      within(dialog).getByLabelText(de.adminTournament.cubeCobraId, { exact: false }),
      "abc",
    );
    await user.click(within(dialog).getByRole("button", { name: de.common.load }));
    expect(await within(dialog).findByLabelText(de.common.name, { exact: false })).toBeRequired();
  });

  it("disables save for a name made of spaces", async () => {
    const { user, name, save } = await openEdit();

    await user.clear(name);
    await user.type(name, "   ");

    expect(save).toBeDisabled();
  });

  it("does not accept a max_players value below 1", async () => {
    const { user, dialog, save } = await openEdit();
    const maxPlayers = within(dialog).getByLabelText(de.adminCubes.maxPlayers);

    await user.type(maxPlayers, "-3");
    await user.tab();
    expect(maxPlayers).toHaveValue("1");

    await user.clear(maxPlayers);
    await user.type(maxPlayers, "0");
    await user.tab();
    expect(maxPlayers).toHaveValue("1");

    await user.click(save);
    expect(JSON.parse(String(mockFetch.mock.calls[0][1]?.body)).max_players).toBe(1);
  });

  it("shows the server message when saving a cube fails", async () => {
    const { user, dialog, name, save } = await openEdit();
    await user.clear(name);
    await user.type(name, "Vintage");

    const patch = deferred<unknown>();
    mockFetch.mockReturnValueOnce(patch.promise as never);
    await user.click(save);
    expect(save).toBeDisabled();
    await user.click(save);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    await act(async () => patch.reject(new ApiError(400, "Cube-Name ist zu lang")));

    expect(mockNotifyError).toHaveBeenCalledWith("Cube-Name ist zu lang");
    // The dialog stays open with the input, ready for another try.
    expect(dialog).toBeInTheDocument();
    expect(name).toHaveValue("Vintage");
    expect(save).toBeEnabled();
  });

  it("shows the server message when deleting a cube fails", async () => {
    const { user, dialog, confirm } = await openDelete();

    const del = deferred<unknown>();
    mockFetch.mockReturnValueOnce(del.promise as never);
    await user.click(confirm);
    expect(confirm).toBeDisabled();
    await user.click(confirm);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith("/cubes/c1", { method: "DELETE" });

    await act(async () => del.reject(new ApiError(409, "Cube wird in einem Turnier verwendet")));

    expect(mockNotifyError).toHaveBeenCalledWith("Cube wird in einem Turnier verwendet");
    expect(dialog).toBeInTheDocument();
    expect(confirm).toBeEnabled();
    expect(refetch).not.toHaveBeenCalled();
  });

  it("closes the delete dialog once the list is reloaded", async () => {
    const { user, confirm } = await openDelete();

    const reload = deferred<string | null>();
    refetch.mockReturnValueOnce(reload.promise);
    await user.click(confirm);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(confirm).toBeDisabled();

    await act(async () => reload.resolve(null));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("searches cubes on the server", async () => {
    const user = userEvent.setup();
    renderWithProviders(<AdminCubes />);
    expect(useApiPaths).toHaveBeenLastCalledWith("/cubes");

    await user.type(screen.getByRole("textbox", { name: de.cubes.search }), "vin");

    await waitFor(() => expect(useApiPaths).toHaveBeenLastCalledWith("/cubes?q=vin"));
    // Only the paused search reaches the server, not every keystroke.
    expect(useApiPaths).not.toHaveBeenCalledWith("/cubes?q=v");
  });

  it("shows the owner column", () => {
    renderWithProviders(<AdminCubes />);

    expect(screen.getByRole("columnheader", { name: de.adminCubes.owner })).toBeInTheDocument();
    const owned = screen.getByText("Pauper").closest("tr")!;
    expect(within(owned).getByText("maxi")).toBeInTheDocument();
    const unowned = screen.getByText(htmlName).closest("tr")!;
    expect(within(unowned).getAllByText("–").length).toBeGreaterThan(0);
  });

  it("links each cube to its cube page", () => {
    renderWithProviders(<AdminCubes />);

    const row = screen.getByText("Pauper").closest("tr")!;
    expect(within(row).getByRole("link", { name: de.adminCubes.cubePage })).toHaveAttribute("href", "/cubes/c2");
  });

  it("offers delete only to sysadmins", () => {
    const { unmount } = renderWithProviders(<AdminCubes />);
    expect(rowButtons().remove).not.toBeNull();
    unmount();

    authUser = ORGANIZER;
    renderWithProviders(<AdminCubes />);
    expect(rowButtons().remove).toBeNull();
    expect(rowButtons("Pauper").remove).toBeNull();
    expect(rowButtons().edit).toBeInTheDocument();
  });
});
