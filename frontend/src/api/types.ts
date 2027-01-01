export interface Tournament {
  id: string;
  name: string;
  status: "SETUP" | "VOTING" | "DRAFTING" | "FINISHED";
  join_code: string;
  max_rounds: number;
  is_test: boolean;
  is_casual: boolean;
  seed: number | null;
  player_count: number;
  cube_count: number;
  area_id: string;
  area_name: string;
  signup_flow_enabled: boolean;
  confirm_expiry_hours: number;
  capacity: number | null;
}

export interface TournamentDetail extends Tournament {
  players: TournamentPlayer[];
  cubes: TournamentCube[];
  signup_questions: SignupQuestion[];
}

/** How a signup question is answered. */
export type SignupQuestionKind = "text" | "email" | "checkboxes";

/** One choice of a checkbox question; `en` is what a signup submits. */
export interface SignupQuestionOption {
  de: string;
  en: string;
}

/** A question a player answers to sign up, in both app languages. */
export interface SignupQuestion {
  id: string;
  kind: SignupQuestionKind;
  text_de: string;
  text_en: string;
  help_de: string;
  help_en: string;
  required: boolean;
  options: SignupQuestionOption[];
  /** Locked rows use "email" or "amount"; regular questions have null. */
  system_key?: "email" | "amount" | null;
  /** Prefill for the locked amount question only. */
  prefill?: string | null;
}

/** One answer sent with a signup. */
export interface SignupAnswerInput {
  question_id: string;
  text: string;
  /** Checkbox questions only: the indexes of the checked options; `text` is ignored then. */
  options?: number[];
}

/** GET /tournaments/{id}/signup-answers: one player's answers. */
export interface PlayerSignupAnswers {
  tournament_player_id: string;
  username: string;
  answers: { question_id: string; question_de: string; question_en: string; text: string }[];
}

export interface TournamentPlayer {
  id: string;
  user_id: string;
  username: string;
  match_points: number;
  game_wins: number;
  game_losses: number;
  dropped: boolean;
  is_guest: boolean;
}

export type AreaRoleType = "LEAD" | "TO";

/** One of the own roles in /auth/me: lead or TO of an area. */
export interface AreaRoleInfo {
  area_id: string;
  area_name: string;
  role: AreaRoleType;
}

/** GET /areas: an area; `my_role` is the caller's own role there (null for a sysadmin without one). */
export interface Area {
  id: string;
  name: string;
  is_default: boolean;
  tournament_count: number;
  my_role: AreaRoleType | null;
}

/** An account in management lists and the user search; names are null when unset or hidden. */
export interface UserSummary {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
}

/** GET /tournaments/{id}/team: one person managing the tournament. */
export interface TeamMember {
  user_id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
}

/** GET /areas/{id}/members: a person with a role in an area (`user_id` like the server, not `id`). */
export type AreaMember = Omit<UserSummary, "id"> & {
  user_id: string;
  role: AreaRoleType;
};

/** POST of a join check: the join would work; true when the user already plays, so no questions are needed.
 * The confirmed mail address of an existing account, when it has one. */
export interface JoinCheck {
  already_joined: boolean;
  email?: string | null;
}

/** A completed join: the event and whether the completion mail was sent. */
export interface JoinDone {
  tournament_id: string;
  completion_mail_sent?: boolean;
}

/** POST /tournaments/join-by-code for a logged-in account. */
export interface JoinByCodeResponse extends JoinDone {
  ok: boolean;
}

/** A completed join that starts a session (join by code, join link). */
export interface JoinTokenResponse extends JoinDone {
  access_token: string;
  user_id: string;
}

/** POST /signup-confirmations/{token}: confirms a staged signup. */
export interface ConfirmResponse extends JoinTokenResponse {
  email: string;
}

/** A guest on a join link's page, to find oneself again. */
export interface JoinLinkGuest {
  tournament_player_id: string;
  username: string;
}

/** GET /join-links/{token}: what the public join link page shows. */
export interface JoinLinkInfo {
  tournament_id: string;
  tournament_name: string;
  status: Tournament["status"];
  is_casual: boolean;
  registration_open: boolean;
  guests: JoinLinkGuest[];
  signup_questions: SignupQuestion[];
  email_required: boolean;
  capacity: number | null;
}

/** GET /tournaments/join-questions: the event's questions and whether a mail address is required. */
export interface JoinQuestions {
  questions: SignupQuestion[];
  email_required: boolean;
  capacity: number | null;
}

/** 202 response when a signup must confirm its mail address first. */
export interface PendingSignupResponse {
  email: string;
  expires_at: string | null;
}

/** GET /tournaments/{id}/pending-signups: one unconfirmed signup. */
export interface PendingSignupInfo {
  id: string;
  username: string;
  email: string;
  expires_at: string;
}

