import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { ApiError, apiFetch } from "../api/client";
import type { AreaRoleInfo } from "../api/types";

/** GET /auth/me: the account and its rights, read from the database per request. */
export interface AuthUser {
  id: string;
  username: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  is_sysadmin: boolean;
  /** A guest (name only) of one casual tournament; has no account page. */
  is_guest: boolean;
  guest_tournament_id: string | null;
  /** Both names set, or a guest (guests are never asked for names). */
  profile_complete: boolean;
  /** Any management access: an area role or a place in a tournament's team. */
  is_staff: boolean;
  /** Sysadmin, or lead or TO of at least one area. */
  can_create_tournaments: boolean;
  area_roles: AreaRoleInfo[];
}

/** Lead of at least one area. */
export function hasLeadRole(user: AuthUser): boolean {
  return user.area_roles.some((r) => r.role === "LEAD");
}

/** The stage a management page needs: any access, an area role, or areas to run. */
export type AdminNeed = "staff" | "organizer" | "areas";

export function meets(user: AuthUser, need: AdminNeed): boolean {
  if (user.is_sysadmin) return true;
  switch (need) {
    case "staff": return user.is_staff;
    case "organizer": return user.can_create_tournaments;
    case "areas": return hasLeadRole(user);
  }
}

interface AuthContextType {
  user: AuthUser | null;
  token: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  setToken: (token: string) => Promise<void>;
  /** Loads /auth/me again, e.g. after the own profile changed. */
  refreshUser: () => Promise<void>;
  loading: boolean;
  /** /auth/me failed for a reason other than a rejected token; the token is kept. */
  connectionError: boolean;
  retry: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setTokenState] = useState<string | null>(
    () => localStorage.getItem("token")
  );
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState(false);

  const setToken = useCallback(async (t: string): Promise<void> => {
    localStorage.setItem("token", t);
    setTokenState(t);
    setLoading(true);
    setConnectionError(false);
    // Fetch user immediately so AuthGuard works on redirect
    try {
      const me = await apiFetch<AuthUser>("/auth/me");
      // Use flushSync to ensure React commits state before caller navigates
      flushSync(() => {
        setUser(me);
        setLoading(false);
      });
    } catch (e) {
      flushSync(() => {
        setConnectionError(!isRejectedToken(e));
        setLoading(false);
      });
    }
  }, []);

  const fetchMe = useCallback(async () => {
    setConnectionError(false);
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const me = await apiFetch<AuthUser>("/auth/me");
      setUser(me);
    } catch (e) {
      // On a protected route a rejected current token never gets here: apiFetch
      // navigates and does not settle. On a public route apiFetch has already
      // removed it. Otherwise the 401 is for a token replaced meanwhile; only
      // drop it if it is still the stored one, never a newer login.
      if (isRejectedToken(e)) {
        const stored = localStorage.getItem("token");
        if (stored === token || stored === null) {
          localStorage.removeItem("token");
          setTokenState(null);
        }
      } else {
        // Network error or 5xx: keep the session, let the user retry.
        setConnectionError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  const retry = useCallback(() => {
    setLoading(true);
    fetchMe();
  }, [fetchMe]);

  const refreshUser = useCallback(async () => {
    setUser(await apiFetch<AuthUser>("/auth/me"));
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const res = await apiFetch<{ access_token: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    localStorage.removeItem("admin_token");
    // "Später" in the name dialog holds until the next login (ProfilePrompt).
    sessionStorage.removeItem("profilePromptDismissed");
    localStorage.setItem("token", res.access_token);
    setTokenState(res.access_token);
    // Fetch user immediately so AuthGuard sees user on redirect
    const me = await apiFetch<AuthUser>("/auth/me");
    setUser(me);
    setLoading(false);
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("token");
    localStorage.removeItem("admin_token");
    setTokenState(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, login, logout, setToken, refreshUser, loading, connectionError, retry }}>
      {children}
    </AuthContext.Provider>
  );
}

function isRejectedToken(e: unknown) {
  return e instanceof ApiError && e.status === 401;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
