import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "../../api/client";
import type { WaitlistEntry } from "../../api/types";
import de from "../../i18n/de.json";
import { renderWithProviders } from "../../test/render";
import { useApi } from "../../hooks/useApi";
import { formatDeadline } from "../../utils/deadline";
import { WaitlistCard } from "./WaitlistCard";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});

const mockFetch = vi.mocked(apiFetch);

const entry: WaitlistEntry = {
  id: "w1",
  username: "Bea",
  email: "b@example.com",
  position: 1,
  created_at: "2026-12-28T17:04:00Z",
};

let rows: WaitlistEntry[];

beforeEach(() => {
  rows = [entry];
  mockFetch.mockReset();
  mockFetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (path === "/tournaments/t1/waitlist" && !init?.method) return rows as never;
    if (path === "/tournaments/t1/pending-signups/w1" && init?.method === "DELETE") {
      rows = [];
      return undefined as never;
    }
    throw new Error(`unexpected ${init?.method ?? "GET"} ${path}`);
  });
});

function WaitlistHarness() {
  const { data, error, refetch } = useApi<WaitlistEntry[]>("/tournaments/t1/waitlist");
  return <WaitlistCard tournamentId="t1" entries={data} error={error} refetch={refetch} />;
}

describe("WaitlistCard", () => {
  it("lists the queue with positions and deletes an entry", async () => {
    const user = userEvent.setup();
    renderWithProviders(<WaitlistHarness />);

    const table = await screen.findByRole("table");
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.waitlistPosition })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.pendingUsername })).toBeInTheDocument();
    expect(within(table).getByRole("columnheader", { name: de.adminTournament.pendingEmail })).toBeInTheDocument();
    const row = within(table).getByRole("row", { name: /Bea/ });
    expect(row).toHaveTextContent("1");
    expect(row).toHaveTextContent("b@example.com");
    expect(row).toHaveTextContent(formatDeadline(entry.created_at));

    await user.click(within(row).getByRole("button", { name: de.adminTournament.waitlistDelete }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(de.adminTournament.waitlistDeleteTitle)).toBeInTheDocument();
    expect(within(dialog).getByText(de.adminTournament.waitlistDeleteText)).toBeInTheDocument();
    expect(mockFetch).not.toHaveBeenCalledWith(
      "/tournaments/t1/pending-signups/w1",
      { method: "DELETE" }
    );

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.waitlistDelete }));

    await waitFor(() => expect(mockFetch).toHaveBeenCalledWith(
      "/tournaments/t1/pending-signups/w1",
      { method: "DELETE" }
    ));
    expect(await screen.findByText(de.adminTournament.waitlistEmpty)).toBeInTheDocument();
    const gets = mockFetch.mock.calls.filter(([path]) => path === "/tournaments/t1/waitlist");
    expect(gets).toHaveLength(2);
  });

  it("shows an empty state", async () => {
    rows = [];
    renderWithProviders(<WaitlistHarness />);

    expect(await screen.findByText(de.adminTournament.waitlistEmpty)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
