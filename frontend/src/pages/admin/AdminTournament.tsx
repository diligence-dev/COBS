import { useState, useEffect, useMemo, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  ActionIcon,
  Container,
  Title,
  Tabs,
  Table,
  Badge,
  Button,
  type ButtonProps,
  Group,
  Stack,
  Select,
  Text,
  Modal,
  NumberInput,
  Alert,
  Loader,
  Center,
  Code,
  ScrollArea,
  Divider,
  SimpleGrid,
  Paper,
  Image as MantineImage,
  Accordion,
  TextInput,
  Popover,
  Tooltip,
  Menu,
  SegmentedControl,
  Switch,
} from "@mantine/core";
import {
  IconInfoCircle,
  IconCube,
  IconUsers,
  IconCards,
  IconClock,
  IconAlertTriangle,
  IconCamera,
  IconCameraOff,
  IconDownload,
  IconMaximize,
  IconTrophy,
  IconPlus,
  IconTrash,
  IconCopy,
  IconCheck,
  IconDotsVertical,
  IconTable,
  IconMail,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { useApi } from "../../hooks/useApi";
import { useSignupAnswers } from "../../hooks/useSignupAnswers";
import { ApiError, apiFetch } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useWebSocket } from "../../hooks/useWebSocket";
import { STANDINGS_EVENTS } from "../../hooks/usePodStandings";
import { usePodRefresh } from "../../hooks/usePodRefresh";
import { useDraftDetails } from "../../hooks/useDraftDetails";
import { notifyError } from "../../utils/notify";
import { describeError, describeFailure } from "../../utils/errors";
import { downloadFile } from "../../utils/download";
import { formatDeadline } from "../../utils/deadline";
import i18n from "../../i18n";
import { JoinLinkCard } from "../../components/JoinLinkCard";
import { TournamentTeamCard } from "../../components/admin/TournamentTeamCard";
import { SignupAnswersTable } from "../../components/admin/SignupAnswersTable";
import { SignupFlowCard } from "../../components/admin/SignupFlowCard";
import { SignupQuestionsCard } from "../../components/admin/SignupQuestionsCard";
import { PendingSignupsCard } from "../../components/admin/PendingSignupsCard";
import { PaymentReminderModal } from "../../components/admin/PaymentReminderModal";
import { WaitlistCard } from "../../components/admin/WaitlistCard";
import { TournamentOptimizerCard } from "../../components/optimizer/TournamentOptimizerCard";
import { PhotoViewer } from "../../components/PhotoViewer";
import { ScorePicker, isValidScore, type Score } from "../../components/ScorePicker";
import { LazyImage } from "../../components/LazyImage";
import { DropConfirmModal } from "../../components/rescue/DropConfirmModal";
import { PodTimerControls } from "../../components/rescue/PodTimerControls";
import { ResetRoundModal } from "../../components/rescue/ResetRoundModal";
import { ResetDraftModal } from "../../components/rescue/ResetDraftModal";
import { CubeSwapModal } from "../../components/rescue/CubeSwapModal";
import { AdminPodStandings } from "../../components/standings/AdminPodStandings";
import { PodStandingsBrowser } from "../../components/standings/PodStandingsBrowser";
import { countPhotos } from "../../components/rescue/counts";
import { useIsMobile } from "../../hooks/useIsMobile";
import { hasTimer } from "../../utils/timer";
import { pick } from "../../utils/signupQuestions";
import type { TournamentDetail, Draft, Match, Pod, PlayerPhotoStatus, PendingSignupInfo, PlayerSignupAnswers, SignupSettings, PaymentStatusEntry, PaymentReminderResult, StandingsEntry, Cube, CubeVoteSummary, Area, WaitlistEntry } from "../../api/types";

// Button that downloads `path` to `filename` and shows a spinner while the
// server generates the file (the full tournament export can take a while, so
// without feedback it looks like nothing happens).
function DownloadButton({
  path,
  filename,
  ...props
}: ButtonProps & { path: string; filename: string }) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const handleClick = async () => {
    setLoading(true);
    try {
      await downloadFile(path, filename);
    } catch (e) {
      alert(describeError(e, t));
    } finally {
      setLoading(false);
    }
  };
  return <Button {...props} loading={loading} onClick={handleClick} />;
}

/** Longest timer the server accepts. */
const MAX_TIMER_MINUTES = 600;

/**
 * A timer length the admin can set: a whole number of minutes, 1 to 600. An
 * empty field must not send 0, which would clear the timer instead.
 */
function isTimerMinutes(value: number | string): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TIMER_MINUTES;
}

/** What the match dialog starts with: final result > P1's report > P2's report > nothing chosen. */
function initialScore(m: Match): Score | null {
  if (m.reported) return { left: m.player1_wins, right: m.player2_wins };
  if (m.p1_reported_p1_wins !== null && m.p1_reported_p2_wins !== null) {
    return { left: m.p1_reported_p1_wins, right: m.p1_reported_p2_wins };
  }
  if (m.p2_reported_p1_wins !== null && m.p2_reported_p2_wins !== null) {
    return { left: m.p2_reported_p1_wins, right: m.p2_reported_p2_wins };
  }
  return null;
}

/** A reload after a write: `useApi`'s refetch (error or null) or a draft reload. */
type Reload = () => Promise<string | null | void> | void;

/**
 * Waits for the reloads after a successful write, so the action stays locked
 * until the new data is on screen. A failed reload is reported, not thrown:
 * the write itself went through.
 */
async function awaitRefresh(...reloads: (Promise<string | null | void> | void)[]): Promise<void> {
  const results = await Promise.all(reloads);
  const failed = results.find((r): r is string => typeof r === "string");
  if (failed) notifyError(i18n.t("adminTournament.refreshFailed", { error: failed }));
}

const STATUS_COLORS: Record<string, string> = {
  SETUP: "gray",
  VOTING: "blue",
  DRAFTING: "orange",
  FINISHED: "green",
};

const DRAFT_STATUS_COLORS: Record<string, string> = {
  PENDING: "gray",
  ACTIVE: "orange",
  FINISHED: "green",
};

// ─── Overview Tab ────────────────────────────────────────────────────────────

