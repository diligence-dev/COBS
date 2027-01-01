import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import {
  Accordion,
  Badge,
  Button,
  Card,
  Container,
  Group,
  Modal,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconArrowLeft, IconPlus } from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { Area, AreaMember, AreaRoleType, UserSummary } from "../../api/types";
import { UserPicker } from "../../components/admin/UserPicker";
import { useApi } from "../../hooks/useApi";
import { useAuth } from "../../hooks/useAuth";
import { useIsMobile } from "../../hooks/useIsMobile";
import { TRANS_PLAIN_VALUES } from "../../i18n/trans";
import { describeFailure } from "../../utils/errors";
import { notifyError } from "../../utils/notify";

/** Longest area name the server accepts (after trimming). */
const MAX_AREA_NAME = 100;

/**
 * Runs a change, then loads the affected list again, also after a refusal
 * (the server's state may differ from the screen). Errors are reported.
 */
function useSave() {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const save = async (change: () => Promise<unknown>, reload: () => Promise<unknown>) => {
    setSaving(true);
    try {
      await change();
      return true;
    } catch (e) {
      notifyError(describeFailure(e, t("areas.saveFailed"), t));
      return false;
    } finally {
      await reload();
      setSaving(false);
    }
  };
  return { saving, save };
}

/** "Vorname Nachname", or null when both are empty (or hidden). */
function fullName(u: { first_name: string | null; last_name: string | null }): string | null {
  return [u.first_name, u.last_name].filter(Boolean).join(" ") || null;
}

function PersonCell({ person }: { person: { username: string; first_name: string | null; last_name: string | null } }) {
  const name = fullName(person);
  return (
    <Table.Td>
      <Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>{person.username}</Text>
      {name && <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>{name}</Text>}
    </Table.Td>
  );
}

