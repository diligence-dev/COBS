import {
  Alert, Button, Group, Modal, ScrollArea, Stack, Table, Text,
} from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { WaitlistEntry } from "../../api/types";
import { useApi } from "../../hooks/useApi";
import { useIsMobile } from "../../hooks/useIsMobile";
import { formatDeadline } from "../../utils/deadline";
import { describeError } from "../../utils/errors";

/** People waiting for a free seat; managers may only delete entries. */
export function WaitlistCard({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { data, error, refetch } = useApi<WaitlistEntry[]>(
    `/tournaments/${tournamentId}/waitlist`
  );
  const [target, setTarget] = useState<WaitlistEntry | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openDelete = (entry: WaitlistEntry) => {
    setDeleteError(null);
    setTarget(entry);
  };

  const confirmDelete = async () => {
    if (!target) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch(`/tournaments/${tournamentId}/pending-signups/${target.id}`, {
        method: "DELETE",
      });
      setTarget(null);
      await refetch();
    } catch (e) {
      setDeleteError(describeError(e, t));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Stack gap="md">
      {error && <Alert color="red">{error}</Alert>}
      {data && data.length === 0 && (
        <Text c="dimmed">{t("adminTournament.waitlistEmpty")}</Text>
      )}
      {data && data.length > 0 && (
        <ScrollArea>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("adminTournament.waitlistPosition")}</Table.Th>
                <Table.Th>{t("adminTournament.pendingUsername")}</Table.Th>
                <Table.Th>{t("adminTournament.pendingEmail")}</Table.Th>
                <Table.Th>{t("adminTournament.waitlistSubmitted")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((entry) => (
                <Table.Tr key={entry.id}>
                  <Table.Td>{entry.position}</Table.Td>
                  <Table.Td fw={500}>{entry.username}</Table.Td>
                  <Table.Td>{entry.email}</Table.Td>
                  <Table.Td>{formatDeadline(entry.created_at)}</Table.Td>
                  <Table.Td ta="right">
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      onClick={() => openDelete(entry)}
                    >
                      {t("adminTournament.waitlistDelete")}
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}
      <Modal
        opened={target !== null}
        onClose={() => {
          if (!deleting) setTarget(null);
        }}
        title={t("adminTournament.waitlistDeleteTitle")}
        fullScreen={isMobile}
        centered
      >
        <Stack gap="md">
          <Text>{t("adminTournament.waitlistDeleteText")}</Text>
          {deleteError && (
            <Alert color="red" icon={<IconAlertCircle size={20} />}>{deleteError}</Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" disabled={deleting} onClick={() => setTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button color="red" loading={deleting} onClick={confirmDelete}>
              {t("adminTournament.waitlistDelete")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
