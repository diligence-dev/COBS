import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, apiFetch, apiFetchBlob, apiUpload, navigation } from "./client";

afterEach(() => {
  vi.restoreAllMocks();
  navigation.leaving = false;
  window.history.pushState({}, "", "/");
});

/** A fetch stub answering every call with a fresh 401 response. */
function stub401() {
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async () =>
    jsonResponse({ detail: "Invalid token" }, 401)));
}

/** Let pending promise callbacks run. */
function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function jsonResponse(body: unknown, status: number) {
  return new Response(JSON.stringify(body), { status });
}

function stubFetch(response: Response) {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function spyNavigation() {
  return {
    assign: vi.spyOn(navigation, "assign").mockImplementation(() => {}),
    reload: vi.spyOn(navigation, "reload").mockImplementation(() => {}),
  };
}

describe("apiFetch", () => {
  it("throws the server's detail on a failed request", async () => {
    stubFetch(jsonResponse({ detail: "Nope" }, 400));
    await expect(apiFetch("/x")).rejects.toThrow("Nope");
  });

  it("passes the caller's abort signal on to fetch", async () => {
    const fetchMock = stubFetch(jsonResponse({}, 200));
    const controller = new AbortController();
    await apiFetch("/x", { method: "POST", signal: controller.signal });
    expect(fetchMock.mock.calls[0][1].signal).toBe(controller.signal);
  });

  it("ApiError carries status and detail", async () => {
    stubFetch(jsonResponse({ detail: "Name zu lang" }, 422));
    const err = await apiFetch("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(422);
    expect((err as ApiError).message).toBe("Name zu lang");
  });

  it("ApiError.detail is the server text, or null when there was none", async () => {
    stubFetch(jsonResponse({ detail: "Name zu lang" }, 422));
    const withText = await apiFetch("/x").catch((e: unknown) => e);
    expect((withText as ApiError).detail).toBe("Name zu lang");

    stubFetch(new Response("Bad Gateway", { status: 502 }));
    const withoutText = await apiFetch("/x").catch((e: unknown) => e);
    expect(withoutText).toBeInstanceOf(ApiError);
    expect((withoutText as ApiError).status).toBe(502);
    expect((withoutText as ApiError).detail).toBeNull();

    stubFetch(jsonResponse({}, 500));
    const emptyBody = await apiFetch("/x").catch((e: unknown) => e);
    expect((emptyBody as ApiError).detail).toBeNull();
  });

  it("falls back to 'HTTP 500' without a JSON body", async () => {
    stubFetch(new Response("Internal Server Error", { status: 500 }));
    const err = await apiFetch("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(500);
    expect((err as ApiError).message).toBe("HTTP 500");
  });

  it("401 with a token clears it and goes to /login", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "expired");
    stubFetch(jsonResponse({ detail: "Not authenticated" }, 401));
    void apiFetch("/tournaments");
    await vi.waitFor(() => expect(nav.assign).toHaveBeenCalledWith("/login"));
    expect(localStorage.getItem("token")).toBeNull();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it("401 while impersonating restores the admin token", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "player-token");
    localStorage.setItem("admin_token", "admin-token");
    stubFetch(jsonResponse({ detail: "Not authenticated" }, 401));
    void apiFetch("/tournaments");
    await vi.waitFor(() => expect(nav.reload).toHaveBeenCalled());
    expect(localStorage.getItem("token")).toBe("admin-token");
    expect(localStorage.getItem("admin_token")).toBeNull();
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it("parallel 401s while impersonating keep the restored admin token", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "player-token");
    localStorage.setItem("admin_token", "admin-token");
    stub401();
    void apiFetch("/auth/me");
    void apiFetch("/tournaments");
    await vi.waitFor(() => expect(nav.reload).toHaveBeenCalled());
    await flush();
    expect(localStorage.getItem("token")).toBe("admin-token");
    expect(localStorage.getItem("admin_token")).toBeNull();
    expect(nav.reload).toHaveBeenCalledTimes(1);
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it("parallel 401s without impersonation navigate to /login once", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "expired");
    stub401();
    void apiFetch("/auth/me");
    void apiFetch("/tournaments");
    await vi.waitFor(() => expect(nav.assign).toHaveBeenCalled());
    await flush();
    expect(nav.assign).toHaveBeenCalledTimes(1);
    expect(nav.assign).toHaveBeenCalledWith("/login");
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("a late 401 for a replaced token throws and leaves the new session alone", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "old-token");
    let answer!: (res: Response) => void;
    vi.stubGlobal("fetch", vi.fn().mockReturnValue(
      new Promise<Response>((resolve) => { answer = resolve; })));
    const pending = apiFetch("/tournaments").catch((e: unknown) => e);
    // The user logs in again while the old request is still under way.
    localStorage.setItem("token", "new-token");
    answer(jsonResponse({ detail: "Invalid token" }, 401));
    const err = await pending;
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("new-token");
    expect(nav.assign).not.toHaveBeenCalled();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it("401 on /auth/login leaves the session alone", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "still-valid");
    stubFetch(jsonResponse({ detail: "Invalid credentials" }, 401));
    const err = await apiFetch("/auth/login", { method: "POST" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("still-valid");
    expect(nav.assign).not.toHaveBeenCalled();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it("401 on /tournaments/join leaves the session alone", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "still-valid");
    stubFetch(jsonResponse({ detail: "Wrong password" }, 401));
    const err = await apiFetch("/tournaments/join", { method: "POST" }).catch((e: unknown) => e);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("still-valid");
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it("401 on /tournaments/join-check leaves the session alone", async () => {
    const nav = spyNavigation();
    window.history.pushState({}, "", "/tournament/t1");
    localStorage.setItem("token", "still-valid");
    stubFetch(jsonResponse({ detail: "Invalid password" }, 401));
    const err = await apiFetch("/tournaments/join-check", { method: "POST" }).catch((e: unknown) => e);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("still-valid");
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it("401 on a join link's account form leaves the session alone", async () => {
    const nav = spyNavigation();
    window.history.pushState({}, "", "/tournament/t1");
    localStorage.setItem("token", "still-valid");
    stubFetch(jsonResponse({ detail: "Invalid password" }, 401));
    const err = await apiFetch("/join-links/tok1/account", { method: "POST" }).catch((e: unknown) => e);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("still-valid");
    expect(nav.assign).not.toHaveBeenCalled();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it("treats a 401 from the join link account check as wrong input", async () => {
    const nav = spyNavigation();
    window.history.pushState({}, "", "/tournament/t1");
    localStorage.setItem("token", "still-valid");
    stubFetch(jsonResponse({ detail: "Invalid password" }, 401));
    const err = await apiFetch("/join-links/tok1/account/check", { method: "POST" }).catch((e: unknown) => e);
    expect((err as ApiError).status).toBe(401);
    expect(localStorage.getItem("token")).toBe("still-valid");
    expect(nav.assign).not.toHaveBeenCalled();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it.each([
    "/join-links/tok1/me", "/join-links/tok1/me/check", "/tournaments/join-by-code-check",
    "/join-links/tok1/account/x", "/x/join-links/tok1/account", "/join-links/tok1/account/check/x",
  ])(
    "401 on %s is still an expired session",
    async (path) => {
      const nav = spyNavigation();
      window.history.pushState({}, "", "/tournament/t1");
      localStorage.setItem("token", "expired");
      stubFetch(jsonResponse({ detail: "Invalid token" }, 401));
      void apiFetch(path, { method: "POST" });
      await vi.waitFor(() => expect(nav.assign).toHaveBeenCalledWith("/login"));
      expect(localStorage.getItem("token")).toBeNull();
    }
  );

  it.each(["/join", "/join/tok1", "/login", "/cube/1/2"])(
    "401 on a public route drops the token and stays on the page (%s)",
    async (route) => {
      const nav = spyNavigation();
      window.history.pushState({}, "", route);
      localStorage.setItem("token", "expired");
      stubFetch(jsonResponse({ detail: "Invalid token" }, 401));
      const err = await apiFetch("/auth/me").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(401);
      expect(localStorage.getItem("token")).toBeNull();
      expect(nav.assign).not.toHaveBeenCalled();
      expect(nav.reload).not.toHaveBeenCalled();
      // No navigation follows, so later requests of this page must still settle.
      expect(navigation.leaving).toBe(false);
    }
  );

  it("401 on a protected route still goes to /login", async () => {
    const nav = spyNavigation();
    window.history.pushState({}, "", "/tournament/t1");
    localStorage.setItem("token", "expired");
    stubFetch(jsonResponse({ detail: "Invalid token" }, 401));
    void apiFetch("/tournaments/t1");
    await vi.waitFor(() => expect(nav.assign).toHaveBeenCalledWith("/login"));
    expect(localStorage.getItem("token")).toBeNull();
    expect(nav.reload).not.toHaveBeenCalled();
  });

  it("401 while impersonating on a public route still restores the admin token", async () => {
    const nav = spyNavigation();
    window.history.pushState({}, "", "/join");
    localStorage.setItem("token", "player-token");
    localStorage.setItem("admin_token", "admin-token");
    stubFetch(jsonResponse({ detail: "Invalid token" }, 401));
    void apiFetch("/auth/me");
    await vi.waitFor(() => expect(nav.reload).toHaveBeenCalled());
    expect(localStorage.getItem("token")).toBe("admin-token");
    expect(localStorage.getItem("admin_token")).toBeNull();
    expect(nav.assign).not.toHaveBeenCalled();
  });

  it("401 without a token does not redirect", async () => {
    const nav = spyNavigation();
    stubFetch(jsonResponse({ detail: "Not authenticated" }, 401));
    const err = await apiFetch("/tournaments").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(401);
    expect(nav.assign).not.toHaveBeenCalled();
    expect(nav.reload).not.toHaveBeenCalled();
  });
});

describe("apiUpload", () => {
  it("apiUpload sends FormData without a JSON content type", async () => {
    localStorage.setItem("token", "abc");
    const fetchMock = stubFetch(jsonResponse({ id: "p1" }, 200));
    const form = new FormData();
    form.append("file", new Blob(["x"]), "photo.jpg");

    const result = await apiUpload<{ id: string }>("/tournaments/t1/photos", form);

    expect(result).toEqual({ id: "p1" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/tournaments/t1/photos");
    expect(init.method).toBe("POST");
    expect(init.body).toBe(form);
    const headers = new Headers(init.headers);
    expect(headers.has("Content-Type")).toBe(false);
    expect(headers.get("Authorization")).toBe("Bearer abc");
  });

  it("apiUpload applies the same 401 rule", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "expired");
    stubFetch(jsonResponse({ detail: "Not authenticated" }, 401));
    void apiUpload("/tournaments/t1/photos", new FormData());
    await vi.waitFor(() => expect(nav.assign).toHaveBeenCalledWith("/login"));
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("apiUpload throws ApiError with the server's detail", async () => {
    stubFetch(jsonResponse({ detail: "Datei zu groß" }, 413));
    const err = await apiUpload("/x", new FormData()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(413);
    expect((err as ApiError).message).toBe("Datei zu groß");
  });
});

describe("apiFetchBlob", () => {
  it("returns the file with the token sent", async () => {
    localStorage.setItem("token", "abc");
    const fetchMock = stubFetch(new Response("a,b\n1,2", { status: 200 }));

    const blob = await apiFetchBlob("/batch-analysis/b1/csv");

    expect(await blob.text()).toBe("a,b\n1,2");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/batch-analysis/b1/csv");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer abc");
  });

  it("applies the same 401 rule", async () => {
    const nav = spyNavigation();
    localStorage.setItem("token", "expired");
    stubFetch(jsonResponse({ detail: "Not authenticated" }, 401));
    void apiFetchBlob("/batch-analysis/b1/csv");
    await vi.waitFor(() => expect(nav.assign).toHaveBeenCalledWith("/login"));
    expect(localStorage.getItem("token")).toBeNull();
  });

  it("throws ApiError with the server's detail", async () => {
    stubFetch(jsonResponse({ detail: "Batch analysis not found" }, 404));
    const err = await apiFetchBlob("/x").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(404);
    expect((err as ApiError).detail).toBe("Batch analysis not found");
  });
});
