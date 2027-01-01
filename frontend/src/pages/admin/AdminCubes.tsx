import { Fragment, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Container,
  Title,
  Table,
  Button,
  Group,
  Modal,
  TextInput,
  NumberInput,
  Stack,
  Text,
  ScrollArea,
  ActionIcon,
  Image,
  Paper,
  Collapse,
} from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import {
  IconPlus,
  IconEdit,
  IconTrash,
  IconRefresh,
  IconArrowLeft,
  IconChevronDown,
  IconChevronUp,
  IconExternalLink,
  IconSearch,
} from "@tabler/icons-react";
import { Trans, useTranslation } from "react-i18next";
import { useApi } from "../../hooks/useApi";
import { meets, useAuth } from "../../hooks/useAuth";
import { apiFetch } from "../../api/client";
import { notifyError } from "../../utils/notify";
import { describeError, describeFailure } from "../../utils/errors";
import { MarkdownNotes } from "../../components/MarkdownNotes";
import { CubeEditModal, MAX_CUBE_NAME, NotesEditor } from "../../components/cubes/CubeEditModal";
import { TRANS_PLAIN_VALUES } from "../../i18n/trans";
import type { Cube } from "../../api/types";

const SEARCH_PAUSE_MS = 250;

interface CubeCobraPreview {
  name: string;
  image_url: string | null;
  artist: string | null;
  max_players: number | null;
}

