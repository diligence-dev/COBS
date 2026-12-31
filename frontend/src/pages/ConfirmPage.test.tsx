import { MantineProvider } from "@mantine/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { ApiError, apiFetch } from "../api/client";
import i18n from "../i18n";
import de from "../i18n/de.json";
import { ConfirmPage } from "./ConfirmPage";

vi.mock("../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../api/client")>();
  return { ...actual, apiFetch: vi.fn() };
});
const mockFetch = vi.mocked(apiFetch);

const setToken = vi.fn();
vi.mock("../hooks/useAuth", () => ({
  useAuth: () => ({ user: null, setToken }),
}));

function TournamentStub() {
  const { id } = useParams();
  return <p>Turnier {id}</p>;
}

function renderAt(url: string) {
  return render(
    <I18nextProvider i18n={i18n}>
      <MantineProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/confirm/:token" element={<ConfirmPage />} />
            <Route path="/tournament/:id" element={<TournamentStub />} />
          </Routes>
        </MemoryRouter>
      </MantineProvider>
    </I18nextProvider>
  );
}

beforeEach(() => {
  mockFetch.mockReset();
  setToken.mockReset();
  setToken.mockResolvedValue(undefined);
});

describe("ConfirmPage", () => {
  it("confirms only on the button and never on mount", async () => {
    renderAt("/confirm/abc.def");
    expect(mockFetch).not.toHaveBeenCalled();
    expect(screen.getByText(de.join.confirmTitle)).toBeInTheDocument();

    mockFetch.mockResolvedValue({ access_token: "jwt", user_id: "u1", tournament_id: "tid" });
    await userEvent.click(screen.getByRole("button", { name: de.join.confirmButton }));

    expect(mockFetch).toHaveBeenCalledWith("/signup-confirmations/abc.def", { method: "POST" });
    expect(setToken).toHaveBeenCalledWith("jwt");
    expect(await screen.findByText("Turnier tid")).toBeInTheDocument();
  });

  it.each([
    [404, de.join.confirmInvalid],
    [410, de.join.confirmInvalid],
    [400, de.join.confirmClosed],
  ])("shows the message for %i", async (status, text) => {
    mockFetch.mockRejectedValue(new ApiError(status, null));
    renderAt("/confirm/abc.def");
    await userEvent.click(screen.getByRole("button", { name: de.join.confirmButton }));

    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(setToken).not.toHaveBeenCalled();
  });

  it("shows the mail-sent screen after confirmation with a completion mail and resends", async () => {
    mockFetch.mockResolvedValueOnce({
      access_token: "jwt", user_id: "u1", tournament_id: "tid",
      email: "anna@example.com", completion_mail_sent: true,
    });
    mockFetch.mockResolvedValueOnce(undefined);
    renderAt("/confirm/abc.def");

    await userEvent.click(screen.getByRole("button", { name: de.join.confirmButton }));

    expect(await screen.findByText(de.join.pendingTitle)).toBeInTheDocument();
    expect(screen.getByText(de.join.pendingSent.replace("{{email}}", "anna@example.com"))).toBeInTheDocument();
    expect(setToken).toHaveBeenCalledWith("jwt");
    expect(screen.queryByText("Turnier tid")).toBeNull();
    expect(screen.queryByRole("button", { name: de.join.pendingEdit })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: de.join.pendingResend }));
    await waitFor(() => expect(mockFetch).toHaveBeenLastCalledWith(
      "/tournaments/tid/players/me/resend-completion", { method: "POST" }
    ));
  });
});
