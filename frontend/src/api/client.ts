import { isPublicPath } from "../routes";

const API_BASE = "/api";

/** Paths where a 401 means "wrong input", not "session expired". */
function isAuthInputPath(path: string): boolean {
  return path === "/auth/login" || path === "/tournaments/join" || path === "/tournaments/join-check"
    || /^\/join-links\/[^/]+\/account(\/check)?$/.test(path)
    || /^\/signup-confirmations\//.test(path);
}

export class ApiError extends Error {
  status: number;
  /** The server's text (`detail`), or null when the response had none. */
  detail: string | null;

  constructor(status: number, detail: string | null) {
    super(detail ?? `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** Page navigations, wrapped so tests can observe them (jsdom cannot). */
export const navigation = {
  /** Set once a rejected token triggered a navigation; the page is leaving. */
  leaving: false,
  assign: (url: string) => window.location.assign(url),
  reload: () => window.location.reload(),
};

/**
 * The token sent with a request was rejected. While impersonating, fall back
 * to the admin's own session (like ending the impersonation); otherwise log
 * out (like useAuth's logout) and go to the login page.
 */
function handleExpiredSession() {
  navigation.leaving = true;
  const adminToken = localStorage.getItem("admin_token");
  if (adminToken) {
    localStorage.setItem("token", adminToken);
    localStorage.removeItem("admin_token");
    navigation.reload();
  } else {
    localStorage.removeItem("token");
    navigation.assign("/login");
  }
}

async function request<T>(
  path: string,
  options: RequestInit,
  headers: Record<string, string>,
  read: (res: Response) => Promise<T> = (res) => res.json()
): Promise<T> {
  const token = localStorage.getItem("token");
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });

  if (!res.ok) {
    if (res.status === 401 && token && !isAuthInputPath(path)) {
      if (navigation.leaving) {
        // An earlier 401 already started the navigation (and may have restored
        // the admin token). Never settle, so no caller reacts to this one.
        return new Promise<T>(() => {});
      }
      if (localStorage.getItem("token") === token) {
        if (localStorage.getItem("admin_token") || !isPublicPath(window.location.pathname)) {
          handleExpiredSession();
          // The page is navigating away. Never settle, so no caller reacts to
          // the 401 (e.g. by removing the token just restored above).
          return new Promise<T>(() => {});
        }
        // A public page (login, join, gallery) works without a session: log
        // out in place and stay. Nothing navigates, so navigation.leaving stays
        // unset and later requests still settle; fall through and throw.
        localStorage.removeItem("token");
      }
      // Otherwise the token was replaced meanwhile (new login): the current
      // session is not affected and nothing navigates, so fall through and throw.
    }
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, typeof body?.detail === "string" && body.detail ? body.detail : null);
  }

  if (res.status === 204) return undefined as T;
  return read(res);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  return request<T>(path, options, {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  });
}

/** GET a file (CSV, PDF, ZIP) as a Blob, with the same session and error handling. */
export async function apiFetchBlob(path: string): Promise<Blob> {
  return request<Blob>(path, {}, {}, (res) => res.blob());
}

/** POST a multipart form; the browser sets Content-Type with the boundary. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  return request<T>(path, { method: "POST", body: form }, {});
}
