const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';

function getToken(): string | null {
    if (typeof window === 'undefined') return null;
    return localStorage.getItem('deckforge_access_token');
}

export function setTokens(access: string, refresh: string) {
    localStorage.setItem('deckforge_access_token', access);
    localStorage.setItem('deckforge_refresh_token', refresh);
}

export function clearTokens() {
    localStorage.removeItem('deckforge_access_token');
    localStorage.removeItem('deckforge_refresh_token');
}

export async function api<T = any>(
    path: string,
    options: RequestInit = {},
): Promise<T> {
    const token = getToken();
    const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers as Record<string, string> || {}),
    };

    const res = await fetch(`${API_URL}${path}`, {
        ...options,
        headers,
    });

    if (res.status === 401) {
        // Try refresh
        const refreshToken = localStorage.getItem('deckforge_refresh_token');
        if (refreshToken) {
            try {
                const refreshRes = await fetch(`${API_URL}/auth/refresh`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ refreshToken }),
                });
                if (refreshRes.ok) {
                    const data = await refreshRes.json();
                    setTokens(data.accessToken, data.refreshToken);
                    // Retry original request
                    headers.Authorization = `Bearer ${data.accessToken}`;
                    const retry = await fetch(`${API_URL}${path}`, { ...options, headers });
                    if (!retry.ok) throw new Error(`API Error: ${retry.status}`);
                    return retry.json();
                }
            } catch { }
        }
        clearTokens();
        if (typeof window !== 'undefined') window.location.href = '/login';
        throw new Error('Session expired');
    }

    if (!res.ok) {
        const error = await res.json().catch(() => ({ message: 'Request failed' }));
        throw new Error(error.message || `API Error: ${res.status}`);
    }

    if (res.status === 204) return {} as T;
    return res.json();
}
