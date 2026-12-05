import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { EnvConfig } from '../../config/env.schema';
import { AiClientService } from '../../integrations/ai-client';

class HealthResponseDto {
  @ApiProperty({ example: 'ok' })
  status!: string;

  @ApiProperty({ example: 'supplysense-api' })
  service!: string;

  @ApiProperty({ example: 'development' })
  environment!: string;

  @ApiProperty({ example: '2026-12-06T00:00:00.000Z' })
  timestamp!: string;
}

class AiHealthResponseDto {
  @ApiProperty({ example: 'ok' })
  status!: string;

  @ApiProperty({ example: 'supplysense-ai' })
  aiService!: string;

  @ApiProperty({ example: '0.1.0' })
  version!: string;

  @ApiProperty({ example: true })
  authenticated!: boolean;
}

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly configService: ConfigService<EnvConfig, true>,
    private readonly aiClientService: AiClientService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'API liveness check' })
  @ApiResponse({ status: 200, type: HealthResponseDto })
  getHealth(): HealthResponseDto {
    return {
      status: 'ok',
      service: 'supplysense-api',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ready')
  @ApiOperation({ summary: 'API readiness check' })
  @ApiResponse({ status: 200, type: HealthResponseDto })
  getReadiness(): HealthResponseDto {
    return {
      status: 'ready',
      service: 'supplysense-api',
      environment: this.configService.get('NODE_ENV', { infer: true }),
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ai')
  @ApiOperation({ summary: 'Internal Python AI service connectivity check' })
  @ApiResponse({ status: 200, type: AiHealthResponseDto })
  async getAiHealth(): Promise<AiHealthResponseDto> {
    try {
      const result = await this.aiClientService.getSystemStatus();
      return {
        status: result.status,
        aiService: result.service,
        version: result.version,
        authenticated: result.authenticated,
      };
    } catch {
      throw new ServiceUnavailableException('Python AI service is unavailable');
    }
  }
}
