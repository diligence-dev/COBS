import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { MailSettings, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifyError, notifySuccess } from "../../utils/notify";
import { MailSettingsCard } from "./MailSettingsCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const mockNotifyError = vi.mocked(notifyError);
const mockNotifySuccess = vi.mocked(notifySuccess);
const onRefetch = vi.fn();

const tournament = {
  id: "t1",
  require_email: false,
  confirm_expiry_hours: 48,
} as unknown as TournamentDetail;

let settings: MailSettings;

const label = (text: string) => screen.getByLabelText(text, { exact: false });
const findLabel = (text: string) => screen.findByLabelText(text, { exact: false });

function writes() {
  return mockFetch.mock.calls
    .filter(([, init]) => init?.method === "PATCH" || init?.method === "PUT")
    .map(([path, init]) => [`${init?.method} ${path}`, JSON.parse(String(init?.body))] as const);
}

beforeEach(() => {
  settings = { address: null, host: null, port: null, password_set: false };
  onRefetch.mockReset();
  mockNotifyError.mockReset();
  mockNotifySuccess.mockReset();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/mail-settings" && !init?.method) return settings as never;
    if (path === "/tournaments/t1/mail-settings" && init?.method === "PUT") return settings as never;
    if (path === "/tournaments/t1" && init?.method === "PATCH") return tournament as never;
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

describe("MailSettingsCard", () => {
  it("starts empty with example placeholders, marks required fields and locks the switch", async () => {
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    const address = await findLabel(de.adminTournament.mailAddress);
    const host = label(de.adminTournament.mailHost);
    const port = label(de.adminTournament.mailPort);
    const password = label(de.adminTournament.mailPassword);
    // Examples are placeholders, never values that could be saved by accident.
    expect(address).toHaveValue("");
    expect(address).toHaveAttribute("placeholder", "turnier@example.com");
    expect(host).toHaveValue("");
    expect(host).toHaveAttribute("placeholder", "smtp.example.com");
    expect(port).toHaveValue("465");
    expect(screen.getByText(de.adminTournament.mailPortHint)).toBeInTheDocument();
    expect(address).toBeRequired();
    expect(host).toBeRequired();
    expect(port).toBeRequired();
    expect(password).toBeRequired();

    const toggle = screen.getByRole("switch", { name: de.adminTournament.mailRequire });
    // Without an account the requirement cannot be switched on.
    expect(toggle).toBeDisabled();
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
  });

  it("keeps saved values and hides the incomplete hint", async () => {
    settings = {
      address: "username@example.com",
      host: "smtp.example.org",
      port: 587,
      password_set: true,
    };
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailHost)).toHaveValue("smtp.example.org"));
    expect(label(de.adminTournament.mailAddress)).toHaveValue("username@example.com");
    expect(label(de.adminTournament.mailPort)).toHaveValue("587");
    expect(label(de.adminTournament.mailPassword)).not.toBeRequired();
    expect(screen.getByText(de.adminTournament.mailPasswordSet)).toBeInTheDocument();
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();
  });

  it("prefills each missing field independently", async () => {
    settings = { address: "other@example.com", host: null, port: null, password_set: true };
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailAddress)).toHaveValue("other@example.com"));
    expect(label(de.adminTournament.mailHost)).toHaveValue("");
    expect(label(de.adminTournament.mailPort)).toHaveValue("465");
    expect(label(de.adminTournament.mailPassword)).not.toBeRequired();
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
  });

  it("shows the incomplete hint until address, host, port and password are valid", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    const address = await findLabel(de.adminTournament.mailAddress);
    const host = label(de.adminTournament.mailHost);
    const port = label(de.adminTournament.mailPort);
    const password = label(de.adminTournament.mailPassword);
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();

    await user.clear(address);
    await user.type(address, "not-an-address");
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.clear(address);
    await user.type(address, "username@example.com");
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.type(password, "secret");
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.type(host, "smtp.example.com");
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();
    expect(screen.getByRole("switch", { name: de.adminTournament.mailRequire })).toBeEnabled();

    await user.clear(host);
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.type(host, "smtp://smtp.example.com");
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.clear(host);
    await user.type(host, "smtp.example.com");
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();

    await user.clear(port);
    expect(screen.getByText(de.adminTournament.mailRequireHint)).toBeInTheDocument();
    await user.type(port, "587");
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();
  });

  it("switching the requirement on saves the account first, then the switch", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await findLabel(de.adminTournament.mailAddress);
    await waitFor(() => expect(label(de.adminTournament.mailPassword)).toBeRequired());
    await user.type(label(de.adminTournament.mailAddress), "turnier@example.org");
    await user.type(label(de.adminTournament.mailHost), "smtp.example.org");
    await user.type(label(de.adminTournament.mailPassword), "secret");
    await user.click(screen.getByRole("switch", { name: de.adminTournament.mailRequire }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(2));
    // The server refuses the requirement while no account is stored.
    expect(writes().map(([call]) => call))
      .toEqual(["PUT /tournaments/t1/mail-settings", "PATCH /tournaments/t1"]);
    expect(writes()[1][1]).toEqual({ require_email: true, confirm_expiry_hours: 48, capacity: null });
  });

  it("without an account only the switch and the expiry are saved", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await findLabel(de.adminTournament.mailAddress);
    await waitFor(() => expect(label(de.adminTournament.mailPassword)).toBeRequired());
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.mailSaved));
    expect(writes().map(([call]) => call)).toEqual(["PATCH /tournaments/t1"]);
  });

  it("saves trimmed address and host with port and typed password, patch before put", async () => {
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await findLabel(de.adminTournament.mailAddress);
    await waitFor(() => expect(label(de.adminTournament.mailPassword)).toBeRequired());
    await user.clear(label(de.adminTournament.mailAddress));
    await user.type(label(de.adminTournament.mailAddress), "  username@example.com  ");
    await user.clear(label(de.adminTournament.mailHost));
    await user.type(label(de.adminTournament.mailHost), "  smtp.example.org  ");
    await user.clear(label(de.adminTournament.mailPort));
    await user.type(label(de.adminTournament.mailPort), "587");
    await user.type(label(de.adminTournament.mailPassword), "secret");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()).toEqual([
      ["PATCH /tournaments/t1", { require_email: false, confirm_expiry_hours: 48, capacity: null }],
      ["PUT /tournaments/t1/mail-settings", {
        address: "username@example.com", host: "smtp.example.org", port: 587, password: "secret",
      }],
    ]);
    expect(onRefetch).toHaveBeenCalled();
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.mailSaved);
    await waitFor(() => expect(label(de.adminTournament.mailPassword)).toHaveValue(""));
  });

  it("does not mark the password required or show the hint while loading", async () => {
    settings = {
      address: "username@example.com",
      host: "smtp.example.com",
      port: 587,
      password_set: true,
    };
    let resolveGet!: (value: MailSettings) => void;
    const pending = new Promise<MailSettings>((resolve) => {
      resolveGet = resolve;
    });
    const base = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/tournaments/t1/mail-settings" && !init?.method) return pending as never;
      return base(path, init);
    });
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    expect(label(de.adminTournament.mailPassword)).not.toBeRequired();
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();

    resolveGet(settings);
    await waitFor(() => expect(label(de.adminTournament.mailPort)).toHaveValue("587"));
    expect(label(de.adminTournament.mailAddress)).toHaveValue("username@example.com");
    expect(label(de.adminTournament.mailPassword)).not.toBeRequired();
    expect(screen.queryByText(de.adminTournament.mailRequireHint)).not.toBeInTheDocument();
  });

  it("sends a non-empty invalid port instead of clearing it", async () => {
    settings = {
      address: "username@example.com",
      host: "smtp.example.com",
      port: 587,
      password_set: true,
    };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailPort)).toHaveValue("587"));
    await user.clear(label(de.adminTournament.mailPort));
    await user.type(label(de.adminTournament.mailPort), "70000");
    expect(label(de.adminTournament.mailPort)).toHaveValue("70000");
    fireEvent.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()).toEqual([
      ["PATCH /tournaments/t1", { require_email: false, confirm_expiry_hours: 48, capacity: null }],
      ["PUT /tournaments/t1/mail-settings", {
        address: "username@example.com", host: "smtp.example.com", port: 70000,
      }],
    ]);
  });

  it("keeps the stored password when the field is left empty", async () => {
    settings = {
      address: "username@example.com",
      host: "smtp.example.org",
      port: 587,
      password_set: true,
    };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailHost)).toHaveValue("smtp.example.org"));
    expect(label(de.adminTournament.mailAddress)).toHaveValue("username@example.com");
    expect(label(de.adminTournament.mailPassword)).toHaveValue("");
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()).toEqual([
      ["PATCH /tournaments/t1", { require_email: false, confirm_expiry_hours: 48, capacity: null }],
      ["PUT /tournaments/t1/mail-settings", {
        address: "username@example.com", host: "smtp.example.org", port: 587,
      }],
    ]);
    expect(onRefetch).toHaveBeenCalled();
  });

  it("turns confirmation off and clears the account in one save, patch before put", async () => {
    const requireOn = { ...tournament, require_email: true } as TournamentDetail;
    settings = {
      address: "username@example.com",
      host: "smtp.example.com",
      port: 587,
      password_set: true,
    };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={requireOn} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailPort)).toHaveValue("587"));
    await user.click(screen.getByRole("switch", { name: de.adminTournament.mailRequire }));
    await user.clear(label(de.adminTournament.mailAddress));
    await user.clear(label(de.adminTournament.mailHost));
    await user.clear(label(de.adminTournament.mailPort));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(2));
    expect(writes()).toEqual([
      ["PATCH /tournaments/t1", { require_email: false, confirm_expiry_hours: 48, capacity: null }],
      ["PUT /tournaments/t1/mail-settings", { address: null, host: null, port: null }],
    ]);
  });

  it("reports a failed settings save and keeps the typed password", async () => {
    settings = {
      address: "username@example.com",
      host: "smtp.example.com",
      port: 587,
      password_set: true,
    };
    const user = userEvent.setup();
    renderWithProviders(<MailSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await waitFor(() => expect(label(de.adminTournament.mailPort)).toHaveValue("587"));
    await user.type(label(de.adminTournament.mailPassword), "secret");
    const base = mockFetch.getMockImplementation()!;
    mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
      if (path === "/tournaments/t1/mail-settings" && init?.method === "PUT") {
        throw new ApiError(422, "host: Ungültiger Host");
      }
      return base(path, init);
    });
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith("host: Ungültiger Host"));
    expect(mockNotifySuccess).not.toHaveBeenCalled();
    expect(label(de.adminTournament.mailPassword)).toHaveValue("secret");
    expect(writes()).toEqual([
      ["PATCH /tournaments/t1", { require_email: false, confirm_expiry_hours: 48, capacity: null }],
      ["PUT /tournaments/t1/mail-settings", {
        address: "username@example.com", host: "smtp.example.com", port: 587, password: "secret",
      }],
    ]);
  });
});