export function AdminCubes() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search.trim(), SEARCH_PAUSE_MS);
  const { data: cubes, refetch } = useApi<Cube[]>(
    debouncedSearch ? `/cubes?q=${encodeURIComponent(debouncedSearch)}` : "/cubes",
  );
  const navigate = useNavigate();
  const isSysadmin = user?.is_sysadmin ?? false;
  const canChangeOwner = user ? meets(user, "organizer") : false;

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCube, setEditingCube] = useState<Cube | null>(null);
  const [cobraId, setCobraId] = useState("");
  const [preview, setPreview] = useState<CubeCobraPreview | null>(null);
  const [cubeName, setCubeName] = useState("");
  const [maxPlayers, setMaxPlayers] = useState<number | undefined>();
  const [notes, setNotes] = useState("");
  const [notesView, setNotesView] = useState<"edit" | "preview">("edit");
  const [loading, setLoading] = useState(false);
  const [confirmRefresh, setConfirmRefresh] = useState<Cube | null>(null);
  const [expandedNotes, setExpandedNotes] = useState<Record<string, boolean>>({});

  const openCreate = () => {
    setCobraId("");
    setPreview(null);
    setCubeName("");
    setMaxPlayers(undefined);
    setNotes("");
    setNotesView("edit");
    setModalOpen(true);
  };

  const onEditSaved = async () => {
    await refetch();
    setEditingCube(null);
  };

  const loadPreview = async () => {
    setLoading(true);
    try {
      const meta = await apiFetch<CubeCobraPreview>(`/cubes/cubecobra/${cobraId}`);
      setPreview(meta);
      setCubeName(meta.name);
      setMaxPlayers(meta.max_players ?? undefined);
    } catch (e) {
      alert(describeFailure(e, t("adminCubes.loadError"), t));
    } finally {
      setLoading(false);
    }
  };

  const saveCube = async () => {
    setLoading(true);
    try {
      await apiFetch<Cube>("/cubes", {
        method: "POST",
        body: JSON.stringify({
          cubecobra_id: cobraId,
          name: cubeName.trim(),
          max_players: maxPlayers ?? null,
          notes,
        }),
      });
      setModalOpen(false);
      setPreview(null);
      await refetch();
    } catch (e) {
      notifyError(describeError(e, t));
    } finally {
      setLoading(false);
    }
  };

  const [confirmDelete, setConfirmDelete] = useState<Cube | null>(null);
  const [deleting, setDeleting] = useState(false);

  const deleteCube = async () => {
    if (!confirmDelete) return;
    setDeleting(true);
    try {
      await apiFetch(`/cubes/${confirmDelete.id}`, { method: "DELETE" });
      await refetch();
      setConfirmDelete(null);
    } catch (e) {
      notifyError(describeError(e, t));
    } finally {
      setDeleting(false);
    }
  };

  const refreshCube = (cube: Cube) => {
    setConfirmRefresh(cube);
  };

  const confirmRefreshCube = async () => {
    if (!confirmRefresh) return;
    setLoading(true);
    try {
      await apiFetch(`/cubes/${confirmRefresh.id}/refresh`, { method: "POST" });
      setConfirmRefresh(null);
      await refetch();
    } catch (e) {
      notifyError(describeError(e, t));
    } finally {
      setLoading(false);
    }
  };

  const cubeCobraUrl = (cube: Cube) =>
    cube.cubecobra_id ? `https://cubecobra.com/cube/overview/${cube.cubecobra_id}` : null;

  return (
    <Container size="lg">
      <Group justify="space-between" mb="lg">
        <Group>
          <Button
            variant="subtle"
            leftSection={<IconArrowLeft size={16} />}
            onClick={() => navigate("/admin")}
          >
            {t("common.back")}
          </Button>
          <Title order={2}>{t("adminCubes.title")}</Title>
        </Group>
        <Button leftSection={<IconPlus size={16} />} onClick={openCreate}>
          {t("adminCubes.newCube")}
        </Button>
      </Group>

      <TextInput
        mb="md"
        leftSection={<IconSearch size={16} />}
        placeholder={t("cubes.search")}
        aria-label={t("cubes.search")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <ScrollArea>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th w={70}>{t("adminCubes.image")}</Table.Th>
              <Table.Th>{t("common.name")}</Table.Th>
              <Table.Th>{t("adminCubes.owner")}</Table.Th>
              <Table.Th ta="right">{t("adminCubes.maxPlayers")}</Table.Th>
              <Table.Th w={150} />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {cubes?.map((cube) => {
              const url = cubeCobraUrl(cube);
              const hasNotes = !!cube.notes;
              const isExpanded = expandedNotes[cube.id] ?? false;
              return (
                <Fragment key={cube.id}>
                  <Table.Tr>
                    <Table.Td>
                      {cube.image_url ? (
                        <div style={{ position: "relative", width: 60, height: 60 }}>
                          <Image
                            src={cube.image_url}
                            w={60}
                            h={60}
                            radius="sm"
                            fit="cover"
                          />
                          {cube.artist && (
                            <Text
                              size="8px"
                              c="white"
                              style={{
                                position: "absolute",
                                bottom: 1,
                                right: 2,
                                textShadow: "0 0 8px rgba(0,0,0,0.7)",
                                lineHeight: 1,
                              }}
                            >
                              {cube.artist}
                            </Text>
                          )}
                        </div>
                      ) : (
                        <Text size="xs" c="dimmed">
                          –
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td fw={500}>
                      {url ? (
                        <Text
                          component="a"
                          href={url}
                          target="_blank"
                          c="blue"
                          td="underline"
                          size="sm"
                        >
                          {cube.name}
                        </Text>
                      ) : (
                        <Text size="sm">{cube.name}</Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{cube.owner?.username ?? "–"}</Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      {cube.max_players ?? "–"}
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} wrap="nowrap">
                        {hasNotes && (
                          <ActionIcon
                            variant="subtle"
                            onClick={() => setExpandedNotes((p) => ({ ...p, [cube.id]: !isExpanded }))}
                            title={isExpanded ? t("vote.hideNotes") : t("vote.showNotes")}
                          >
                            {isExpanded ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                          </ActionIcon>
                        )}
                        {cube.cubecobra_id && (
                          <ActionIcon
                            variant="subtle"
                            onClick={() => refreshCube(cube)}
                            title={t("adminCubes.refreshFromCubeCobra")}
                          >
                            <IconRefresh size={16} />
                          </ActionIcon>
                        )}
                        <ActionIcon
                          variant="subtle"
                          component={Link}
                          to={`/cubes/${cube.id}`}
                          title={t("adminCubes.cubePage")}
                          aria-label={t("adminCubes.cubePage")}
                        >
                          <IconExternalLink size={16} />
                        </ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          onClick={() => setEditingCube(cube)}
                          title={t("adminCubes.editCube")}
                          aria-label={t("adminCubes.editCube")}
                        >
                          <IconEdit size={16} />
                        </ActionIcon>
                        {isSysadmin && (
                          <ActionIcon
                            variant="subtle"
                            color="red"
                            onClick={() => setConfirmDelete(cube)}
                            title={t("common.delete")}
                            aria-label={t("common.delete")}
                          >
                            <IconTrash size={16} />
                          </ActionIcon>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                  {hasNotes && (
                    <Table.Tr style={{ background: "transparent" }}>
                      <Table.Td colSpan={5} p={0}>
                        <Collapse in={isExpanded}>
                          <Paper p="sm" radius={0} bg="var(--mantine-color-dark-7)">
                            <MarkdownNotes>{cube.notes}</MarkdownNotes>
                          </Paper>
                        </Collapse>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </Fragment>
              );
            })}
          </Table.Tbody>
        </Table>
      </ScrollArea>

      <Modal
        opened={modalOpen}
        onClose={() => { setModalOpen(false); setPreview(null); }}
        title={t("adminCubes.newCube")}
        size="md"
      >
        <Stack>
          {!preview && (
            <>
              <TextInput
                label={t("adminTournament.cubeCobraId")}
                required
                placeholder={t("adminTournament.cubeCobraPlaceholder")}
                value={cobraId}
                onChange={(e) => setCobraId(e.target.value)}
              />
              <Button onClick={loadPreview} loading={loading} disabled={!cobraId}>
                {t("common.load")}
              </Button>
            </>
          )}

          {preview && (
            <>
              {preview.image_url && (
                <div style={{ position: "relative" }}>
                  <Image src={preview.image_url} height={150} radius="md" fit="cover" />
                  {preview.artist && (
                    <Text size="xs" c="white" style={{ position: "absolute", bottom: 4, right: 8, textShadow: "0 0 8px rgba(0,0,0,0.7)" }}>
                      {preview.artist}
                    </Text>
                  )}
                </div>
              )}
              <TextInput label={t("common.name")} value={cubeName} onChange={(e) => setCubeName(e.target.value)} maxLength={MAX_CUBE_NAME} required />
              <NumberInput label={t("adminCubes.maxPlayers")} value={maxPlayers} onChange={(v) => setMaxPlayers(v ? Number(v) : undefined)} min={1} />
              <NotesEditor
                value={notes}
                onChange={setNotes}
                view={notesView}
                onViewChange={setNotesView}
              />
              <Button onClick={saveCube} loading={loading} disabled={!cubeName.trim()}>{t("common.create")}</Button>
            </>
          )}

        </Stack>
      </Modal>

      <CubeEditModal
        cube={editingCube}
        opened={editingCube !== null}
        onClose={() => setEditingCube(null)}
        onSaved={onEditSaved}
        canChangeOwner={canChangeOwner}
      />

      <Modal opened={confirmRefresh !== null} onClose={() => setConfirmRefresh(null)} title={t("adminCubes.refreshTitle")} size="sm">
        <Stack>
          <Text size="sm">{t("adminCubes.refreshConfirm")}</Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="light" size="xs" onClick={() => setConfirmRefresh(null)}>{t("common.cancel")}</Button>
            <Button color="blue" size="xs" loading={loading} onClick={confirmRefreshCube}>{t("adminCubes.update")}</Button>
          </Group>
        </Stack>
      </Modal>

      <Modal opened={confirmDelete !== null} onClose={() => setConfirmDelete(null)} title={t("adminCubes.deleteTitle")} size="sm">
        {confirmDelete && (
          <Stack>
            <Text size="sm">
              <Trans i18nKey="adminCubes.deleteConfirm" values={{ name: confirmDelete.name }} components={{ strong: <strong /> }}
                {...TRANS_PLAIN_VALUES} />
            </Text>
            <Group justify="flex-end" gap="xs">
              <Button variant="light" size="xs" onClick={() => setConfirmDelete(null)}>{t("common.cancel")}</Button>
              <Button color="red" size="xs" loading={deleting} onClick={deleteCube}>{t("common.delete")}</Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Container>
  );
}
