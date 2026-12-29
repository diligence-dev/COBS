import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { PaymentSettings, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifyError, notifySuccess } from "../../utils/notify";
import { PaymentSettingsCard } from "./PaymentSettingsCard";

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
  payment_enabled: false,
} as unknown as TournamentDetail;

let settings: PaymentSettings;
let putError: Error | null;

const label = (text: string) => screen.getByLabelText(text, { exact: false });
const findLabel = (text: string) => screen.findByLabelText(text, { exact: false });

function writes() {
  return mockFetch.mock.calls
    .filter(([, init]) => init?.method === "PUT")
    .map(([path, init]) => [`${init?.method} ${path}`, JSON.parse(String(init?.body))] as const);
}

beforeEach(() => {
  settings = { enabled: false, deadline_days: null, info_de: null, info_en: null };
  putError = null;
  onRefetch.mockReset();
  mockNotifyError.mockReset();
  mockNotifySuccess.mockReset();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/payment-settings" && !init?.method) return settings as never;
    if (path === "/tournaments/t1/payment-settings" && init?.method === "PUT") {
      if (putError) throw putError;
      settings = JSON.parse(String(init.body)) as PaymentSettings;
      return settings as never;
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

describe("PaymentSettingsCard", () => {
  it("saves enabled payments with deadline and both texts", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    const enabled = screen.getByRole("switch", { name: de.adminTournament.paymentEnabled });
    const deadline = await findLabel(de.adminTournament.paymentDeadlineDays);
    const infoDe = label(de.adminTournament.paymentInfoDe);
    const infoEn = label(de.adminTournament.paymentInfoEn);
    expect(screen.getByText(de.adminTournament.paymentEnabledHint)).toBeInTheDocument();

    await user.click(enabled);
    await user.type(deadline, "7");
    await user.type(infoDe, "Überweise 10 Euro an den Verein.");
    await user.type(infoEn, "Transfer 10 euros to the club.");
    expect(screen.queryByText(de.adminTournament.paymentEnabledHint)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([
      ["PUT /tournaments/t1/payment-settings", {
        enabled: true,
        deadline_days: 7,
        info_de: "Überweise 10 Euro an den Verein.",
        info_en: "Transfer 10 euros to the club.",
      }],
    ]);
    expect(onRefetch).toHaveBeenCalled();
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.paymentSaved);
  });

  it("shows the server's 422 when enabling incomplete", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PaymentSettingsCard tournament={tournament} onRefetch={onRefetch} />);

    await findLabel(de.adminTournament.paymentDeadlineDays);
    putError = new ApiError(422, "payment_enabled: erst Zahlungsfrist und beide Texte setzen");

    await user.click(screen.getByRole("switch", { name: de.adminTournament.paymentEnabled }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockNotifyError).toHaveBeenCalledWith(de.adminTournament.paymentSaveFailed));
    expect(mockNotifySuccess).not.toHaveBeenCalled();
    expect(writes()).toEqual([
      ["PUT /tournaments/t1/payment-settings", {
        enabled: true,
        deadline_days: null,
        info_de: null,
        info_en: null,
      }],
    ]);
  });
});
