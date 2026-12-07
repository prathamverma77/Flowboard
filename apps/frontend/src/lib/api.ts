const API_URL = import.meta.env.VITE_API_URL || "http://localhost:3001";

export const TOKEN_STORAGE_KEY = "flowboard_token"
export const USER_STORAGE_KEY = "flowboard_user";

export async function apiFetch<T> (
    path: string,
    options: RequestInit = {}
): Promise<T> {
    const token = localStorage.getItem(TOKEN_STORAGE_KEY);

    const headers = new Headers(options.headers);
    if(!headers.has("Content-Type") && options.body) {
        headers.set("Content-Type", "application/json");
    }
    if(token) {
        headers.set("Authorization", `Bearer ${token}`);
    }

    const response = await fetch(`${API_URL}${path}`, {
        ...options,
        headers,
    });

    const data = await response.json().catch(() => ({}));

    if(!response.ok) {
        if(response.status === 401 && token) {
            localStorage.removeItem(TOKEN_STORAGE_KEY);
            localStorage.removeItem(USER_STORAGE_KEY);
        }
        throw new Error(data.error || `Request failed (${response.status})`);
    }

    return data as T;
}