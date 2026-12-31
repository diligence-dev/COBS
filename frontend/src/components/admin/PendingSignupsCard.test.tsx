import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { PendingSignupInfo } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { useApi } from "../../hooks/useApi";
import { formatDeadline } from "../../utils/deadline";
import { PendingSignupsCard } from "./PendingSignupsCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});

const mockFetch = vi.mocked(apiFetch);

const pending: PendingSignupInfo = {
  id: "p1",
  username: "Anna",
  email: "anna@example.com",
  expires_at: "2026-12-29T17:04:00Z",
};

let rows: PendingSignupInfo[];

beforeEach(() => {
  rows = [pending];
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/pending-signups" && !init?.method) return rows as never;
    if (path === "/tournaments/t1/pending-signups/p1" && init?.method === "DELETE") {
      rows = [];
      return undefined as never;
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

function PendingSignupsHarness() {
  const { data, error, refetch } = useApi<PendingSignupInfo[]>("/tournaments/t1/pending-signups");
  return <PendingSignupsCard tournamentId="t1" entries={data} error={error} refetch={refetch} />;
}

describe("PendingSignupsCard", () => {
  it("lists pending signups and deletes behind a confirmation", async () => {
    const user = userEvent.setup();
    renderWithProviders(<PendingSignupsHarness />);

    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.pendingUsername })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.pendingEmail })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.pendingExpires })).toBeInTheDocument();
    const row = within(table).getByRole("row", { name: /Anna/ });
    expect(row).toHaveTextContent("anna@example.com");
    expect(row).toHaveTextContent(formatDeadline(pending.expires_at));

    await user.click(within(row).getByRole("button", { name: de.adminTournament.pendingDelete }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(de.adminTournament.pendingDeleteTitle)).toBeInTheDocument();
    expect(within(dialog).getByText(de.adminTournament.pendingDeleteText)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalledWith(
      "/tournaments/t1/pending-signups/p1",
      { method: "DELETE" }
    );

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.pendingDelete }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(
      "/tournaments/t1/pending-signups/p1",
      { method: "DELETE" }
    ));
    expect(await screen.findByText(de.adminTournament.pendingEmpty)).toBeInTheDocument();
    const gets = mockFetch.mock.calls.filter(([path]) => path === "/tournaments/t1/pending-signups");
    expect(gets).toHaveLength(2);
  });

  it("shows an empty state", async () => {
    rows = [];
    renderWithProviders(<PendingSignupsHarness />);

    expect(await screen.findByText(de.adminTournament.pendingEmpty)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
