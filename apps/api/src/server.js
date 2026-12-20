import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDatabase, disconnectDatabase } from './database/connection.js';

async function bootstrap() {
  try {
    await connectDatabase();
    const app = createApp();
    const server = app.listen(env.PORT, () => {
      logger.info(
        {
          port: env.PORT,
          docsUrl: `http://localhost:${env.PORT}/api/docs`,
          healthUrl: `http://localhost:${env.PORT}/api/v1/health`,
        },
        'SupplySense API server listening',
      );
    });

    const shutdown = async (signal) => {
      logger.info({ signal }, 'Graceful shutdown initiated');
      server.close(async () => {
        await disconnectDatabase();
        process.exit(0);
      });
      setTimeout(() => process.exit(1), 10000).unref();
    };

    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (err) {
    logger.fatal({ err }, 'Failed to start SupplySense API');
    process.exit(1);
  }
}

bootstrap();
