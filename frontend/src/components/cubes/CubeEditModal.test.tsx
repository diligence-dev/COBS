import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { Cube, UserSummary } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifyError } from "../../utils/notify";
import { CubeEditModal } from "./CubeEditModal";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);

const CUBE: Cube = {
  id: "c1", cubecobra_id: null, name: "Vintage", description: "", notes: "",
  image_url: null, artist: null, max_players: null,
  owner: { id: "u1", username: "anna" },
};
const MAXI: UserSummary = { id: "u2", username: "maxi", first_name: "Max", last_name: "Muster" };

beforeEach(() => {
  vi.useFakeTimers();
  mockFetch.mockReset();
  vi.mocked(notifyError).mockReset();
  mockFetch.mockImplementation((async (path: string, init?: RequestInit) => {
    if (path.startsWith("/users?q=")) return [MAXI];
    if (init?.method === "PATCH") return { ...CUBE, owner: { id: "u2", username: "maxi" } };
    return {};
  }) as never);
});

afterEach(() => {
  vi.useRealTimers();
});

function renderModal(canChangeOwner: boolean, cube: Cube = CUBE) {
  const onSaved = vi.fn();
  renderWithProviders(
    <CubeEditModal cube={cube} opened onClose={() => {}} onSaved={onSaved} canChangeOwner={canChangeOwner} />,
  );
  const dialog = screen.getByRole("dialog");
  return { onSaved, dialog, save: within(dialog).getByRole("button", { name: de.common.save }) };
}

function patchBody() {
  const call = mockFetch.mock.calls.find(([, init]) => init?.method === "PATCH");
  expect(call?.[0]).toBe("/cubes/c1");
  return JSON.parse(String(call?.[1]?.body));
}

async function click(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
  });
}

describe("CubeEditModal", () => {
  it("changes the owner via the picker", async () => {
    const { dialog, save, onSaved } = renderModal(true);
    expect(within(dialog).getByRole("textbox", { name: de.common.name })).toBeRequired();
    expect(within(dialog).getByText("anna")).toBeInTheDocument();

    const input = within(dialog).getByRole("textbox", { name: de.adminCubes.owner });
    fireEvent.focus(input);
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: "max" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(mockFetch).toHaveBeenCalledWith("/users?q=max");
    await click(screen.getByRole("option", { name: "maxi (Max Muster)", hidden: true }));

    await click(save);

    expect(patchBody().owner_id).toBe("u2");
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));
  });

  it("removes the owner", async () => {
    const { dialog, save } = renderModal(true);

    await click(within(dialog).getByRole("button", { name: de.adminCubes.removeOwner }));
    expect(within(dialog).getByText(de.adminCubes.noOwner)).toBeInTheDocument();
    await click(save);

    expect(patchBody()).toHaveProperty("owner_id", null);
  });

  it("leaves owner_id out when the owner did not change", async () => {
    const { save } = renderModal(true);

    await click(save);

    expect(patchBody()).not.toHaveProperty("owner_id");
  });

  it("hides the owner field without the right", async () => {
    const { dialog, save } = renderModal(false);

    expect(within(dialog).queryByRole("textbox", { name: de.adminCubes.owner })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: de.adminCubes.removeOwner })).toBeNull();
    await click(save);
    expect(patchBody()).not.toHaveProperty("owner_id");
  });
});
