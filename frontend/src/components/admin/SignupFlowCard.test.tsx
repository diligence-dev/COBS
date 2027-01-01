import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch } from "../../api/client";
import type { SignupSettings, TournamentDetail } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { notifyError, notifySuccess } from "../../utils/notify";
import { SignupFlowCard } from "./SignupFlowCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
vi.mock("../../utils/notify", () => ({ notifyError: vi.fn(), notifySuccess: vi.fn() }));

const mockFetch = vi.mocked(apiFetch);
const mockNotifyError = vi.mocked(notifyError);
const mockNotifySuccess = vi.mocked(notifySuccess);
const onRefetch = vi.fn();

const baseTournament = {
  id: "t1",
  signup_flow_enabled: false,
  confirm_expiry_hours: 48,
  capacity: null,
} as unknown as TournamentDetail;

const makeSettings = (overrides: Partial<SignupSettings> = {}): SignupSettings => ({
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
  body: "Hallo {name},\nZahlung an:\n\n{payment_details}",
  ...overrides,
});

let settings: SignupSettings;
let putError: Error | null;

const label = (text: string) => screen.getByLabelText(text, { exact: false });
const findLabel = (text: string) => screen.findByLabelText(text, { exact: false });

function writes() {
  return mockFetch.mock.calls
    .filter(([, init]) => init?.method === "PUT")
    .map(([path, init]) => [`${init?.method} ${path}`, JSON.parse(String(init?.body))] as const);
}

