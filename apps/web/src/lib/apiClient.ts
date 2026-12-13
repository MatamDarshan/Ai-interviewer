import { AuthSessionResponseSchema, type AuthSessionResponse } from "@interviewer/shared-contracts";

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export async function apiFetch<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    accessToken?: string | null;
    onSessionRefreshed?: (session: AuthSessionResponse | null) => void;
    retryOn401?: boolean;
  } = {}
): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
  const headers: Record<string, string> = {};
  if (options.body !== undefined && !isFormData) {
    headers["content-type"] = "application/json";
  }
  if (options.accessToken) {
    headers.authorization = `Bearer ${options.accessToken}`;
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers,
    credentials: "include",
    body:
      options.body === undefined
        ? undefined
        : isFormData
          ? (options.body as FormData)
          : JSON.stringify(options.body)
  });

  if (res.status === 401 && options.retryOn401 && options.onSessionRefreshed) {
    const refreshRes = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    });
    if (refreshRes.ok) {
      const refreshed = AuthSessionResponseSchema.parse(await refreshRes.json());
      options.onSessionRefreshed(refreshed);
      return apiFetch<T>(path, {
        ...options,
        accessToken: refreshed.accessToken,
        retryOn401: false
      });
    }
    options.onSessionRefreshed(null);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const errObj = json?.error;
    throw new ApiClientError(
      res.status,
      errObj?.code ?? "HTTP_ERROR",
      errObj?.message ?? `Request failed with status ${res.status}`
    );
  }

  return json as T;
}
