import type { AuthUser } from "../hooks/useAuth";

/** A logged-in player without any rights and with a complete profile. */
export function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: "u1",
    username: "max",
    first_name: "Max",
    last_name: "Muster",
    email: null,
    is_sysadmin: false,
    is_guest: false,
    guest_tournament_id: null,
    profile_complete: true,
    is_staff: false,
    can_create_tournaments: false,
    area_roles: [],
    ...overrides,
  };
}
