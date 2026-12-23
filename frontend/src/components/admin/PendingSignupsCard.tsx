import {
  Alert, Button, Group, Modal, ScrollArea, Stack, Table, Text,
} from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { PendingSignupInfo } from "../../api/types";
import { useApi } from "../../hooks/useApi";
import { useIsMobile } from "../../hooks/useIsMobile";
import { formatDeadline } from "../../utils/deadline";
import { describeError } from "../../utils/errors";

/** Unconfirmed signups waiting for their mail link; managers may only delete them. */
export function PendingSignupsCard({ tournamentId }: { tournamentId: string }) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { data, error, refetch } = useApi<PendingSignupInfo[]>(
    `/tournaments/${tournamentId}/pending-signups`
  );
  const [target, setTarget] = useState<PendingSignupInfo | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openDelete = (pending: PendingSignupInfo) => {
    setDeleteError(null);
    setTarget(pending);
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
        <Text c="dimmed">{t("adminTournament.pendingEmpty")}</Text>
      )}
      {data && data.length > 0 && (
        <ScrollArea>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("adminTournament.pendingUsername")}</Table.Th>
                <Table.Th>{t("adminTournament.pendingEmail")}</Table.Th>
                <Table.Th>{t("adminTournament.pendingExpires")}</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.map((pending) => (
                <Table.Tr key={pending.id}>
                  <Table.Td fw={500}>{pending.username}</Table.Td>
                  <Table.Td>{pending.email}</Table.Td>
                  <Table.Td>{formatDeadline(pending.expires_at)}</Table.Td>
                  <Table.Td ta="right">
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      onClick={() => openDelete(pending)}
                    >
                      {t("adminTournament.pendingDelete")}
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
        title={t("adminTournament.pendingDeleteTitle")}
        fullScreen={isMobile}
        centered
      >
        <Stack gap="md">
          <Text>{t("adminTournament.pendingDeleteText")}</Text>
          {deleteError && (
            <Alert color="red" icon={<IconAlertCircle size={20} />}>{deleteError}</Alert>
          )}
          <Group justify="flex-end" gap="sm">
            <Button variant="default" disabled={deleting} onClick={() => setTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button color="red" loading={deleting} onClick={confirmDelete}>
              {t("adminTournament.pendingDelete")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
