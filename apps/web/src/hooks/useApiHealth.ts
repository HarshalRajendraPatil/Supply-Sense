import { useEffect, useState } from 'react';
import { fetchApiHealth, getApiBaseUrl, type ApiHealthResponse } from '../services/apiClient';

export type HealthState =
  | { kind: 'loading' }
  | { kind: 'healthy'; data: ApiHealthResponse }
  | { kind: 'error'; message: string };

export function useApiHealth(): HealthState {
  const [state, setState] = useState<HealthState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();

    fetchApiHealth(controller.signal)
      .then((data) => {
        setState({ kind: 'healthy', data });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        const message = err instanceof Error ? err.message : 'Unable to reach API';
        setState({ kind: 'error', message });
      });

    return () => controller.abort();
  }, []);

  return state;
}

export { getApiBaseUrl };
