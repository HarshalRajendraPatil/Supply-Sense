export interface ApiHealthResponse {
  status: string;
  service: string;
  environment: string;
  timestamp: string;
}

const DEFAULT_API_BASE_URL = 'http://localhost:3000/api/v1';

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  return configured && configured.trim().length > 0 ? configured.trim() : DEFAULT_API_BASE_URL;
}

export async function fetchApiHealth(signal?: AbortSignal): Promise<ApiHealthResponse> {
  const response = await fetch(`${getApiBaseUrl()}/health`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new Error(`API health request failed with status ${response.status}`);
  }

  return (await response.json()) as ApiHealthResponse;
}
