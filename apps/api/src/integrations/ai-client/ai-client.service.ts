import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createAiServiceClient, type AiServiceClient } from '@supplysense/contracts';
import type { EnvConfig } from '../../config/env.schema';

@Injectable()
export class AiClientService {
  private readonly client: AiServiceClient;

  constructor(private readonly configService: ConfigService<EnvConfig, true>) {
    this.client = createAiServiceClient({
      baseUrl: this.configService.get('AI_SERVICE_URL', { infer: true }),
      serviceToken: this.configService.get('AI_SERVICE_TOKEN', { infer: true }),
      timeoutMs: this.configService.get('AI_SERVICE_TIMEOUT_MS', { infer: true }),
    });
  }

  /**
   * Returns the underlying openapi-fetch typed client generated from FastAPI OpenAPI spec.
   */
  getClient(): AiServiceClient {
    return this.client;
  }

  /**
   * Queries the private FastAPI service status endpoint using X-Service-Token authentication.
   */
  async getSystemStatus() {
    const { data, response } = await this.client.GET('/api/v1/system/status');
    if (!response.ok || data === undefined) {
      throw new Error(`AI service status check failed with HTTP ${response.status}`);
    }
    return data;
  }
}