beforeEach(() => {
  settings = makeSettings();
  putError = null;
  onRefetch.mockReset();
  mockNotifyError.mockReset();
  mockNotifySuccess.mockReset();
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/signup-settings" && init?.method === "PUT") {
      if (putError) throw putError;
      return JSON.parse(String(init.body)) as never;
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

describe("SignupFlowCard", () => {
  it("shows only the checkbox when disabled and enables with one save", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SignupFlowCard tournament={baseTournament} settings={settings} onRefetch={onRefetch} />
    );

    expect(screen.getByText(de.adminTournament.signupFlowTitle)).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: de.adminTournament.signupFlowEnabled });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByLabelText(de.adminTournament.mailAddress)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(de.adminTournament.completionSubject)).not.toBeInTheDocument();

    await user.click(toggle);

    const address = label(de.adminTournament.mailAddress);
    const host = label(de.adminTournament.mailHost);
    const port = label(de.adminTournament.mailPort);
    const password = label(de.adminTournament.mailPassword);
    const expiry = label(de.adminTournament.mailExpiryHours);
    const capacity = label(de.adminTournament.capacity);
    const deadline = label(de.adminTournament.paymentDeadlineHours);
    const lastChance = label(de.adminTournament.lastChanceHours);
    const subject = label(de.adminTournament.completionSubject);
    const body = label(de.adminTournament.completionBody);
    expect(address).toHaveValue("");
    expect(address).toHaveAttribute("placeholder", "club@example.com");
    expect(host).toHaveValue("");
    expect(port).toHaveValue("465");
    expect(password).toBeRequired();
    expect(expiry).toHaveValue("48");
    expect(capacity).toHaveValue("");
    expect(deadline).toHaveValue("");
    expect(label(de.adminTournament.paymentDeadlineHours)).toBeRequired();
    expect(lastChance).toHaveValue("6");
    expect(subject).toHaveValue("{event} - Anmeldung vollständig");
    expect(body).toHaveValue("Hallo {name},\nZahlung an:\n\n{payment_details}");
    expect(screen.getByText(de.adminTournament.completionHint)).toBeInTheDocument();

    await user.type(address, "turnier@example.org");
    await user.type(host, "smtp.example.org");
    await user.type(password, "secret");
    await user.type(deadline, "168");
    fireEvent.change(body, { target: { value: "Hallo {name},\nBank: Test" } });
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([
      ["PUT /tournaments/t1/signup-settings", {
        enabled: true,
        mail_address: "turnier@example.org",
        mail_host: "smtp.example.org",
        mail_port: 465,
        password: "secret",
        confirm_expiry_hours: 48,
        capacity: null,
        payment_deadline_hours: 168,
        last_chance_hours: 6,
        subject: "{event} - Anmeldung vollständig",
        body: "Hallo {name},\nBank: Test",
      }],
    ]);
    expect(onRefetch).toHaveBeenCalled();
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.signupFlowSaved);
  });

  it("renders expiry hours and capacity as standalone fields with the capacity hint", async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <SignupFlowCard tournament={baseTournament} settings={settings} onRefetch={onRefetch} />
    );

    await user.click(screen.getByRole("switch", { name: de.adminTournament.signupFlowEnabled }));

    const expiry = label(de.adminTournament.mailExpiryHours);
    const capacity = label(de.adminTournament.capacity);
    expect(expiry.closest(".mantine-Group-root")).toBeNull();
    expect(capacity.closest(".mantine-Group-root")).toBeNull();
    expect(
      expiry.compareDocumentPosition(capacity) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(screen.getByText(de.adminTournament.capacityHint)).toBeInTheDocument();
    expect(screen.getByText("Leer = unbegrenzt.")).toBeInTheDocument();
  });

  it("disabling sends only enabled:false", async () => {
    settings = makeSettings({
      enabled: true,
      mail_address: "turnier@example.org",
      mail_host: "smtp.example.org",
      mail_port: 587,
      password_set: true,
      payment_deadline_hours: 168,
      subject: "Betreff",
      body: "Bank: Test",
    });
    const enabledTournament = { ...baseTournament, signup_flow_enabled: true } as TournamentDetail;
    const user = userEvent.setup();
    renderWithProviders(
      <SignupFlowCard tournament={enabledTournament} settings={settings} onRefetch={onRefetch} />
    );

    await waitFor(() => expect(label(de.adminTournament.mailHost)).toHaveValue("smtp.example.org"));
    const toggle = screen.getByRole("switch", { name: de.adminTournament.signupFlowEnabled });
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(screen.queryByLabelText(de.adminTournament.completionSubject)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([
      ["PUT /tournaments/t1/signup-settings", { enabled: false }],
    ]);
    expect(onRefetch).toHaveBeenCalled();
    expect(mockNotifySuccess).toHaveBeenCalledWith(de.adminTournament.signupFlowSaved);
  });

  it("shows the server's payment-details 422 without success", async () => {
    putError = new ApiError(422, "{payment_details}: durch echte Zahlungsdaten ersetzen");
    const user = userEvent.setup();
    renderWithProviders(
      <SignupFlowCard tournament={baseTournament} settings={settings} onRefetch={onRefetch} />
    );

    await user.click(screen.getByRole("switch", { name: de.adminTournament.signupFlowEnabled }));
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(mockNotifyError)
      .toHaveBeenCalledWith(de.adminTournament.signupFlowPaymentDetailsMissing));
    expect(mockNotifySuccess).not.toHaveBeenCalled();
    expect(onRefetch).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(1);
  });

  it("keeps stored password when field left empty", async () => {
    settings = makeSettings({
      enabled: true,
      mail_address: "turnier@example.org",
      mail_host: "smtp.example.org",
      mail_port: 587,
      password_set: true,
      payment_deadline_hours: 168,
      subject: "Betreff",
      body: "Bank: Test",
    });
    const enabledTournament = { ...baseTournament, signup_flow_enabled: true } as TournamentDetail;
    const user = userEvent.setup();
    renderWithProviders(
      <SignupFlowCard tournament={enabledTournament} settings={settings} onRefetch={onRefetch} />
    );

    await waitFor(() => expect(label(de.adminTournament.mailHost)).toHaveValue("smtp.example.org"));
    const password = label(de.adminTournament.mailPassword);
    expect(password).toHaveValue("");
    expect(password).not.toBeRequired();
    expect(screen.getByText(de.adminTournament.mailPasswordSet)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: de.common.save }));

    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([
      ["PUT /tournaments/t1/signup-settings", {
        enabled: true,
        mail_address: "turnier@example.org",
        mail_host: "smtp.example.org",
        mail_port: 587,
        confirm_expiry_hours: 48,
        capacity: null,
        payment_deadline_hours: 168,
        last_chance_hours: 6,
        subject: "Betreff",
        body: "Bank: Test",
      }],
    ]);
    expect(writes()[0][1]).not.toHaveProperty("password");
    expect(onRefetch).toHaveBeenCalled();
  });
});