/** GET /tournaments/{id}/waitlist: one person waiting for a free seat, first in first out. */
export interface WaitlistEntry {
  id: string;
  username: string;
  email: string;
  position: number;
  created_at: string;
}

/** GET /tournaments/{id}/signup-settings; the password itself is write-only. */
export interface SignupSettings {
  enabled: boolean;
  mail_address: string | null;
  mail_host: string | null;
  mail_port: number | null;
  password_set: boolean;
  confirm_expiry_hours: number;
  capacity: number | null;
  payment_deadline_hours: number | null;
  last_chance_hours: number;
  subject: string;
  body: string;
}

/** PUT /tournaments/{id}/signup-settings; `enabled: false` only flips the flag. */
export interface SignupSettingsUpdate {
  enabled: boolean;
  mail_address?: string | null;
  mail_host?: string | null;
  mail_port?: number | null;
  password?: string;
  confirm_expiry_hours?: number | null;
  capacity?: number | null;
  payment_deadline_hours?: number | null;
  last_chance_hours?: number | null;
  subject?: string | null;
  body?: string | null;
}

/** GET /tournaments/{id}/payment-status: one player's payment state. */
export interface PaymentStatusEntry {
  tp_id: string;
  username: string;
  paid: boolean;
  confirmed_at: string | null;
  overdue: boolean;
  overoverdue: boolean;
  deadline: string | null;
}

export interface PaymentReminderFailure {
  username: string;
  email: string;
}

/** POST /tournaments/{id}/payment-reminder: result of a reminder run. */
export interface PaymentReminderResult {
  sent: number;
  failed: PaymentReminderFailure[];
}

export interface TournamentCube {
  id: string;
  cube_id: string;
  cube_name: string;
  cube_description: string;
  cube_notes: string;
  cube_image_url: string | null;
  cube_artist: string | null;
  max_players: number | null;
}

export interface Cube {
  id: string;
  cubecobra_id: string | null;
  name: string;
  description: string;
  notes: string;
  image_url: string | null;
  artist: string | null;
  max_players: number | null;
  /** Public: username only, never the real name. */
  owner: CubeOwner | null;
}

export interface CubeOwner {
  id: string;
  username: string;
}

export interface CubePhoto {
  type: "pool" | "deck" | "checkout";
  filename: string;
  url: string;
}

export interface CubePhotoPlayer {
  username: string;
  record: string;
  photos: CubePhoto[];
}

export interface CubePhotoGallery {
  cube: {
    id: string;
    name: string;
    image_url: string | null;
    artist: string | null;
    notes: string;
    description: string;
  };
  players: CubePhotoPlayer[];
}

/** GET /cubes/{id}/overview: finished, non-test tournaments only. */
export interface CubeOverview {
  cube: {
    id: string;
    name: string;
    description: string;
    notes: string;
    image_url: string | null;
    artist: string | null;
    owner: CubeOwner | null;
  };
  usages: CubeUsage[];
  votes: CubeTournamentVotes[];
  vote_totals: { desired: number; neutral: number; avoid: number };
  /** Sorted by rank; username only, never real names. */
  decks: CubeDeck[];
  totals: { tournaments: number; pods: number; players: number };
}

export interface CubeUsage {
  tournament_id: string;
  tournament_name: string;
  date: string;
  draft_round: number;
  pod_number: number;
  player_count: number;
}

export interface CubeTournamentVotes {
  tournament_id: string;
  tournament_name: string;
  desired: number;
  neutral: number;
  avoid: number;
}

export interface CubeDeck {
  rank: number;
  username: string;
  tournament_name: string;
  draft_round: number;
  pod_number: number;
  url: string;
}

export interface Vote {
  tournament_cube_id: string;
  cube_name: string;
  vote: "DESIRED" | "NEUTRAL" | "AVOID";
}

export interface CubeVoteSummary {
  tournament_cube_id: string;
  cube_name: string;
  desired: number;
  neutral: number;
  avoid: number;
  votes: { username: string; vote: string }[];
}

export interface Draft {
  id: string;
  round_number: number;
  status: "PENDING" | "ACTIVE" | "FINISHED";
  pods: Pod[];
}

export interface Pod {
  id: string;
  pod_number: number;
  pod_size: number;
  cube_name: string;
  cube_id: string;
  timer_ends_at: string | null;
  /** Seconds left while the timer is paused (negative once it ran out), else null. */
  timer_paused_remaining: number | null;
  players: PodPlayer[];
}

export interface PodPlayer {
  tournament_player_id: string;
  username: string;
  seat_number: number;
  vote: "DESIRED" | "NEUTRAL" | "AVOID" | null;
  match_points: number;
}

