import { useEffect, useRef } from "react";
import type { PlayerSignupAnswers, TournamentDetail } from "../api/types";
import { useApi } from "./useApi";

/**
 * The signup answers of a tournament, for the admin. Nothing loads while the
 * tournament has no questions besides the locked email (which has no answers).
 * Reloads when the number of players changes (someone joined during signup),
 * so new players do not show up, or get exported, with empty answers. The
 * first render loads only once.
 */
export function useSignupAnswers(tournament: TournamentDetail): {
  data: PlayerSignupAnswers[] | null;
  error: string | null;
} {
  const path = tournament.signup_questions.some((question) => question.system_key !== "email")
    ? `/tournaments/${tournament.id}/signup-answers`
    : null;
  const { data, error, refetch } = useApi<PlayerSignupAnswers[]>(path);
  const playerCount = tournament.players.length;

  const previous = useRef({ path, playerCount });
  useEffect(() => {
    const before = previous.current;
    previous.current = { path, playerCount };
    // A new path loads by itself; reloading it as well would ask twice.
    if (before.path !== path || path === null) return;
    if (before.playerCount === playerCount) return;
    void refetch();
  }, [path, playerCount, refetch]);

  return { data, error };
}