function OverviewTab({
  tournament,
  settings,
  onRefetch,
  onSettingsRefetch,
}: {
  tournament: TournamentDetail;
  settings: SignupSettings | null;
  onRefetch: Reload;
  onSettingsRefetch: () => Promise<string | null>;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { user } = useAuth();
  // Moving a tournament to another area is for sysadmins only.
  const isSysadmin = !!user?.is_sysadmin;
  const { data: areas, error: areasError } = useApi<Area[]>(isSysadmin ? "/areas" : null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The area a sysadmin picked; the move waits for the question to be answered.
  const [moveTarget, setMoveTarget] = useState<Area | null>(null);
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);

  const pickArea = (areaId: string | null) => {
    const area = areas?.find((a) => a.id === areaId);
    if (!area || area.id === tournament.area_id) return;
    setMoveError(null);
    setMoveTarget(area);
  };

  const moveTournament = async () => {
    if (!moveTarget) return;
    setMoving(true);
    setMoveError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}`, {
        method: "PATCH",
        body: JSON.stringify({ area_id: moveTarget.id }),
      });
      await awaitRefresh(onRefetch());
      setMoveTarget(null);
    } catch (e) {
      setMoveError(describeFailure(e, t("adminTournament.moveFailed"), t));
    } finally {
      setMoving(false);
    }
  };

  const changeStatus = async (status: string | null) => {
    if (!status) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await awaitRefresh(onRefetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack gap="md" maw={480}>
      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          {error}
        </Alert>
      )}
      <JoinLinkCard tournament={tournament} />
      <SignupFlowCard
        tournament={tournament}
        settings={settings}
        onRefetch={() => {
          void onRefetch();
          void onSettingsRefetch();
        }}
      />
      {tournament.signup_flow_enabled && (
        <SignupQuestionsCard tournament={tournament} onRefetch={onRefetch} />
      )}
      <Table>
        <Table.Tbody>
          <Table.Tr>
            <Table.Td fw={500} w={160}>
              {t("common.name")}
            </Table.Td>
            <Table.Td>{tournament.name}</Table.Td>
          </Table.Tr>
          {tournament.is_casual && (
            <Table.Tr>
              <Table.Td fw={500}>{t("adminTournament.type")}</Table.Td>
              <Table.Td>{t("adminTournament.casual")}</Table.Td>
            </Table.Tr>
          )}
          <Table.Tr>
            <Table.Td fw={500}>Status</Table.Td>
            <Table.Td>
              <Group gap="sm">
                <Badge color={STATUS_COLORS[tournament.status]}>
                  {tournament.status}
                </Badge>
                <Select
                  size="xs"
                  w={140}
                  value={tournament.status}
                  onChange={changeStatus}
                  disabled={saving}
                  data={[
                    { value: "SETUP", label: "SETUP" },
                    // A casual tournament has no voting.
                    ...(tournament.is_casual ? [] : [{ value: "VOTING", label: "VOTING" }]),
                    { value: "DRAFTING", label: "DRAFTING" },
                    { value: "FINISHED", label: "FINISHED" },
                  ]}
                />
              </Group>
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Td fw={500}>{t("adminTournament.area")}</Table.Td>
            <Table.Td>
              {isSysadmin ? (
                <Select
                  size="xs"
                  w={180}
                  aria-label={t("adminTournament.area")}
                  value={tournament.area_id}
                  onChange={pickArea}
                  disabled={moving}
                  allowDeselect={false}
                  error={areasError}
                  data={
                    areas?.map((a) => ({ value: a.id, label: a.name }))
                    // Until the areas are loaded, the current one is shown by name.
                    ?? [{ value: tournament.area_id, label: tournament.area_name }]
                  }
                />
              ) : (
                tournament.area_name
              )}
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Td fw={500}>{t("admin.joinCode")}</Table.Td>
            <Table.Td>
              <Group gap="xs">
                <Code style={{ fontSize: 16 }}>{tournament.join_code}</Code>
                <ActionIcon size="xs" variant="subtle"
                  onClick={() => navigator.clipboard.writeText(tournament.join_code)}>
                  <IconCopy size={14} />
                </ActionIcon>
              </Group>
            </Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Td fw={500}>{t("adminTournament.maxRounds")}</Table.Td>
            <Table.Td>{tournament.max_rounds}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Td fw={500}>{t("common.players")}</Table.Td>
            <Table.Td>{tournament.player_count}</Table.Td>
          </Table.Tr>
          <Table.Tr>
            <Table.Td fw={500}>{t("common.cubes")}</Table.Td>
            <Table.Td>{tournament.cube_count}</Table.Td>
          </Table.Tr>
        </Table.Tbody>
      </Table>
      <TournamentTeamCard tournamentId={tournament.id} />
      {/* A casual tournament has one cube and no votes: nothing for the weights to do. */}
      {!tournament.is_casual && <TournamentOptimizerCard key={tournament.id} tournamentId={tournament.id} />}
      <DownloadButton variant="light" leftSection={<IconDownload size={14} />}
        path={`/tournaments/${tournament.id}/export`} filename={`${tournament.name}.zip`}>
        {t("adminTournament.exportTournament")}
      </DownloadButton>
      <Modal
        opened={moveTarget !== null}
        onClose={() => {
          if (!moving) setMoveTarget(null);
        }}
        title={t("adminTournament.moveTitle")}
        fullScreen={isMobile}
        centered
      >
        <Stack gap="md">
          <Text>
            {t("adminTournament.moveConfirm", { name: tournament.name, area: moveTarget?.name ?? "" })}
          </Text>
          {moveError && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>{moveError}</Alert>
          )}
          <Group justify="flex-end" gap="sm" wrap="wrap">
            <Button variant="default" disabled={moving} onClick={() => setMoveTarget(null)}>
              {t("common.cancel")}
            </Button>
            <Button loading={moving} onClick={moveTournament}>
              {t("adminTournament.move")}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

// ─── Cubes Tab ────────────────────────────────────────────────────────────────

function CubesTab({ tournament, onRefetch }: { tournament: TournamentDetail; onRefetch: Reload }) {
  const { t } = useTranslation();
  const { data: allCubes, refetch: refetchCubes } = useApi<Cube[]>("/cubes");
  // A casual tournament has no voting, and only one cube.
  const casual = tournament.is_casual;
  const { data: voteSummary } = useApi<CubeVoteSummary[]>(
    casual ? null : `/tournaments/${tournament.id}/votes/summary`
  );
  const canAdd = !(casual && tournament.cubes.length >= 1);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedCube, setCopiedCube] = useState<string | null>(null);

  const copyPublicLink = (cubeId: string) => {
    navigator.clipboard.writeText(`${window.location.origin}/cube/${tournament.id}/${cubeId}`);
    setCopiedCube(cubeId);
    setTimeout(() => setCopiedCube((c) => (c === cubeId ? null : c)), 1500);
  };

  // Create-modal state
  const [createOpen, setCreateOpen] = useState(false);
  const [newCobraId, setNewCobraId] = useState("");
  const [newMaxPlayers, setNewMaxPlayers] = useState<number | string>("");
  const [newCubeName, setNewCubeName] = useState("");
  const [cobraPreview, setCobraPreview] = useState<{name: string; image_url: string | null; artist: string | null; max_players: number | null} | null>(null);
  const [saving, setSaving] = useState(false);

  const tournamentCubeIds = tournament.cubes.map((c) => c.cube_id);
  const availableCubes = allCubes?.filter((c) => !tournamentCubeIds.includes(c.id)) ?? [];

  const addCube = async (cubeId: string) => {
    setAdding(true);
    setError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}/cubes`, {
        method: "POST",
        body: JSON.stringify({ cube_id: cubeId }),
      });
      await awaitRefresh(onRefetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setAdding(false);
    }
  };

  const removeCube = async (cubeId: string) => {
    setRemoving(cubeId);
    setError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}/cubes/${cubeId}`, {
        method: "DELETE",
      });
      await awaitRefresh(onRefetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setRemoving(null);
    }
  };

  const loadCobraPreview = async () => {
    setSaving(true);
    setError(null);
    try {
      const meta = await apiFetch<{name: string; image_url: string | null; artist: string | null; max_players: number | null}>(`/cubes/cubecobra/${newCobraId.trim()}`);
      setCobraPreview(meta);
      setNewCubeName(meta.name);
      setNewMaxPlayers(meta.max_players ?? "");
    } catch (e) {
      setError(describeFailure(e, t("adminCubes.loadError"), t));
    } finally {
      setSaving(false);
    }
  };

  const createAndAdd = async () => {
    setSaving(true);
    setError(null);
    try {
      const cube = await apiFetch<Cube>("/cubes", {
        method: "POST",
        body: JSON.stringify({
          cubecobra_id: newCobraId.trim(),
          name: newCubeName,
          max_players: newMaxPlayers === "" ? null : Number(newMaxPlayers),
        }),
      });
      await apiFetch(`/tournaments/${tournament.id}/cubes`, {
        method: "POST",
        body: JSON.stringify({ cube_id: cube.id }),
      });
      await awaitRefresh(refetchCubes(), onRefetch());
      setCreateOpen(false);
      setNewCobraId("");
      setNewMaxPlayers("");
      setNewCubeName("");
      setCobraPreview(null);
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSaving(false);
    }
  };

  const resetCreateModal = () => {
    setCreateOpen(false);
    setCobraPreview(null);
    setNewCobraId("");
    setNewCubeName("");
    setNewMaxPlayers("");
  };

  return (
    <Stack>
      {error && (
        <Alert color="red" variant="light" withCloseButton onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {canAdd && (
        <Group>
          <Select
            placeholder={t("admin.addCube")}
            data={availableCubes.map((c) => ({ value: c.id, label: `${c.name}${c.max_players ? ` (max ${c.max_players})` : ""}` }))}
            searchable
            disabled={adding}
            value={null}
            onChange={(v) => { if (v) addCube(v); }}
            style={{ flex: 1 }}
          />
          <Button leftSection={<IconPlus size={16} />} variant="light" onClick={() => setCreateOpen(true)}>
            {t("adminTournament.newCube")}
          </Button>
        </Group>
      )}

      {tournament.cubes.length === 0 ? (
        <Text c="dimmed">{t("adminTournament.noCubesInTournament")}</Text>
      ) : (
        <ScrollArea>
          <Table striped highlightOnHover>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>{t("common.name")}</Table.Th>
                <Table.Th ta="right">{t("adminTournament.maxPlayers")}</Table.Th>
                {!casual && <Table.Th>{t("adminTournament.votes")}</Table.Th>}
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {tournament.cubes.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td fw={500}>
                    {c.cube_description?.startsWith("http") ? (
                      <Text component="a" href={c.cube_description} target="_blank" c="blue" td="underline" size="sm">{c.cube_name}</Text>
                    ) : c.cube_name}
                  </Table.Td>
                  <Table.Td ta="right">{c.max_players ?? "—"}</Table.Td>
                  {!casual && (
                    <Table.Td>
                      {(() => {
                        const vs = voteSummary?.find((v) => v.tournament_cube_id === c.id);
                        if (!vs || (vs.desired === 0 && vs.neutral === 0 && vs.avoid === 0)) return "—";
                        return (
                          <Popover width={250} position="bottom" withArrow>
                            <Popover.Target>
                              <Group gap={4} style={{ cursor: "pointer" }}>
                                {vs.desired > 0 && <Badge size="xs" color="green" variant="light">{vs.desired}</Badge>}
                                {vs.neutral > 0 && <Badge size="xs" color="gray" variant="light">{vs.neutral}</Badge>}
                                {vs.avoid > 0 && <Badge size="xs" color="red" variant="light">{vs.avoid}</Badge>}
                              </Group>
                            </Popover.Target>
                            <Popover.Dropdown>
                              <Stack gap={2}>
                                <Text size="xs" fw={600} c="dimmed">{vs.cube_name} — {t("adminTournament.votes")}</Text>
                                {vs.votes.map((v, i) => (
                                  <Group key={i} justify="space-between">
                                    <Text size="xs">{v.username}</Text>
                                    <Badge size="xs" color={v.vote === "DESIRED" ? "green" : v.vote === "AVOID" ? "red" : "gray"} variant="light">
                                      {v.vote}
                                    </Badge>
                                  </Group>
                                ))}
                              </Stack>
                            </Popover.Dropdown>
                          </Popover>
                        );
                      })()}
                    </Table.Td>
                  )}
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      {tournament.status === "FINISHED" && (
                        <Tooltip label={copiedCube === c.cube_id ? t("cubeGallery.linkCopied") : t("cubeGallery.copyLink")}>
                          <ActionIcon
                            variant="subtle"
                            color={copiedCube === c.cube_id ? "green" : "gray"}
                            onClick={() => copyPublicLink(c.cube_id)}
                          >
                            {copiedCube === c.cube_id ? <IconCheck size={16} /> : <IconCopy size={16} />}
                          </ActionIcon>
                        </Tooltip>
                      )}
                      <ActionIcon
                        color="red"
                        variant="subtle"
                        loading={removing === c.cube_id}
                        onClick={() => removeCube(c.cube_id)}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </ScrollArea>
      )}

      <Modal opened={createOpen} onClose={resetCreateModal} title={t("adminTournament.createNewCube")}>
        <Stack>
          {!cobraPreview && (
            <>
              <TextInput label={t("adminTournament.cubeCobraId")} required placeholder={t("adminTournament.cubeCobraPlaceholder")} value={newCobraId} onChange={(e) => setNewCobraId(e.currentTarget.value)} />
              <Button loading={saving} disabled={!newCobraId.trim()} onClick={loadCobraPreview}>
                {t("common.load")}
              </Button>
            </>
          )}
          {cobraPreview && (
            <>
              {cobraPreview.image_url && (
                <div style={{ position: "relative" }}>
                  <MantineImage src={cobraPreview.image_url} height={120} radius="md" fit="cover" />
                  {cobraPreview.artist && (
                    <Text size="xs" c="white" style={{ position: "absolute", bottom: 4, right: 8, textShadow: "0 0 8px rgba(0,0,0,0.7)" }}>
                      {cobraPreview.artist}
                    </Text>
                  )}
                </div>
              )}
              <TextInput label={t("common.name")} value={newCubeName} onChange={(e) => setNewCubeName(e.currentTarget.value)} required />
              <NumberInput label={t("adminTournament.maxPlayers")} value={newMaxPlayers} onChange={setNewMaxPlayers} min={2} />
              <Button loading={saving} disabled={!newCubeName.trim()} onClick={createAndAdd}>
                {t("adminTournament.createAndAdd")}
              </Button>
            </>
          )}
        </Stack>
      </Modal>
    </Stack>
  );
}

// ─── Players Tab ──────────────────────────────────────────────────────────────

/** The payment due cell: overdue badge with the latest deadline, or a dash. */
function PaymentDueCell({ entry }: { entry: PaymentStatusEntry | undefined }) {
  const { t } = useTranslation();
  if (!entry?.deadline) return <>—</>;
  const badge = entry.overoverdue
    ? t("adminTournament.playerOveroverdue")
    : entry.overdue
      ? t("adminTournament.playerOverdue")
      : null;
  return (
    <Group gap="xs" wrap="nowrap">
      {badge && (
        <Badge size="xs" variant="light" color="red">
          {badge}
        </Badge>
      )}
      <Text size="sm">{formatDeadline(entry.deadline)}</Text>
    </Group>
  );
}

function PlayersTab({
  tournament,
  onRefetch,
}: {
  tournament: TournamentDetail;
  onRefetch: Reload;
}) {
  const { t, i18n } = useTranslation();
  const { token, setToken, user } = useAuth();
  // Acting as a player is for sysadmins only.
  const canImpersonate = !!user?.is_sysadmin;
  const navigate = useNavigate();
  // The player the drop dialog asks about; its error is shown in the dialog.
  const [dropTarget, setDropTarget] = useState<TournamentDetail["players"][number] | null>(null);
  const [dropping, setDropping] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savingPaid, setSavingPaid] = useState<string | null>(null);
  const [reminderHours, setReminderHours] = useState<number | string>(48);
  const [reminderOpen, setReminderOpen] = useState(false);
  const [reminderResult, setReminderResult] = useState<PaymentReminderResult | null>(null);
  const [reminderSending, setReminderSending] = useState(false);
  const casual = tournament.is_casual;
  const { data: voteSummary } = useApi<CubeVoteSummary[]>(
    casual ? null : `/tournaments/${tournament.id}/votes/summary`
  );
  const hasSignupQuestions = tournament.signup_questions.some((q) => q.system_key !== "email");
  const { data: signupAnswers } = useSignupAnswers(tournament);
  const answersByPlayer = useMemo(
    () => Object.fromEntries(
      (signupAnswers ?? []).map((entry) => [entry.tournament_player_id, entry.answers])
    ),
    [signupAnswers]
  );
  const paymentsEnabled = tournament.signup_flow_enabled;
  const {
    data: paymentStatus,
    error: paymentError,
    refetch: refetchPaymentStatus,
  } = useApi<PaymentStatusEntry[]>(
    paymentsEnabled ? `/tournaments/${tournament.id}/payment-status` : null
  );
  const paymentByPlayer = useMemo(
    () => Object.fromEntries(
      (paymentStatus ?? []).map((entry) => [entry.tp_id, entry])
    ),
    [paymentStatus]
  );
  const reminderCount = (paymentStatus ?? []).filter((entry) => {
    const player = tournament.players.find((p) => p.id === entry.tp_id);
    return (entry.overdue || entry.overoverdue) && !entry.paid && !!player && !player.dropped;
  }).length;
  const reminderHoursValid =
    typeof reminderHours === "number" && Number.isInteger(reminderHours) && reminderHours >= 1;

  const playerVotes = useMemo(() => {
    if (!voteSummary) return {};
    const map: Record<string, { desired: number; neutral: number; avoid: number }> = {};
    for (const cs of voteSummary) {
      for (const v of cs.votes) {
        if (!map[v.username]) map[v.username] = { desired: 0, neutral: 0, avoid: 0 };
        if (v.vote === "DESIRED") map[v.username].desired++;
        else if (v.vote === "NEUTRAL") map[v.username].neutral++;
        else if (v.vote === "AVOID") map[v.username].avoid++;
      }
    }
    return map;
  }, [voteSummary]);

  const openDrop = (player: TournamentDetail["players"][number]) => {
    setDropError(null);
    setDropTarget(player);
  };

  const dropPlayer = async () => {
    if (!dropTarget) return;
    setDropping(true);
    setDropError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}/players/${dropTarget.id}/drop`, {
        method: "PATCH",
      });
      setDropTarget(null);
      await awaitRefresh(onRefetch());
    } catch (e) {
      setDropError(describeFailure(e, t("drop.failed"), t));
    } finally {
      setDropping(false);
    }
  };

  const impersonate = async (userId: string) => {
    try {
      const res = await apiFetch<{ access_token: string }>("/auth/impersonate", {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
      });
      // Save admin token so impersonation can be ended
      if (token) {
        localStorage.setItem("admin_token", token);
      }
      await setToken(res.access_token);
      navigate("/");
    } catch (e) {
      setError(describeError(e, t));
    }
  };

  const setPaid = async (tpId: string, paid: boolean) => {
    setSavingPaid(tpId);
    setError(null);
    try {
      await apiFetch(`/tournaments/${tournament.id}/players/${tpId}/paid`, {
        method: "PATCH",
        body: JSON.stringify({ paid }),
      });
      await awaitRefresh(refetchPaymentStatus());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSavingPaid(null);
    }
  };

  const sendReminder = async () => {
    if (typeof reminderHours !== "number") return;
    setReminderSending(true);
    setError(null);
    try {
      const result = await apiFetch<PaymentReminderResult>(
        `/tournaments/${tournament.id}/payment-reminder`,
        {
          method: "POST",
          body: JSON.stringify({ deadline_hours: reminderHours }),
        }
      );
      setReminderResult(result);
    } catch (e) {
      setReminderOpen(false);
      setError(describeError(e, t));
    } finally {
      setReminderSending(false);
    }
  };

  const closeReminder = () => {
    setReminderOpen(false);
    if (reminderResult) {
      setReminderResult(null);
      void awaitRefresh(refetchPaymentStatus());
    }
  };

  return (
    <Stack gap="sm">
      {(error || paymentError) && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          {error || paymentError}
        </Alert>
      )}
      <ScrollArea>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>{t("common.players")}</Table.Th>
              <Table.Th ta="right">{t("common.points")}</Table.Th>
              <Table.Th ta="right">W</Table.Th>
              <Table.Th ta="right">L</Table.Th>
              <Table.Th>Status</Table.Th>
              {paymentsEnabled && <Table.Th>{t("adminTournament.playerPaid")}</Table.Th>}
              {paymentsEnabled && <Table.Th>{t("adminTournament.playerPaymentDue")}</Table.Th>}
              {!casual && <Table.Th>{t("adminTournament.votes")}</Table.Th>}
              {hasSignupQuestions && <Table.Th>{t("adminTournament.signupAnswers")}</Table.Th>}
              {canImpersonate && <Table.Th />}
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {tournament.players.map((p) => (
              <Table.Tr key={p.id} opacity={p.dropped ? 0.5 : 1}>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <Text fw={500} size="sm">{p.username}</Text>
                    {p.is_guest && (
                      <Badge size="xs" variant="light" color="gray">
                        {t("adminTournament.guest")}
                      </Badge>
                    )}
                    {!p.dropped && (
                      <Button size="sm" variant="subtle" color="red" onClick={() => openDrop(p)}>
                        {t("adminTournament.drop")}
                      </Button>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td ta="right">{p.match_points}</Table.Td>
                <Table.Td ta="right">{p.game_wins}</Table.Td>
                <Table.Td ta="right">{p.game_losses}</Table.Td>
                <Table.Td>
                  {p.dropped ? (
                    <Badge color="red" size="xs">
                      Dropped
                    </Badge>
                  ) : (
                    <Badge color="green" size="xs">
                      {t("common.active")}
                    </Badge>
                  )}
                </Table.Td>
                {paymentsEnabled && (
                  <Table.Td>
                    {!p.dropped && paymentByPlayer[p.id] ? (
                      <Switch
                        size="sm"
                        aria-label={t("adminTournament.playerPaid")}
                        checked={paymentByPlayer[p.id].paid}
                        disabled={savingPaid === p.id}
                        onChange={(e) => setPaid(p.id, e.currentTarget.checked)}
                      />
                    ) : "—"}
                  </Table.Td>
                )}
                {paymentsEnabled && (
                  <Table.Td>
                    <PaymentDueCell entry={p.dropped ? undefined : paymentByPlayer[p.id]} />
                  </Table.Td>
                )}
                {!casual && (
                  <Table.Td>
                    {(() => {
                      const pv = playerVotes[p.username];
                      if (!pv) return "—";
                      return (
                        <Group gap={4}>
                          {pv.desired > 0 && <Badge size="xs" color="green" variant="light">{pv.desired}D</Badge>}
                          {pv.neutral > 0 && <Badge size="xs" color="gray" variant="light">{pv.neutral}N</Badge>}
                          {pv.avoid > 0 && <Badge size="xs" color="red" variant="light">{pv.avoid}A</Badge>}
                        </Group>
                      );
                    })()}
                  </Table.Td>
                )}
                {hasSignupQuestions && (
                  <Table.Td>
                    {answersByPlayer[p.id] ? (
                      <Popover position="bottom-start" withArrow>
                        <Popover.Target>
                          <Button size="xs" variant="subtle">
                            {t("adminTournament.showAnswers")}
                          </Button>
                        </Popover.Target>
                        <Popover.Dropdown>
                          <Stack gap="xs">
                            {answersByPlayer[p.id].map((answer, index) => (
                              <div key={index}>
                                <Text size="xs" c="dimmed">
                                  {pick(answer.question_de, answer.question_en, i18n.language)}
                                </Text>
                                <Text size="sm">{answer.text}</Text>
                              </div>
                            ))}
                          </Stack>
                        </Popover.Dropdown>
                      </Popover>
                    ) : "—"}
                  </Table.Td>
                )}
                {canImpersonate && (
                  <Table.Td>
                    <Group gap="xs" justify="flex-end">
                      <Button
                        size="xs"
                        variant="subtle"
                        color="blue"
                        onClick={() => impersonate(p.user_id)}
                      >
                        {t("adminTournament.impersonate")}
                      </Button>
                    </Group>
                  </Table.Td>
                )}
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </ScrollArea>
      {paymentsEnabled && (
        <Group gap="sm" align="flex-end">
          <NumberInput
            label={t("adminTournament.paymentReminderHours")}
            value={reminderHours}
            onChange={setReminderHours}
            min={1}
            allowDecimal={false}
          />
          <Button
            disabled={!reminderHoursValid || reminderCount === 0}
            onClick={() => {
              setReminderResult(null);
              setReminderOpen(true);
            }}
          >
            {t("adminTournament.paymentReminderSend")}
          </Button>
        </Group>
      )}
      <DropConfirmModal
        opened={dropTarget !== null}
        playerName={dropTarget?.username ?? ""}
        self={false}
        loading={dropping}
        error={dropError}
        onConfirm={dropPlayer}
        onClose={() => setDropTarget(null)}
      />
      <PaymentReminderModal
        opened={reminderOpen}
        count={reminderCount}
        hours={typeof reminderHours === "number" ? reminderHours : 0}
        loading={reminderSending}
        result={reminderResult}
        onConfirm={sendReminder}
        onClose={closeReminder}
      />
    </Stack>
  );
}

// ─── Drafts Tab ───────────────────────────────────────────────────────────────

const POD_ACCENT_COLORS = [
  "blue",
  "teal",
  "violet",
  "orange",
  "pink",
  "cyan",
  "grape",
  "lime",
] as const;

function DraftsTab({ tournamentId, isTest, tournament, onRefetch }: {
  tournamentId: string; isTest: boolean; tournament: TournamentDetail;
  /** Reloads the tournament, e.g. its status after the first draft is reset. */
  onRefetch: () => Promise<string | null>;
}) {
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const { token, setToken, user } = useAuth();
  const navigate = useNavigate();
  const { data: drafts, loading, refetch } = useApi<Draft[]>(
    `/tournaments/${tournamentId}/drafts`
  );
  const [generating, setGenerating] = useState(false);
  const [pairingFor, setPairingFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [simulating, setSimulating] = useState<string | null>(null);
  const [selectedPlayer, setSelectedPlayer] = useState<{ player: PlayerPhotoStatus; draftId: string } | null>(null);
  const [forceOverride, setForceOverride] = useState<{ type: string; draftId: string | null; podId?: string } | null>(null);
  const [fullscreenPhoto, setFullscreenPhoto] = useState<string | null>(null);
  // NumberInput reports an empty (or unfinished) field as a string.
  const [timerMinutes, setTimerMinutes] = useState<Record<string, number | string>>({});
  const [settingTimer, setSettingTimer] = useState<string | null>(null);

  const [confirmCancelTimer, setConfirmCancelTimer] = useState<Pod | null>(null);
  // Casual tournaments have no voting.
  const { data: voteSummary } = useApi<CubeVoteSummary[]>(
    tournament.is_casual ? null : `/tournaments/${tournamentId}/votes/summary`
  );

  const playerAllVotes = useMemo(() => {
    if (!voteSummary) return {};
    const map: Record<string, { cube: string; vote: string }[]> = {};
    for (const cs of voteSummary) {
      for (const v of cs.votes) {
        if (!map[v.username]) map[v.username] = [];
        map[v.username].push({ cube: cs.cube_name, vote: v.vote });
      }
    }
    return map;
  }, [voteSummary]);

  const setTimerForAllPods = async (draftPods: Pod[], minutes: number) => {
    setSettingTimer("all");
    setError(null);
    try {
      // A running or paused timer stays as it is; only pods without one get the new timer.
      for (const pod of draftPods.filter((p) => !hasTimer(p))) {
        await apiFetch(`/tournaments/${tournamentId}/pods/${pod.id}/timer`, {
          method: "POST",
          body: JSON.stringify({ minutes }),
        });
      }
      await awaitRefresh(refetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSettingTimer(null);
    }
  };

  const setTimerForPod = async (pod: Pod, minutes: number) => {
    setSettingTimer(pod.id);
    try {
      await apiFetch(`/tournaments/${tournamentId}/pods/${pod.id}/timer`, {
        method: "POST",
        body: JSON.stringify({ minutes }),
      });
      await awaitRefresh(refetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSettingTimer(null);
    }
  };

  const clearTimerForPod = async (pod: Pod) => {
    setSettingTimer(pod.id);
    try {
      await apiFetch(`/tournaments/${tournamentId}/pods/${pod.id}/timer`, {
        method: "POST",
        body: JSON.stringify({ minutes: 0 }),
      });
      await awaitRefresh(refetch());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSettingTimer(null);
    }
  };
  const [resolveState, setResolveState] = useState<{
    match: Match; draftId: string;
    /** left = player 1; null until a result is chosen. */
    score: Score | null;
    readonly: boolean;
    /** The admin chose to correct a locked result anyway; saving sends force. */
    override: boolean;
  } | null>(null);
  const [resolving, setResolving] = useState(false);
  // Shown in the dialog: the page's own error area is hidden behind it.
  const [resolveError, setResolveError] = useState<string | null>(null);

  // Photo status and matches per draft; live events reload only the affected draft.
  const { photoStatus, matchesByDraft, reloadDraft, reloadAllDrafts, forgetDraft, handleEvent } =
    useDraftDetails(tournamentId, drafts, refetch, { photos: !tournament.is_casual });
  // Casual tournaments have no photos: no photo status, previews or simulation.
  const casual = tournament.is_casual;
  useWebSocket(tournamentId, handleEvent);

  // The open rescue dialog. Kept as ids, so the dialog always sees the current
  // draft and pod, and closes if they disappear (e.g. reset in another window).
  const [rescue, setRescue] = useState<{ kind: "round" | "cube" | "draft"; draftId: string; podId?: string } | null>(null);
  const rescueDraft = rescue ? drafts?.find((d) => d.id === rescue.draftId) ?? null : null;
  const rescuePod = rescue?.podId ? rescueDraft?.pods.find((p) => p.id === rescue.podId) ?? null : null;
  const lastDraftId = drafts && drafts.length > 0
    ? drafts.reduce((a, b) => (b.round_number > a.round_number ? b : a)).id
    : null;
  // A finished tournament keeps its rounds and drafts: no reset is offered.
  const canReset = tournament.status !== "FINISHED";

  // Expanded drafts. At first the latest one; a draft that appears later (e.g.
  // just generated) opens as well, without closing what the admin has open.
  const [openDrafts, setOpenDrafts] = useState<string[]>([]);
  const [seenDraftIds, setSeenDraftIds] = useState<string | null>(null);
  const draftIdsKey = drafts ? drafts.map((d) => d.id).join(",") : null;
  if (drafts && draftIdsKey !== seenDraftIds) {
    const seen = seenDraftIds === null ? null : new Set(seenDraftIds.split(","));
    setSeenDraftIds(draftIdsKey);
    if (seen === null) {
      if (drafts.length > 0) setOpenDrafts([`draft-${Math.max(...drafts.map((d) => d.round_number))}`]);
    } else {
      const added = drafts.filter((d) => !seen.has(d.id)).map((d) => `draft-${d.round_number}`);
      if (added.length > 0) setOpenDrafts((prev) => [...prev, ...added]);
    }
  }

  const simulateResults = async (withConflicts: boolean) => {
    setSimulating(withConflicts ? "conflicts" : "results");
    setError(null);
    try {
      await apiFetch(`/test/tournaments/${tournamentId}/simulate-results`, {
        method: "POST",
        body: JSON.stringify({ with_conflicts: withConflicts }),
      });
      await awaitRefresh(refetch(), reloadAllDrafts());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSimulating(null);
    }
  };

  const simulatePhotos = async (incomplete: boolean) => {
    setSimulating(incomplete ? "photos-incomplete" : "photos");
    setError(null);
    try {
      await apiFetch(`/test/tournaments/${tournamentId}/simulate-photos`, {
        method: "POST",
        body: JSON.stringify({ incomplete }),
      });
      await awaitRefresh(refetch(), reloadAllDrafts());
    } catch (e) {
      setError(describeError(e, t));
    } finally {
      setSimulating(null);
    }
  };

  const generateDraft = async (skipPhotoCheck = false) => {
    setGenerating(true);
    setError(null);
    try {
      await apiFetch(`/tournaments/${tournamentId}/drafts`, {
        method: "POST",
        body: JSON.stringify({ skip_photo_check: skipPhotoCheck }),
      });
      // The first draft moves the tournament to DRAFTING.
      await awaitRefresh(refetch(), onRefetch());
    } catch (e) {
      setError(describeError(e, t));
      // The server's text names missing photos; then the admin may override.
      if (e instanceof Error && e.message.toLowerCase().includes("photo") && !skipPhotoCheck) {
        setForceOverride({ type: "draft", draftId: null });
      }
    } finally {
      setGenerating(false);
    }
  };

  const generatePairings = async (draftId: string, podId: string, skipPhotoCheck = false) => {
    setPairingFor(podId);
    setError(null);
    try {
      await apiFetch(
        `/tournaments/${tournamentId}/drafts/${draftId}/pods/${podId}/pairings`,
        {
          method: "POST",
          body: JSON.stringify({ skip_photo_check: skipPhotoCheck }),
        }
      );
      await awaitRefresh(refetch(), reloadDraft(draftId));
    } catch (e) {
      setError(describeError(e, t));
      // The server's text names missing photos; then the admin may override.
      if (e instanceof Error && e.message.toLowerCase().includes("photo") && !skipPhotoCheck) {
        setForceOverride({ type: "pairings", draftId, podId });
      }
    } finally {
      setPairingFor(null);
    }
  };

  const resolveMatch = async () => {
    if (!resolveState?.score) return;
    const { score } = resolveState;
    setResolving(true);
    setResolveError(null);
    try {
      await apiFetch(
        `/tournaments/${tournamentId}/drafts/${resolveState.draftId}/matches/${resolveState.match.id}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            player1_wins: score.left, player2_wins: score.right,
            ...(resolveState.override ? { force: true } : {}),
          }),
        }
      );
      await awaitRefresh(refetch(), reloadDraft(resolveState.draftId));
      setResolveState(null);
    } catch (e) {
      setResolveError(describeError(e, t));
    } finally {
      setResolving(false);
    }
  };

  if (loading) {
    return (
      <Center>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="lg">
      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Text size="sm">{error}</Text>
            {forceOverride && (
              <Button
                size="xs"
                variant="light"
                color="red"
                style={{ flexShrink: 0 }}
                onClick={() => {
                  const { type, draftId, podId } = forceOverride;
                  setForceOverride(null);
                  setError(null);
                  if (type === "pairings" && draftId && podId) {
                    generatePairings(draftId, podId, true);
                  } else if (type === "draft") {
                    generateDraft(true);
                  }
                }}
              >
                {t("adminTournament.forceOverride")}
              </Button>
            )}
          </Group>
        </Alert>
      )}

      <Group>
        <Button onClick={() => generateDraft()} loading={generating}>
          {t("adminTournament.generateDraft")}
        </Button>
      </Group>

      {drafts && drafts.length === 0 && (
        <Text c="dimmed">{t("adminTournament.noDrafts")}</Text>
      )}

      {drafts && drafts.length > 0 && (
      <Accordion
        variant="separated"
        multiple
        value={openDrafts}
        onChange={setOpenDrafts}
        styles={{ item: { borderRadius: 8 } }}
      >
      {[...drafts].reverse().map((draft) => {
        const allDraftMatches = matchesByDraft[draft.id] ?? [];
        const currentSwiss = allDraftMatches.length > 0 ? Math.max(...allDraftMatches.map((m) => m.swiss_round)) : 0;
        return (
        <Accordion.Item key={draft.id} value={`draft-${draft.round_number}`}>
          <Accordion.Control>
            <Group gap="sm" align="center">
              <Text fw={700} size="lg">Draft {draft.round_number}</Text>
              <Badge
                size="lg"
                variant="dot"
                color={DRAFT_STATUS_COLORS[draft.status]}
              >
                {draft.status}
              </Badge>
              {!casual && photoStatus[draft.id] && (
                <Badge
                  size="sm"
                  variant="light"
                  color={photoStatus[draft.id].pool_deck_ready === photoStatus[draft.id].total_players ? "green" : "yellow"}
                  leftSection={<IconCamera size={12} />}
                >
                  {photoStatus[draft.id].pool_deck_ready}/{photoStatus[draft.id].total_players} {t("adminTournament.ready")}
                </Badge>
              )}
            </Group>
          </Accordion.Control>
          <Accordion.Panel>
          <Stack gap="md" pt="xs">
          {draft.pods.length > 0 && (
            <Stack gap="md">
              {draft.pods.map((pod, idx) => {
                const accent = POD_ACCENT_COLORS[idx % POD_ACCENT_COLORS.length];
                return (
                  <Paper
                    key={pod.id}
                    radius="md"
                    p="md"
                    withBorder
                    style={{
                      borderLeftWidth: 3,
                      borderLeftColor: `var(--mantine-color-${accent}-6)`,
                    }}
                  >
                    <Group justify="space-between" mb="xs">
                      <Group gap="xs" align="center">
                        <Text fw={700} size="sm" c={accent}>
                          Pod {pod.pod_number}
                        </Text>
                        <Text size="xs" c="dimmed">
                          ·
                        </Text>
                        <Tooltip events={{ hover: true, touch: true, focus: true }}
                          multiline w={250} withArrow
                          label={(() => {
                            const cubeVotes = voteSummary?.find((v) => v.cube_name === pod.cube_name);
                            if (!cubeVotes) return t("optimizerPlayground.noVotes");
                            const podPlayerIds = new Set(pod.players.map((p) => p.username));
                            const desired = cubeVotes.votes.filter((v) => v.vote === "DESIRED");
                            const avoid = cubeVotes.votes.filter((v) => v.vote === "AVOID");
                            if (desired.length === 0 && avoid.length === 0) return t("optimizerPlayground.allNeutral");
                            return (
                              <Stack gap={4}>
                                {desired.length > 0 && (
                                  <>
                                    <Text size="xs" fw={700} c="green.7">Desired ({desired.length})</Text>
                                    <Group gap={4} wrap="wrap">
                                      {desired.map((v, i) => (
                                        <Text key={i} size="xs" fw={podPlayerIds.has(v.username) ? 700 : 400}
                                          c={podPlayerIds.has(v.username) ? "green.7" : "dimmed"}>
                                          {v.username}{podPlayerIds.has(v.username) ? " ●" : ""}
                                        </Text>
                                      ))}
                                    </Group>
                                  </>
                                )}
                                {avoid.length > 0 && (
                                  <>
                                    <Text size="xs" fw={700} c="red.7" mt={desired.length > 0 ? 4 : 0}>Avoid ({avoid.length})</Text>
                                    <Group gap={4} wrap="wrap">
                                      {avoid.map((v, i) => (
                                        <Text key={i} size="xs" fw={podPlayerIds.has(v.username) ? 700 : 400}
                                          c={podPlayerIds.has(v.username) ? "red.7" : "dimmed"}>
                                          {v.username}{podPlayerIds.has(v.username) ? " ●" : ""}
                                        </Text>
                                      ))}
                                    </Group>
                                  </>
                                )}
                              </Stack>
                            );
                          })()}
                        >
                          <Group gap={4} align="center" style={{ cursor: "pointer" }}>
                            <IconCube size={14} style={{ opacity: 0.6 }} />
                            <Text size="sm" fw={500}>
                              {pod.cube_name}
                            </Text>
                          </Group>
                        </Tooltip>
                      </Group>
                      <Group gap="xs">
                        {(() => {
                          const pts = pod.players.map((p) => p.match_points);
                          const avg = pts.length > 0 ? (pts.reduce((a, b) => a + b, 0) / pts.length).toFixed(1) : "0";
                          const min = pts.length > 0 ? Math.min(...pts) : 0;
                          const max = pts.length > 0 ? Math.max(...pts) : 0;
                          return pts.some((p) => p > 0) ? (
                            <Text size="xs" c="dimmed">Ø{avg} · {min}–{max} Pkt</Text>
                          ) : null;
                        })()}
                        <Badge size="sm" variant="light" color={accent}>
                          {t("dashboard.playerCount", { count: pod.pod_size })}
                        </Badge>
                        <Menu position="bottom-end" withinPortal>
                          <Menu.Target>
                            <ActionIcon size="lg" variant="subtle" color="gray" aria-label={t("rescue.podActions")}>
                              <IconDotsVertical size={16} />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item onClick={() => setRescue({ kind: "cube", draftId: draft.id, podId: pod.id })}>
                              {t("rescue.swapCube")}
                            </Menu.Item>
                            {canReset && draft.id === lastDraftId
                              && allDraftMatches.some((m) => m.pod_id === pod.id) && (
                              <Menu.Item color="red" onClick={() => setRescue({ kind: "round", draftId: draft.id, podId: pod.id })}>
                                {t("rescue.resetRound")}
                              </Menu.Item>
                            )}
                          </Menu.Dropdown>
                        </Menu>
                      </Group>
                    </Group>
                    <Group gap={6} wrap="wrap">
                      {pod.players
                        .sort((a, b) => a.seat_number - b.seat_number)
                        .map((p) => {
                          const voteColor =
                            p.vote === "DESIRED"
                              ? "green"
                              : p.vote === "AVOID"
                                ? "red"
                                : "gray";
                          const ps = casual ? undefined : photoStatus[draft.id]?.players.find(
                            (s) => s.tournament_player_id === p.tournament_player_id
                          );
                          const hasPoolDeck = (ps?.pool.length ?? 0) > 0 && (ps?.deck.length ?? 0) > 0;
                          return (
                            <Tooltip events={{ hover: true, touch: true, focus: true }}
                              key={p.tournament_player_id}
                              multiline
                              w={250}
                              withArrow
                              label={
                                <Stack gap={2}>
                                  {playerAllVotes[p.username]?.filter((v) => v.vote !== "NEUTRAL").map((v, i) => (
                                    <Group key={i} justify="space-between" gap="xs">
                                      <Text size="xs" fw={500} c={v.vote === "DESIRED" ? "green.7" : "red.7"}>
                                        {v.cube}
                                      </Text>
                                      <Text size="xs" fw={700} c={v.vote === "DESIRED" ? "green.7" : "red.7"}>
                                        {v.vote === "DESIRED" ? "✓" : "✗"}
                                      </Text>
                                    </Group>
                                  )) || <Text size="xs">{t("optimizerPlayground.allNeutral")}</Text>}
                                </Stack>
                              }
                            >
                              <Badge
                                size="sm"
                                variant={p.vote === "DESIRED" ? "light" : p.vote === "AVOID" ? "light" : "outline"}
                                color={voteColor}
                                style={{ cursor: ps ? "pointer" : undefined }}
                                onClick={() => ps && setSelectedPlayer({ player: ps, draftId: draft.id })}
                                leftSection={
                                  <Group gap={2} wrap="nowrap">
                                    <Text span size="xs" c="dimmed" fw={600}>
                                      {p.seat_number}
                                    </Text>
                                    {ps && (
                                      hasPoolDeck
                                        ? <IconCamera size={10} color="var(--mantine-color-green-6)" />
                                        : <IconCameraOff size={10} color="var(--mantine-color-red-6)" />
                                    )}
                                  </Group>
                                }
                              >
                                {p.username}{p.match_points > 0 ? ` (${p.match_points})` : ""}
                              </Badge>
                            </Tooltip>
                          );
                        })}
                    </Group>
                    {/* Timer */}
                    {draft.status === "ACTIVE" && hasTimer(pod) && (
                      <PodTimerControls tournamentId={tournamentId} pod={pod}
                        onChanged={() => awaitRefresh(refetch())}
                        onCancel={() => setConfirmCancelTimer(pod)} />
                    )}
                    {/* Swiss Rounds */}
                    {(() => {
                      const podMatches = matchesByDraft[draft.id]?.filter((m) => m.pod_id === pod.id) ?? [];
                      if (podMatches.length === 0) return null;
                      const swissRounds = [...new Set(podMatches.map((m) => m.swiss_round))].sort();
                      const latestRound = Math.max(...swissRounds);
                      return (
                        <>
                        <Accordion variant="separated" mt="sm" key={`pod-${pod.id}-rounds-${swissRounds.length}`} defaultValue={`swiss-${latestRound}`}
                          styles={{ item: { borderRadius: 8 }, content: { padding: '4px 0' } }}>
                          {swissRounds.map((round) => {
                            const roundMatches = podMatches.filter((m) => m.swiss_round === round);
                            const reported = roundMatches.filter((m) => m.reported).length;
                            const total = roundMatches.length;
                            const allDone = reported === total;
                            return (
                              <Accordion.Item key={round} value={`swiss-${round}`}>
                                <Accordion.Control>
                                  <Group justify="space-between" pr="xs">
                                    <Text size="sm" fw={600}>Swiss {round}</Text>
                                    <Badge size="xs" variant="light" color={allDone ? "green" : "yellow"}>
                                      {reported}/{total}
                                    </Badge>
                                  </Group>
                                </Accordion.Control>
                                <Accordion.Panel>
                                  <Stack gap={4}>
                                    {roundMatches.map((m) => {
                                      const openMatchModal = () => {
                                        if (m.is_bye) return;
                                        setResolveError(null);
                                        setResolveState({
                                          match: m, draftId: draft.id, score: initialScore(m),
                                          readonly: !m.editable, override: false,
                                        });
                                      };
                                      return (
                                      <Group key={m.id} justify="space-between" px="xs" py={4}
                                        style={{ borderRadius: 4, cursor: m.is_bye ? undefined : "pointer" }}
                                        bg={m.has_conflict ? "var(--mantine-color-red-light)" : undefined}
                                        onClick={openMatchModal}>
                                        {m.table_number && (
                                          <Text size="xs" c="dimmed" w={24} ta="center" style={{ flexShrink: 0 }}>
                                            T{m.table_number}
                                          </Text>
                                        )}
                                        <Text size="sm" fw={500} style={{ flex: 1 }}>
                                          {m.player1_username}
                                          {(() => { const pts = pod.players.find((p) => p.tournament_player_id === m.player1_id)?.match_points; return pts ? <Text span size="xs" c="dimmed"> ({pts})</Text> : null; })()}
                                        </Text>
                                        <Text size="sm" fw={600} c="dimmed" ta="center" w={60}>
                                          {m.reported ? `${m.player1_wins}–${m.player2_wins}` : m.is_bye ? "BYE" : "–"}
                                        </Text>
                                        <Text size="sm" fw={500} style={{ flex: 1 }} ta="right">
                                          {m.player2_username ?? "—"}
                                          {(() => { const pts = m.player2_id ? pod.players.find((p) => p.tournament_player_id === m.player2_id)?.match_points : null; return pts ? <Text span size="xs" c="dimmed"> ({pts})</Text> : null; })()}
                                        </Text>
                                        <div style={{ width: 70, textAlign: "right" }}>
                                          {m.is_bye ? (
                                            <Badge color="gray" size="xs">Bye</Badge>
                                          ) : m.has_conflict ? (
                                            <Badge color="red" size="xs">{t("adminTournament.resolve")}</Badge>
                                          ) : m.reported ? (
                                            <Badge color="green" size="xs">{"\u2713"}</Badge>
                                          ) : (() => {
                                            const p1done = m.p1_reported_p1_wins !== null;
                                            const p2done = m.p2_reported_p1_wins !== null;
                                            const anyReported = p1done || p2done;
                                            return anyReported ? (
                                              <Badge color="yellow" size="xs">1/2</Badge>
                                            ) : (
                                              <Badge color="gray" size="xs">{"\u23F3"}</Badge>
                                            );
                                          })()}
                                        </div>
                                      </Group>
                                      );
                                    })}
                                  </Stack>
                                </Accordion.Panel>
                              </Accordion.Item>
                            );
                          })}
                        </Accordion>
                        <AdminPodStandings tournamentId={tournamentId} draftId={draft.id} podId={pod.id}
                          podMatches={podMatches} players={tournament.players} />
                        </>
                      );
                    })()}
                    {draft.status !== "FINISHED" && (() => {
                      const podMatches = matchesByDraft[draft.id]?.filter((m) => m.pod_id === pod.id) ?? [];
                      const hasPodMatches = podMatches.length > 0;
                      const openPodMatches = podMatches.filter((m) => !m.reported && !m.is_bye);
                      const podConflicts = podMatches.filter((m) => m.has_conflict);
                      const podAllReported = hasPodMatches && openPodMatches.length === 0 && podConflicts.length === 0;
                      const podSwissRound = hasPodMatches ? Math.max(...podMatches.map((m) => m.swiss_round)) : 0;

                      return (
                        <Group justify="space-between" mt="xs" align="center">
                          {hasPodMatches ? (
                            <Group gap="xs">
                              <Text size="xs" c="dimmed">
                                {t("adminTournament.podReported", { reported: podMatches.filter((m) => m.reported).length, total: podMatches.length })}
                              </Text>
                              {podConflicts.length > 0 && <Badge color="red" size="xs">{podConflicts.length} {t("adminTournament.conflicts")}</Badge>}
                            </Group>
                          ) : <div />}
                          <Group gap="xs">
                            {!hasPodMatches && (
                              <Button size="compact-xs" variant="light"
                                loading={pairingFor === pod.id}
                                onClick={() => generatePairings(draft.id, pod.id)}>
                                {t("adminTournament.pairings")}
                              </Button>
                            )}
                            {podAllReported && podSwissRound < 3 && (
                              <Button size="compact-xs" variant="light"
                                loading={pairingFor === pod.id}
                                onClick={() => generatePairings(draft.id, pod.id)}>
                                {t("adminTournament.nextRound")}
                              </Button>
                            )}
                            {hasPodMatches && !podAllReported && !hasTimer(pod) && (
                              <Group gap={4}>
                                <NumberInput w={60} size="xs" variant="filled"
                                  value={timerMinutes[pod.id] ?? 50}
                                  onChange={(v) => setTimerMinutes((prev) => ({ ...prev, [pod.id]: v }))}
                                  min={1} max={MAX_TIMER_MINUTES} suffix="m" />
                                <Button size="compact-xs" variant="light" color="orange"
                                  loading={settingTimer === pod.id}
                                  disabled={!isTimerMinutes(timerMinutes[pod.id] ?? 50)}
                                  leftSection={<IconClock size={12} />}
                                  onClick={() => setTimerForPod(pod, Number(timerMinutes[pod.id] ?? 50))}>
                                  {t("adminTournament.timer")}
                                </Button>
                              </Group>
                            )}
                          </Group>
                        </Group>
                      );
                    })()}
                  </Paper>
                );
              })}
            </Stack>
          )}
          {(() => {
            const allMatches = matchesByDraft[draft.id] ?? [];
            const hasMatches = allMatches.length > 0;
            const openMatches = allMatches.filter((m) => !m.reported && !m.is_bye);
            const conflicts = allMatches.filter((m) => m.has_conflict);
            const allReported = hasMatches && openMatches.length === 0 && conflicts.length === 0;
            return (
              <Group justify="space-between" align="center">
                {hasMatches && (
                  <Group gap="xs">
                    <Text size="sm" c="dimmed">
                      {t("adminTournament.matchesReported", { reported: allMatches.filter((m) => m.reported).length, total: allMatches.length })}
                    </Text>
                    {conflicts.length > 0 && <Badge color="red" size="xs">{conflicts.length} {t("adminTournament.conflicts")}</Badge>}
                  </Group>
                )}
                <Group gap="xs">
                  <DownloadButton size="xs" variant="light" leftSection={<IconDownload size={14} />}
                    path={`/tournaments/${tournamentId}/drafts/${draft.id}/pods/pdf`} filename={`pods-runde${draft.round_number}.pdf`}>
                    {t("adminTournament.podsPdf")}
                  </DownloadButton>
                  {hasMatches && (
                    <DownloadButton size="xs" variant="light" leftSection={<IconDownload size={14} />}
                      path={`/tournaments/${tournamentId}/drafts/${draft.id}/pairings/pdf`} filename={`pairings-runde${draft.round_number}.pdf`}>
                      {t("adminTournament.pairingsPdf")}
                    </DownloadButton>
                  )}
                  <DownloadButton size="xs" variant="light" leftSection={<IconDownload size={14} />}
                    path={`/tournaments/${tournamentId}/drafts/${draft.id}/export`} filename={`Draft${draft.round_number}.zip`}>
                    {t("adminTournament.exportZip")}
                  </DownloadButton>
                  {canReset && draft.id === lastDraftId && (
                    <Button size="sm" color="red" variant="light"
                      onClick={() => setRescue({ kind: "draft", draftId: draft.id })}>
                      {t("rescue.resetDraft")}
                    </Button>
                  )}
                  {hasMatches && !allReported && draft.status !== "FINISHED" && (
                    <Group gap={4}>
                      <NumberInput w={70} size="xs" variant="filled"
                        value={timerMinutes["_bulk"] ?? 50}
                        onChange={(v) => setTimerMinutes((prev) => ({ ...prev, _bulk: v }))}
                        min={1} max={MAX_TIMER_MINUTES} suffix="m" />
                      <Tooltip label={t("adminTournament.allPodsHaveTimer")}
                        disabled={draft.pods.some((p) => !hasTimer(p))}>
                        <span>
                          <Button size="xs" variant="light" color="orange"
                            loading={settingTimer === "all"}
                            disabled={!isTimerMinutes(timerMinutes["_bulk"] ?? 50) || draft.pods.every(hasTimer)}
                            leftSection={<IconClock size={14} />}
                            onClick={() => setTimerForAllPods(draft.pods, Number(timerMinutes["_bulk"] ?? 50))}>
                            {t("adminTournament.timer")}
                          </Button>
                        </span>
                      </Tooltip>
                    </Group>
                  )}
                </Group>
              </Group>
            );
          })()}
          {isTest && draft.status !== "FINISHED" && (() => {
            const allMatches = matchesByDraft[draft.id] ?? [];
            const hasMatches = allMatches.length > 0;
            const hasOpenMatches = allMatches.some((m) => !m.reported && !m.is_bye);
            const ps = photoStatus[draft.id];
            const hasPhotoGaps = ps && (ps.pool_deck_ready < ps.total_players || ps.returned_ready < ps.total_players);
            return (
              <Group gap="xs">
                {hasOpenMatches && (
                  <>
                    <Button size="xs" variant="light" color="green" loading={simulating === "results"} onClick={() => simulateResults(false)}>{t("adminTournament.simulateResults")}</Button>
                    <Button size="xs" variant="light" color="red" loading={simulating === "conflicts"} onClick={() => simulateResults(true)}>{t("adminTournament.simulateResultsConflicts")}</Button>
                  </>
                )}
                {!casual && (hasPhotoGaps || !hasMatches) && (
                  <>
                    <Button size="xs" variant="light" color="blue" loading={simulating === "photos"} onClick={() => simulatePhotos(false)}>{t("adminTournament.simulatePhotos")}</Button>
                    <Button size="xs" variant="light" color="orange" loading={simulating === "photos-incomplete"} onClick={() => simulatePhotos(true)}>{t("adminTournament.simulatePhotosIncomplete")}</Button>
                  </>
                )}
              </Group>
            );
          })()}
          </Stack>
          </Accordion.Panel>
        </Accordion.Item>
        );
      })}
      </Accordion>
      )}

      <Modal
        opened={selectedPlayer !== null}
        onClose={() => setSelectedPlayer(null)}
        title={selectedPlayer?.player.username ?? ""}
        size="lg"
      >
        {selectedPlayer && (
          <Stack gap="md">
            <SimpleGrid cols={3} spacing="md">
              {(["pool", "deck", "returned"] as const).map((type) => {
                const items = selectedPlayer.player[type];
                return (
                  <Stack key={type} gap={4} align="center">
                    <Text size="xs" fw={600} c="dimmed">
                      {type.toUpperCase()}{items.length > 1 ? ` (${items.length})` : ""}
                    </Text>
                    {items.length > 0 ? (
                      <Stack gap={4} style={{ width: "100%" }}>
                        {items.map((item, idx) => (
                          <div key={item.id} style={{ position: "relative", width: "100%" }}>
                            <LazyImage
                              src={`/api${item.url}`}
                              radius="md"
                              fit="contain"
                              h={200}
                              style={{ cursor: "pointer" }}
                              onClick={() => setFullscreenPhoto(`/api${item.url}`)}
                            />
                            <Group gap={4} style={{ position: "absolute", top: 4, right: 4 }}>
                              <ActionIcon size="xs" variant="filled" color="dark" opacity={0.7} onClick={() => setFullscreenPhoto(`/api${item.url}`)}>
                                <IconMaximize size={12} />
                              </ActionIcon>
                              <ActionIcon
                                size="xs" variant="filled" color="dark" opacity={0.7}
                                component="a"
                                href={`/api${item.url}`}
                                download={`${selectedPlayer.player.username}_${type}${items.length > 1 ? `_${idx + 1}` : ""}.jpg`}
                              >
                                <IconDownload size={12} />
                              </ActionIcon>
                            </Group>
                          </div>
                        ))}
                      </Stack>
                    ) : (
                      <Paper withBorder p="xl" radius="md" style={{ width: "100%", display: "flex", justifyContent: "center", alignItems: "center", height: 200 }}>
                        <Text c="red" size="sm">{t("common.missing")}</Text>
                      </Paper>
                    )}
                  </Stack>
                );
              })}
            </SimpleGrid>
            {/* Acting as the player to upload for them is for sysadmins only. */}
            {user?.is_sysadmin && (selectedPlayer.player.pool.length === 0 || selectedPlayer.player.deck.length === 0 || selectedPlayer.player.returned.length === 0) && (
              <Button
                size="xs"
                variant="light"
                color="blue"
                onClick={async () => {
                  try {
                    const res = await apiFetch<{ access_token: string }>("/auth/impersonate", {
                      method: "POST",
                      body: JSON.stringify({ user_id: selectedPlayer.player.user_id }),
                    });
                    if (token) localStorage.setItem("admin_token", token);
                    await setToken(res.access_token);
                    navigate("/");
                  } catch (e) {
                    setError(describeError(e, t));
                  }
                }}
              >
                {t("adminTournament.loginAs", { username: selectedPlayer.player.username })}
              </Button>
            )}
          </Stack>
        )}
      </Modal>
      <PhotoViewer src={fullscreenPhoto} onClose={() => setFullscreenPhoto(null)} />
      <Modal opened={resolveState !== null} onClose={() => { setResolveState(null); setResolveError(null); }}
        fullScreen={isMobile}
        title={resolveState?.match.has_conflict ? t("adminTournament.resolveConflict") : t("adminTournament.editMatch")}>
        {resolveState && (
          <Stack>
            <Text><strong>{resolveState.match.player1_username}</strong> vs.{" "}
              <strong>{resolveState.match.player2_username ?? "—"}</strong></Text>
            {resolveState.match.p1_reported_p1_wins !== null && (
              <Text size="sm" c="dimmed">{t("adminTournament.reportedByP1")}: {resolveState.match.p1_reported_p1_wins} – {resolveState.match.p1_reported_p2_wins}</Text>
            )}
            {resolveState.match.p2_reported_p1_wins !== null && (
              <Text size="sm" c="dimmed">{t("adminTournament.reportedByP2")}: {resolveState.match.p2_reported_p1_wins} – {resolveState.match.p2_reported_p2_wins}</Text>
            )}
            {resolveState.readonly && !resolveState.override && (
              <Alert color="yellow" variant="light">{t("adminTournament.matchReadonly")}</Alert>
            )}
            {resolveState.override && (
              <Alert color="yellow" variant="light">{t("adminTournament.correctionHint")}</Alert>
            )}
            <ScorePicker
              key={resolveState.match.id}
              leftLabel={t("scorePicker.wins", { player: resolveState.match.player1_username })}
              rightLabel={t("scorePicker.wins", { player: resolveState.match.player2_username ?? "Player 2" })}
              leftCounterLabel={t("adminTournament.winsFor", { player: resolveState.match.player1_username })}
              rightCounterLabel={t("adminTournament.winsFor", { player: resolveState.match.player2_username ?? "Player 2" })}
              value={resolveState.score}
              onChange={(score) => setResolveState((s) => s ? { ...s, score } : s)}
              disabled={resolveState.readonly && !resolveState.override} />
            {resolveError && (
              <Alert color="red" variant="light">{resolveError}</Alert>
            )}
            {resolveState.readonly && !resolveState.override && (
              <Button variant="light" color="yellow"
                onClick={() => setResolveState((s) => s ? { ...s, override: true } : s)}>
                {t("adminTournament.correctAnyway")}
              </Button>
            )}
            {(!resolveState.readonly || resolveState.override) && (
              <Button onClick={resolveMatch} loading={resolving} color={resolveState.match.has_conflict ? "red" : "blue"}
                disabled={resolveState.score === null || !isValidScore(resolveState.score.left, resolveState.score.right)}>
                {t("adminTournament.setResult")}
              </Button>
            )}
          </Stack>
        )}
      </Modal>
      {rescue?.kind === "round" && rescueDraft && rescuePod && (
        <ResetRoundModal tournamentId={tournamentId} draftId={rescueDraft.id} pod={rescuePod}
          podMatches={(matchesByDraft[rescueDraft.id] ?? []).filter((m) => m.pod_id === rescuePod.id)}
          onClose={() => setRescue(null)}
          onDone={() => awaitRefresh(refetch(), reloadDraft(rescueDraft.id))} />
      )}
      {rescue?.kind === "cube" && rescueDraft && rescuePod && (
        <CubeSwapModal tournamentId={tournamentId} draft={rescueDraft} pod={rescuePod}
          cubes={tournament.cubes}
          playedCubeIds={new Set((drafts ?? [])
            .filter((d) => d.round_number < rescueDraft.round_number)
            .flatMap((d) => d.pods.map((p) => p.cube_id)))}
          onClose={() => setRescue(null)}
          onDone={() => awaitRefresh(refetch(), reloadDraft(rescueDraft.id))} />
      )}
      {rescue?.kind === "draft" && rescueDraft && (
        <ResetDraftModal tournamentId={tournamentId} draft={rescueDraft}
          draftMatches={matchesByDraft[rescueDraft.id] ?? []}
          photoCount={countPhotos(photoStatus[rescueDraft.id])}
          onClose={() => setRescue(null)}
          onDone={() => {
            // Same clean-up as the draft_reset event: the deleted draft's
            // matches must not stay, and the draft before it is active again.
            const reactivated = forgetDraft(rescueDraft.id);
            // Resetting the first draft puts the tournament back to VOTING.
            return awaitRefresh(refetch(), onRefetch(), reactivated ? reloadDraft(reactivated) : undefined);
          }} />
      )}
      <Modal
        opened={confirmCancelTimer !== null}
        onClose={() => setConfirmCancelTimer(null)}
        title={t("adminTournament.cancelTimer")}
        size="sm"
      >
        {confirmCancelTimer && (
          <Stack>
            <Text size="sm">
              {t("adminTournament.cancelTimerConfirm", { pod: confirmCancelTimer.pod_number, cube: confirmCancelTimer.cube_name })}
            </Text>
            <Group justify="flex-end" gap="xs">
              <Button variant="light" size="xs" onClick={() => setConfirmCancelTimer(null)}>
                {t("common.no")}
              </Button>
              <Button color="red" size="xs"
                loading={settingTimer === confirmCancelTimer.id}
                onClick={async () => {
                  await clearTimerForPod(confirmCancelTimer);
                  setConfirmCancelTimer(null);
                }}>
                {t("adminTournament.yesCancelTimer")}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}

// ─── Standings Tab ───────────────────────────────────────────────────────────

function StandingsTab({ tournamentId, standingsSignal }: { tournamentId: string; standingsSignal: number }) {
  const { t } = useTranslation();
  const { data: standings, loading, error: standingsError, refetch: refetchStandings } = useApi<StandingsEntry[]>(
    `/tournaments/${tournamentId}/standings`
  );
  const [mode, setMode] = useState<string>("tournament");
  // The drafts load only once the pod view was chosen.
  const [podsChosen, setPodsChosen] = useState(false);
  const { drafts, error: draftsError, refreshKey: podRefreshKey, reload: reloadPods } =
    usePodRefresh(tournamentId, podsChosen);
  const seenSignal = useRef(standingsSignal);

  // A live event on the main page's connection: both tables reload, the pod
  // tables only after the fresh drafts, so they never ask for a reset draft.
  useEffect(() => {
    if (seenSignal.current === standingsSignal) return;
    seenSignal.current = standingsSignal;
    void refetchStandings();
    void reloadPods();
  }, [standingsSignal, refetchStandings, reloadPods]);

  if (loading) {
    return (
      <Center>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack gap="md">
      <Group>
        <SegmentedControl value={mode} onChange={(value) => {
          setMode(value);
          if (value === "pods") setPodsChosen(true);
        }} data={[
          { value: "tournament", label: t("standings.modeTournament") },
          { value: "pods", label: t("standings.modePods") },
        ]} />
        {mode === "tournament" && (
          <DownloadButton
            size="xs"
            variant="light"
            leftSection={<IconDownload size={14} />}
            path={`/tournaments/${tournamentId}/standings/pdf`}
            filename="standings.pdf"
          >
            {t("adminTournament.standingsPdf")}
          </DownloadButton>
        )}
      </Group>
      {mode === "pods" ? (
        <>
          {draftsError && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />} title={t("podStandings.draftsLoadFailed")}>
              {draftsError}
            </Alert>
          )}
          {drafts ? (
            <PodStandingsBrowser tournamentId={tournamentId} drafts={drafts} refreshKey={podRefreshKey} />
          ) : !draftsError && <Center><Loader size="sm" /></Center>}
        </>
      ) : (
        <>
          {/* A failed reload keeps the last table below. */}
          {standingsError && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />} title={t("standings.loadFailed")}>
              {standingsError}
            </Alert>
          )}
          {(!standings || standings.length === 0) ? (
            !standingsError && <Text c="dimmed">{t("adminTournament.noStandings")}</Text>
          ) : (
            <ScrollArea>
              <Table striped highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th ta="right">#</Table.Th>
                    <Table.Th>{t("common.players")}</Table.Th>
                    <Table.Th ta="right">{t("common.points")}</Table.Th>
                    <Table.Th ta="right">W-L-D</Table.Th>
                    <Table.Th ta="right">OMW%</Table.Th>
                    <Table.Th ta="right">GW%</Table.Th>
                    <Table.Th ta="right">OGW%</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {standings.map((s, i) => (
                    <Table.Tr key={s.player_id} opacity={s.dropped ? 0.5 : 1}>
                      <Table.Td ta="right">{i + 1}</Table.Td>
                      <Table.Td fw={500}>
                        <Group gap="xs">
                          {s.username}
                          {s.dropped && (
                            <Badge color="red" size="xs">Dropped</Badge>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td ta="right">{s.match_points}</Table.Td>
                      <Table.Td ta="right">{s.match_wins}-{s.match_losses}-{s.match_draws}</Table.Td>
                      <Table.Td ta="right">{(s.omw_percent * 100).toFixed(2)}%</Table.Td>
                      <Table.Td ta="right">{(s.gw_percent * 100).toFixed(2)}%</Table.Td>
                      <Table.Td ta="right">{(s.ogw_percent * 100).toFixed(2)}%</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}
        </>
      )}
    </Stack>
  );
}


// ─── Main Page ────────────────────────────────────────────────────────────────

export function AdminTournament() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { data: tournament, loading, refetch } = useApi<TournamentDetail>(
    id ? `/tournaments/${id}` : null
  );
  const { data: signupSettings, refetch: refetchSignupSettings } = useApi<SignupSettings>(
    id ? `/tournaments/${id}/signup-settings` : null
  );
  const {
    data: pendingSignups,
    error: pendingError,
    refetch: refetchPending,
  } = useApi<PendingSignupInfo[]>(
    id && tournament?.signup_flow_enabled ? `/tournaments/${id}/pending-signups` : null
  );
  const {
    data: waitlist,
    error: waitlistError,
    refetch: refetchWaitlist,
  } = useApi<WaitlistEntry[]>(
    id && tournament?.signup_flow_enabled ? `/tournaments/${id}/waitlist` : null
  );
  const [activeTab, setActiveTab] = useState<string | null>("overview");
  // Whether the caller manages this tournament: the team answers 403 otherwise.
  const [access, setAccess] = useState<"checking" | "granted" | "denied">("checking");
  useEffect(() => {
    if (!id) return;
    let current = true;
    setAccess("checking");
    apiFetch(`/tournaments/${id}/team`)
      .then(() => {
        if (current) setAccess("granted");
      })
      .catch((e) => {
        // Any other failure leaves the page usable; the team card reports it.
        if (current) setAccess(e instanceof ApiError && e.status === 403 ? "denied" : "granted");
      });
    return () => {
      current = false;
    };
  }, [id]);
  // Counts live events that may change the standings; the standings tab
  // reloads on each, so it needs no connection of its own.
  const [standingsSignal, setStandingsSignal] = useState(0);
  // A drop from another window (or by the player themselves), a new player or
  // a status change (e.g. the first draft) reloads the tournament here,
  // whichever tab is open: the tabs only get the data from here.
  useWebSocket(id, (event) => {
    if (["status_changed", "player_dropped", "player_joined", "reconnected"].includes(event.event)) refetch();
    if (STANDINGS_EVENTS.includes(event.event)) setStandingsSignal((n) => n + 1);
  });

  if (loading || (id && access === "checking")) {
    return (
      <Center mt="xl">
        <Loader />
      </Center>
    );
  }

  if (access === "denied") {
    return (
      <Container>
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          {t("adminTournament.noAccess")}
        </Alert>
      </Container>
    );
  }

  if (!tournament || !id) {
    return (
      <Container>
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          {t("adminTournament.tournamentNotFound")}
        </Alert>
      </Container>
    );
  }

  const hasSignupAnswers = tournament.signup_questions.some((q) => q.system_key !== "email");

  return (
    <Container size="xl">
      <Group mb="lg" gap="sm" align="baseline">
        <Title order={2}>{tournament.name}</Title>
        <Badge color={STATUS_COLORS[tournament.status]}>{tournament.status}</Badge>
      </Group>

      <Tabs value={activeTab} onChange={setActiveTab} keepMounted={false}>
        <Tabs.List mb="md">
          <Tabs.Tab value="overview" leftSection={<IconInfoCircle size={16} />}>
            {t("adminTournament.overview")}
          </Tabs.Tab>
          <Tabs.Tab value="cubes" leftSection={<IconCube size={16} />}>
            {t("common.cubes")}
          </Tabs.Tab>
          <Tabs.Tab value="players" leftSection={<IconUsers size={16} />}>
            {t("adminTournament.players")} ({tournament.player_count})
          </Tabs.Tab>
          <Tabs.Tab value="drafts" leftSection={<IconCards size={16} />}>
            {t("adminTournament.drafts")}
          </Tabs.Tab>
          {hasSignupAnswers && (
            <Tabs.Tab value="answers" leftSection={<IconTable size={16} />}>
              {t("adminTournament.signupAnswers")}
            </Tabs.Tab>
          )}
          {tournament.signup_flow_enabled && (
            <Tabs.Tab value="pending" leftSection={<IconMail size={16} />}>
              {t("adminTournament.pendingSignups")}{pendingSignups ? ` (${pendingSignups.length})` : ""}
            </Tabs.Tab>
          )}
          {tournament.signup_flow_enabled && (
            <Tabs.Tab value="waitlist" leftSection={<IconClock size={16} />}>
              {t("adminTournament.waitlist")}{waitlist ? ` (${waitlist.length})` : ""}
            </Tabs.Tab>
          )}
          <Tabs.Tab value="standings" leftSection={<IconTrophy size={16} />}>
            {t("adminTournament.standings")}
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="overview">
          <OverviewTab
            tournament={tournament}
            settings={signupSettings}
            onRefetch={refetch}
            onSettingsRefetch={refetchSignupSettings}
          />
        </Tabs.Panel>
        <Tabs.Panel value="cubes">
          <CubesTab tournament={tournament} onRefetch={refetch} />
        </Tabs.Panel>
        <Tabs.Panel value="players">
          <PlayersTab tournament={tournament} onRefetch={refetch} />
        </Tabs.Panel>
        <Tabs.Panel value="drafts">
          <DraftsTab tournamentId={id} isTest={tournament.is_test} tournament={tournament} onRefetch={refetch} />
        </Tabs.Panel>
        {hasSignupAnswers && (
          <Tabs.Panel value="answers">
            <SignupAnswersTable tournament={tournament} />
          </Tabs.Panel>
        )}
        {tournament.signup_flow_enabled && (
          <Tabs.Panel value="pending">
            <PendingSignupsCard
              tournamentId={id}
              entries={pendingSignups}
              error={pendingError}
              refetch={refetchPending}
            />
          </Tabs.Panel>
        )}
        {tournament.signup_flow_enabled && (
          <Tabs.Panel value="waitlist">
            <WaitlistCard
              tournamentId={id}
              entries={waitlist}
              error={waitlistError}
              refetch={refetchWaitlist}
            />
          </Tabs.Panel>
        )}
        <Tabs.Panel value="standings">
          <StandingsTab tournamentId={id} standingsSignal={standingsSignal} />
        </Tabs.Panel>
      </Tabs>
    </Container>
  );
}
