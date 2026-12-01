export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function createApiClient(getToken: () => string | null, onUnauthorized: () => void) {
  async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = getToken();
    const headers = new Headers(init.headers);
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const res = await fetch(`/api${path}`, {
      ...init,
      headers,
    });

    if (res.status === 401) {
      onUnauthorized();
    }

    if (!res.ok) {
      let msg = `Erro HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { error?: string };
        if (errBody.error) msg = errBody.error;
      } catch {
        // ignore parse failure
      }
      throw new ApiError(msg, res.status);
    }

    return (await res.json()) as T;
  }

  async function downloadBlob(path: string, fallbackFileName: string): Promise<void> {
    const token = getToken();
    const headers = new Headers();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    const res = await fetch(`/api${path}`, { headers });
    if (res.status === 401) {
      onUnauthorized();
      throw new ApiError('Sessão expirada.', 401);
    }
    if (!res.ok) {
      let msg = `Erro ao baixar arquivo (HTTP ${res.status})`;
      try {
        const body = (await res.json()) as { error?: string };
        if (body.error) msg = body.error;
      } catch {
        // ignore
      }
      throw new ApiError(msg, res.status);
    }

    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = /filename="([^"]+)"/.exec(disp);
    const fileName = match?.[1] || fallbackFileName;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return {
    get: <T,>(path: string) => request<T>(path, { method: 'GET' }),
    post: <T,>(path: string, body?: unknown) =>
      request<T>(path, {
        method: 'POST',
        body: body instanceof FormData ? body : JSON.stringify(body ?? {}),
      }),
    put: <T,>(path: string, body?: unknown) =>
      request<T>(path, {
        method: 'PUT',
        body: JSON.stringify(body ?? {}),
      }),
    patch: <T,>(path: string, body?: unknown) =>
      request<T>(path, {
        method: 'PATCH',
        body: JSON.stringify(body ?? {}),
      }),
    downloadBlob,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
