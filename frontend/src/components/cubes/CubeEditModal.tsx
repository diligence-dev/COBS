import { useEffect, useState } from "react";
import {
  Button,
  Group,
  Image,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { useTranslation } from "react-i18next";
import { apiFetch } from "../../api/client";
import type { Cube, CubeOwner } from "../../api/types";
import { useIsMobile } from "../../hooks/useIsMobile";
import { describeError } from "../../utils/errors";
import { notifyError } from "../../utils/notify";
import { MarkdownNotes } from "../MarkdownNotes";
import { UserPicker } from "../admin/UserPicker";

/** Longest cube name the server accepts (after trimming). */
export const MAX_CUBE_NAME = 100;

/**
 * Edits a cube's name, max players and notes. With `canChangeOwner` it also
 * sets or removes the owner; `owner_id` is only sent when it changed.
 */
export function CubeEditModal({
  cube,
  opened,
  onClose,
  onSaved,
  canChangeOwner,
}: {
  cube: Cube | null;
  opened: boolean;
  onClose: () => void;
  onSaved: (c: Cube) => void;
  canChangeOwner: boolean;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const [cubeName, setCubeName] = useState("");
  const [maxPlayers, setMaxPlayers] = useState<number | undefined>();
  const [notes, setNotes] = useState("");
  const [notesView, setNotesView] = useState<"edit" | "preview">("edit");
  const [owner, setOwner] = useState<CubeOwner | null>(null);
  // Bumped to clear the picker once the owner is removed.
  const [pickerKey, setPickerKey] = useState(0);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!opened || !cube) return;
    setCubeName(cube.name);
    setMaxPlayers(cube.max_players ?? undefined);
    setNotes(cube.notes ?? "");
    setNotesView("edit");
    setOwner(cube.owner);
    setPickerKey((k) => k + 1);
  }, [cube, opened]);

  const save = async () => {
    if (!cube) return;
    setLoading(true);
    try {
      const body: Record<string, unknown> = { name: cubeName.trim(), max_players: maxPlayers ?? null, notes };
      if (canChangeOwner && (owner?.id ?? null) !== (cube.owner?.id ?? null)) {
        body.owner_id = owner?.id ?? null;
      }
      const saved = await apiFetch<Cube>(`/cubes/${cube.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      onSaved(saved);
    } catch (e) {
      notifyError(describeError(e, t));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal opened={opened} onClose={onClose} title={t("adminCubes.editCube")} size="md" fullScreen={isMobile}>
      {cube && (
        <Stack>
          {cube.image_url && (
            <div style={{ position: "relative" }}>
              <Image src={cube.image_url} height={150} radius="md" fit="cover" />
              {cube.artist && (
                <Text size="xs" c="white" style={{ position: "absolute", bottom: 4, right: 8, textShadow: "0 0 8px rgba(0,0,0,0.7)" }}>
                  {cube.artist}
                </Text>
              )}
            </div>
          )}
          {cube.cubecobra_id && (
            <TextInput label={t("adminTournament.cubeCobraId")} value={cube.cubecobra_id} disabled />
          )}
          <TextInput label={t("common.name")} value={cubeName} onChange={(e) => setCubeName(e.target.value)} maxLength={MAX_CUBE_NAME} required />
          <NumberInput label={t("adminCubes.maxPlayers")} value={maxPlayers} onChange={(v) => setMaxPlayers(v ? Number(v) : undefined)} min={1} />
          {canChangeOwner && (
            <Stack gap="xs">
              <Group justify="space-between" wrap="wrap" gap="xs">
                <Text size="sm">
                  {owner ? owner.username : t("adminCubes.noOwner")}
                </Text>
                <Button
                  variant="light"
                  color="red"
                  size="xs"
                  disabled={!owner}
                  onClick={() => {
                    setOwner(null);
                    setPickerKey((k) => k + 1);
                  }}
                >
                  {t("adminCubes.removeOwner")}
                </Button>
              </Group>
              <UserPicker
                key={pickerKey}
                label={t("adminCubes.owner")}
                // A cleared pick falls back to the owner the cube has now.
                onPick={(u) => setOwner(u ? { id: u.id, username: u.username } : cube.owner)}
              />
            </Stack>
          )}
          <NotesEditor
            value={notes}
            onChange={setNotes}
            view={notesView}
            onViewChange={setNotesView}
          />
          <Button onClick={save} loading={loading} disabled={!cubeName.trim()}>{t("common.save")}</Button>
        </Stack>
      )}
    </Modal>
  );
}

export function NotesEditor({
  value,
  onChange,
  view,
  onViewChange,
}: {
  value: string;
  onChange: (v: string) => void;
  view: "edit" | "preview";
  onViewChange: (v: "edit" | "preview") => void;
}) {
  const { t } = useTranslation();
  return (
    <Stack gap="xs">
      <Group justify="space-between" align="end">
        <Text size="sm" fw={500}>{t("adminCubes.notes")}</Text>
        <SegmentedControl
          size="xs"
          value={view}
          onChange={(v) => onViewChange(v as "edit" | "preview")}
          data={[
            { value: "edit", label: t("adminCubes.notesEdit") },
            { value: "preview", label: t("adminCubes.notesPreview") },
          ]}
        />
      </Group>
      {view === "edit" ? (
        <Textarea
          description={t("adminCubes.notesHelp")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autosize
          minRows={3}
        />
      ) : (
        <Paper withBorder p="sm" radius="sm" mih={80}>
          {value ? (
            <MarkdownNotes>{value}</MarkdownNotes>
          ) : (
            <Text size="xs" c="dimmed" fs="italic">{t("adminCubes.notesEmpty")}</Text>
          )}
        </Paper>
      )}
    </Stack>
  );
}
