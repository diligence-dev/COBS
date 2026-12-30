import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import de from "../i18n/de.json";
import { renderWithProviders } from "../test/render";
import { MatchReportModal } from "./MatchReportModal";

type User = ReturnType<typeof userEvent.setup>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderModal(onSubmit: (myWins: number, oppWins: number) => Promise<void>) {
  const onClose = vi.fn();
  renderWithProviders(
    <MatchReportModal opened onClose={onClose} opponentName="eva" onSubmit={onSubmit} />,
  );
  return { onClose, user: userEvent.setup() };
}

/** Taps one of the quick results, e.g. "2 : 1". */
async function pick(user: User, score: string) {
  await user.click(screen.getByRole("button", { name: score }));
}

/** Opens the counters under "other result". */
async function openOther(user: User) {
  await user.click(screen.getByRole("button", { name: de.scorePicker.other }));
}

function plus(label: string) {
  return screen.getByRole("button", { name: `${label} erhöhen` });
}

function minus(label: string) {
  return screen.getByRole("button", { name: `${label} verringern` });
}

const next = () => screen.getByRole("button", { name: de.matchReport.next });
const confirm = () => screen.getByRole("button", { name: de.matchReport.confirm });

describe("MatchReportModal", () => {
  it("a quick result goes straight to the confirmation", async () => {
    const onSubmit = vi.fn().mockResolvedValueOnce(undefined);
    const { user } = renderModal(onSubmit);

    await pick(user, "2 : 1");
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
    await user.click(confirm());

    expect(onSubmit).toHaveBeenCalledWith(2, 1);
  });

  it("the opponent's quick results are reported from my side", async () => {
    const onSubmit = vi.fn().mockResolvedValueOnce(undefined);
    const { user } = renderModal(onSubmit);

    await pick(user, "0 : 2");
    await user.click(confirm());

    expect(onSubmit).toHaveBeenCalledWith(0, 2);
  });

  it("next is locked until something is chosen", () => {
    renderModal(vi.fn());

    expect(next()).toBeDisabled();
  });

  it("0-0 can be reported through the other-result counters", async () => {
    const onSubmit = vi.fn().mockResolvedValueOnce(undefined);
    const { user } = renderModal(onSubmit);

    await openOther(user);
    expect(next()).toBeEnabled();
    expect(onSubmit).not.toHaveBeenCalled();
    await user.click(next());
    expect(screen.getByText("0 - 0")).toBeInTheDocument();
    expect(screen.getByText(de.matchReport.draw)).toBeInTheDocument();
    await user.click(confirm());

    expect(onSubmit).toHaveBeenCalledWith(0, 0);
  });

  it("shows a draw for 1-1 and not for 2-1", async () => {
    const { user } = renderModal(vi.fn());

    await openOther(user);
    await user.click(plus(de.matchReport.myWins));
    await user.click(plus(de.matchReport.opponentWins));
    await user.click(next());
    expect(screen.getByText("1 - 1")).toBeInTheDocument();
    expect(screen.getByText(de.matchReport.draw)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: de.matchReport.back }));
    await pick(user, "2 : 1");
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
    expect(screen.queryByText(de.matchReport.draw)).not.toBeInTheDocument();
  });

  it("cannot submit 2-2", async () => {
    const { user } = renderModal(vi.fn());

    await openOther(user);
    for (let i = 0; i < 2; i++) {
      await user.click(plus(de.matchReport.myWins));
      await user.click(plus(de.matchReport.opponentWins));
    }
    expect(next()).toBeDisabled();

    await user.click(minus(de.matchReport.opponentWins));
    expect(next()).toBeEnabled();
  });

  it("locks the submit button while the report is being sent", async () => {
    const send = deferred<void>();
    const onSubmit = vi.fn(() => send.promise);
    const { user, onClose } = renderModal(onSubmit);
    await pick(user, "2 : 1");

    const button = confirm();
    await user.click(button);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("data-loading", "true");
    expect(screen.getByRole("button", { name: de.matchReport.back })).toBeDisabled();
    await user.click(button);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(2, 1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => send.resolve());
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("stays open with the entered score and shows the server message when the report is rejected", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new ApiError(400, "Ergebnis 2-2 ist ungültig"));
    const { user, onClose } = renderModal(onSubmit);
    await pick(user, "2 : 1");
    await user.click(confirm());

    expect(await screen.findByText("Ergebnis 2-2 ist ungültig")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
    expect(confirm()).toBeEnabled();
  });

  it("back keeps the chosen result marked", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new ApiError(400, "Match ist bereits gemeldet"));
    const { user } = renderModal(onSubmit);
    await pick(user, "2 : 1");
    await user.click(confirm());
    await screen.findByText("Match ist bereits gemeldet");

    await user.click(screen.getByRole("button", { name: de.matchReport.back }));
    expect(screen.getByRole("button", { name: "2 : 1" })).toHaveAttribute("aria-pressed", "true");
    expect(next()).toBeEnabled();
    await user.click(next());
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
  });

  it("names the missing connection when the server cannot be reached", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const { user, onClose } = renderModal(onSubmit);
    await pick(user, "2 : 1");
    await user.click(confirm());

    expect(await screen.findByText(`${de.matchReport.failed}: ${de.errors.noConnection}`)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("2 - 1")).toBeInTheDocument();
  });

  it("explains a server outage instead of showing \"HTTP 502\"", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new ApiError(502, null));
    const { user } = renderModal(onSubmit);
    await pick(user, "2 : 1");
    await user.click(confirm());

    expect(await screen.findByText(`${de.matchReport.failed}: ${de.errors.serverUnavailable}`)).toBeInTheDocument();
    expect(screen.queryByText(/HTTP 502/)).not.toBeInTheDocument();
  });

  it("closes after a successful report", async () => {
    const onSubmit = vi.fn().mockResolvedValueOnce(undefined);
    const { user, onClose } = renderModal(onSubmit);
    await pick(user, "0 : 2");
    await user.click(confirm());

    expect(onSubmit).toHaveBeenCalledWith(0, 2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores closing while the report is being sent", async () => {
    const send = deferred<void>();
    const { user, onClose } = renderModal(vi.fn(() => send.promise));
    await pick(user, "2 : 1");
    await user.click(confirm());

    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("2 - 1")).toBeInTheDocument();

    await act(async () => send.resolve());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not keep an old error when reopened for another match", async () => {
    const onSubmit = vi.fn().mockRejectedValueOnce(new ApiError(400, "Match ist bereits gemeldet"));
    const onClose = vi.fn();
    const user = userEvent.setup();
    const modal = (opened: boolean, opponentName: string) => (
      <MatchReportModal opened={opened} onClose={onClose} opponentName={opponentName} onSubmit={onSubmit} />
    );
    const { rerender } = renderWithProviders(modal(true, "eva"));
    await pick(user, "2 : 1");
    await user.click(confirm());
    await screen.findByText("Match ist bereits gemeldet");

    // The page closes the dialog itself (e.g. the match shows up as reported).
    rerender(modal(false, "eva"));
    rerender(modal(true, "tom"));

    expect(await screen.findByText("vs. tom")).toBeInTheDocument();
    expect(screen.queryByText("Match ist bereits gemeldet")).not.toBeInTheDocument();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryAllByRole("button", { pressed: true })).toHaveLength(0);
    expect(screen.getByRole("button", { name: de.scorePicker.other })).toHaveAttribute("aria-expanded", "false");
    expect(next()).toBeDisabled();
  });
});
