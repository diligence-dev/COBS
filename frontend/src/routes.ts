import { matchPath } from "react-router-dom";

/**
 * Routes reachable without logging in. App.tsx mounts them; the API client
 * uses the list to decide whether a rejected token sends the visitor to the
 * login page (protected route) or just logs them out in place (public route).
 */
export const PUBLIC_ROUTES = {
  login: "/login",
  join: "/join",
  joinLink: "/join/:token",
  confirm: "/confirm/:token",
  cubeGallery: "/cube/:tournamentId/:cubeId",
  cubes: "/cubes",
  cubePage: "/cubes/:cubeId",
} as const;

export function isPublicPath(pathname: string): boolean {
  return Object.values(PUBLIC_ROUTES).some((path) => matchPath(path, pathname) !== null);
}
