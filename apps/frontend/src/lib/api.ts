export const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

export const TOKEN_STORAGE_KEY = "flowboard_token";
export const USER_STORAGE_KEY = "flowboard_user";

export class ApiError extends Error {
  status: number;
  needsVerification?: boolean;
  email?: string;

  constructor(
    status: number,
    message: string,
    extra?: { needsVerification?: boolean; email?: string }
  ) {
    super(message);
    this.status = status;
    this.needsVerification = extra?.needsVerification;
    this.email = extra?.email;
  }
}

let refreshPromise: Promise<string | null> | null = null;

export async function refreshAccessToken(
  clearOnUnauthorized = false
): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_URL}/refresh`, {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        if (clearOnUnauthorized && res.status === 401) {
          clearStoredSession();
        }
        return null;
      }

      const data = (await res.json()) as { token?: string };
      if (!data.token) {
        return null;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      window.dispatchEvent(
        new CustomEvent("flowboard:token-refreshed", { detail: data.token })
      );
      return data.token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export function clearStoredSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_STORAGE_KEY);
  window.dispatchEvent(new Event("flowboard:auth-expired"));
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true
): Promise<T> {
  const token = localStorage.getItem(TOKEN_STORAGE_KEY);

  const headers = new Headers(options.headers);
  if (!headers.has("Content-Type") && options.body) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
    credentials: "include",
  });

  // Attempt silent refresh once on 401 (skip for auth endpoints themselves)
  const isAuthEndpoint =
    path.startsWith("/signin") ||
    path.startsWith("/signup") ||
    path.startsWith("/refresh") ||
    path.startsWith("/verify-otp") ||
    path.startsWith("/auth/google");

  if (response.status === 401 && retryOn401 && !isAuthEndpoint && token) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return apiFetch<T>(path, options, false);
    }
    clearStoredSession();
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const message =
      (Array.isArray(data.details) && data.details[0]?.message) ||
      data.error ||
      `Request failed (${response.status})`;

    throw new ApiError(response.status, message, {
      needsVerification: Boolean(data.needsVerification),
      email: typeof data.email === "string" ? data.email : undefined,
    });
  }

  return data as T;
}