export interface Match {
  id: string;
  pod_id: string;
  swiss_round: number;
  /** Fixed when pairings are created; null for a bye. */
  table_number: number | null;
  player1_id: string;
  player1_username: string;
  player2_id: string | null;
  player2_username: string | null;
  player1_wins: number;
  player2_wins: number;
  is_bye: boolean;
  reported: boolean;
  has_conflict: boolean;
  editable: boolean;
  p1_reported_p1_wins: number | null;
  p1_reported_p2_wins: number | null;
  p2_reported_p1_wins: number | null;
  p2_reported_p2_wins: number | null;
}

export interface StandingsEntry {
  player_id: string;
  username: string;
  match_points: number;
  match_wins: number;
  match_losses: number;
  match_draws: number;
  game_wins: number;
  game_losses: number;
  omw_percent: number;
  gw_percent: number;
  ogw_percent: number;
  dropped: boolean;
}

/** A row of a pod's table; players with identical values share a rank. */
export interface PodStandingsEntry extends StandingsEntry {
  rank: number;
}

export interface PodStandings {
  pod_id: string;
  pod_number: number;
  cube_name: string;
  entries: PodStandingsEntry[];
}

export interface PhotoItem {
  id: string;
  url: string;
}

export interface PlayerPhotoStatus {
  tournament_player_id: string;
  user_id: string;
  username: string;
  pool: PhotoItem[];
  deck: PhotoItem[];
  returned: PhotoItem[];
}

export interface DraftPhotoStatus {
  total_players: number;
  pool_deck_ready: number;
  returned_ready: number;
  players: PlayerPhotoStatus[];
}

export interface SimulationPodPlayer {
  id: string;
  username: string;
  vote: string;
  match_points: number;
}

export interface SimulationPod {
  cube_id: string;
  cube_name: string;
  players: SimulationPodPlayer[];
  desired: number;
  neutral: number;
  avoid: number;
  standings_diff: number;
}

export interface BatchAnalysis {
  id: string;
  label: string;
  num_players: number;
  num_cubes: number;
  max_rounds: number;
  swiss_rounds_per_draft: number;
  num_simulations: number;
  vote_distribution: { desired: number; neutral: number; avoid: number };
  player_profiles: { count: number; desired_pct: number; neutral_pct: number; avoid_pct: number }[];
  optimizer_config: Record<string, number>;
  avg_desired_pct: number;
  avg_neutral_pct: number;
  avg_avoid_pct: number;
  min_desired_pct: number;
  max_desired_pct: number;
  min_avoid_pct: number;
  max_avoid_pct: number;
  simulations: {
    desired_pct: number; neutral_pct: number; avoid_pct: number;
    total_desired: number; total_neutral: number; total_avoid: number;
    objective?: number;
    cube_votes?: { cube: string; desired: number; neutral: number; avoid: number }[];
    player_votes?: Record<string, Record<string, string>>;
    drafts?: { round: number; desired_pct: number; neutral_pct: number; avoid_pct: number }[];
  }[];
  total_time_ms: number;
  created_at: string | null;
}

export interface MultiRoundPlayer {
  username: string;
  vote: string;
  match_points: number;
}

export interface MultiRoundPod {
  pod: number;
  cube_name: string;
  cube_id: string | null;
  size: number;
  players: MultiRoundPlayer[];
}

export interface MultiRoundResult {
  round: number;
  objective: number;
  solver_status: string;
  solver_time: number;
  pods: MultiRoundPod[];
}

export interface SimulateMultiRoundResponse {
  seed: number;
  num_rounds: number;
  player_count: number;
  config: Record<string, number | string>;
  rounds: MultiRoundResult[];
}

export interface Simulation {
  id: string;
  tournament_id: string;
  label: string;
  config: Record<string, number>;
  result: { pods: SimulationPod[] };
  total_desired: number;
  total_neutral: number;
  total_avoid: number;
  objective_score: number;
  max_standings_diff: number;
  player_count: number;
  pod_count: number;
  solver_time_ms: number;
  created_at: string | null;
}

export type AvoidPenaltyFormula = "linear" | "arccot" | "arccot_norm" | "cosine" | "none";

/** The eight optimizer values; the server holds the defaults and the ranges. */
export interface OptimizerValues {
  score_want: number;
  score_avoid: number;
  score_neutral: number;
  early_round_bonus: number;
  lower_standing_bonus: number;
  repeat_avoid_multiplier: number;
  avoid_penalty_scaling: number;
  avoid_penalty_formula: AvoidPenaltyFormula;
}

export interface TournamentOptimizerConfig {
  values: OptimizerValues;
  is_default: boolean;
  defaults: OptimizerValues;
}