/** A question before a removal; `onConfirm` resolves once the change is done. */
function ConfirmModal({
  opened,
  title,
  children,
  confirmLabel,
  loading,
  onClose,
  onConfirm,
}: {
  opened: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  return (
    <Modal opened={opened} onClose={onClose} title={title} size="sm" fullScreen={isMobile}>
      <Stack>
        <Text size="sm" style={{ overflowWrap: "anywhere" }}>{children}</Text>
        <Group justify="flex-end" gap="xs" wrap="wrap">
          <Button variant="light" size="xs" onClick={onClose}>{t("common.cancel")}</Button>
          <Button color="red" size="xs" loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Sysadmins only: the list, add via search, remove after asking (never the last one). */
function SysadminsCard() {
  const { t } = useTranslation();
  const { user, refreshUser } = useAuth();
  const { data: sysadmins, error, refetch } = useApi<UserSummary[]>("/sysadmins");
  const { saving, save } = useSave();
  const [picked, setPicked] = useState<UserSummary | null>(null);
  // A new key empties the picker after an add.
  const [pickerKey, setPickerKey] = useState(0);
  const [removing, setRemoving] = useState<UserSummary | null>(null);

  const setSysadmin = (userId: string, on: boolean) =>
    save(
      () => apiFetch(`/users/${userId}/sysadmin`, { method: "PUT", body: JSON.stringify({ is_sysadmin: on }) }),
      refetch,
    );

  const add = async () => {
    if (!picked) return;
    if (await setSysadmin(picked.id, true)) {
      setPicked(null);
      setPickerKey((k) => k + 1);
    }
  };

  const remove = async () => {
    if (!removing) return;
    const ok = await setSysadmin(removing.id, false);
    setRemoving(null);
    // Without the own sysadmin role the menu and this page follow the rights left.
    if (ok && removing.id === user?.id) await refreshUser().catch(() => {});
  };

  const last = sysadmins?.length === 1;

  return (
    <Card withBorder data-testid="sysadmins">
      <Stack gap="sm">
        <Title order={4}>{t("areas.sysadmins")}</Title>
        {error && <Text size="sm" c="red">{error}</Text>}
        {sysadmins && (
          <Table>
            <Table.Tbody>
              {sysadmins.map((u) => (
                <Table.Tr key={u.id}>
                  <PersonCell person={u} />
                  <Table.Td ta="right">
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      disabled={last || saving}
                      onClick={() => setRemoving(u)}
                    >
                      {t("areas.remove")}
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
        {last && <Text size="sm" c="dimmed">{t("areas.lastSysadmin")}</Text>}
        <Group align="flex-end" gap="sm" wrap="wrap">
          <div style={{ flex: "1 1 200px", minWidth: 0 }}>
            <UserPicker
              key={pickerKey}
              label={t("areas.pick")}
              excludeIds={sysadmins?.map((u) => u.id)}
              onPick={setPicked}
              disabled={saving}
            />
          </div>
          <Button onClick={add} disabled={!picked} loading={saving}>
            {t("areas.add")}
          </Button>
        </Group>
      </Stack>
      <ConfirmModal
        opened={removing !== null}
        title={t("areas.removeSysadminTitle")}
        confirmLabel={t("areas.remove")}
        loading={saving}
        onClose={() => setRemoving(null)}
        onConfirm={remove}
      >
        <Trans i18nKey="areas.removeSysadminConfirm" values={{ name: removing?.username ?? "" }}
          components={{ strong: <strong /> }} {...TRANS_PLAIN_VALUES} />
      </ConfirmModal>
    </Card>
  );
}

/**
 * The people with a role in one area: list with role, remove after asking,
 * appoint via search. Without the sysadmin role only TOs are appointed and
 * removed; leads stay as they are.
 */
function AreaMembers({ area, sysadmin }: { area: Area; sysadmin: boolean }) {
  const { t } = useTranslation();
  const { data: members, error, refetch } = useApi<AreaMember[]>(`/areas/${area.id}/members`);
  const { saving, save } = useSave();
  const [picked, setPicked] = useState<UserSummary | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const [role, setRole] = useState<AreaRoleType>("TO");
  const [removing, setRemoving] = useState<AreaMember | null>(null);

  const roles: AreaRoleType[] = sysadmin ? ["TO", "LEAD"] : ["TO"];

  const appoint = async () => {
    if (!picked) return;
    const ok = await save(
      () => apiFetch(`/areas/${area.id}/members/${picked.id}`, { method: "PUT", body: JSON.stringify({ role }) }),
      refetch,
    );
    if (ok) {
      setPicked(null);
      setPickerKey((k) => k + 1);
    }
  };

  const remove = async () => {
    if (!removing) return;
    await save(() => apiFetch(`/areas/${area.id}/members/${removing.user_id}`, { method: "DELETE" }), refetch);
    setRemoving(null);
  };

  return (
    <Stack gap="sm">
      {error && <Text size="sm" c="red">{error}</Text>}
      {members && members.length === 0 && <Text size="sm" c="dimmed">{t("areas.noMembers")}</Text>}
      {members && members.length > 0 && (
        <Table>
          <Table.Tbody>
            {members.map((m) => (
              <Table.Tr key={m.user_id}>
                <PersonCell person={m} />
                <Table.Td>
                  <Badge variant="light" color={m.role === "LEAD" ? "grape" : "blue"}>
                    {t(`areas.role${m.role}`)}
                  </Badge>
                </Table.Td>
                <Table.Td ta="right">
                  {(sysadmin || m.role !== "LEAD") && (
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      disabled={saving}
                      onClick={() => setRemoving(m)}
                    >
                      {t("areas.remove")}
                    </Button>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Group align="flex-end" gap="sm" wrap="wrap">
        {/* Members stay pickable: appointing one again changes the role. */}
        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
          <UserPicker key={pickerKey} label={t("areas.pick")} onPick={setPicked} disabled={saving} />
        </div>
        <Select
          label={t("areas.role")}
          data={roles.map((r) => ({ value: r, label: t(`areas.role${r}`) }))}
          value={role}
          onChange={(v) => v && setRole(v as AreaRoleType)}
          allowDeselect={false}
          disabled={saving}
          style={{ flex: "0 1 180px" }}
        />
        <Button onClick={appoint} disabled={!picked} loading={saving}>
          {t("areas.appoint")}
        </Button>
      </Group>
      <ConfirmModal
        opened={removing !== null}
        title={t("areas.removeMemberTitle")}
        confirmLabel={t("areas.remove")}
        loading={saving}
        onClose={() => setRemoving(null)}
        onConfirm={remove}
      >
        <Trans i18nKey="areas.removeMemberConfirm"
          values={{ name: removing?.username ?? "", area: area.name }}
          components={{ strong: <strong /> }} {...TRANS_PLAIN_VALUES} />
      </ConfirmModal>
    </Stack>
  );
}

/**
 * Areas and the people with roles in them. A sysadmin sees every area and also
 * manages sysadmins and the areas themselves; a lead sees only the areas
 * they lead.
 */
export function AdminAreas() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { user } = useAuth();
  const sysadmin = !!user?.is_sysadmin;
  const { data: allAreas, error, refetch } = useApi<Area[]>("/areas");
  const { saving, save } = useSave();
  // Open areas; members load only for those.
  const [open, setOpen] = useState<string[]>([]);
  // The name dialog: a new area (null) or the one being renamed.
  const [editing, setEditing] = useState<Area | null | undefined>(undefined);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<Area | null>(null);

  // The server also lists areas where one is only TO; only leads manage members.
  const areas = allAreas?.filter((a) => sysadmin || a.my_role === "LEAD");

  const openEditor = (area: Area | null) => {
    setName(area?.name ?? "");
    setEditing(area);
  };

  const saveName = async () => {
    const body = JSON.stringify({ name: name.trim() });
    const ok = await save(
      () => editing
        ? apiFetch(`/areas/${editing.id}`, { method: "PATCH", body })
        : apiFetch("/areas", { method: "POST", body }),
      refetch,
    );
    if (ok) setEditing(undefined);
  };

  const deleteArea = async () => {
    if (!deleting) return;
    await save(() => apiFetch(`/areas/${deleting.id}`, { method: "DELETE" }), refetch);
    setDeleting(null);
  };

  return (
    <Container size="lg">
      <Group justify="space-between" mb="lg" wrap="wrap">
        <Group wrap="wrap">
          <Button variant="subtle" leftSection={<IconArrowLeft size={16} />} onClick={() => navigate("/admin")}>
            {t("common.back")}
          </Button>
          <Title order={2}>{t("areas.title")}</Title>
        </Group>
      </Group>

      <Stack gap="lg">
        {sysadmin && <SysadminsCard />}

        <Stack gap="sm">
          <Group justify="space-between" wrap="wrap">
            <Title order={4}>{t("areas.areas")}</Title>
            {sysadmin && (
              <Button leftSection={<IconPlus size={16} />} onClick={() => openEditor(null)}>
                {t("areas.newArea")}
              </Button>
            )}
          </Group>
          {error && <Text size="sm" c="red">{error}</Text>}
          {areas && (
            <Accordion multiple variant="separated" value={open} onChange={setOpen}>
              {areas.map((area) => (
                <Accordion.Item key={area.id} value={area.id}>
                  <Accordion.Control>
                    <Group gap="xs" wrap="wrap">
                      <Text fw={500} style={{ overflowWrap: "anywhere" }}>{area.name}</Text>
                      {area.is_default && <Badge variant="light" color="gray">{t("areas.isDefault")}</Badge>}
                      <Text size="sm" c="dimmed">{t("areas.tournamentCount", { count: area.tournament_count })}</Text>
                    </Group>
                  </Accordion.Control>
                  <Accordion.Panel>
                    {open.includes(area.id) && (
                      <Stack gap="sm" data-testid={`area-${area.name}`}>
                        {sysadmin && (
                          <Stack gap={4}>
                            <Group gap="xs" wrap="wrap">
                              <Button size="xs" variant="light" onClick={() => openEditor(area)}>
                                {t("areas.rename")}
                              </Button>
                              <Button
                                size="xs"
                                variant="light"
                                color="red"
                                disabled={area.is_default || area.tournament_count > 0}
                                onClick={() => setDeleting(area)}
                              >
                                {t("common.delete")}
                              </Button>
                            </Group>
                            {(area.is_default || area.tournament_count > 0) && (
                              <Text size="xs" c="dimmed">{t("areas.deleteLocked")}</Text>
                            )}
                          </Stack>
                        )}
                        <AreaMembers area={area} sysadmin={sysadmin} />
                      </Stack>
                    )}
                  </Accordion.Panel>
                </Accordion.Item>
              ))}
            </Accordion>
          )}
        </Stack>
      </Stack>

      <Modal
        opened={editing !== undefined}
        onClose={() => setEditing(undefined)}
        title={editing ? t("areas.renameTitle") : t("areas.newArea")}
        size="sm"
        fullScreen={isMobile}
      >
        <Stack>
          <TextInput
            label={t("common.name")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={MAX_AREA_NAME}
            data-autofocus
            required
          />
          <Button onClick={saveName} loading={saving} disabled={!name.trim()}>
            {t("common.save")}
          </Button>
        </Stack>
      </Modal>

      <ConfirmModal
        opened={deleting !== null}
        title={t("areas.deleteTitle")}
        confirmLabel={t("common.delete")}
        loading={saving}
        onClose={() => setDeleting(null)}
        onConfirm={deleteArea}
      >
        <Trans i18nKey="areas.deleteConfirm" values={{ name: deleting?.name ?? "" }}
          components={{ strong: <strong /> }} {...TRANS_PLAIN_VALUES} />
      </ConfirmModal>
    </Container>
  );
}
