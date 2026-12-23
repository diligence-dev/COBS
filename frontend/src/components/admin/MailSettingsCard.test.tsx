import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { MailSettings, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { MailSettingsCard } from "./MailSettingsCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const onRefetch = vi.fn();

const tournament = {
  id: "t1",
  require_email: false,
  confirm_expiry_hours: 48,
} as unknown as TournamentDetail;

let settings: MailSettings;

beforeEach(() => {
  settings = { port: null, address: null, password_set: false };
  onRefetch.mockReset();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/mail-settings" && !init?.method) return settings as never;
    if (path === "/tournaments/t1/mail-settings" && init?.method === "PUT") return settings as never;
    if (path === "/tournaments/t1" && init?.method === "PATCH") return tournament as never;
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

describe("MailSettingsCard", () => {
  it("shows a mail address and defaults port to 465", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    const address = await screen.findByLabelText(de.adminTournament.mailAddress);
    expect(screen.getByLabelText(de.adminTournament.mailPort)).toHaveValue("465");

    const toggle = screen.getByRole("switch", { name: de.adminTournament.mailRequire });
    await waitFor(() => expect(toggle).toBeDisabled());
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();

    await user.type(address, "username@example.com");

    expect(toggle).toBeEnabled();
  });

  it("keeps the password when the field is left empty", async () => {
    settings = { port: 465, address: "username@example.com", password_set: true };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() =>
      expect(screen.getByLabelText(de.adminTournament.mailAddress)).toHaveValue("username@example.com")
    );
    expect(screen.getByLabelText(de.adminTournament.mailPassword)).toHaveValue("");
    expect(screen.getByText(de.adminTournament.mailPasswordSet)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/mail-settings", {
      method: "PUT",
      body: JSON.stringify({ port: 465, address: "username@example.com" }),
    }));
    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1", {
      method: "PATCH",
      body: JSON.stringify({ require_email: false, confirm_expiry_hours: 48 }),
    }));
    expect(onRefetch).toHaveBeenCalled();
  });

  it("sends a typed password", async () => {
    settings = { port: 465, address: "username@example.com", password_set: true };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() =>
      expect(screen.getByLabelText(de.adminTournament.mailAddress)).toHaveValue("username@example.com")
    );
    await user.type(screen.getByLabelText(de.adminTournament.mailPassword), "secret");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith("/tournaments/t1/mail-settings", {
      method: "PUT",
      body: JSON.stringify({
        port: 465, address: "username@example.com", password: "secret",
      }),
    }));
  });
});
