import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PaymentReminderResult } from "../../api/types";
import de from "../../i18n/de.json";
import i18n from "../../i18n";
import { renderWithProviders } from "../../test/render";
import { PaymentReminderModal } from "./PaymentReminderModal";

interface Props {
  opened: boolean;
  count: number;
  hours: number;
  loading: boolean;
  result: PaymentReminderResult | null;
  onConfirm: () => void;
  onClose: () => void;
}

function renderModal(overrides: Partial<Props> = {}) {
  const props: Props = {
    opened: true,
    count: 3,
    hours: 48,
    loading: false,
    result: null,
    onConfirm: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  renderWithProviders(<PaymentReminderModal {...props} />);
  return props;
}

describe("PaymentReminderModal", () => {
  it("asks before sending and closes on cancel", async () => {
    const user = userEvent.setup();
    const props = renderModal();

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    expect(within(dialog).getByText(i18n.t("adminTournament.paymentReminderText", {
      count: 3,
      hours: 48,
    }))).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: de.adminTournament.paymentReminderSend })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: de.common.cancel }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("shows the sent count without failures in the result view", async () => {
    const user = userEvent.setup();
    const props = renderModal({ result: { sent: 2, failed: [] } });

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    expect(within(dialog).getByText(i18n.t("adminTournament.paymentReminderSent", { count: 2 }))).toBeInTheDocument();
    expect(within(dialog).queryByText(de.adminTournament.paymentReminderFailed)).not.toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: de.adminTournament.paymentReminderSend })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: de.adminTournament.paymentReminderClose }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
  });

  it("lists failed addresses under the failure heading", async () => {
    renderModal({
      count: 2,
      result: { sent: 1, failed: [{ username: "eva", email: "eva@example.com" }] },
    });

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    expect(within(dialog).getByText(de.adminTournament.paymentReminderFailed)).toBeInTheDocument();
    expect(within(dialog).getByText("eva@example.com")).toBeInTheDocument();
  });

  it("blocks closing while loading", async () => {
    const user = userEvent.setup();
    const props = renderModal({ loading: true });

    const dialog = await screen.findByRole("dialog", { name: de.adminTournament.paymentReminderTitle });
    expect(within(dialog).getByRole("button", { name: de.common.cancel })).toBeDisabled();

    await user.keyboard("{Escape}");
    expect(props.onClose).not.toHaveBeenCalled();
  });
});
