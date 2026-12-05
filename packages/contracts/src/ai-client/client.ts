import createClient from 'openapi-fetch';
import type { paths } from './schema';

export interface AiServiceClientOptions {
  baseUrl: string;
  serviceToken: string;
  timeoutMs?: number;
}

/**
 * Creates a typed HTTP client for private internal communication with the Python AI service.
 * Attaches the required X-Service-Token and enforces request timeouts.
 */
export function createAiServiceClient(options: AiServiceClientOptions) {
  const timeoutMs = options.timeoutMs ?? 5000;

  return createClient<paths>({
    baseUrl: options.baseUrl,
    headers: {
      'X-Service-Token': options.serviceToken,
    },
    fetch: (request) => {
      return fetch(request, {
        signal: AbortSignal.timeout(timeoutMs),
      });
    },
  });
}

export type AiServiceClient = ReturnType<typeof createAiServiceClient>;
