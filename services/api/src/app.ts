import Fastify, { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { registerCorrelationId } from './middleware/correlationId';
import { authRoutes } from './routes/auth';
import { documentRoutes } from './routes/documents';
import { templateRoutes } from './routes/templates';
import { aiRoutes } from './routes/ai';
import { exportRoutes } from './routes/export';
import { dataSourceRoutes } from './routes/dataSources';
import { workflowRoutes } from './routes/workflows';
import { logger } from './lib/logger';

export async function buildApp(): Promise<FastifyInstance> {
    const app = Fastify({ logger: false });
    const prisma = new PrismaClient();

    const redisConnection = {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT) || 6379,
    };

    const exportQueue = new Queue('workflow:export', { connection: redisConnection });
    const executeQueue = new Queue('workflow:execute', { connection: redisConnection });

    // ─── Security ───
    await app.register(helmet, {
        contentSecurityPolicy: false,
    });

    await app.register(cors, {
        origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID'],
        credentials: true,
    });

    // ─── Hooks ───
    registerCorrelationId(app);

    // ─── Health Check ───
    app.get('/api/v1/health', async () => ({
        status: 'ok',
        timestamp: new Date().toISOString(),
        version: '0.1.0',
    }));

    // ─── Routes ───
    await authRoutes(app, prisma);
    await documentRoutes(app, prisma);
    await templateRoutes(app, prisma);
    await aiRoutes(app, prisma);
    await exportRoutes(app, prisma, exportQueue);
    await dataSourceRoutes(app, prisma);
    await workflowRoutes(app, prisma, executeQueue);

    // ─── Error Handler ───
    app.setErrorHandler((error, request, reply) => {
        logger.error({ error, correlationId: request.correlationId }, 'Unhandled error');
        reply.status(error.statusCode || 500).send({
            error: 'INTERNAL_ERROR',
            message: process.env.NODE_ENV === 'production' ? 'Internal server error' : error.message,
            correlationId: request.correlationId,
        });
    });

    // ─── Graceful shutdown ───
    app.addHook('onClose', async () => {
        await prisma.$disconnect();
        await exportQueue.close();
        await executeQueue.close();
    });

    return app;
}
