import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { createExportWorker } from './workers/ExportWorker';
import { createEmailWorker } from './workers/EmailWorker';
import { MinIOClient } from './lib/minio';
import { logger } from './lib/logger';

async function main() {
    const prisma = new PrismaClient();
    const redisConnection = {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
    };

    const minio = new MinIOClient({
        endPoint: process.env.MINIO_ENDPOINT || 'localhost',
        port: Number(process.env.MINIO_PORT) || 9000,
        useSSL: false,
        accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
        secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin',
        bucket: process.env.MINIO_BUCKET || 'deckforge',
    });

    await minio.ensureBucket();

    const exportWorker = createExportWorker(prisma, minio, redisConnection);
    const emailWorker = createEmailWorker(redisConnection);

    logger.info('🔧 DeckForge Worker started');

    const shutdown = async () => {
        logger.info('Shutting down workers...');
        await exportWorker.close();
        await emailWorker.close();
        await prisma.$disconnect();
        process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}

main().catch((error) => {
    logger.fatal({ error }, 'Worker failed to start');
    process.exit(1);
});
